import { useEffect, useRef, useState } from 'react';
import {
  Brain,
  Check,
  Copy,
  Download,
  FileText,
  Filter,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { streamRagChat } from '../api';
import type { ChatMessage, DocumentItem, RetrievalMode, RetrievedSource } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ChatViewProps {
  sessionId: number | null;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onSessionCreated: (id: number, title: string) => void;
  documents: DocumentItem[];
  collections: string[];
  scopedDocIds: number[] | null;
  onClearScopedDocs: () => void;
  pendingPrompt: string | null;
  onConsumePendingPrompt: () => void;
  onGoToLibrary: () => void;
}

const SEARCH_MODES: { key: RetrievalMode; label: string; hint: string }[] = [
  { key: 'hybrid', label: 'Smart Search', hint: 'Matches both meaning and exact keywords (recommended)' },
  { key: 'hyde', label: 'Deep Search', hint: 'Expands your question to uncover indirect answers' },
  { key: 'keyword', label: 'Exact Match', hint: 'Finds exact terms, error codes, or names' },
];

export function ChatView({
  sessionId,
  messages,
  setMessages,
  onSessionCreated,
  documents,
  collections,
  scopedDocIds,
  onClearScopedDocs,
  pendingPrompt,
  onConsumePendingPrompt,
  onGoToLibrary,
}: ChatViewProps) {
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [mode, setMode] = useState<RetrievalMode>('hybrid');
  const [topK, setTopK] = useState(4);
  const [selectedCollection, setSelectedCollection] = useState<string>('All');
  const [showFilters, setShowFilters] = useState(false);

  const [inspectedSources, setInspectedSources] = useState<RetrievedSource[]>([]);
  const [activeCitation, setActiveCitation] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    if (pendingPrompt && !isStreaming) {
      const q = pendingPrompt;
      onConsumePendingPrompt();
      void handleSend(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrompt]);

  const handleSelectCitation = (sources: RetrievedSource[], citIdx: number) => {
    setInspectedSources(sources);
    setActiveCitation(citIdx);
    setDrawerOpen(true);
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
  };

  const handleCopyAnswer = async (text: string, idx: number) => {
    await navigator.clipboard.writeText(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx((curr) => (curr === idx ? null : curr)), 1800);
  };

  const handleExportMarkdown = () => {
    if (messages.length === 0) return;
    const md = messages
      .map((m) => {
        const header = m.role === 'user' ? '## You' : '## Synapse';
        const refs =
          m.role === 'assistant' && m.sources.length > 0
            ? `\n\n**Sources:**\n${m.sources
                .map((s) => `- [${s.citation_index}] ${s.document_title}`)
                .join('\n')}`
            : '';
        return `${header}\n\n${m.content}${refs}`;
      })
      .join('\n\n---\n\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `synapse-chat-${sessionId ?? 'session'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSend = async (overrideText?: string) => {
    const query = (overrideText ?? input).trim();
    if (!query || isStreaming) return;

    if (!overrideText) setInput('');
    setIsStreaming(true);

    const userMsg: ChatMessage = { role: 'user', content: query, sources: [] };
    const assistantPlaceholder: ChatMessage = {
      role: 'assistant',
      content: '',
      sources: [],
      retrieval_mode: mode,
      streaming: true,
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamRagChat(
        {
          message: query,
          session_id: sessionId,
          retrieval_mode: mode,
          top_k: topK,
          semantic_weight: 0.65,
          collection: selectedCollection === 'All' ? null : selectedCollection,
          document_ids: scopedDocIds,
          enable_thinking: false,
        },
        {
          onSession: (s) => {
            if (!sessionId) onSessionCreated(s.session_id, s.title);
          },
          onRetrieval: (r) => {
            setInspectedSources(r.sources);
            setMessages((prev) => {
              const next = [...prev];
              const last = { ...next[next.length - 1] };
              last.sources = r.sources;
              last.retrieval_ms = r.retrieval_ms;
              last.retrieval_mode = r.retrieval_mode;
              next[next.length - 1] = last;
              return next;
            });
          },
          onToken: (delta) => {
            setMessages((prev) => {
              const next = [...prev];
              const last = { ...next[next.length - 1] };
              last.content += delta;
              next[next.length - 1] = last;
              return next;
            });
          },
          onDone: (d) => {
            setMessages((prev) => {
              const next = [...prev];
              const last = { ...next[next.length - 1] };
              last.id = d.message_id;
              last.retrieval_ms = d.retrieval_ms;
              last.generation_ms = d.generation_ms;
              last.streaming = false;
              next[next.length - 1] = last;
              return next;
            });
          },
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setMessages((prev) => {
          const next = [...prev];
          const last = { ...next[next.length - 1] };
          last.content = `Error: ${(err as Error).message}`;
          last.streaming = false;
          next[next.length - 1] = last;
          return next;
        });
      }
    } finally {
      setMessages((prev) => {
        if (prev.length === 0) return prev;
        const next = [...prev];
        const last = { ...next[next.length - 1], streaming: false };
        next[next.length - 1] = last;
        return next;
      });
      setIsStreaming(false);
      abortRef.current = null;
    }
  };

  const suggestedFromDocs = documents.flatMap((d) => d.suggested_questions || []).slice(0, 4);
  const scopedDocs = scopedDocIds ? documents.filter((d) => scopedDocIds.includes(d.id)) : [];
  const activeModeInfo = SEARCH_MODES.find((m) => m.key === mode) || SEARCH_MODES[0];

  return (
    <div className="flex h-full overflow-hidden">
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Clean Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white/80 px-5 py-3 backdrop-blur dark:border-white/10 dark:bg-[#0d1017]/90">
          <div className="flex flex-wrap items-center gap-2">
            {SEARCH_MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setMode(m.key)}
                title={m.hint}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  mode === m.key
                    ? 'bg-indigo-600 text-white shadow-sm dark:bg-indigo-500/25 dark:text-indigo-200 dark:ring-1 dark:ring-indigo-400/40'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-200'
                }`}
              >
                {m.label}
              </button>
            ))}
            <span className="hidden text-xs text-slate-400 md:inline">· {activeModeInfo.hint}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition cursor-pointer ${
                showFilters
                  ? 'border-indigo-500/40 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filters
            </button>

            {inspectedSources.length > 0 && (
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25 cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5" />
                Sources ({inspectedSources.length})
              </button>
            )}

            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleExportMarkdown}
                title="Download conversation as Markdown"
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Export
              </button>
            )}
          </div>
        </div>

        {/* Optional Filters */}
        {showFilters && (
          <div className="flex flex-wrap items-center gap-6 border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-xs text-slate-600 dark:border-white/10 dark:bg-[#0b0e14] dark:text-slate-300">
            <label className="flex items-center gap-2">
              <Filter className="h-3.5 w-3.5 text-slate-400" />
              <span>Folder:</span>
              <select
                value={selectedCollection}
                onChange={(e) => setSelectedCollection(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs outline-none dark:border-white/10 dark:bg-[#141925]"
              >
                <option value="All">All Folders</option>
                {collections.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-2">
              <span>Max Sources Checked:</span>
              <input
                type="range"
                min={2}
                max={8}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
                className="accent-indigo-600"
              />
              <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-300">{topK}</span>
            </label>
          </div>
        )}

        {/* Scoped Document Banner */}
        {scopedDocs.length > 0 && (
          <div className="flex items-center justify-between border-b border-indigo-200 bg-indigo-50 px-5 py-2 text-xs text-indigo-800 dark:border-cyan-500/20 dark:bg-cyan-500/10 dark:text-cyan-200">
            <span>
              Asking only within: <strong>{scopedDocs.map((d) => d.title).join(', ')}</strong>
            </span>
            <button
              type="button"
              onClick={onClearScopedDocs}
              className="flex items-center gap-1 rounded px-2 py-0.5 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" /> Search everything
            </button>
          </div>
        )}

        {/* Messages Area */}
        <div className="flex-1 overflow-y-auto px-5 py-6">
          {messages.length === 0 ? (
            <div className="mx-auto flex max-w-2xl flex-col items-center justify-center py-14 text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300 dark:ring-indigo-400/30">
                <Brain className="h-6 w-6" />
              </div>
              <h2 className="text-2xl font-semibold tracking-tight">What would you like to know?</h2>
              <p className="mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
                Ask any specific question—Synapse searches your saved documents and gives a focused answer with clickable sources.
              </p>

              {documents.length === 0 ? (
                <button
                  type="button"
                  onClick={onGoToLibrary}
                  className="mt-6 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 cursor-pointer"
                >
                  Add Documents in My Library
                </button>
              ) : (
                <div className="mt-8 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
                  {(suggestedFromDocs.length > 0
                    ? suggestedFromDocs
                    : ['What are the main takeaways from my notes?', 'Compare the approaches mentioned in my documents.']
                  ).map((q, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => void handleSend(q)}
                      className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 text-left text-xs text-slate-700 shadow-sm transition hover:border-indigo-300 hover:bg-indigo-50/40 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-300 dark:shadow-none dark:hover:border-indigo-400/40 dark:hover:bg-indigo-500/10 cursor-pointer"
                    >
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
                      <span>{q}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-5">
              {messages.map((msg, idx) => (
                <div key={idx} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  {msg.role === 'user' ? (
                    <div className="max-w-[80%] rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-3 text-sm text-white shadow-sm">
                      {msg.content}
                    </div>
                  ) : (
                    <div className="w-full space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-[#101520] dark:shadow-none">
                      {msg.content ? (
                        <MarkdownRenderer
                          content={msg.content}
                          onSelectCitation={(cit) => handleSelectCitation(msg.sources, cit)}
                        />
                      ) : (
                        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-500" />
                          {msg.sources.length > 0
                            ? `Found ${msg.sources.length} relevant passages — writing answer...`
                            : 'Searching your library...'}
                        </div>
                      )}

                      {(msg.sources.length > 0 || (!msg.streaming && msg.content)) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-white/10">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {msg.sources.map((src) => (
                              <button
                                key={src.chunk_id}
                                type="button"
                                onClick={() => handleSelectCitation(msg.sources, src.citation_index)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:border-indigo-400/40 dark:hover:bg-indigo-500/15 cursor-pointer"
                              >
                                <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                                  [{src.citation_index}]
                                </span>
                                <span className="max-w-[160px] truncate">{src.document_title}</span>
                              </button>
                            ))}
                          </div>

                          {!msg.streaming && msg.content && (
                            <button
                              type="button"
                              onClick={() => void handleCopyAnswer(msg.content, idx)}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
                            >
                              {copiedIdx === idx ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-500" /> Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" /> Copy
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Clean Composer */}
        <div className="border-t border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#0c0f16]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-2 focus-within:border-indigo-500 dark:border-white/10 dark:bg-[#131823]"
          >
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Ask a specific question about your notes or documents..."
              className="max-h-40 flex-1 resize-none bg-transparent px-3 py-2 text-sm text-slate-900 placeholder-slate-400 outline-none dark:text-slate-100 dark:placeholder-slate-500"
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={handleStop}
                className="flex h-9 items-center gap-1.5 rounded-xl bg-rose-500/15 px-3 text-xs font-medium text-rose-600 ring-1 ring-rose-500/30 hover:bg-rose-500/25 dark:text-rose-300 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5 fill-current" /> Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="flex h-9 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" /> Ask
              </button>
            )}
          </form>
        </div>
      </div>

      {/* Right-Hand Source Passage Panel */}
      {drawerOpen && inspectedSources.length > 0 && (
        <aside className="flex w-96 shrink-0 flex-col border-l border-slate-200 bg-white dark:border-white/10 dark:bg-[#0b0e15]">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-white/10">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Matched Sources
              </h3>
              <p className="text-[11px] text-slate-500">Exact passages used to answer your question</p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {inspectedSources.map((src) => {
              const isActive = activeCitation === src.citation_index;
              return (
                <div
                  key={src.chunk_id}
                  onClick={() => setActiveCitation(src.citation_index)}
                  className={`rounded-xl border p-3.5 transition cursor-pointer ${
                    isActive
                      ? 'border-indigo-400 bg-indigo-50/70 ring-1 ring-indigo-300 dark:border-indigo-400/60 dark:bg-indigo-500/10 dark:ring-indigo-400/30'
                      : 'border-slate-200 bg-slate-50 hover:border-slate-300 dark:border-white/10 dark:bg-white/[0.02] dark:hover:border-white/20'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-indigo-100 font-mono text-[11px] font-bold text-indigo-700 dark:bg-indigo-500/25 dark:text-indigo-300">
                        {src.citation_index}
                      </span>
                      <span className="text-xs font-semibold">{src.document_title}</span>
                    </div>
                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-700 dark:bg-cyan-500/15 dark:text-cyan-300">
                      {Math.round(src.score * 100)}% match
                    </span>
                  </div>

                  {src.section_heading && (
                    <div className="mt-2 text-[11px] font-medium text-indigo-600 dark:text-indigo-300">
                      Section: {src.section_heading}
                    </div>
                  )}

                  <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                    {src.content}
                  </p>
                </div>
              );
            })}
          </div>
        </aside>
      )}
    </div>
  );
}
