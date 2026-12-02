from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.deps import get_current_user
from backend.models import User
from backend.schemas import KnowledgeGraphOut
from backend.services.graph import build_knowledge_graph

router = APIRouter(prefix="/api/graph", tags=["Knowledge Graph"])


@router.get("", response_model=KnowledgeGraphOut)
def get_knowledge_graph(
    threshold: float = Query(default=0.58, ge=0.2, le=0.95),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return build_knowledge_graph(db=db, user_id=current_user.id, similarity_threshold=threshold)
