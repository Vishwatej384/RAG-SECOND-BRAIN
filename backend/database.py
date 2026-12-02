from collections.abc import Generator
from pathlib import Path

from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import Session, sessionmaker

from backend.config import get_settings
from backend.models import Base, User
from backend.services.auth import DEMO_EMAIL, DEMO_NAME, DEMO_PASSWORD, hash_password

settings = get_settings()

engine = create_engine(settings.database_url, pool_pre_ping=True)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def init_db() -> None:
    Path(settings.upload_dir).mkdir(parents=True, exist_ok=True)
    with engine.begin() as conn:
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        demo_user = db.scalar(select(User).where(User.email == DEMO_EMAIL))
        if not demo_user:
            demo_user = User(
                email=DEMO_EMAIL,
                full_name=DEMO_NAME,
                hashed_password=hash_password(DEMO_PASSWORD),
            )
            db.add(demo_user)
            db.commit()
            db.refresh(demo_user)
        demo_id = demo_user.id

    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE documents ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE"))
        conn.execute(text("ALTER TABLE documents ADD COLUMN IF NOT EXISTS file_path VARCHAR(1024)"))
        conn.execute(text("ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE"))
        conn.execute(text("ALTER TABLE eval_runs ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE"))

        conn.execute(text("UPDATE documents SET user_id = :uid WHERE user_id IS NULL"), {"uid": demo_id})
        conn.execute(text("UPDATE chat_sessions SET user_id = :uid WHERE user_id IS NULL"), {"uid": demo_id})
        conn.execute(text("UPDATE eval_runs SET user_id = :uid WHERE user_id IS NULL"), {"uid": demo_id})

        conn.execute(text("DROP INDEX IF EXISTS ix_documents_file_hash"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_documents_file_hash ON documents (file_hash)"))
        conn.execute(
            text(
                """
                DO $$
                BEGIN
                    IF NOT EXISTS (
                        SELECT 1 FROM pg_constraint WHERE conname = 'uq_documents_user_hash'
                    ) THEN
                        ALTER TABLE documents ADD CONSTRAINT uq_documents_user_hash UNIQUE (user_id, file_hash);
                    END IF;
                END$$;
                """
            )
        )


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
