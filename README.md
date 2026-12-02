# Synapse — Personal AI Knowledge Workspace (RAG Second Brain)

**Synapse** is a full-stack, multi-user **Retrieval-Augmented Generation (RAG) Second Brain** built with **FastAPI**, **PostgreSQL 17 + pgvector (HNSW + TSVECTOR)**, **Ollama (`qwen3:4b` + `nomic-embed-text`)**, and **React + TypeScript + Tailwind CSS**.

Each user gets an isolated workspace backed by JWT authentication, persistent file storage on disk + PostgreSQL, a clean Light/Dark UI, and focused citation-backed answers.

---

## Architecture

```mermaid
flowchart LR
    U[React + TypeScript UI<br/>Auth · Light/Dark · 3-Tab Workspace] -->|JWT + SSE / REST| API[FastAPI Backend]
    API -->|Multi-Format Parse & Contextual Chunking| ING[Ingestion Pipeline]
    ING -->|Raw File Storage| FS[(uploads/user_id/)]
    ING -->|nomic-embed-text 768d| OLL[Ollama Runtime]
    ING -->|Vectors + TSVECTOR + User Metadata| PG[(PostgreSQL 17 + pgvector HNSW)]

    API -->|Condense / HyDE / Relevance Filter| RET[Hybrid Retrieval Engine]
    RET -->|Cosine HNSW Search| PG
    RET -->|GIN Full-Text Search| PG
    RET -->|Reciprocal Rank Fusion + Noise Pruning| GEN[Focused Answer + Citations]
    GEN -->|qwen3:4b Streaming| OLL
```

---

## Key Features

- **Authentication & Persistent Multi-User Storage**: Sign up / sign in with PBKDF2-SHA256 salted password hashing and JWT sessions ([auth.py](backend/services/auth.py)), plus a 1-click **Demo Workspace** (`demo@synapse.ai`). Uploaded files are persisted on disk (`uploads/<user_id>/`) and indexed in PostgreSQL with per-user isolation.
- **Clean, Accessible UI + Dark / Light Mode**:
  - **Ask AI**: Plain-English search modes (**Smart Search**, **Deep Search**, **Exact Match**), optional folder filters, clickable `[1]` source passages, copy answer, and Markdown chat export.
  - **My Library**: Drag-and-drop uploads (`.pdf`, `.docx`, `.md`, `.txt`, `.json`, `.csv`, `.html`, code), quick notes, web article saver, file downloads, metadata editing, and 1-click sample notes.
  - **Insights & Testing**: Plain-English **Usage & Answer Quality Test** (automated Hit@K & grounded accuracy checks) and interactive **Topic Map** showing how documents connect.
- **Focused Hybrid Retrieval + Noise Pruning**: Combines `pgvector` HNSW cosine similarity and PostgreSQL `tsvector` full-text ranking via weighted Reciprocal Rank Fusion (RRF), pruning low-similarity noise (`min_vector_score = 0.53`) so answers stay strictly focused on the asked query.

---

## Quick Start

### 1. Prerequisites
- Docker & Docker Compose
- Python 3.11+ & Node.js 20+
- [Ollama](https://ollama.com) running locally with:
  ```bash
  ollama pull qwen3:4b
  ollama pull nomic-embed-text
  ```

### 2. Run Locally
```bash
chmod +x start.sh && ./start.sh
```
Open **http://localhost:8000** (or **http://localhost:5173** during `cd frontend && npm run dev`) and **http://localhost:8000/docs** for API docs.

---

## Running Tests
```bash
.venv/bin/pytest -v
```
