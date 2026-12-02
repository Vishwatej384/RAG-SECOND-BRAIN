import { useEffect, useMemo, useRef, useState } from 'react';
import { Award, CheckCircle2, Info, MessageSquare, Network, Play, Trash2, XCircle } from 'lucide-react';
import { api } from '../api';
import type { AnalyticsData, DocumentItem, EvalRun, GraphNode, KnowledgeGraph, RetrievalMode } from '../types';

interface InsightsViewProps {
  documents: DocumentItem[];
  onChatWithDoc: (doc: DocumentItem) => void;
}

interface PositionedNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

const COLORS = ['#6366f1', '#06b6d4', '#f59e0b', '#10b981', '#ec4899', '#8b5cf6'];

export function InsightsView({ documents, onChatWithDoc }: InsightsViewProps) {
  const [subTab, setSubTab] = useState<'quality' | 'map'>('quality');

  // Quality Test & Stats
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [runs, setRuns] = useState<EvalRun[]>([]);
  const [selectedRun, setSelectedRun] = useState<EvalRun | null>(null);
  const [evalName, setEvalName] = useState('Accuracy Check');
  const [evalMode, setEvalMode] = useState<RetrievalMode>('hybrid');
  const [numQuestions, setNumQuestions] = useState(3);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Document Map
  const [graph, setGraph] = useState<KnowledgeGraph>({ nodes: [], edges: [] });
  const [threshold, setThreshold] = useState(0.55);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [positions, setPositions] = useState<PositionedNode[]>([]);
  const dragId = useRef<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const loadAll = async () => {
    const [a, r, g] = await Promise.all([api.getAnalytics(), api.listEvalRuns(), api.getGraph(threshold)]);
    setAnalytics(a);
    setRuns(r);
    setGraph(g);
    if (!selectedRun && r.length > 0) setSelectedRun(r[0]);
  };

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threshold]);

  useEffect(() => {
    if (graph.nodes.length === 0) {
      setPositions([]);
      return;
    }
    const width = 760;
    const height = 420;
    const cx = width / 2;
    const cy = height / 2;

    const nodes: PositionedNode[] = graph.nodes.map((n, i) => {
      const angle = (2 * Math.PI * i) / Math.max(1, graph.nodes.length);
      const radius = Math.min(width, height) * 0.32;
      return { ...n, x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius, vx: 0, vy: 0 };
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));

    for (let iter = 0; iter < 110; iter++) {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const dx = nodes[j].x - nodes[i].x;
          const dy = nodes[j].y - nodes[i].y;
          const distSq = Math.max(120, dx * dx + dy * dy);
          const force = 2400 / distSq;
          const dist = Math.sqrt(distSq);
          nodes[i].vx -= (force * dx) / dist;
          nodes[i].vy -= (force * dy) / dist;
          nodes[j].vx += (force * dx) / dist;
          nodes[j].vy += (force * dy) / dist;
        }
      }
      for (const edge of graph.edges) {
        const a = byId.get(edge.source);
        const b = byId.get(edge.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const force = (dist - 140) * 0.025 * edge.weight;
        a.vx += (force * dx) / dist;
        a.vy += (force * dy) / dist;
        b.vx -= (force * dx) / dist;
        b.vy -= (force * dy) / dist;
      }
      for (const n of nodes) {
        n.vx = (n.vx + (cx - n.x) * 0.01) * 0.85;
        n.vy = (n.vy + (cy - n.y) * 0.01) * 0.85;
        n.x = Math.max(60, Math.min(width - 60, n.x + n.vx));
        n.y = Math.max(55, Math.min(height - 55, n.y + n.vy));
      }
    }
    setPositions(nodes);
    if (!selectedNode && nodes.length > 0) setSelectedNode(nodes[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph]);

  const colorMap = useMemo(() => {
    const map = new Map<string, string>();
    let i = 0;
    for (const n of graph.nodes) {
      if (!map.has(n.collection)) {
        map.set(n.collection, COLORS[i % COLORS.length]);
        i++;
      }
    }
    return map;
  }, [graph.nodes]);

  const posMap = useMemo(() => new Map(positions.map((p) => [p.id, p])), [positions]);

  const handleRunEval = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    try {
      const created = await api.runEval({
        name: evalName.trim() || 'Accuracy Check',
        retrieval_mode: evalMode,
        top_k: 4,
        num_questions: numQuestions,
      });
      await loadAll();
      setSelectedRun(created);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold">Insights & Quality Check</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              See your workspace usage, verify how accurately the AI answers from your files, and explore topic links.
            </p>
          </div>

          <div className="flex rounded-xl border border-slate-200 bg-white p-1 dark:border-white/10 dark:bg-[#0f131d]">
            <button
              type="button"
              onClick={() => setSubTab('quality')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                subTab === 'quality'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <Award className="h-3.5 w-3.5" /> Usage & Quality Test
            </button>
            <button
              type="button"
              onClick={() => setSubTab('map')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                subTab === 'map'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <Network className="h-3.5 w-3.5" /> Topic Map
            </button>
          </div>
        </div>

        {/* Summary Stats */}
        {analytics && (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              { label: 'Saved Documents', value: analytics.totals.documents },
              { label: 'Indexed Passages', value: analytics.totals.chunks },
              { label: 'Questions Asked', value: analytics.totals.queries },
              {
                label: 'Latest Accuracy Score',
                value: analytics.latest_eval ? `${Math.round(analytics.latest_eval.hit_rate_at_k * 100)}%` : 'Not tested',
              },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-[#0f131d] dark:shadow-none"
              >
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{kpi.label}</div>
                <div className="mt-1 font-mono text-xl font-semibold">{kpi.value}</div>
              </div>
            ))}
          </div>
        )}

        {subTab === 'quality' ? (
          <div className="space-y-6">
            {/* Plain-English Context Box */}
            <div className="flex items-start gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs text-indigo-950 dark:border-indigo-400/25 dark:bg-indigo-500/10 dark:text-indigo-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300" />
              <div>
                <p className="font-semibold">What is the Answer Quality Test?</p>
                <p className="mt-1 leading-relaxed opacity-90">
                  It picks random passages from your library, writes test questions from them, asks the AI to answer using
                  your search engine, and checks: <strong>(1) Source Found %</strong> — did search find the right document? and{' '}
                  <strong>(2) Grounded Accuracy %</strong> — did the AI answer accurately without inventing facts?
                </p>
              </div>
            </div>

            <form
              onSubmit={(e) => void handleRunEval(e)}
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#0e121b] dark:shadow-none"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <input
                  type="text"
                  value={evalName}
                  onChange={(e) => setEvalName(e.target.value)}
                  placeholder="Test name"
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none dark:border-white/10 dark:bg-[#0a0d14]"
                />
                <select
                  value={evalMode}
                  onChange={(e) => setEvalMode(e.target.value as RetrievalMode)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none dark:border-white/10 dark:bg-[#0a0d14]"
                >
                  <option value="hybrid">Smart Search (Hybrid)</option>
                  <option value="hyde">Deep Search</option>
                  <option value="keyword">Exact Match</option>
                </select>
                <select
                  value={numQuestions}
                  onChange={(e) => setNumQuestions(Number(e.target.value))}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none dark:border-white/10 dark:bg-[#0a0d14]"
                >
                  {[2, 3, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} Test Questions
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={running}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  {running ? 'Running Test...' : 'Run Quality Test'}
                </button>
              </div>
              {error && <div className="text-xs text-rose-500">{error}</div>}
            </form>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
              <div className="lg:col-span-2 space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Past Test Runs</h2>
                {runs.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500 dark:border-white/10 dark:bg-[#0d1018]">
                    No tests run yet. Click <strong>Run Quality Test</strong> above to verify your library.
                  </div>
                ) : (
                  runs.map((r) => (
                    <div
                      key={r.id}
                      onClick={() => setSelectedRun(r)}
                      className={`rounded-xl border p-3.5 transition cursor-pointer ${
                        selectedRun?.id === r.id
                          ? 'border-indigo-400 bg-indigo-50/70 dark:border-indigo-400/50 dark:bg-indigo-500/10'
                          : 'border-slate-200 bg-white hover:border-slate-300 dark:border-white/10 dark:bg-[#0f131d] dark:hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold">{r.name}</span>
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            await api.deleteEvalRun(r.id);
                            if (selectedRun?.id === r.id) setSelectedRun(null);
                            await loadAll();
                          }}
                          className="text-slate-400 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {r.total_cases} questions · {r.avg_latency_ms}ms search speed
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-1.5 text-center font-mono text-[10px]">
                        <div className="rounded bg-slate-100 py-1 dark:bg-white/5">
                          <div className="text-slate-500 dark:text-slate-400">Source Found</div>
                          <div className="font-semibold text-emerald-600 dark:text-emerald-300">
                            {Math.round(r.hit_rate_at_k * 100)}%
                          </div>
                        </div>
                        <div className="rounded bg-slate-100 py-1 dark:bg-white/5">
                          <div className="text-slate-500 dark:text-slate-400">Grounded</div>
                          <div className="font-semibold text-indigo-600 dark:text-indigo-300">
                            {Math.round(r.avg_faithfulness * 100)}%
                          </div>
                        </div>
                        <div className="rounded bg-slate-100 py-1 dark:bg-white/5">
                          <div className="text-slate-500 dark:text-slate-400">Relevance</div>
                          <div className="font-semibold text-amber-600 dark:text-amber-300">
                            {Math.round(r.avg_relevance * 100)}%
                          </div>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="lg:col-span-3 space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Test Breakdown</h2>
                {selectedRun ? (
                  selectedRun.results.map((c, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-xs dark:border-white/10 dark:bg-[#0f131d]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold">
                          Q{idx + 1}: {c.question}
                        </span>
                        {c.hit ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[10px] text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" /> Found (#{c.rank})
                          </span>
                        ) : (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 font-mono text-[10px] text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                            <XCircle className="h-3 w-3" /> Missed
                          </span>
                        )}
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5 text-slate-700 dark:bg-white/[0.03] dark:text-slate-300">
                        <span className="font-semibold text-indigo-600 dark:text-indigo-300">AI Answer: </span>
                        {c.generated_answer}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-white/10 dark:bg-[#0d1018]">
                    Select a test run on the left to inspect each question and answer.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs text-indigo-950 dark:border-indigo-400/25 dark:bg-indigo-500/10 dark:text-indigo-200">
              <div className="flex items-start gap-2.5">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300" />
                <div>
                  <p className="font-semibold">What is the Topic Map?</p>
                  <p className="mt-0.5 opacity-90">
                    Each circle is a document or note in your library. Lines automatically connect documents that cover similar
                    ideas or share tags—click any circle to read its summary or chat with it.
                  </p>
                </div>
              </div>
              <label className="flex items-center gap-2 font-medium">
                <span>Link Strength:</span>
                <input
                  type="range"
                  min={0.35}
                  max={0.85}
                  step={0.05}
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                  className="accent-indigo-600"
                />
                <span className="font-mono">{Math.round(threshold * 100)}%</span>
              </label>
            </div>

            {graph.nodes.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white py-14 text-center text-xs text-slate-500 dark:border-white/10 dark:bg-[#0d1018]">
                Add documents to your library to see how their topics connect.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="relative col-span-2 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-white/10 dark:bg-[#0b0e15]">
                  <svg
                    ref={svgRef}
                    viewBox="0 0 760 420"
                    className="h-[420px] w-full select-none"
                    onMouseMove={(e) => {
                      if (dragId.current === null || !svgRef.current) return;
                      const rect = svgRef.current.getBoundingClientRect();
                      const x = ((e.clientX - rect.left) / rect.width) * 760;
                      const y = ((e.clientY - rect.top) / rect.height) * 420;
                      setPositions((prev) =>
                        prev.map((n) =>
                          n.id === dragId.current
                            ? { ...n, x: Math.max(40, Math.min(720, x)), y: Math.max(40, Math.min(380, y)) }
                            : n,
                        ),
                      );
                    }}
                    onMouseUp={() => {
                      dragId.current = null;
                    }}
                  >
                    {graph.edges.map((edge, idx) => {
                      const a = posMap.get(edge.source);
                      const b = posMap.get(edge.target);
                      if (!a || !b) return null;
                      return (
                        <line
                          key={idx}
                          x1={a.x}
                          y1={a.y}
                          x2={b.x}
                          y2={b.y}
                          stroke="#64748b"
                          strokeWidth={1.5}
                          strokeOpacity={0.45}
                        />
                      );
                    })}
                    {positions.map((node) => {
                      const color = colorMap.get(node.collection) || '#6366f1';
                      const radius = Math.min(24, Math.max(13, 10 + node.chunk_count * 1.4));
                      const isActive = selectedNode?.id === node.id;
                      return (
                        <g
                          key={node.id}
                          transform={`translate(${node.x}, ${node.y})`}
                          onMouseDown={() => {
                            dragId.current = node.id;
                            setSelectedNode(node);
                          }}
                          className="cursor-grab active:cursor-grabbing"
                        >
                          <circle
                            r={radius}
                            fill={color}
                            stroke={isActive ? '#0f172a' : '#ffffff'}
                            strokeWidth={isActive ? 2.5 : 1.5}
                          />
                          <text
                            y={radius + 14}
                            textAnchor="middle"
                            className="fill-slate-700 text-[11px] font-medium dark:fill-slate-300 pointer-events-none"
                          >
                            {node.title.length > 24 ? `${node.title.slice(0, 22)}…` : node.title}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-[#0f131d]">
                  {selectedNode ? (
                    <div className="space-y-3">
                      <span className="rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                        {selectedNode.collection}
                      </span>
                      <h3 className="text-base font-semibold">{selectedNode.title}</h3>
                      {selectedNode.summary && (
                        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">{selectedNode.summary}</p>
                      )}
                      {selectedNode.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedNode.tags.map((t) => (
                            <span
                              key={t}
                              className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-white/5 dark:text-slate-300"
                            >
                              #{t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">Click any circle on the map to view details.</p>
                  )}

                  {selectedNode && (
                    <button
                      type="button"
                      onClick={() => {
                        const full = documents.find((d) => d.id === selectedNode.id);
                        if (full) onChatWithDoc(full);
                      }}
                      className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer"
                    >
                      <MessageSquare className="h-3.5 w-3.5" /> Ask AI About This Document
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
