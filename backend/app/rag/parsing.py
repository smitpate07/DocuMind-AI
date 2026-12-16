"""Turn PDF / DOCX / TXT bytes into page-aware text, with defensive limits."""

import io
import zipfile
from dataclasses import dataclass

from app.core.config import get_settings

SUPPORTED = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "txt": "text/plain",
}
# DOCX has no real pages; group paragraphs into pseudo-pages of this many characters for citations.
DOCX_PAGE_CHARS = 3000
TXT_PAGE_CHARS = 3000


class ParseError(ValueError):
    """The document can't be processed. Message is safe to show to users."""


@dataclass
class Page:
    number: int
    text: str


def sniff_ok(ext: str, head: bytes) -> bool:
    """Cheap magic-byte check so a renamed binary can't masquerade as a supported type."""
    if ext == "pdf":
        return head.startswith(b"%PDF-")
    if ext == "docx":
        return head.startswith(b"PK\x03\x04")
    if ext == "txt":
        return head.startswith((b"\xff\xfe", b"\xfe\xff")) or b"\x00" not in head[:4096]
    return False


def _paginate(text: str, size: int) -> list[Page]:
    pages, buf, num = [], [], 1
    length = 0
    for para in text.split("\n"):
        buf.append(para)
        length += len(para) + 1
        if length >= size:
            pages.append(Page(num, "\n".join(buf).strip()))
            buf, length, num = [], 0, num + 1
    if buf and "\n".join(buf).strip():
        pages.append(Page(num, "\n".join(buf).strip()))
    return pages


def _parse_pdf(data: bytes) -> list[Page]:
    import pymupdf

    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:
        raise ParseError("The PDF is corrupted or unreadable") from exc
    with doc:
        if doc.needs_pass:
            raise ParseError("Password-protected PDFs are not supported")
        if doc.page_count > get_settings().max_pages:
            raise ParseError(f"The PDF has more than {get_settings().max_pages} pages")
        pages = [Page(i + 1, page.get_text("text").strip()) for i, page in enumerate(doc)]
    if not any(p.text for p in pages):
        raise ParseError("No text found. Scanned PDFs need OCR, which is not enabled")
    return pages


def _parse_docx(data: bytes) -> list[Page]:
    import docx

    s = get_settings()
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            total = sum(info.file_size for info in zf.infolist())
    except zipfile.BadZipFile as exc:
        raise ParseError("The DOCX file is corrupted") from exc
    if total > s.max_docx_uncompressed_mb * 1024 * 1024:
        raise ParseError("The DOCX file expands to an unsafe size")
    try:
        document = docx.Document(io.BytesIO(data))
    except Exception as exc:
        raise ParseError("The DOCX file is corrupted or unreadable") from exc
    parts = [p.text for p in document.paragraphs]
    for table in document.tables:
        for row in table.rows:
            parts.append(" | ".join(cell.text.strip() for cell in row.cells))
    return _paginate("\n".join(parts), DOCX_PAGE_CHARS)


def _parse_txt(data: bytes) -> list[Page]:
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        encodings = ("utf-16",)
    else:
        encodings = ("utf-8-sig", "cp1252", "latin-1")
    for encoding in encodings:
        try:
            return _paginate(data.decode(encoding), TXT_PAGE_CHARS)
        except UnicodeDecodeError:
            continue
    raise ParseError("Unsupported text encoding")


def parse(ext: str, data: bytes) -> list[Page]:
    parser = {"pdf": _parse_pdf, "docx": _parse_docx, "txt": _parse_txt}.get(ext)
    if parser is None:
        raise ParseError(f"Unsupported file type: .{ext}")
    pages = [p for p in parser(data) if p.text]
    if not pages:
        raise ParseError("The document contains no text")
    if sum(len(p.text) for p in pages) > get_settings().max_document_chars:
        raise ParseError("The document has too much text to process")
    return pages
