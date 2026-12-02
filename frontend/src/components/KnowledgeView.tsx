import { useState } from 'react';
import {
  Database,
  Download,
  FileCode,
  FileText,
  Globe,
  Layers,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { DocumentDetail, DocumentItem } from '../types';

interface KnowledgeViewProps {
  documents: DocumentItem[];
  collections: { name: string; count: number }[];
  onRefresh: () => Promise<void>;
  onAskAboutDoc: (doc: DocumentItem, question?: string) => void;
}

export function KnowledgeView({ documents, collections, onRefresh, onAskAboutDoc }: KnowledgeViewProps) {
  const [search, setSearch] = useState('');
  const [activeCollection, setActiveCollection] = useState('All');
  const [activeTag, setActiveTag] = useState<string | null>(null);

  const [uploadCollection, setUploadCollection] = useState('General');
  const [uploadTags, setUploadTags] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteCollection, setNoteCollection] = useState('Notes');
  const [noteTags, setNoteTags] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const [urlOpen, setUrlOpen] = useState(false);
  const [urlValue, setUrlValue] = useState('');
  const [urlTitle, setUrlTitle] = useState('');
  const [urlCollection, setUrlCollection] = useState('Web Links');
  const [urlTags, setUrlTags] = useState('');
  const [savingUrl, setSavingUrl] = useState(false);

  const [inspectDoc, setInspectDoc] = useState<DocumentDetail | null>(null);

  const [editDoc, setEditDoc] = useState<DocumentItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCollection, setEditCollection] = useState('');
  const [editTags, setEditTags] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setIsUploading(true);
    setBanner(null);
    try {
      const res = await api.uploadFiles(Array.from(fileList), uploadCollection, uploadTags);
      const indexed = res.results.filter((r) => r.status === 'indexed').length;
      const dupes = res.results.filter((r) => r.status === 'duplicate').length;
      const errs = res.results.filter((r) => r.status === 'error');
      const parts = [];
      if (indexed) parts.push(`${indexed} saved`);
      if (dupes) parts.push(`${dupes} already in library`);
      if (errs.length) parts.push(`${errs.length} failed (${errs[0].error})`);
      setBanner({ type: errs.length && !indexed ? 'err' : 'ok', text: parts.join(' · ') });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setIsUploading(false);
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteContent.trim()) return;
    setSavingNote(true);
    setBanner(null);
    try {
      const res = await api.createNote({
        title: noteTitle,
        content: noteContent,
        collection: noteCollection,
        tags: noteTags.split(',').map((t) => t.trim()).filter(Boolean),
      });
      setNoteOpen(false);
      setNoteTitle('');
      setNoteContent('');
      setNoteTags('');
      setBanner({ type: 'ok', text: `Note "${res.document.title}" saved.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setSavingNote(false);
    }
  };

  const handleIngestUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlValue.trim()) return;
    setSavingUrl(true);
    setBanner(null);
    try {
      const res = await api.ingestUrl({
        url: urlValue.trim(),
        title: urlTitle.trim() || undefined,
        collection: urlCollection,
        tags: urlTags.split(',').map((t) => t.trim()).filter(Boolean),
      });
      setUrlOpen(false);
      setUrlValue('');
      setUrlTitle('');
      setUrlTags('');
      setBanner({ type: 'ok', text: `Article "${res.document.title}" saved.` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setSavingUrl(false);
    }
  };

  const handleSeedSamples = async () => {
    setSeeding(true);
    setBanner(null);
    try {
      const res = await api.seedSampleDocs();
      const indexed = res.results.filter((r) => r.status === 'indexed').length;
      const dupes = res.results.filter((r) => r.status === 'duplicate').length;
      setBanner({
        type: 'ok',
        text: `Sample notes: ${indexed} added, ${dupes} already in your library.`,
      });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setSeeding(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDoc || !editTitle.trim()) return;
    setSavingEdit(true);
    try {
      await api.updateDocument(editDoc.id, {
        title: editTitle.trim(),
        collection: editCollection.trim() || 'General',
        tags: editTags.split(',').map((t) => t.trim()).filter(Boolean),
      });
      setEditDoc(null);
      setBanner({ type: 'ok', text: `Updated "${editTitle.trim()}".` });
      await onRefresh();
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setSavingEdit(false);
    }
  };

  const filteredDocs = documents.filter((d) => {
    if (activeCollection !== 'All' && d.collection !== activeCollection) return false;
    if (activeTag && !(d.tags || []).includes(activeTag)) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        d.title.toLowerCase().includes(q) ||
        d.filename.toLowerCase().includes(q) ||
        (d.summary || '').toLowerCase().includes(q) ||
        (d.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const getIcon = (doc: DocumentItem) => {
    if (doc.source_type === 'note') return <StickyNote className="h-4 w-4 text-amber-500 dark:text-amber-400" />;
    if (doc.source_type === 'url') return <Globe className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />;
    if (/\.(py|ts|tsx|js|sql|json)$/i.test(doc.filename))
      return <FileCode className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />;
    return <FileText className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />;
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold">My Library</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upload PDFs, Word docs, Markdown, code, or web pages—everything is saved to your account and searchable in Ask AI.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleSeedSamples()}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
            >
              <Database className="h-3.5 w-3.5 text-emerald-500" /> {seeding ? 'Loading...' : 'Load Sample Notes'}
            </button>
            <button
              type="button"
              onClick={() => setNoteOpen(true)}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 text-amber-500" /> Add Note
            </button>
            <button
              type="button"
              onClick={() => setUrlOpen(true)}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10 cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5 text-cyan-500" /> Save Web Link
            </button>
          </div>
        </div>

        {banner && (
          <div
            className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs ${
              banner.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
                : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200'
            }`}
          >
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} className="cursor-pointer">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Drag & Drop Upload Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={`rounded-2xl border-2 border-dashed p-5 transition ${
            dragActive
              ? 'border-indigo-500 bg-indigo-50 dark:border-indigo-400 dark:bg-indigo-500/10'
              : 'border-slate-300 bg-white dark:border-white/15 dark:bg-[#0e121b]'
          }`}
        >
          <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-400/30">
                <Upload className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-medium">
                  {isUploading ? 'Saving & reading files...' : 'Drop files here or click Upload'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Supports PDF, Word (.docx), Markdown, TXT, CSV, JSON, HTML, and code files
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={uploadCollection}
                onChange={(e) => setUploadCollection(e.target.value)}
                placeholder="Folder name"
                className="w-32 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-[#141925]"
              />
              <input
                type="text"
                value={uploadTags}
                onChange={(e) => setUploadTags(e.target.value)}
                placeholder="Tags (optional)"
                className="w-32 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-[#141925]"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500">
                <Upload className="h-3.5 w-3.5" />
                {isUploading ? 'Uploading...' : 'Upload Files'}
                <input
                  type="file"
                  multiple
                  disabled={isUploading}
                  onChange={(e) => void handleFiles(e.target.files)}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Folder & Search Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveCollection('All')}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                activeCollection === 'All'
                  ? 'bg-indigo-600 text-white dark:bg-indigo-500/25 dark:text-indigo-200 dark:ring-1 dark:ring-indigo-400/40'
                  : 'bg-slate-200/70 text-slate-600 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              All ({documents.length})
            </button>
            {collections.map((c) => (
              <button
                key={c.name}
                type="button"
                onClick={() => setActiveCollection(c.name)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  activeCollection === c.name
                    ? 'bg-indigo-600 text-white dark:bg-indigo-500/25 dark:text-indigo-200 dark:ring-1 dark:ring-indigo-400/40'
                    : 'bg-slate-200/70 text-slate-600 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {c.name} ({c.count})
              </button>
            ))}
            {activeTag && (
              <button
                type="button"
                onClick={() => setActiveTag(null)}
                className="flex items-center gap-1 rounded-lg bg-indigo-100 px-2.5 py-1 text-xs text-indigo-700 dark:bg-cyan-500/20 dark:text-cyan-200 cursor-pointer"
              >
                #{activeTag} <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 dark:border-white/10 dark:bg-[#0e121b]">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter library..."
              className="w-44 bg-transparent text-xs outline-none"
            />
          </div>
        </div>

        {/* Documents Grid */}
        {filteredDocs.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white py-14 text-center text-sm text-slate-500 dark:border-white/10 dark:bg-[#0d1018] dark:text-slate-400">
            No items here yet. Upload a file, add a note, or click <strong>Load Sample Notes</strong> above to get started.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {filteredDocs.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300 dark:border-white/10 dark:bg-[#0f131d] dark:shadow-none dark:hover:border-white/20"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5 rounded-lg bg-slate-100 p-2 dark:bg-white/5">{getIcon(doc)}</div>
                      <div>
                        <h3 className="text-sm font-semibold">{doc.title}</h3>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700 dark:bg-white/5 dark:text-slate-300">
                            {doc.collection}
                          </span>
                          <span>{doc.chunk_count} sections</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title="Ask AI about this document"
                        onClick={() => onAskAboutDoc(doc)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-300 cursor-pointer"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                      </button>
                      {doc.has_file && (
                        <button
                          type="button"
                          title="Download stored file"
                          onClick={() => void api.downloadDocument(doc)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        title="Edit title, folder, or tags"
                        onClick={() => {
                          setEditDoc(doc);
                          setEditTitle(doc.title);
                          setEditCollection(doc.collection);
                          setEditTags((doc.tags || []).join(', '));
                        }}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="View document sections"
                        onClick={async () => setInspectDoc(await api.getDocumentDetail(doc.id))}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
                      >
                        <Layers className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Delete"
                        onClick={async () => {
                          await api.deleteDocument(doc.id);
                          await onRefresh();
                        }}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/20 dark:hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {doc.summary && (
                    <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{doc.summary}</p>
                  )}

                  {doc.tags?.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {doc.tags.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setActiveTag(activeTag === t ? null : t)}
                          className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-200 cursor-pointer"
                        >
                          #{t}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {doc.suggested_questions?.length > 0 && (
                  <div className="mt-4 border-t border-slate-100 pt-3 dark:border-white/10">
                    <div className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <Sparkles className="h-3 w-3 text-indigo-500" /> Quick Questions
                    </div>
                    <div className="space-y-1">
                      {doc.suggested_questions.slice(0, 2).map((q, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => onAskAboutDoc(doc, q)}
                          className="block w-full truncate rounded-lg bg-slate-50 px-2.5 py-1.5 text-left text-[11px] text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 dark:bg-white/[0.03] dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-white cursor-pointer"
                        >
                          → {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add Note Modal */}
      {noteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => void handleSaveNote(e)}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-[#101520]"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Add Quick Note</h2>
              <button type="button" onClick={() => setNoteOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Note title..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-[#0a0d14]"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={noteCollection}
                onChange={(e) => setNoteCollection(e.target.value)}
                placeholder="Folder"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none dark:border-white/10 dark:bg-[#0a0d14]"
              />
              <input
                type="text"
                value={noteTags}
                onChange={(e) => setNoteTags(e.target.value)}
                placeholder="Tags (comma separated)"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none dark:border-white/10 dark:bg-[#0a0d14]"
              />
            </div>
            <textarea
              rows={7}
              required
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder="Write your notes, ideas, meeting summaries..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-[#0a0d14]"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNoteOpen(false)} className="rounded-xl px-4 py-2 text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingNote}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
              >
                {savingNote ? 'Saving...' : 'Save Note'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Save Web Link Modal */}
      {urlOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => void handleIngestUrl(e)}
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-[#101520]"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Save Web Article</h2>
              <button type="button" onClick={() => setUrlOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="url"
              required
              value={urlValue}
              onChange={(e) => setUrlValue(e.target.value)}
              placeholder="https://example.com/article"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-[#0a0d14]"
            />
            <input
              type="text"
              value={urlTitle}
              onChange={(e) => setUrlTitle(e.target.value)}
              placeholder="Optional custom title"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none dark:border-white/10 dark:bg-[#0a0d14]"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={urlCollection}
                onChange={(e) => setUrlCollection(e.target.value)}
                placeholder="Folder"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none dark:border-white/10 dark:bg-[#0a0d14]"
              />
              <input
                type="text"
                value={urlTags}
                onChange={(e) => setUrlTags(e.target.value)}
                placeholder="Tags (comma separated)"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none dark:border-white/10 dark:bg-[#0a0d14]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setUrlOpen(false)} className="rounded-xl px-4 py-2 text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingUrl}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
              >
                {savingUrl ? 'Saving...' : 'Save Article'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Metadata Modal */}
      {editDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => void handleSaveEdit(e)}
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-[#101520]"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Edit Document Details</h2>
              <button type="button" onClick={() => setEditDoc(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="Document title"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-[#0a0d14]"
            />
            <input
              type="text"
              value={editCollection}
              onChange={(e) => setEditCollection(e.target.value)}
              placeholder="Folder"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none dark:border-white/10 dark:bg-[#0a0d14]"
            />
            <input
              type="text"
              value={editTags}
              onChange={(e) => setEditTags(e.target.value)}
              placeholder="Tags (comma separated)"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none dark:border-white/10 dark:bg-[#0a0d14]"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditDoc(null)} className="rounded-xl px-4 py-2 text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
              >
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Document Sections Modal */}
      {inspectDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-white/10 dark:bg-[#101520]">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
              <div>
                <h2 className="text-sm font-semibold">{inspectDoc.title}</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {inspectDoc.chunk_count} indexed sections
                </p>
              </div>
              <button type="button" onClick={() => setInspectDoc(null)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {inspectDoc.chunks.map((c) => (
                <div key={c.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-white/10 dark:bg-[#0a0d14]">
                  <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="text-indigo-600 dark:text-indigo-300">
                      Section #{c.chunk_index + 1} {c.section_heading ? `· ${c.section_heading}` : ''}
                    </span>
                    {c.page_number != null && <span>Page {c.page_number}</span>}
                  </div>
                  <p className="whitespace-pre-wrap leading-relaxed text-slate-700 dark:text-slate-200">{c.content}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
