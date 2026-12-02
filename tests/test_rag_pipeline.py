from datetime import datetime, timezone
import io
from unittest.mock import AsyncMock, MagicMock, patch

from docx import Document as DocxDocument
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.database import get_db
from backend.deps import get_current_user
from backend.main import app
from backend.schemas import RetrievedSource
from backend.services.auth import create_access_token, hash_password, verify_password
from backend.services.chunker import chunk_pages, estimate_tokens
from backend.services.llm import ThinkStreamSplitter
from backend.services.parsers import ParsedPage, extract_html_text, parse_file_bytes
from backend.services.rag import _build_rag_messages
from backend.services.retrieval import fuse_rrf


def test_chunk_pages_preserves_headings_and_overlap():
    text = (
        "# Vector Databases\n\n"
        + ("HNSW indexes enable fast approximate nearest neighbor search. " * 18)
        + "\n\n## Hybrid Search\n\n"
        + ("Reciprocal Rank Fusion combines dense vectors and BM25 lexical scores. " * 14)
    )
    chunks = chunk_pages([ParsedPage(page_number=1, text=text)], chunk_size=450, chunk_overlap=80)
    assert len(chunks) >= 3
    assert chunks[0].page_number == 1
    assert chunks[0].section_heading == "Vector Databases"
    assert any(c.section_heading == "Hybrid Search" for c in chunks)
    assert all(c.token_count == estimate_tokens(c.content) for c in chunks)


def test_think_stream_splitter_handles_partial_tags():
    splitter = ThinkStreamSplitter()
    tokens = ["<thi", "nk>First reasoning ", "step</thi", "nk>Final ", "answer."]
    events: list[tuple[str, str]] = []
    for tok in tokens:
        events.extend(splitter.feed(tok))
    events.extend(splitter.flush())

    thinking = "".join(d for k, d in events if k == "thinking")
    answer = "".join(d for k, d in events if k == "token")
    assert thinking == "First reasoning step"
    assert answer == "Final answer."


def test_fuse_rrf_combines_ranks_and_prunes_irrelevant_noise():
    vec_rows = [
        {"chunk_id": 10, "document_id": 1, "document_title": "Doc A", "filename": "a.md", "collection": "Tech", "chunk_index": 0, "content": "alpha", "vector_score": 0.90},
        {"chunk_id": 20, "document_id": 2, "document_title": "Doc B", "filename": "b.md", "collection": "Tech", "chunk_index": 0, "content": "beta", "vector_score": 0.85},
        {"chunk_id": 99, "document_id": 9, "document_title": "Noise", "filename": "n.md", "collection": "Other", "chunk_index": 0, "content": "unrelated", "vector_score": 0.21},
    ]
    kw_rows = [
        {"chunk_id": 20, "document_id": 2, "document_title": "Doc B", "filename": "b.md", "collection": "Tech", "chunk_index": 0, "content": "beta", "keyword_score": 0.95},
        {"chunk_id": 30, "document_id": 3, "document_title": "Doc C", "filename": "c.md", "collection": "Tech", "chunk_index": 0, "content": "gamma", "keyword_score": 0.50},
    ]
    fused = fuse_rrf(
        [("vector", 0.65, vec_rows), ("keyword", 0.35, kw_rows)],
        top_k=4,
        min_vector_score=0.53,
    )
    chunk_ids = [s.chunk_id for s in fused]
    assert 99 not in chunk_ids
    assert fused[0].chunk_id == 20
    assert fused[0].vector_rank == 2
    assert fused[0].keyword_rank == 1


def test_parse_file_bytes_and_html_extraction():
    md = parse_file_bytes("system_notes.md", b"# Architecture\n\npgvector + FastAPI")
    assert md.title == "system notes"
    assert "pgvector" in md.full_text

    js = parse_file_bytes("config.json", b'{"model":"qwen3:4b","dims":768}')
    assert '"model": "qwen3:4b"' in js.full_text

    title, body = extract_html_text(
        "<html><head><title>RAG Paper</title></head><body><script>bad()</script><article><h1>Intro</h1><p>Dense retrieval works well.</p></article></body></html>"
    )
    assert title == "RAG Paper"
    assert "# Intro" in body and "Dense retrieval works well." in body
    assert "bad()" not in body

    docx_obj = DocxDocument()
    docx_obj.add_paragraph("Second Brain DOCX Test Paragraph")
    buf = io.BytesIO()
    docx_obj.save(buf)
    parsed_docx = parse_file_bytes("notes.docx", buf.getvalue())
    assert "Second Brain DOCX Test Paragraph" in parsed_docx.full_text


