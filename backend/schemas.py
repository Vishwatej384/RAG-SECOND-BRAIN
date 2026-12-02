from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, EmailStr, Field


class UserCreate(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=128)


class UserLogin(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=128)


class UserOut(BaseModel):
    id: int
    email: str
    full_name: str
    created_at: datetime

    model_config = {"from_attributes": True}


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class DocumentOut(BaseModel):
    id: int
    title: str
    filename: str
    has_file: bool = False
    source_type: str
    content_type: str
    file_size: int
    source_url: str | None = None
    collection: str
    tags: list[str] = Field(default_factory=list)
    summary: str | None = None
    suggested_questions: list[str] = Field(default_factory=list)
    status: str
    error_message: str | None = None
    chunk_count: int
    token_count: int
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ChunkOut(BaseModel):
    id: int
    document_id: int
    chunk_index: int
    content: str
    section_heading: str | None = None
    page_number: int | None = None
    token_count: int
    metadata: dict[str, Any] = Field(default_factory=dict, validation_alias="metadata_")

    model_config = {"from_attributes": True, "populate_by_name": True}


class DocumentDetailOut(DocumentOut):
    chunks: list[ChunkOut] = Field(default_factory=list)


class NoteCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    content: str = Field(..., min_length=1)
    collection: str = Field(default="Notes", max_length=128)
    tags: list[str] = Field(default_factory=list)


class UrlIngestRequest(BaseModel):
    url: str = Field(..., min_length=8, max_length=1024)
    title: str | None = Field(default=None, max_length=255)
    collection: str = Field(default="Web Clippings", max_length=128)
    tags: list[str] = Field(default_factory=list)


class DocumentUpdateRequest(BaseModel):
    title: str | None = Field(default=None, max_length=255)
    collection: str | None = Field(default=None, max_length=128)
    tags: list[str] | None = None


class RetrievedSource(BaseModel):
    citation_index: int
    chunk_id: int
    document_id: int
    document_title: str
    filename: str
    collection: str
    chunk_index: int
    section_heading: str | None = None
    page_number: int | None = None
    content: str
    score: float
    vector_score: float | None = None
    keyword_score: float | None = None
    vector_rank: int | None = None
    keyword_rank: int | None = None


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1)
    session_id: int | None = None
    retrieval_mode: Literal["hybrid", "vector", "keyword", "hyde"] = "hybrid"
    top_k: int = Field(default=4, ge=1, le=12)
    semantic_weight: float = Field(default=0.65, ge=0.0, le=1.0)
    collection: str | None = None
    document_ids: list[int] | None = None
    tags: list[str] | None = None
    enable_thinking: bool = False


class ChatMessageOut(BaseModel):
    id: int
    session_id: int
    role: str
    content: str
    thinking: str | None = None
    sources: list[dict[str, Any]] = Field(default_factory=list)
    retrieval_mode: str | None = None
    retrieval_ms: float | None = None
    generation_ms: float | None = None
    rewritten_queries: list[str] = Field(default_factory=list)
    created_at: datetime

    model_config = {"from_attributes": True}


class ChatSessionOut(BaseModel):
    id: int
    title: str
    retrieval_mode: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ChatSessionDetailOut(ChatSessionOut):
    messages: list[ChatMessageOut] = Field(default_factory=list)


class ChatSessionRename(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)


class GraphNode(BaseModel):
    id: int
    title: str
    collection: str
    source_type: str
    tags: list[str]
    chunk_count: int
    summary: str | None = None


class GraphEdge(BaseModel):
    source: int
    target: int
    weight: float
    reason: str


class KnowledgeGraphOut(BaseModel):
    nodes: list[GraphNode]
    edges: list[GraphEdge]


class EvalRunRequest(BaseModel):
    name: str = Field(default="Quality Benchmark", max_length=255)
    retrieval_mode: Literal["hybrid", "vector", "keyword", "hyde"] = "hybrid"
    top_k: int = Field(default=4, ge=1, le=10)
    num_questions: int = Field(default=3, ge=1, le=10)
    document_ids: list[int] | None = None


class EvalRunOut(BaseModel):
    id: int
    name: str
    retrieval_mode: str
    top_k: int
    total_cases: int
    hit_rate_at_k: float
    mrr: float
    avg_faithfulness: float
    avg_relevance: float
    avg_latency_ms: float
    results: list[dict[str, Any]] = Field(default_factory=list)
    created_at: datetime

    model_config = {"from_attributes": True}
