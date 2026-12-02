#!/usr/bin/env bash
set -euo pipefail

echo "Starting PostgreSQL + pgvector..."
docker compose up -d

echo "Waiting for PostgreSQL health..."
until docker exec second_brain_pgvector pg_isready -U "${POSTGRES_USER:-raguser}" -d "${POSTGRES_DB:-ragdb}" >/dev/null 2>&1; do
  sleep 1
done

if [ ! -d "frontend/dist" ]; then
  echo "Building frontend production bundle..."
  (cd frontend && npm run build)
fi

echo "Starting Synapse RAG Second Brain on http://localhost:8000 ..."
.venv/bin/uvicorn backend.main:app --host 0.0.0.0 --port 8000
