import type {
  AnalyticsData,
  AuthResponse,
  ChatSession,
  ChatSessionDetail,
  DocumentDetail,
  DocumentItem,
  EvalRun,
  HealthStatus,
  KnowledgeGraph,
  RetrievalMode,
  RetrievedSource,
  UserProfile,
} from './types';

const TOKEN_KEY = 'synapse_auth_token';

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

let unauthorizedHandler: (() => void) | null = null;
export function onUnauthorized(handler: () => void): void {
  unauthorizedHandler = handler;
}

function authHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  const token = getAuthToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: authHeaders(init?.headers),
  });
  if (resp.status === 401) {
    setAuthToken(null);
    unauthorizedHandler?.();
  }
  if (!resp.ok) {
    let message = `Request failed (${resp.status})`;
    try {
      const err = await resp.json();
      message = err.detail || err.message || message;
    } catch {
      // ignore parse failure
    }
    throw new Error(message);
  }
  return resp.json() as Promise<T>;
}

export const api = {
  getHealth: () => jsonFetch<HealthStatus>('/api/health'),

  register: (payload: { full_name: string; email: string; password: string }) =>
    jsonFetch<AuthResponse>('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    jsonFetch<AuthResponse>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  demoLogin: () => jsonFetch<AuthResponse>('/api/auth/demo', { method: 'POST' }),

  getMe: () => jsonFetch<UserProfile>('/api/auth/me'),

  listDocuments: (params?: { search?: string; collection?: string; tag?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.collection && params.collection !== 'All') qs.set('collection', params.collection);
    if (params?.tag) qs.set('tag', params.tag);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return jsonFetch<DocumentItem[]>(`/api/documents${suffix}`);
  },

  getCollections: () =>
    jsonFetch<{ collections: { name: string; count: number }[]; tags: { name: string; count: number }[] }>(
      '/api/documents/collections',
    ),

  getDocumentDetail: (id: number) => jsonFetch<DocumentDetail>(`/api/documents/${id}`),

  downloadDocument: async (doc: DocumentItem) => {
    const resp = await fetch(`/api/documents/${doc.id}/download`, { headers: authHeaders() });
    if (!resp.ok) throw new Error('Unable to download file.');
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.filename || `${doc.title}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  },

  uploadFiles: async (files: File[], collection: string, tags: string) => {
    const form = new FormData();
    for (const f of files) form.append('files', f);
    form.append('collection', collection || 'General');
    form.append('tags', tags);
    return jsonFetch<{ results: { status: string; document?: DocumentItem; filename?: string; error?: string }[] }>(
      '/api/documents/upload',
      { method: 'POST', body: form },
    );
  },

  createNote: (payload: { title: string; content: string; collection: string; tags: string[] }) =>
    jsonFetch<{ status: string; document: DocumentItem }>('/api/documents/note', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  ingestUrl: (payload: { url: string; title?: string; collection: string; tags: string[] }) =>
    jsonFetch<{ status: string; document: DocumentItem }>('/api/documents/url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateDocument: (id: number, payload: { title?: string; collection?: string; tags?: string[] }) =>
    jsonFetch<DocumentItem>(`/api/documents/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  seedSampleDocs: () =>
    jsonFetch<{ results: { status: string; document: DocumentItem }[] }>('/api/documents/seed', {
      method: 'POST',
    }),

  deleteDocument: (id: number) =>
    jsonFetch<{ deleted: boolean; id: number }>(`/api/documents/${id}`, { method: 'DELETE' }),

  listSessions: () => jsonFetch<ChatSession[]>('/api/chat/sessions'),
  getSession: (id: number) => jsonFetch<ChatSessionDetail>(`/api/chat/sessions/${id}`),
  renameSession: (id: number, title: string) =>
    jsonFetch<ChatSession>(`/api/chat/sessions/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    }),
  deleteSession: (id: number) =>
    jsonFetch<{ deleted: boolean; id: number }>(`/api/chat/sessions/${id}`, { method: 'DELETE' }),

  getGraph: (threshold: number) => jsonFetch<KnowledgeGraph>(`/api/graph?threshold=${threshold}`),
  getAnalytics: () => jsonFetch<AnalyticsData>('/api/analytics'),

  listEvalRuns: () => jsonFetch<EvalRun[]>('/api/eval/runs'),
  runEval: (payload: {
    name: string;
    retrieval_mode: RetrievalMode;
    top_k: number;
    num_questions: number;
  }) =>
    jsonFetch<EvalRun>('/api/eval/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteEvalRun: (id: number) =>
    jsonFetch<{ deleted: boolean; id: number }>(`/api/eval/runs/${id}`, { method: 'DELETE' }),
};

export interface StreamHandlers {
  onSession?: (data: { session_id: number; title: string }) => void;
  onRetrieval?: (data: {
    sources: RetrievedSource[];
    retrieval_ms: number;
    retrieval_mode: string;
    rewritten_queries: string[];
  }) => void;
  onThinking?: (delta: string) => void;
  onToken?: (delta: string) => void;
  onDone?: (data: {
    message_id: number;
    session_id: number;
    retrieval_ms: number;
    generation_ms: number;
  }) => void;
}

export async function streamRagChat(
  payload: {
    message: string;
    session_id?: number | null;
    retrieval_mode: RetrievalMode;
    top_k: number;
    semantic_weight: number;
    collection?: string | null;
    document_ids?: number[] | null;
    enable_thinking: boolean;
  },
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const resp = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal,
  });

  if (resp.status === 401) {
    setAuthToken(null);
    unauthorizedHandler?.();
    throw new Error('Session expired. Please sign in again.');
  }
  if (!resp.ok || !resp.body) {
    throw new Error(`Chat stream failed (${resp.status})`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      if (!block.trim()) continue;
      let eventName = 'message';
      let dataStr = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) {
          eventName = line.slice(7).trim();
        } else if (line.startsWith('data: ')) {
          dataStr += line.slice(6);
        }
      }
      if (!dataStr) continue;
      const parsed = JSON.parse(dataStr);
      if (eventName === 'session') handlers.onSession?.(parsed);
      else if (eventName === 'retrieval') handlers.onRetrieval?.(parsed);
      else if (eventName === 'thinking') handlers.onThinking?.(parsed.delta || '');
      else if (eventName === 'token') handlers.onToken?.(parsed.delta || '');
      else if (eventName === 'done') handlers.onDone?.(parsed);
    }
  }
}
