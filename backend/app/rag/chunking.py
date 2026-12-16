"""Page-aware chunking with overlap that prefers paragraph / sentence / word boundaries."""

from dataclasses import dataclass

from app.rag.parsing import Page

_BREAKS = ("\n\n", "\n", ". ", "? ", "! ", "; ", ", ", " ")


@dataclass
class TextChunk:
    page: int
    index: int
    text: str


def _split(text: str, size: int, overlap: int) -> list[str]:
    text = text.strip()
    if len(text) <= size:
        return [text] if text else []
    out, start = [], 0
    while start < len(text):
        end = min(start + size, len(text))
        if end < len(text):
            window = text[start:end]
            for sep in _BREAKS:
                cut = window.rfind(sep)
                if cut > size * 0.5:
                    end = start + cut + len(sep)
                    break
        piece = text[start:end].strip()
        if piece:
            out.append(piece)
        if end >= len(text):
            break
        next_start = max(end - overlap, start + 1)
        # Begin the overlap on a word boundary.
        space = text.find(" ", next_start, end)
        start = space + 1 if space != -1 else next_start
    return out


def chunk_pages(pages: list[Page], size: int, overlap: int) -> list[TextChunk]:
    if overlap >= size:
        raise ValueError("chunk_overlap must be smaller than chunk_size")
    chunks: list[TextChunk] = []
    for page in pages:
        for piece in _split(page.text, size, overlap):
            chunks.append(TextChunk(page=page.number, index=len(chunks), text=piece))
    return chunks
