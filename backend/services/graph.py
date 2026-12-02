import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.models import Document, DocumentChunk
from backend.schemas import GraphEdge, GraphNode, KnowledgeGraphOut


def build_knowledge_graph(db: Session, user_id: int, similarity_threshold: float = 0.58) -> KnowledgeGraphOut:
    docs = db.scalars(
        select(Document)
        .where(Document.user_id == user_id, Document.status == "ready")
        .order_by(Document.id.asc())
    ).all()
    if not docs:
        return KnowledgeGraphOut(nodes=[], edges=[])

    centroids: dict[int, np.ndarray] = {}
    for doc in docs:
        embs = db.scalars(select(DocumentChunk.embedding).where(DocumentChunk.document_id == doc.id)).all()
        if embs:
            mat = np.array(embs, dtype=np.float32)
            mean_vec = mat.mean(axis=0)
            norm = np.linalg.norm(mean_vec)
            if norm > 0:
                centroids[doc.id] = mean_vec / norm

    nodes = [
        GraphNode(
            id=d.id,
            title=d.title,
            collection=d.collection,
            source_type=d.source_type,
            tags=d.tags or [],
            chunk_count=d.chunk_count,
            summary=d.summary,
        )
        for d in docs
    ]

    edges: list[GraphEdge] = []
    for i in range(len(docs)):
        for j in range(i + 1, len(docs)):
            a, b = docs[i], docs[j]
            sim = 0.0
            if a.id in centroids and b.id in centroids:
                sim = float(np.dot(centroids[a.id], centroids[b.id]))

            shared_tags = set(a.tags or []) & set(b.tags or [])
            if sim >= similarity_threshold or shared_tags:
                weight = round(max(sim, 0.55 if shared_tags else 0.0), 3)
                reasons = []
                if sim >= similarity_threshold:
                    reasons.append(f"{round(sim * 100)}% topic similarity")
                if shared_tags:
                    reasons.append("shared tags: " + ", ".join(sorted(shared_tags)[:3]))
                edges.append(
                    GraphEdge(
                        source=a.id,
                        target=b.id,
                        weight=weight,
                        reason=" · ".join(reasons),
                    )
                )

    return KnowledgeGraphOut(nodes=nodes, edges=edges)
