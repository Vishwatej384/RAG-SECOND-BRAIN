from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.config import get_settings
from backend.database import get_db
from backend.services.llm import llm_client

router = APIRouter(prefix="/api", tags=["Health"])
settings = get_settings()


@router.get("/health")
async def health_check(db: Session = Depends(get_db)):
    db_ok = False
    pgvector_ok = False
    db_error = None
    try:
        db.execute(text("SELECT 1"))
        db_ok = True
        ext = db.execute(text("SELECT 1 FROM pg_extension WHERE extname = 'vector'")).scalar()
        pgvector_ok = ext == 1
    except Exception as exc:
        db_error = str(exc)

    llm_status = await llm_client.check_health()
    overall = "healthy" if (db_ok and pgvector_ok and llm_status.get("reachable")) else "degraded"

    return {
        "status": overall,
        "database": {"connected": db_ok, "pgvector": pgvector_ok, "error": db_error},
        "llm": llm_status,
        "rag_config": {
            "chunk_size": settings.chunk_size,
            "chunk_overlap": settings.chunk_overlap,
            "embed_dimensions": settings.embed_dimensions,
            "rrf_k": settings.rrf_k,
        },
    }
