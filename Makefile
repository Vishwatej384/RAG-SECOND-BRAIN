.PHONY: db backend frontend build test up

db:
	docker compose up -d

backend:
	.venv/bin/uvicorn backend.main:app --reload --port 8000

frontend:
	cd frontend && npm run dev

build:
	cd frontend && npm run build

test:
	.venv/bin/pytest -v

up:
	./start.sh
