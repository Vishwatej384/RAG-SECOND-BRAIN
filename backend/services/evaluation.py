import logging
import random
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.models import Document, DocumentChunk, EvalRun
from backend.schemas import EvalRunRequest
from backend.services.llm import llm_client
from backend.services.retrieval import retrieve_chunks

logger = logging.getLogger(__name__)


async def run_rag_evaluation(db: Session, user_id: int, req: EvalRunRequest) -> EvalRun:
    query = select(DocumentChunk).join(Document).where(Document.user_id == user_id, Document.status == "ready")
    if req.document_ids:
        query = query.where(Document.id.in_(req.document_ids))
    all_chunks = db.scalars(query).all()
    if not all_chunks:
        raise ValueError("Your library is empty. Add documents or notes before running a quality test.")

    sample_count = min(req.num_questions, len(all_chunks))
    sampled_chunks = random.sample(all_chunks, sample_count)

    results: list[dict[str, Any]] = []
    hits = 0
    mrr_sum = 0.0
    faith_sum = 0.0
    rel_sum = 0.0
    latency_sum = 0.0

    for chunk in sampled_chunks:
        doc = db.get(Document, chunk.document_id)
        doc_title = doc.title if doc else f"Doc #{chunk.document_id}"

        try:
            qa = await llm_client.chat_json(
                messages=[
                    {"role": "system", "content": "Generate 1 specific factual benchmark question-answer pair from the passage. Return strict JSON only."},
                    {
                        "role": "user",
                        "content": (
                            'Return JSON with keys "question" and "reference_answer".\n\n'
                            f"Document: {doc_title}\nPassage:\n{chunk.content[:1400]}"
                        ),
                    },
                ],
                temperature=0.2,
                max_tokens=250,
            )
            question = str(qa.get("question") or "").strip()
            reference_answer = str(qa.get("reference_answer") or "").strip()
        except Exception as exc:
            logger.warning("Failed to generate eval question for chunk %s: %s", chunk.id, exc)
            continue

        if not question:
            continue

        retrieval = await retrieve_chunks(
            db=db,
            query=question,
            user_id=user_id,
            mode=req.retrieval_mode,
            top_k=req.top_k,
            document_ids=req.document_ids,
            apply_relevance_filter=False,
        )
        latency_sum += retrieval.latency_ms

        retrieved_chunk_ids = [s.chunk_id for s in retrieval.sources]
        retrieved_doc_ids = [s.document_id for s in retrieval.sources]

        rank: int | None = None
        if chunk.id in retrieved_chunk_ids:
            rank = retrieved_chunk_ids.index(chunk.id) + 1
        elif chunk.document_id in retrieved_doc_ids:
            rank = retrieved_doc_ids.index(chunk.document_id) + 1

        hit = rank is not None
        if hit:
            hits += 1
            mrr_sum += 1.0 / rank  # type: ignore[operator]

        ctx = "\n\n".join(f"[{s.citation_index}] {s.content}" for s in retrieval.sources) or "No context retrieved."
        answer = await llm_client.chat_complete(
            messages=[
                {
                    "role": "system",
                    "content": "Answer concisely using ONLY the provided context. Cite [1], [2], etc.",
                },
                {"role": "user", "content": f"Context:\n{ctx}\n\nQuestion: {question}"},
            ],
            temperature=0.1,
            max_tokens=280,
            think=False,
        )

        faithfulness = 0.8 if hit else 0.3
        relevance = 0.8 if hit else 0.4
        try:
            judge = await llm_client.chat_json(
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "Score the RAG answer on a 1 to 5 integer scale for:\n"
                            '- "faithfulness": is every claim supported by the retrieved context?\n'
                            '- "relevance": does it accurately answer the question compared to the reference?\n'
                            "Return strict JSON only."
                        ),
                    },
                    {
                        "role": "user",
                        "content": (
                            f"Question: {question}\n"
                            f"Reference Answer: {reference_answer}\n"
                            f"Retrieved Context: {ctx[:1800]}\n"
                            f"Generated Answer: {answer}"
                        ),
                    },
                ],
                temperature=0.0,
                max_tokens=120,
            )
            f_raw = float(judge.get("faithfulness", 4))
            r_raw = float(judge.get("relevance", 4))
            faithfulness = max(0.0, min(1.0, (f_raw - 1.0) / 4.0))
            relevance = max(0.0, min(1.0, (r_raw - 1.0) / 4.0))
        except Exception:
            pass

        faith_sum += faithfulness
        rel_sum += relevance

        results.append(
            {
                "question": question,
                "reference_answer": reference_answer,
                "generated_answer": answer,
                "target_document": doc_title,
                "target_chunk_id": chunk.id,
                "hit": hit,
                "rank": rank,
                "latency_ms": retrieval.latency_ms,
                "faithfulness": round(faithfulness, 3),
                "relevance": round(relevance, 3),
            }
        )

    total = len(results)
    if total == 0:
        raise RuntimeError("Could not generate evaluation cases from the current documents.")

    eval_run = EvalRun(
        user_id=user_id,
        name=req.name,
        retrieval_mode=req.retrieval_mode,
        top_k=req.top_k,
        total_cases=total,
        hit_rate_at_k=round(hits / total, 4),
        mrr=round(mrr_sum / total, 4),
        avg_faithfulness=round(faith_sum / total, 4),
        avg_relevance=round(rel_sum / total, 4),
        avg_latency_ms=round(latency_sum / total, 2),
        results=results,
    )
    db.add(eval_run)
    db.commit()
    db.refresh(eval_run)
    return eval_run
