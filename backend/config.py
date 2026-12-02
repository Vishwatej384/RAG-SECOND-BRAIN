from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # PostgreSQL / pgvector (DATABASE_URL overrides individual fields for Render/Neon/Supabase)
    database_url_override: str = ""
    postgres_user: str = "raguser"
    postgres_password: str = "ragpassword"
    postgres_db: str = "ragdb"
    postgres_host: str = "localhost"
    postgres_port: int = 5432

    # Auth & Storage
    jwt_secret: str = "synapse-dev-secret-change-in-production-2026"
    jwt_expire_hours: int = 168
    upload_dir: str = "uploads"

    # LLM & Embeddings
    llm_provider: str = "ollama"
    ollama_base_url: str = "http://localhost:11434"
    chat_model: str = "qwen2.5:3b"
    embed_model: str = "nomic-embed-text"
    embed_dimensions: int = 768

    # Cloud OpenAI-compatible overrides (e.g. Google Gemini OpenAI endpoint, Groq, OpenAI)
    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"
    embed_api_key: str = ""
    embed_base_url: str = ""

    # RAG Tuning
    chunk_size: int = 900
    chunk_overlap: int = 160
    default_top_k: int = 4
    rrf_k: int = 60
    default_semantic_weight: float = 0.65
    min_vector_score: float = 0.53

    # CORS
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000"

    @property
    def database_url(self) -> str:
        import os

        raw = os.getenv("DATABASE_URL") or self.database_url_override
        if raw:
            if raw.startswith("postgres://"):
                return "postgresql+psycopg://" + raw[len("postgres://") :]
            if raw.startswith("postgresql://") and "+psycopg" not in raw:
                return "postgresql+psycopg://" + raw[len("postgresql://") :]
            return raw
        return (
            f"postgresql+psycopg://{self.postgres_user}:{self.postgres_password}"
            f"@{self.postgres_host}:{self.postgres_port}/{self.postgres_db}"
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