def test_password_hashing_and_jwt_tokens():
    hashed = hash_password("secret-pass-123")
    assert verify_password("secret-pass-123", hashed)
    assert not verify_password("wrong-pass", hashed)

    token = create_access_token(user_id=7, email="alex@example.com")
    assert isinstance(token, str) and len(token) > 20


def test_cloud_database_url_normalization(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgres://user:pass@ep-cool-host.neon.tech/neondb?sslmode=require")
    s = Settings()
    assert s.database_url.startswith("postgresql+psycopg://user:pass@ep-cool-host.neon.tech/neondb")


def test_build_rag_messages_includes_citations_and_history():
    sources = [
        RetrievedSource(
            citation_index=1,
            chunk_id=5,
            document_id=2,
            document_title="pgvector Guide",
            filename="pgvector.md",
            collection="Engineering",
            chunk_index=0,
            section_heading="HNSW",
            page_number=1,
            content="HNSW provides high recall.",
            score=0.91,
        )
    ]
    msgs = _build_rag_messages(
        query="Why use HNSW?",
        sources=sources,
        history=[{"role": "user", "content": "Hi"}, {"role": "assistant", "content": "Hello"}],
    )
    assert msgs[0]["role"] == "system"
    assert "[1] (Title: pgvector Guide" in msgs[0]["content"]
    assert msgs[-1] == {"role": "user", "content": "Why use HNSW?"}


def test_api_auth_protection_and_health():
    fake_db = MagicMock()
    fake_db.execute.return_value.scalar.return_value = 1
    fake_db.get.return_value = None

    app.dependency_overrides[get_db] = lambda: fake_db
    try:
        with patch(
            "backend.routers.health.llm_client.check_health",
            new=AsyncMock(
                return_value={
                    "provider": "ollama",
                    "reachable": True,
                    "chat_model": "qwen3:4b",
                    "embed_model": "nomic-embed-text",
                    "available_models": ["qwen3:4b"],
                }
            ),
        ):
            client = TestClient(app, raise_server_exceptions=False)
            assert client.get("/api/health").json()["status"] == "healthy"
            # Protected route must reject unauthenticated callers
            assert client.get("/api/documents").status_code == 401
            assert client.get("/api/chat/sessions").status_code == 401
    finally:
        app.dependency_overrides.clear()


def test_api_list_documents_scoped_to_user():
    now = datetime.now(timezone.utc)
    fake_user = MagicMock()
    fake_user.id = 1
    fake_user.email = "user@example.com"
    fake_user.full_name = "Test User"

    mock_doc = MagicMock()
    mock_doc.id = 1
    mock_doc.user_id = 1
    mock_doc.title = "Test Note"
    mock_doc.filename = "test.md"
    mock_doc.file_path = None
    mock_doc.source_type = "note"
    mock_doc.content_type = "text/markdown"
    mock_doc.file_size = 120
    mock_doc.source_url = None
    mock_doc.collection = "Notes"
    mock_doc.tags = ["rag"]
    mock_doc.summary = "Summary"
    mock_doc.suggested_questions = ["What is RAG?"]
    mock_doc.status = "ready"
    mock_doc.error_message = None
    mock_doc.chunk_count = 1
    mock_doc.token_count = 30
    mock_doc.created_at = now
    mock_doc.updated_at = now

    fake_db = MagicMock()
    fake_db.scalars.return_value.all.return_value = [mock_doc]
    fake_db.get.return_value = None

    app.dependency_overrides[get_db] = lambda: fake_db
    app.dependency_overrides[get_current_user] = lambda: fake_user
    try:
        client = TestClient(app)
        resp = client.get("/api/documents")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) == 1
        assert data[0]["title"] == "Test Note"
        assert client.get("/api/documents/99999").status_code == 404
    finally:
        app.dependency_overrides.clear()
