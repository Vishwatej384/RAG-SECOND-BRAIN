import logging
import time
from dataclasses import dataclass
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.config import get_settings
from backend.schemas import RetrievedSource
from backend.services.llm import llm_client

logger = logging.getLogger(__name__)
settings = get_settings()


@dataclass
class RetrievalResult:
    sources: list[RetrievedSource]
    latency_ms: float
    rewritten_queries: list[str]
    mode: str


def _build_filter_clause(
    user_id: int | None,
    collection: str | None,
    document_ids: list[int] | None,
    tags: list[str] | None,
) -> tuple[str, dict[str, Any]]:
    clauses: list[str] = ["d.status = 'ready'"]
    params: dict[str, Any] = {}

    if user_id is not None:
        clauses.append("d.user_id = :user_id")
        params["user_id"] = user_id

    if collection and collection.lower() != "all":
        clauses.append("d.collection = :collection")
        params["collection"] = collection

    if document_ids:
        clauses.append("d.id = ANY(:doc_ids)")
        params["doc_ids"] = document_ids

    if tags:
        clauses.append("d.tags ?| :tags")
        params["tags"] = [t.lower() for t in tags]

    return " AND ".join(clauses), params


def _vector_search(
    db: Session,
    query_embedding: list[float],
    limit: int,
    user_id: int | None = None,
    collection: str | None = None,
    document_ids: list[int] | None = None,
    tags: list[str] | None = None,
) -> list[dict[str, Any]]:
    where_sql, params = _build_filter_clause(user_id, collection, document_ids, tags)
    emb_literal = "[" + ",".join(f"{x:.8f}" for x in query_embedding) + "]"
    params["emb"] = emb_literal
    params["limit"] = limit

    sql = text(
        f"""
        SELECT
            c.id AS chunk_id,
            c.document_id,
            d.title AS document_title,
            d.filename,
            d.collection,
            c.chunk_index,
            c.section_heading,
            c.page_number,
            c.content,
            GREATEST(0.0, 1.0 - (c.embedding <=> CAST(:emb AS vector))) AS vector_score
        FROM document_chunks c
        JOIN documents d ON d.id = c.document_id
        WHERE {where_sql}
        ORDER BY c.embedding <=> CAST(:emb AS vector) ASC
        LIMIT :limit
        """
    )
    rows = db.execute(sql, params).mappings().all()
    return [dict(r) for r in rows]


def _keyword_search(
    db: Session,
    query_text: str,
    limit: int,
    user_id: int | None = None,
    collection: str | None = None,
    document_ids: list[int] | None = None,
    tags: list[str] | None = None,
) -> list[dict[str, Any]]:
    where_sql, params = _build_filter_clause(user_id, collection, document_ids, tags)
    params["q"] = query_text
    params["limit"] = limit

    sql = text(
        f"""
        WITH q AS (
            SELECT websearch_to_tsquery('english', :q) AS tsq
        )
        SELECT
            c.id AS chunk_id,
            c.document_id,
            d.title AS document_title,
            d.filename,
            d.collection,
            c.chunk_index,
            c.section_heading,
            c.page_number,
            c.content,
            ts_rank_cd(c.search_vector, q.tsq) AS keyword_score
        FROM document_chunks c
        JOIN documents d ON d.id = c.document_id
        CROSS JOIN q
        WHERE {where_sql}
          AND q.tsq IS NOT NULL
          AND c.search_vector @@ q.tsq
        ORDER BY keyword_score DESC
        LIMIT :limit
        """
    )
    rows = db.execute(sql, params).mappings().all()
    if rows:
        return [dict(r) for r in rows]

    # Exact-token fallback only for meaningful non-stopword terms (len >= 3)
    stopwords = {"the", "and", "for", "with", "what", "how", "why", "when", "who", "are", "was", "from", "that", "this", "about"}
    tokens = [tok for tok in query_text.strip().split() if len(tok) >= 3 and tok.lower() not in stopwords][:4]
    if not tokens:
        return []

    like_clauses = []
    for idx, tok in enumerate(tokens):
        key = f"tok_{idx}"
        params[key] = f"%{tok}%"
        like_clauses.append(f"c.content ILIKE :{key}")

    fallback_sql = text(
        f"""
        SELECT
            c.id AS chunk_id,
            c.document_id,
            d.title AS document_title,
            d.filename,
            d.collection,
            c.chunk_index,
            c.section_heading,
            c.page_number,
            c.content,
            0.25 AS keyword_score
        FROM document_chunks c
        JOIN documents d ON d.id = c.document_id
        WHERE {where_sql}
          AND ({" OR ".join(like_clauses)})
        LIMIT :limit
        """
    )
    return [dict(r) for r in db.execute(fallback_sql, params).mappings().all()]


