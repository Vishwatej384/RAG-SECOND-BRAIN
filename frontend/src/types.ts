export type RetrievalMode = 'hybrid' | 'hyde' | 'vector' | 'keyword';

export interface UserProfile {
  id: number;
  email: string;
  full_name: string;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: UserProfile;
}

export interface HealthStatus {
  status: 'healthy' | 'degraded';
  database: {
    connected: boolean;
    pgvector: boolean;
    error?: string | null;
  };
  llm: {
    provider: string;
    reachable: boolean;
    chat_model: string;
    embed_model: string;
    available_models: string[];
    error?: string;
  };
}

export interface DocumentItem {
  id: number;
  title: string;
  filename: string;
  has_file: boolean;
  source_type: 'file' | 'note' | 'url';
  content_type: string;
  file_size: number;
  source_url?: string | null;
  collection: string;
  tags: string[];
  summary?: string | null;
  suggested_questions: string[];
  status: string;
  error_message?: string | null;
  chunk_count: number;
  token_count: number;
  created_at: string;
  updated_at: string;
}

export interface DocumentChunkItem {
  id: number;
  document_id: number;
  chunk_index: number;
  content: string;
  section_heading?: string | null;
  page_number?: number | null;
  token_count: number;
  metadata: Record<string, unknown>;
}

export interface DocumentDetail extends DocumentItem {
  chunks: DocumentChunkItem[];
}

export interface RetrievedSource {
  citation_index: number;
  chunk_id: number;
  document_id: number;
  document_title: string;
  filename: string;
  collection: string;
  chunk_index: number;
  section_heading?: string | null;
  page_number?: number | null;
  content: string;
  score: number;
  vector_score?: number | null;
  keyword_score?: number | null;
  vector_rank?: number | null;
  keyword_rank?: number | null;
}

export interface ChatMessage {
  id?: number;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string | null;
  sources: RetrievedSource[];
  retrieval_mode?: string | null;
  retrieval_ms?: number | null;
  generation_ms?: number | null;
  rewritten_queries?: string[];
  created_at?: string;
  streaming?: boolean;
}

export interface ChatSession {
  id: number;
  title: string;
  retrieval_mode: RetrievalMode;
  created_at: string;
  updated_at: string;
}

export interface ChatSessionDetail extends ChatSession {
  messages: ChatMessage[];
}

export interface GraphNode {
  id: number;
  title: string;
  collection: string;
  source_type: string;
  tags: string[];
  chunk_count: number;
  summary?: string | null;
}

export interface GraphEdge {
  source: number;
  target: number;
  weight: number;
  reason: string;
}

export interface KnowledgeGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface AnalyticsData {
  totals: {
    documents: number;
    chunks: number;
    tokens: number;
    sessions: number;
    queries: number;
  };
  performance: {
    avg_retrieval_ms: number;
    avg_generation_ms: number;
  };
  retrieval_modes: { mode: string; count: number }[];
  collections: { name: string; count: number }[];
  source_types: { type: string; count: number }[];
  top_tags: { tag: string; count: number }[];
  latest_eval: {
    id: number;
    name: string;
    hit_rate_at_k: number;
    mrr: number;
    avg_faithfulness: number;
    avg_relevance: number;
  } | null;
}

export interface EvalCaseResult {
  question: string;
  reference_answer: string;
  generated_answer: string;
  target_document: string;
  target_chunk_id: number;
  hit: boolean;
  rank: number | null;
  latency_ms: number;
  faithfulness: number;
  relevance: number;
}

export interface EvalRun {
  id: number;
  name: string;
  retrieval_mode: string;
  top_k: number;
  total_cases: number;
  hit_rate_at_k: number;
  mrr: number;
  avg_faithfulness: number;
  avg_relevance: number;
  avg_latency_ms: number;
  results: EvalCaseResult[];
  created_at: string;
}
