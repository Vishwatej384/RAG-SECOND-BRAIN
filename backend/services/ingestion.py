import hashlib
import logging
from pathlib import Path
import re
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from backend.config import get_settings
from backend.models import Document, DocumentChunk
from backend.services.chunker import chunk_pages, estimate_tokens
from backend.services.llm import llm_client
from backend.services.parsers import ParsedDocument, ParsedPage

logger = logging.getLogger(__name__)
settings = get_settings()


def compute_hash(content: str) -> str:
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def _persist_uploaded_file(user_id: int, file_hash: str, filename: str, raw_bytes: bytes | None) -> str | None:
    if raw_bytes is None:
        return None
    user_dir = Path(settings.upload_dir) / str(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", Path(filename).name)[:100] or "document.bin"
    dest = user_dir / f"{file_hash[:12]}_{safe_name}"
    dest.write_bytes(raw_bytes)
    return str(dest)


def delete_document_file(doc: Document) -> None:
    if doc.file_path:
        try:
            p = Path(doc.file_path)
            if p.exists() and p.is_file():
                p.unlink()
        except Exception as exc:
            logger.warning("Could not remove stored file '%s': %s", doc.file_path, exc)


async def _enrich_document(title: str, full_text: str, existing_tags: list[str]) -> dict[str, Any]:
    """Generate executive summary, topic tags, and suggested questions via LLM."""
    excerpt = full_text[:3500]
    prompt = (
        "Analyze the following document excerpt and return ONLY valid JSON with these exact keys:\n"
        '1. "summary": concise 2-sentence executive summary.\n'
        '2. "tags": array of 3 to 5 short lowercase topic tags (1-2 words each).\n'
        '3. "suggested_questions": array of 3 insightful questions a user might ask about this document.\n\n'
        f"Title: {title}\n\nExcerpt:\n{excerpt}"
    )
    try:
        data = await llm_client.chat_json(
            messages=[
                {"role": "system", "content": "You are a precise knowledge curator. Output strict JSON only."},
                {"role": "user", "content": prompt},
            ],
            temperature=0.15,
            max_tokens=450,
        )
        summary = str(data.get("summary") or "").strip() or None
        raw_tags = data.get("tags") or []
        ai_tags = [str(t).strip().lower() for t in raw_tags if str(t).strip()][:5]
        merged_tags = list(dict.fromkeys([t.strip().lower() for t in existing_tags if t.strip()] + ai_tags))[:8]
        questions = [str(q).strip() for q in (data.get("suggested_questions") or []) if str(q).strip()][:3]
        return {"summary": summary, "tags": merged_tags, "suggested_questions": questions}
    except Exception as exc:
        logger.warning("Document enrichment skipped for '%s': %s", title, exc)
        first_line = full_text.strip().splitlines()[0][:240] if full_text.strip() else ""
        return {
            "summary": first_line or None,
            "tags": list(dict.fromkeys([t.strip().lower() for t in existing_tags if t.strip()])),
            "suggested_questions": [],
        }


async def ingest_parsed_document(
    db: Session,
    user_id: int,
    parsed: ParsedDocument,
    filename: str,
    raw_bytes: bytes | None = None,
    source_type: str = "file",
    source_url: str | None = None,
    collection: str = "General",
    tags: list[str] | None = None,
    custom_title: str | None = None,
) -> tuple[Document, bool]:
    """Ingests a parsed document into PostgreSQL + pgvector + disk storage. Returns (document, is_duplicate)."""
    title = (custom_title or parsed.title or filename).strip()[:255]
    file_hash = compute_hash(parsed.full_text)

    existing = db.scalar(
        select(Document).where(Document.user_id == user_id, Document.file_hash == file_hash)
    )
    if existing:
        return existing, True

    chunks = chunk_pages(
        parsed.pages or [ParsedPage(page_number=None, text=parsed.full_text)],
        chunk_size=settings.chunk_size,
        chunk_overlap=settings.chunk_overlap,
    )
    if not chunks:
        raise ValueError("Document produced zero indexable chunks.")

    embed_inputs = [
        f"Title: {title}"
        + (f" | Section: {c.section_heading}" if c.section_heading else "")
        + f"\n{c.content}"
        for c in chunks
    ]
    embeddings = await llm_client.embed_texts(embed_inputs)
    enrichment = await _enrich_document(title=title, full_text=parsed.full_text, existing_tags=tags or [])

    payload_bytes = raw_bytes if raw_bytes is not None else parsed.full_text.encode("utf-8")
    stored_path = _persist_uploaded_file(user_id=user_id, file_hash=file_hash, filename=filename, raw_bytes=payload_bytes)

    doc = Document(
        user_id=user_id,
        title=title,
        filename=filename[:512],
        file_path=stored_path,
        source_type=source_type,
        content_type=parsed.content_type[:128],
        file_hash=file_hash,
        file_size=len(payload_bytes),
        source_url=source_url,
        collection=collection.strip() or "General",
        tags=enrichment["tags"],
        summary=enrichment["summary"],
        suggested_questions=enrichment["suggested_questions"],
        raw_text=parsed.full_text,
        status="ready",
        chunk_count=len(chunks),
        token_count=sum(c.token_count for c in chunks),
    )
    db.add(doc)
    db.flush()

    for chunk, emb in zip(chunks, embeddings):
        db.add(
            DocumentChunk(
                document_id=doc.id,
                chunk_index=chunk.chunk_index,
                content=chunk.content,
                section_heading=chunk.section_heading,
                page_number=chunk.page_number,
                token_count=chunk.token_count,
                metadata_={
                    "collection": doc.collection,
                    "source_type": doc.source_type,
                    "title": doc.title,
                },
                embedding=emb,
            )
        )

    db.flush()
    db.execute(
        text(
            """
            UPDATE document_chunks
            SET search_vector = to_tsvector('english', COALESCE(section_heading, '') || ' ' || content)
            WHERE document_id = :doc_id
            """
        ),
        {"doc_id": doc.id},
    )
    db.commit()
    db.refresh(doc)
    return doc, False


async def reindex_document(db: Session, doc: Document) -> Document:
    """Re-chunk, re-embed, and re-enrich an existing document."""
    if not doc.raw_text:
        raise ValueError("Document has no stored text to reindex.")

    db.query(DocumentChunk).filter(DocumentChunk.document_id == doc.id).delete()
    chunks = chunk_pages(
        [ParsedPage(page_number=None, text=doc.raw_text)],
        chunk_size=settings.chunk_size,
        chunk_overlap=settings.chunk_overlap,
    )
    embed_inputs = [
        f"Title: {doc.title}"
        + (f" | Section: {c.section_heading}" if c.section_heading else "")
        + f"\n{c.content}"
        for c in chunks
    ]
    embeddings = await llm_client.embed_texts(embed_inputs)
    enrichment = await _enrich_document(title=doc.title, full_text=doc.raw_text, existing_tags=doc.tags or [])

    doc.tags = enrichment["tags"]
    doc.summary = enrichment["summary"]
    doc.suggested_questions = enrichment["suggested_questions"]
    doc.chunk_count = len(chunks)
    doc.token_count = sum(c.token_count for c in chunks)
    doc.status = "ready"

    for chunk, emb in zip(chunks, embeddings):
        db.add(
            DocumentChunk(
                document_id=doc.id,
                chunk_index=chunk.chunk_index,
                content=chunk.content,
                section_heading=chunk.section_heading,
                page_number=chunk.page_number,
                token_count=chunk.token_count,
                metadata_={"collection": doc.collection, "source_type": doc.source_type, "title": doc.title},
                embedding=emb,
            )
        )
    db.flush()
    db.execute(
        text(
            """
            UPDATE document_chunks
            SET search_vector = to_tsvector('english', COALESCE(section_heading, '') || ' ' || content)
            WHERE document_id = :doc_id
            """
        ),
        {"doc_id": doc.id},
    )
    db.commit()
    db.refresh(doc)
    return doc


def estimate_doc_tokens(text_val: str) -> int:
    return estimate_tokens(text_val)