async def condense_query(query: str, history: list[dict[str, str]]) -> str:
    """Rewrite follow-up queries into standalone search queries using recent chat context."""
    if not history:
        return query
    recent = history[-4:]
    history_text = "\n".join(f"{m['role'].upper()}: {m['content'][:400]}" for m in recent)
    try:
        rewritten = await llm_client.chat_complete(
            messages=[
                {
                    "role": "system",
                    "content": (
                        "Rewrite the user's latest question as a self-contained search query "
                        "incorporating necessary context from the conversation history. "
                        "If it is already standalone, return it unchanged. Output ONLY the query text."
                    ),
                },
                {
                    "role": "user",
                    "content": f"Conversation:\n{history_text}\n\nLatest Question: {query}",
                },
            ],
            temperature=0.0,
            max_tokens=120,
            think=False,
        )
        cleaned = rewritten.strip().strip('"').strip("'")
        return cleaned if cleaned else query
    except Exception:
        return query


async def expand_hyde_queries(query: str) -> tuple[str, list[str]]:
    """Generate a concise hypothetical passage (HyDE) and 1 complementary search query."""
    prompt = (
        "For the question below, return JSON with:\n"
        '1. "hypothetical_passage": 2 concise sentences that would appear in an answer document.\n'
        '2. "sub_queries": array with 1 alternative search phrasing using synonyms.\n\n'
        f"Question: {query}"
    )
    try:
        data = await llm_client.chat_json(
            messages=[
                {"role": "system", "content": "Output valid JSON only."},
                {"role": "user", "content": prompt},
            ],
            temperature=0.2,
            max_tokens=150,
        )
        hyde_doc = str(data.get("hypothetical_passage") or query).strip()
        sub_qs = [str(q).strip() for q in (data.get("sub_queries") or []) if str(q).strip()][:1]
        return hyde_doc, sub_qs
    except Exception as exc:
        logger.warning("HyDE expansion fallback: %s", exc)
        return query, []


def fuse_rrf(
    ranked_lists: list[tuple[str, float, list[dict[str, Any]]]],
    top_k: int,
    rrf_k: int = 60,
    min_vector_score: float = 0.0,
) -> list[RetrievedSource]:
    """Combine multiple ranked lists via weighted Reciprocal Rank Fusion and prune irrelevant noise."""
    merged: dict[int, dict[str, Any]] = {}

    for list_kind, weight, rows in ranked_lists:
        if weight <= 0 or not rows:
            continue
        for rank, row in enumerate(rows, start=1):
            cid = row["chunk_id"]
            if cid not in merged:
                merged[cid] = {
                    "row": row,
                    "rrf_score": 0.0,
                    "vector_score": None,
                    "keyword_score": None,
                    "vector_rank": None,
                    "keyword_rank": None,
                }
            entry = merged[cid]
            entry["rrf_score"] += weight * (1.0 / (rrf_k + rank))
            if list_kind == "vector":
                prev_v = entry["vector_score"]
                v_val = float(row.get("vector_score") or 0.0)
                if prev_v is None or v_val > prev_v:
                    entry["vector_score"] = v_val
                if entry["vector_rank"] is None or rank < entry["vector_rank"]:
                    entry["vector_rank"] = rank
            elif list_kind == "keyword":
                prev_k = entry["keyword_score"]
                k_val = float(row.get("keyword_score") or 0.0)
                if prev_k is None or k_val > prev_k:
                    entry["keyword_score"] = k_val
                if entry["keyword_rank"] is None or rank < entry["keyword_rank"]:
                    entry["keyword_rank"] = rank

    ordered = sorted(merged.values(), key=lambda x: x["rrf_score"], reverse=True)
    if not ordered:
        return []

    # Prune low-relevance chunks so the LLM only receives context genuinely related to the query
    if min_vector_score > 0:
        best_vec = max((item["vector_score"] or 0.0) for item in ordered)
        filtered = []
        for item in ordered:
            v_score = item["vector_score"]
            has_kw = item["keyword_score"] is not None and item["keyword_score"] > 0
            if v_score is not None:
                if v_score >= min_vector_score and (v_score >= best_vec - 0.14 or has_kw):
                    filtered.append(item)
                elif has_kw and v_score >= max(0.42, min_vector_score - 0.10):
                    filtered.append(item)
            elif has_kw:
                filtered.append(item)
        ordered = filtered

    ordered = ordered[:top_k]
    if not ordered:
        return []

    max_rrf = ordered[0]["rrf_score"] or 1e-9
    sources: list[RetrievedSource] = []
    for idx, item in enumerate(ordered, start=1):
        row = item["row"]
        norm_rrf = item["rrf_score"] / max_rrf
        vec_bonus = item["vector_score"] if item["vector_score"] is not None else norm_rrf
        display_score = round(min(1.0, 0.55 * norm_rrf + 0.45 * vec_bonus), 4)
        sources.append(
            RetrievedSource(
                citation_index=idx,
                chunk_id=row["chunk_id"],
                document_id=row["document_id"],
                document_title=row["document_title"],
                filename=row["filename"],
                collection=row["collection"],
                chunk_index=row["chunk_index"],
                section_heading=row.get("section_heading"),
                page_number=row.get("page_number"),
                content=row["content"],
                score=display_score,
                vector_score=round(item["vector_score"], 4) if item["vector_score"] is not None else None,
                keyword_score=round(item["keyword_score"], 4) if item["keyword_score"] is not None else None,
                vector_rank=item["vector_rank"],
                keyword_rank=item["keyword_rank"],
            )
        )
    return sources


