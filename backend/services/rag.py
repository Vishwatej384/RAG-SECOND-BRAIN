import json
import time
from collections.abc import AsyncGenerator

from sqlalchemy.orm import Session

from backend.models import ChatMessage, ChatSession
from backend.schemas import ChatRequest, RetrievedSource
from backend.services.llm import llm_client
from backend.services.retrieval import retrieve_chunks


def _build_rag_messages(
    query: str,
    sources: list[RetrievedSource],
    history: list[dict[str, str]],
) -> list[dict[str, str]]:
    if sources:
        context_blocks = []
        for s in sources:
            loc_parts = [f"Title: {s.document_title}", f"Collection: {s.collection}"]
            if s.section_heading:
                loc_parts.append(f"Section: {s.section_heading}")
            if s.page_number is not None:
                loc_parts.append(f"Page: {s.page_number}")
            header = " | ".join(loc_parts)
            context_blocks.append(f"[{s.citation_index}] ({header})\n{s.content}")
        context_str = "\n\n---\n\n".join(context_blocks)
    else:
        context_str = "NO MATCHING DOCUMENTS FOUND IN KNOWLEDGE BASE."

    system_prompt = (
        "You are Synapse, a focused personal knowledge assistant.\n"
        "Answer ONLY the user's specific question using the retrieved excerpts below.\n"
        "Strict rules:\n"
        "- Stay tightly focused on what was asked. Do NOT summarize unrelated sections or extra documents from the context.\n"
        "- Cite supporting claims inline with bracketed numbers like [1] or [2] matching the source indices.\n"
        "- Be concise and clear using clean markdown (short paragraphs or bullet points).\n"
        "- Start directly with the answer itself; never write preamble or meta-commentary such as 'Okay, the user wants...' or 'Let me check the context'.\n"
        "- If the retrieved excerpts do not answer the question, state clearly what is missing without guessing.\n\n"
        f"RETRIEVED EXCERPTS:\n{context_str}"
    )

    messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
    for msg in history[-6:]:
        messages.append({"role": msg["role"], "content": msg["content"][:1000]})
    messages.append({"role": "user", "content": query})
    return messages


def _get_or_create_session(db: Session, user_id: int, req: ChatRequest) -> ChatSession:
    if req.session_id is not None:
        session = db.get(ChatSession, req.session_id)
        if session and session.user_id == user_id:
            session.retrieval_mode = req.retrieval_mode
            db.commit()
            db.refresh(session)
            return session

    title = req.message.strip().splitlines()[0][:64] or "New Conversation"
    session = ChatSession(user_id=user_id, title=title, retrieval_mode=req.retrieval_mode)
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


def _sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


async def stream_rag_chat(db: Session, user_id: int, req: ChatRequest) -> AsyncGenerator[str, None]:
    session = _get_or_create_session(db, user_id, req)

    prior_msgs = (
        db.query(ChatMessage)
        .filter(ChatMessage.session_id == session.id)
        .order_by(ChatMessage.created_at.asc())
        .all()
    )
    history = [{"role": m.role, "content": m.content} for m in prior_msgs]

    user_msg = ChatMessage(session_id=session.id, role="user", content=req.message)
    db.add(user_msg)
    db.commit()

    yield _sse_event("session", {"session_id": session.id, "title": session.title})

    retrieval = await retrieve_chunks(
        db=db,
        query=req.message,
        user_id=user_id,
        mode=req.retrieval_mode,
        top_k=req.top_k,
        semantic_weight=req.semantic_weight,
        collection=req.collection,
        document_ids=req.document_ids,
        tags=req.tags,
        history=history,
        apply_relevance_filter=True,
    )

    sources_dicts = [s.model_dump() for s in retrieval.sources]
    yield _sse_event(
        "retrieval",
        {
            "sources": sources_dicts,
            "retrieval_ms": retrieval.latency_ms,
            "retrieval_mode": retrieval.mode,
            "rewritten_queries": retrieval.rewritten_queries,
        },
    )

    t_gen = time.perf_counter()
    full_answer: list[str] = []
    full_thinking: list[str] = []

    if not retrieval.sources:
        no_match = (
            "I couldn't find anything closely matching that question in your saved library. "
            "Try uploading a related document, adding a note, or switching to **Deep Search**."
        )
        full_answer.append(no_match)
        yield _sse_event("token", {"delta": no_match})
    else:
        messages = _build_rag_messages(req.message, retrieval.sources, history)
        try:
            async for kind, delta in llm_client.chat_stream(
                messages=messages,
                temperature=0.15,
                max_tokens=550,
                think=True,
            ):
                if kind == "thinking":
                    full_thinking.append(delta)
                    if req.enable_thinking:
                        yield _sse_event("thinking", {"delta": delta})
                else:
                    full_answer.append(delta)
                    yield _sse_event("token", {"delta": delta})
        except Exception as exc:
            err_text = f"\n\n[Generation error: {exc}]"
            full_answer.append(err_text)
            yield _sse_event("token", {"delta": err_text})

    if not "".join(full_answer).strip():
        fallback = "I found matching sections in your library, but the model returned an empty response. Please try asking again."
        full_answer.append(fallback)
        yield _sse_event("token", {"delta": fallback})

    generation_ms = round((time.perf_counter() - t_gen) * 1000, 2)
    answer_text = "".join(full_answer).strip() or "I could not generate a response."
    thinking_text = "".join(full_thinking).strip() or None

    assistant_msg = ChatMessage(
        session_id=session.id,
        role="assistant",
        content=answer_text,
        thinking=thinking_text,
        sources=sources_dicts,
        retrieval_mode=retrieval.mode,
        retrieval_ms=retrieval.latency_ms,
        generation_ms=generation_ms,
        rewritten_queries=retrieval.rewritten_queries,
    )
    db.add(assistant_msg)
    db.commit()
    db.refresh(assistant_msg)

    yield _sse_event(
        "done",
        {
            "message_id": assistant_msg.id,
            "session_id": session.id,
            "retrieval_ms": retrieval.latency_ms,
            "generation_ms": generation_ms,
        },
    )
