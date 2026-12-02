import { useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Brain,
  Check,
  LogOut,
  MessageSquare,
  Moon,
  Pencil,
  Plus,
  Sun,
  Trash2,
} from 'lucide-react';
import { api, getAuthToken, onUnauthorized, setAuthToken } from './api';
import { AuthView } from './components/AuthView';
import { ChatView } from './components/ChatView';
import { InsightsView } from './components/InsightsView';
import { KnowledgeView } from './components/KnowledgeView';
import type { ChatMessage, ChatSession, DocumentItem, HealthStatus, UserProfile } from './types';

type TabKey = 'chat' | 'library' | 'insights';

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('synapse_theme');
    return saved === 'light' ? 'light' : 'dark';
  });

  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  const [tab, setTab] = useState<TabKey>('chat');
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [collections, setCollections] = useState<{ name: string; count: number }[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [scopedDocIds, setScopedDocIds] = useState<number[] | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [editingSessionId, setEditingSessionId] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('synapse_theme', theme);
  }, [theme]);

  useEffect(() => {
    onUnauthorized(() => {
      setUser(null);
      setDocuments([]);
      setSessions([]);
      setMessages([]);
      setActiveSessionId(null);
    });

    const token = getAuthToken();
    if (!token) {
      setAuthChecking(false);
      return;
    }
    api
      .getMe()
      .then((u) => setUser(u))
      .catch(() => {
        setAuthToken(null);
        setUser(null);
      })
      .finally(() => setAuthChecking(false));
  }, []);

  const refreshAll = async () => {
    try {
      const [h, docs, colData, sess] = await Promise.all([
        api.getHealth(),
        api.listDocuments(),
        api.getCollections(),
        api.listSessions(),
      ]);
      setHealth(h);
      setDocuments(docs);
      setCollections(colData.collections);
      setSessions(sess);
    } catch {
      // keep UI responsive during transient network hiccups
    }
  };

  useEffect(() => {
    if (user) void refreshAll();
  }, [user]);

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    setDocuments([]);
    setSessions([]);
    setMessages([]);
    setActiveSessionId(null);
  };

  const handleSelectSession = async (id: number) => {
    setActiveSessionId(id);
    setTab('chat');
    try {
      const detail = await api.getSession(id);
      setMessages(detail.messages);
    } catch {
      setMessages([]);
    }
  };

  const handleNewChat = () => {
    setActiveSessionId(null);
    setMessages([]);
    setTab('chat');
  };

  const handleDeleteSession = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    await api.deleteSession(id);
    if (activeSessionId === id) {
      setActiveSessionId(null);
      setMessages([]);
    }
    setSessions((prev) => prev.filter((s) => s.id !== id));
  };

  const handleSaveSessionRename = async (id: number, e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setEditingSessionId(null);
      return;
    }
    const updated = await api.renameSession(id, trimmed);
    setSessions((prev) => prev.map((s) => (s.id === id ? updated : s)));
    setEditingSessionId(null);
  };

  const handleAskAboutDoc = (doc: DocumentItem, question?: string) => {
    setActiveSessionId(null);
    setMessages([]);
    setScopedDocIds([doc.id]);
    if (question) setPendingPrompt(question);
    setTab('chat');
  };

  if (authChecking) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-[#090b10] dark:text-slate-400">
        Loading Synapse...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onAuthenticated={(u) => setUser(u)}
      />
    );
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900 dark:bg-[#090b10] dark:text-slate-100">
      {/* Clean Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-white/10 dark:bg-[#0b0e15]">
        {/* Brand + Theme Toggle */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-white shadow-sm">
              <Brain className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight">Synapse</div>
              <div className="text-[10px] font-medium text-slate-500 dark:text-cyan-400">Personal Knowledge AI</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10 cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-indigo-600" />}
          </button>
        </div>

        {/* 3 Simple Tabs */}
        <nav className="space-y-1 p-3">
          {[
            { key: 'chat' as TabKey, label: 'Ask AI', icon: MessageSquare },
            { key: 'library' as TabKey, label: `My Library (${documents.length})`, icon: BookOpen },
            { key: 'insights' as TabKey, label: 'Insights & Testing', icon: BarChart3 },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition cursor-pointer ${
                  active
                    ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-200 dark:ring-indigo-400/30'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Chat History */}
        <div className="flex flex-1 flex-col overflow-hidden border-t border-slate-200 px-3 pt-3 dark:border-white/10">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Recent Chats
            </span>
            <button
              type="button"
              onClick={handleNewChat}
              className="flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-indigo-500/20 dark:hover:text-white cursor-pointer"
            >
              <Plus className="h-3 w-3" /> New
            </button>
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto pb-3">
            {sessions.length === 0 ? (
              <p className="px-2 py-4 text-[11px] text-slate-400">No conversations yet.</p>
            ) : (
              sessions.map((s) => (
                <div
                  key={s.id}
                  onClick={() => void handleSelectSession(s.id)}
                  className={`group flex items-center justify-between rounded-xl px-2.5 py-2 text-xs transition cursor-pointer ${
                    activeSessionId === s.id && tab === 'chat'
                      ? 'bg-slate-100 font-medium text-slate-900 dark:bg-white/10 dark:text-white'
                      : 'text-slate-600 hover:bg-slate-100/70 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-200'
                  }`}
                >
                  {editingSessionId === s.id ? (
                    <form
                      onSubmit={(e) => void handleSaveSessionRename(s.id, e)}
                      onClick={(e) => e.stopPropagation()}
                      className="flex flex-1 items-center gap-1"
                    >
                      <input
                        autoFocus
                        type="text"
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingSessionId(null);
                        }}
                        className="w-full rounded bg-white px-1.5 py-0.5 text-xs outline-none ring-1 ring-indigo-500 dark:bg-[#0a0d14]"
                      />
                      <button type="submit" className="text-emerald-500 cursor-pointer">
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <span className="truncate pr-2">{s.title}</span>
                      <div className="flex shrink-0 items-center gap-1 opacity-0 group-hover:opacity-100">
                        <button
                          type="button"
                          title="Rename chat"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingSessionId(s.id);
                            setEditingTitle(s.title);
                          }}
                          className="text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-300 cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Delete chat"
                          onClick={(e) => void handleDeleteSession(s.id, e)}
                          className="text-slate-400 hover:text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* User Account + System Status Footer */}
        <div className="border-t border-slate-200 p-3 text-xs dark:border-white/10">
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-white/10 dark:bg-[#0e121b]">
            <div className="min-w-0 pr-2">
              <div className="flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    health?.status === 'healthy' ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                  title={health?.status === 'healthy' ? 'Database & AI Ready' : 'Connecting...'}
                />
                <span className="truncate font-semibold">{user.full_name}</span>
              </div>
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign Out"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main View */}
      <main className="flex-1 overflow-hidden">
        {tab === 'chat' && (
          <ChatView
            sessionId={activeSessionId}
            messages={messages}
            setMessages={setMessages}
            onSessionCreated={(id) => {
              setActiveSessionId(id);
              void refreshAll();
            }}
            documents={documents}
            collections={collections.map((c) => c.name)}
            scopedDocIds={scopedDocIds}
            onClearScopedDocs={() => setScopedDocIds(null)}
            pendingPrompt={pendingPrompt}
            onConsumePendingPrompt={() => setPendingPrompt(null)}
            onGoToLibrary={() => setTab('library')}
          />
        )}
        {tab === 'library' && (
          <KnowledgeView
            documents={documents}
            collections={collections}
            onRefresh={refreshAll}
            onAskAboutDoc={handleAskAboutDoc}
          />
        )}
        {tab === 'insights' && (
          <InsightsView documents={documents} onChatWithDoc={(doc) => handleAskAboutDoc(doc)} />
        )}
      </main>
    </div>
  );
}