async def retrieve_chunks(
    db: Session,
    query: str,
    user_id: int | None = None,
    mode: str = "hybrid",
    top_k: int = 4,
    semantic_weight: float = 0.65,
    collection: str | None = None,
    document_ids: list[int] | None = None,
    tags: list[str] | None = None,
    history: list[dict[str, str]] | None = None,
    apply_relevance_filter: bool = True,
) -> RetrievalResult:
    t0 = time.perf_counter()
    standalone_query = await condense_query(query, history or [])
    rewritten_queries = [standalone_query]
    candidate_limit = max(top_k * 3, 15)

    ranked_lists: list[tuple[str, float, list[dict[str, Any]]]] = []

    if mode == "vector":
        [q_emb] = await llm_client.embed_texts([standalone_query])
        vec_rows = _vector_search(db, q_emb, candidate_limit, user_id, collection, document_ids, tags)
        ranked_lists.append(("vector", 1.0, vec_rows))

    elif mode == "keyword":
        kw_rows = _keyword_search(db, standalone_query, candidate_limit, user_id, collection, document_ids, tags)
        ranked_lists.append(("keyword", 1.0, kw_rows))

    elif mode == "hyde":
        hyde_passage, sub_queries = await expand_hyde_queries(standalone_query)
        rewritten_queries = [standalone_query, *sub_queries]
        texts_to_embed = [standalone_query, hyde_passage, *sub_queries]
        embeddings = await llm_client.embed_texts(texts_to_embed)

        vec_weights = [0.45, 0.35] + [0.20 / max(1, len(sub_queries))] * len(sub_queries)
        for emb, w in zip(embeddings, vec_weights):
            rows = _vector_search(db, emb, candidate_limit, user_id, collection, document_ids, tags)
            ranked_lists.append(("vector", w * semantic_weight, rows))

        kw_weight = 1.0 - semantic_weight
        for q_idx, q_str in enumerate(rewritten_queries):
            w = 0.6 if q_idx == 0 else 0.4 / max(1, len(sub_queries))
            kw_rows = _keyword_search(db, q_str, candidate_limit, user_id, collection, document_ids, tags)
            ranked_lists.append(("keyword", w * kw_weight, kw_rows))

    else:
        [q_emb] = await llm_client.embed_texts([standalone_query])
        vec_rows = _vector_search(db, q_emb, candidate_limit, user_id, collection, document_ids, tags)
        kw_rows = _keyword_search(db, standalone_query, candidate_limit, user_id, collection, document_ids, tags)
        ranked_lists.append(("vector", semantic_weight, vec_rows))
        ranked_lists.append(("keyword", 1.0 - semantic_weight, kw_rows))

    min_score = settings.min_vector_score if apply_relevance_filter else 0.0
    sources = fuse_rrf(ranked_lists, top_k=top_k, rrf_k=settings.rrf_k, min_vector_score=min_score)
    latency_ms = round((time.perf_counter() - t0) * 1000, 2)
    return RetrievalResult(
        sources=sources,
        latency_ms=latency_ms,
        rewritten_queries=rewritten_queries,
        mode=mode,
    )
