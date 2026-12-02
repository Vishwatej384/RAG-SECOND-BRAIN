from collections import Counter
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.deps import get_current_user
from backend.models import Document, User
from backend.schemas import (
    DocumentDetailOut,
    DocumentOut,
    DocumentUpdateRequest,
    NoteCreate,
    UrlIngestRequest,
)
from backend.services.ingestion import delete_document_file, ingest_parsed_document, reindex_document
from backend.services.parsers import ParsedDocument, ParsedPage, fetch_and_parse_url, parse_file_bytes
from backend.services.retrieval import retrieve_chunks

router = APIRouter(prefix="/api/documents", tags=["Documents"])


class SearchPreviewRequest(BaseModel):
    query: str = Field(..., min_length=1)
    mode: str = "hybrid"
    top_k: int = Field(default=4, ge=1, le=20)
    semantic_weight: float = Field(default=0.65, ge=0.0, le=1.0)
    collection: str | None = None
    tags: list[str] | None = None


def _to_doc_out(doc: Document) -> DocumentOut:
    out = DocumentOut.model_validate(doc)
    out.has_file = bool(doc.file_path and Path(doc.file_path).exists())
    return out


@router.get("", response_model=list[DocumentOut])
def list_documents(
    search: str | None = Query(default=None),
    collection: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    stmt = select(Document).where(Document.user_id == current_user.id).order_by(Document.created_at.desc())
    docs = db.scalars(stmt).all()

    filtered = docs
    if collection and collection.lower() != "all":
        filtered = [d for d in filtered if d.collection.lower() == collection.lower()]
    if tag:
        t_low = tag.lower()
        filtered = [d for d in filtered if any(t.lower() == t_low for t in (d.tags or []))]
    if search:
        q = search.lower()
        filtered = [
            d
            for d in filtered
            if q in d.title.lower()
            or q in d.filename.lower()
            or q in (d.summary or "").lower()
            or any(q in t.lower() for t in (d.tags or []))
        ]
    return [_to_doc_out(d) for d in filtered]


@router.get("/collections")
def get_collections_and_tags(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    docs = db.scalars(select(Document).where(Document.user_id == current_user.id)).all()
    col_counts = Counter(d.collection for d in docs)
    tag_counts = Counter(t for d in docs for t in (d.tags or []))
    return {
        "collections": [{"name": k, "count": v} for k, v in col_counts.most_common()],
        "tags": [{"name": k, "count": v} for k, v in tag_counts.most_common(30)],
    }


@router.post("/upload")
async def upload_documents(
    files: list[UploadFile] = File(...),
    collection: str = Form("General"),
    tags: str = Form(""),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    parsed_tags = [t.strip().lower() for t in tags.split(",") if t.strip()]
    results = []
    for file in files:
        raw_bytes = await file.read()
        filename = file.filename or "untitled.txt"
        try:
            parsed = parse_file_bytes(filename=filename, raw_bytes=raw_bytes, content_type=file.content_type)
            doc, is_dup = await ingest_parsed_document(
                db=db,
                user_id=current_user.id,
                parsed=parsed,
                filename=filename,
                raw_bytes=raw_bytes,
                source_type="file",
                collection=collection,
                tags=parsed_tags,
            )
            results.append(
                {
                    "status": "duplicate" if is_dup else "indexed",
                    "document": _to_doc_out(doc),
                }
            )
        except Exception as exc:
            results.append({"status": "error", "filename": filename, "error": str(exc)})

    if all(r["status"] == "error" for r in results):
        raise HTTPException(status_code=400, detail=results[0]["error"])
    return {"results": results}


@router.post("/note")
async def create_note(
    payload: NoteCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    clean_content = payload.content.strip()
    parsed = ParsedDocument(
        title=payload.title.strip(),
        content_type="text/markdown",
        pages=[ParsedPage(page_number=None, text=clean_content)],
        full_text=clean_content,
    )
    slug = "".join(c if c.isalnum() else "_" for c in payload.title.lower()).strip("_")[:48] or "note"
    doc, is_dup = await ingest_parsed_document(
        db=db,
        user_id=current_user.id,
        parsed=parsed,
        filename=f"{slug}.md",
        raw_bytes=clean_content.encode("utf-8"),
        source_type="note",
        collection=payload.collection,
        tags=payload.tags,
        custom_title=payload.title.strip(),
    )
    return {"status": "duplicate" if is_dup else "indexed", "document": _to_doc_out(doc)}


@router.post("/url")
async def ingest_url(
    payload: UrlIngestRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        parsed = await fetch_and_parse_url(payload.url, custom_title=payload.title)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to fetch URL: {exc}") from exc

    doc, is_dup = await ingest_parsed_document(
        db=db,
        user_id=current_user.id,
        parsed=parsed,
        filename=payload.url[:255],
        raw_bytes=parsed.full_text.encode("utf-8"),
        source_type="url",
        source_url=payload.url,
        collection=payload.collection,
        tags=payload.tags,
        custom_title=payload.title,
    )
    return {"status": "duplicate" if is_dup else "indexed", "document": _to_doc_out(doc)}


@router.post("/seed")
async def seed_sample_documents(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    sample_dir = Path(__file__).resolve().parent.parent.parent / "sample_docs"
    if not sample_dir.exists():
        raise HTTPException(status_code=404, detail="Sample documents directory not found")

    results = []
    for path in sorted(sample_dir.glob("*.md")):
        raw_bytes = path.read_bytes()
        parsed = parse_file_bytes(filename=path.name, raw_bytes=raw_bytes, content_type="text/markdown")
        doc, is_dup = await ingest_parsed_document(
            db=db,
            user_id=current_user.id,
            parsed=parsed,
            filename=path.name,
            raw_bytes=raw_bytes,
            source_type="file",
            collection="Engineering Notes",
            tags=["rag", "architecture"],
        )
        results.append(
            {
                "status": "duplicate" if is_dup else "indexed",
                "document": _to_doc_out(doc),
            }
        )
    return {"results": results}


@router.post("/search")
async def search_knowledge_base(
    payload: SearchPreviewRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    res = await retrieve_chunks(
        db=db,
        query=payload.query,
        user_id=current_user.id,
        mode=payload.mode,
        top_k=payload.top_k,
        semantic_weight=payload.semantic_weight,
        collection=payload.collection,
        tags=payload.tags,
        apply_relevance_filter=True,
    )
    return {
        "mode": res.mode,
        "latency_ms": res.latency_ms,
        "rewritten_queries": res.rewritten_queries,
        "sources": [s.model_dump() for s in res.sources],
    }


@router.get("/{doc_id}", response_model=DocumentDetailOut)
def get_document(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = db.get(Document, doc_id)
    if not doc or doc.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Document not found")
    detail = DocumentDetailOut.model_validate(doc)
    detail.has_file = bool(doc.file_path and Path(doc.file_path).exists())
    return detail


@router.get("/{doc_id}/download")
def download_document(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = db.get(Document, doc_id)
    if not doc or doc.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Document not found")
    if not doc.file_path or not Path(doc.file_path).exists():
        raise HTTPException(status_code=404, detail="Stored file not available on disk")
    return FileResponse(path=doc.file_path, filename=Path(doc.filename).name or f"document_{doc.id}")


@router.patch("/{doc_id}", response_model=DocumentOut)
def update_document(
    doc_id: int,
    payload: DocumentUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = db.get(Document, doc_id)
    if not doc or doc.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Document not found")
    if payload.title is not None:
        doc.title = payload.title.strip()[:255]
    if payload.collection is not None:
        doc.collection = payload.collection.strip()[:128] or "General"
    if payload.tags is not None:
        doc.tags = list(dict.fromkeys(t.strip().lower() for t in payload.tags if t.strip()))
    db.commit()
    db.refresh(doc)
    return _to_doc_out(doc)


@router.post("/{doc_id}/reindex", response_model=DocumentOut)
async def reindex_doc(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = db.get(Document, doc_id)
    if not doc or doc.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Document not found")
    updated = await reindex_document(db, doc)
    return _to_doc_out(updated)


@router.delete("/{doc_id}")
def delete_document(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = db.get(Document, doc_id)
    if not doc or doc.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Document not found")
    delete_document_file(doc)
    db.delete(doc)
    db.commit()
    return {"deleted": True, "id": doc_id}
