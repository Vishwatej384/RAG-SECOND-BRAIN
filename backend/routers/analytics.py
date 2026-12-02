from collections import Counter

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.deps import get_current_user
from backend.models import ChatMessage, ChatSession, Document, DocumentChunk, EvalRun, User

router = APIRouter(prefix="/api/analytics", tags=["Analytics"])


@router.get("")
def get_analytics(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc_count = db.scalar(select(func.count(Document.id)).where(Document.user_id == current_user.id)) or 0
    chunk_count = (
        db.scalar(
            select(func.count(DocumentChunk.id))
            .join(Document)
            .where(Document.user_id == current_user.id)
        )
        or 0
    )
    total_tokens = (
        db.scalar(
            select(func.coalesce(func.sum(Document.token_count), 0)).where(Document.user_id == current_user.id)
        )
        or 0
    )
    session_count = db.scalar(select(func.count(ChatSession.id)).where(ChatSession.user_id == current_user.id)) or 0
    assistant_msgs = db.scalars(
        select(ChatMessage)
        .join(ChatSession)
        .where(ChatSession.user_id == current_user.id, ChatMessage.role == "assistant")
    ).all()

    ret_times = [m.retrieval_ms for m in assistant_msgs if m.retrieval_ms is not None]
    gen_times = [m.generation_ms for m in assistant_msgs if m.generation_ms is not None]
    mode_counts = Counter(m.retrieval_mode or "hybrid" for m in assistant_msgs)

    docs = db.scalars(select(Document).where(Document.user_id == current_user.id)).all()
    col_counts = Counter(d.collection for d in docs)
    type_counts = Counter(d.source_type for d in docs)
    tag_counts = Counter(t for d in docs for t in (d.tags or []))

    latest_eval = db.scalar(
        select(EvalRun).where(EvalRun.user_id == current_user.id).order_by(EvalRun.created_at.desc()).limit(1)
    )

    return {
        "totals": {
            "documents": doc_count,
            "chunks": chunk_count,
            "tokens": total_tokens,
            "sessions": session_count,
            "queries": len(assistant_msgs),
        },
        "performance": {
            "avg_retrieval_ms": round(sum(ret_times) / len(ret_times), 1) if ret_times else 0.0,
            "avg_generation_ms": round(sum(gen_times) / len(gen_times), 1) if gen_times else 0.0,
        },
        "retrieval_modes": [{"mode": k, "count": v} for k, v in mode_counts.most_common()],
        "collections": [{"name": k, "count": v} for k, v in col_counts.most_common()],
        "source_types": [{"type": k, "count": v} for k, v in type_counts.most_common()],
        "top_tags": [{"tag": k, "count": v} for k, v in tag_counts.most_common(12)],
        "latest_eval": (
            {
                "id": latest_eval.id,
                "name": latest_eval.name,
                "hit_rate_at_k": latest_eval.hit_rate_at_k,
                "mrr": latest_eval.mrr,
                "avg_faithfulness": latest_eval.avg_faithfulness,
                "avg_relevance": latest_eval.avg_relevance,
            }
            if latest_eval
            else None
        ),
    }
