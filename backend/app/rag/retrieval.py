"""Hybrid retrieval in Postgres: pgvector cosine search + full-text search, fused with Reciprocal Rank Fusion.

Everything lives in one database, so API replicas stay stateless and scale horizontally.
"""

import hashlib
import json
import logging
import uuid
from dataclasses import dataclass
from functools import lru_cache

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.redis import get_redis
from app.db.models import Chunk, Document
from app.llm.keys import AIKeys, embedding_id_for
from app.llm.providers import embedder_for

log = logging.getLogger(__name__)
RRF_K = 60


@dataclass
class Retrieved:
    chunk_id: uuid.UUID
    document_id: uuid.UUID
    filename: str
    page: int
    content: str
    similarity: float | None = None
    score: float = 0.0


def embed_query_cached(query: str, keys: AIKeys | None = None) -> list[float]:
    # Same model -> same vector, whoever's key computed it, so the cache is keyed by model, never by key.
    key = "emb:" + hashlib.sha256(f"{embedding_id_for(keys)}:{query}".encode()).hexdigest()
    try:
        cached = get_redis().get(key)
        if cached:
            return json.loads(cached)
    except Exception:  # cache is best-effort
        log.warning("embedding cache read failed", exc_info=True)
    vec = embedder_for(keys).embed_query(query)
    try:
        get_redis().set(key, json.dumps(vec), ex=86400)
    except Exception:
        log.warning("embedding cache write failed", exc_info=True)
    return vec


def _scope(stmt, owner_id: str, document_ids: list[uuid.UUID] | None, embedding_id: str):
    # Only documents indexed with the same embedding model as the question: other vectors aren't comparable.
    stmt = stmt.join(Document, Document.id == Chunk.document_id).where(
        Chunk.owner_id == owner_id, Document.owner_id == owner_id, Document.status == "ready",
        Document.embedding_model == embedding_id)
    if document_ids is not None:  # [] means "search nothing", not "search everything"
        stmt = stmt.where(Chunk.document_id.in_(document_ids))
    return stmt


def _dense(db: Session, owner_id: str, qvec: list[float], document_ids, limit: int,
           embedding_id: str) -> list[Retrieved]:
    # Iterative scans keep filtered HNSW queries from returning too few rows (pgvector >= 0.8).
    db.execute(text("SET LOCAL hnsw.ef_search = 100"))
    db.execute(text("SET LOCAL hnsw.iterative_scan = relaxed_order"))
    dist = Chunk.embedding.cosine_distance(qvec)
    stmt = _scope(select(Chunk.id, Chunk.document_id, Document.filename, Chunk.page, Chunk.content,
                         (1 - dist).label("sim")), owner_id, document_ids, embedding_id).order_by(dist).limit(limit)
    return [Retrieved(r.id, r.document_id, r.filename, r.page, r.content, similarity=float(r.sim))
            for r in db.execute(stmt)]


def _lexical(db: Session, owner_id: str, query: str, document_ids, limit: int,
             embedding_id: str) -> list[Retrieved]:
    tsq = func.websearch_to_tsquery("english", query)
    rank = func.ts_rank_cd(Chunk.tsv, tsq)
    stmt = _scope(select(Chunk.id, Chunk.document_id, Document.filename, Chunk.page, Chunk.content),
                  owner_id, document_ids, embedding_id)
    stmt = stmt.where(Chunk.tsv.op("@@")(tsq)).order_by(rank.desc()).limit(limit)
    return [Retrieved(r.id, r.document_id, r.filename, r.page, r.content) for r in db.execute(stmt)]


def rrf_fuse(*ranked_lists: list[Retrieved]) -> list[Retrieved]:
    fused: dict[uuid.UUID, Retrieved] = {}
    for ranked in ranked_lists:
        for rank, item in enumerate(ranked):
            entry = fused.setdefault(item.chunk_id, item)
            if item.similarity is not None and entry.similarity is None:
                entry.similarity = item.similarity
            entry.score += 1.0 / (RRF_K + rank + 1)
    return sorted(fused.values(), key=lambda r: r.score, reverse=True)


@lru_cache
def _cross_encoder():
    from fastembed.rerank.cross_encoder import TextCrossEncoder

    return TextCrossEncoder(model_name=get_settings().reranker_model)


def _rerank(query: str, items: list[Retrieved]) -> list[Retrieved]:
    try:
        scores = list(_cross_encoder().rerank(query, [i.content for i in items]))
    except Exception:
        log.warning("reranker failed; using fused ranking", exc_info=True)
        return items
    for item, score in zip(items, scores, strict=True):
        item.score = float(score)
    return sorted(items, key=lambda r: r.score, reverse=True)


def search(db: Session, owner_id: str, query: str, *, document_ids: list[uuid.UUID] | None = None,
           top_k: int | None = None, keys: AIKeys | None = None) -> list[Retrieved]:
    s = get_settings()
    top_k = top_k or s.retrieval_top_k
    if document_ids is not None and not document_ids:
        return []  # an empty scope has no sources (and needs no embedding call)
    embedding_id = embedding_id_for(keys)
    qvec = embed_query_cached(query, keys)
    dense = [r for r in _dense(db, owner_id, qvec, document_ids, s.retrieval_dense_candidates, embedding_id)
             if (r.similarity or 0) >= s.retrieval_min_similarity]
    lexical = _lexical(db, owner_id, query, document_ids, s.retrieval_lexical_candidates, embedding_id)
    fused = rrf_fuse(dense, lexical)
    if s.reranker == "fastembed" and fused:
        fused = _rerank(query, fused[: max(top_k * 3, 12)])
    return fused[:top_k]
