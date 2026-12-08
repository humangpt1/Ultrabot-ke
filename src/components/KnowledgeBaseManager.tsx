import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Code2,
  Edit3,
  Eye,
  FileText,
  FolderOpen,
  HelpCircle,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

export interface KnowledgeDocCard {
  id: string;
  title: string;
  fileName: string;
  docType: 'pdf' | 'code' | 'markdown' | 'text' | string;
  sourceType?: 'file' | 'text' | 'faq' | 'snippet' | string;
  collection: string;
  status: 'uploading' | 'extracting' | 'processing' | 'indexing' | 'ready' | 'failed' | string;
  charCount: number;
  fileSizeBytes: number;
  pageCount: number | null;
  chunkCount: number;
  preview: string;
  errorMessage: string | null;
  createdAt: string;
  updatedAt?: string;
}

interface KnowledgeChunkPreview {
  id: string;
  chunkIndex: number;
  pageNumber: number | null;
  content: string;
  tokenEstimate: number;
}

interface TestCitation {
  docId: string;
  docTitle: string;
  fileName: string;
  collection: string;
  pageNumber: number | null;
  chunkIndex: number;
  score: number;
  excerpt: string;
}

interface KnowledgeBaseManagerProps {
  docs: KnowledgeDocCard[];
  onRefresh: () => Promise<void> | void;
  onGoToPlayground: () => void;
}

const DEFAULT_COLLECTIONS = ['General', 'Prices & Catalog', 'FAQs', 'Technical Docs', 'Policies'];

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function KnowledgeBaseManager({
  docs,
  onRefresh,
  onGoToPlayground,
}: KnowledgeBaseManagerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  // Test Knowledge
  const [testQuery, setTestQuery] = useState('');
  const [testingKb, setTestingKb] = useState(false);
  const [testResponse, setTestResponse] = useState<{
    found: boolean;
    answer: string;
    citations: TestCitation[];
  } | null>(null);

  // Add / Upload tabs
  const [addMode, setAddMode] = useState<'files' | 'text' | 'faq' | 'code'>('files');
  const [collection, setCollection] = useState('General');
  const [customCollection, setCustomCollection] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [rawTextInput, setRawTextInput] = useState('');
  const [codeLangExt, setCodeLangExt] = useState('snippet.ts');
  const [faqItems, setFaqItems] = useState<Array<{ q: string; a: string }>>([{ q: '', a: '' }]);

  const [uploadQueue, setUploadQueue] = useState<
    Array<{ id: string; fileName: string; stage: 'uploading' | 'extracting' | 'ready' | 'failed'; detail?: string }>
  >([]);
  const [submittingEntry, setSubmittingEntry] = useState(false);

  // Library Filter & Inspect
  const [searchTerm, setSearchTerm] = useState('');
  const [collectionFilter, setCollectionFilter] = useState('All');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [inspectDoc, setInspectDoc] = useState<{
    doc: KnowledgeDocCard & { contentText?: string };
    chunks: KnowledgeChunkPreview[];
  } | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);

  const [editingDoc, setEditingDoc] = useState<KnowledgeDocCard | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCollection, setEditCollection] = useState('General');
  const [editContent, setEditContent] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);

  const effectiveCollection = customCollection.trim() || collection;

  async function runTestKnowledge(e: React.FormEvent) {
    e.preventDefault();
    if (testQuery.trim().length < 2) return;
    setTestingKb(true);
    setError('');
    try {
      const res = await apiFetch<{
        found: boolean;
        answer: string;
        citations: TestCitation[];
      }>('/api/bot/knowledge/test', {
        method: 'POST',
        body: JSON.stringify({
          query: testQuery.trim(),
          collection: collectionFilter !== 'All' ? collectionFilter : undefined,
        }),
      });
      setTestResponse(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to search Knowledge Base');
    } finally {
      setTestingKb(false);
    }
  }

  async function uploadFilesList(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setError('');
    setNotice('');

    for (const file of files) {
      const queueId = `${file.name}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
      setUploadQueue((prev) => [{ id: queueId, fileName: file.name, stage: 'uploading' }, ...prev.slice(0, 7)]);
      try {
        const base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Could not read file in browser'));
          reader.readAsDataURL(file);
        });
        setUploadQueue((prev) =>
          prev.map((q) => (q.id === queueId ? { ...q, stage: 'extracting' } : q))
        );

        const res = await apiFetch<{ ok: boolean; doc: KnowledgeDocCard }>('/api/bot/knowledge', {
          method: 'POST',
          body: JSON.stringify({
            title: files.length === 1 && titleInput.trim() ? titleInput.trim() : file.name,
            fileName: file.name,
            mimeType: file.type,
            base64Data,
            collection: effectiveCollection,
            sourceType: 'file',
          }),
        });

        setUploadQueue((prev) =>
          prev.map((q) =>
            q.id === queueId
              ? {
                  ...q,
                  stage: res.doc.status === 'ready' ? 'ready' : 'failed',
                  detail:
                    res.doc.status === 'ready'
                      ? `${res.doc.chunkCount} chunks · ${res.doc.pageCount ?? 1} page(s)`
                      : res.doc.errorMessage || 'Extraction failed',
                }
              : q
          )
        );
      } catch (err) {
        setUploadQueue((prev) =>
          prev.map((q) =>
            q.id === queueId
              ? {
                  ...q,
                  stage: 'failed',
                  detail: err instanceof Error ? err.message : 'Upload failed',
                }
              : q
          )
        );
      }
    }
    setTitleInput('');
    await onRefresh();
  }

  async function handleTextOrCodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (rawTextInput.trim().length < 10) {
      setError('Enter at least 10 characters of knowledge or code.');
      return;
    }
    setSubmittingEntry(true);
    setError('');
    setNotice('');
    try {
      const fileName = addMode === 'code' ? codeLangExt : 'notes.md';
      const res = await apiFetch<{ doc: KnowledgeDocCard }>('/api/bot/knowledge', {
        method: 'POST',
        body: JSON.stringify({
          title: titleInput.trim() || (addMode === 'code' ? `Code: ${fileName}` : 'Knowledge Note'),
          fileName,
          rawText: rawTextInput,
          collection: effectiveCollection,
          sourceType: addMode === 'code' ? 'snippet' : 'text',
        }),
      });
      setTitleInput('');
      setRawTextInput('');
      setNotice(`Indexed "${res.doc.title}" (${res.doc.chunkCount} searchable chunks ready).`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to index entry');
    } finally {
      setSubmittingEntry(false);
    }
  }

  async function handleFaqSubmit(e: React.FormEvent) {
    e.preventDefault();
    const validPairs = faqItems.filter((item) => item.q.trim() && item.a.trim());
    if (validPairs.length === 0) {
      setError('Add at least one Question and Answer pair.');
      return;
    }
    setSubmittingEntry(true);
    setError('');
    setNotice('');
    const formatted = validPairs
      .map((item, idx) => `## Q${idx + 1}: ${item.q.trim()}\n${item.a.trim()}`)
      .join('\n\n');

    try {
      const res = await apiFetch<{ doc: KnowledgeDocCard }>('/api/bot/knowledge', {
        method: 'POST',
        body: JSON.stringify({
          title: titleInput.trim() || `Customer FAQs (${validPairs.length})`,
          fileName: 'faqs.md',
          rawText: formatted,
          collection: effectiveCollection === 'General' ? 'FAQs' : effectiveCollection,
          sourceType: 'faq',
        }),
      });
      setTitleInput('');
      setFaqItems([{ q: '', a: '' }]);
      setNotice(`Indexed FAQ set "${res.doc.title}" (${res.doc.chunkCount} chunks).`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save FAQ set');
    } finally {
      setSubmittingEntry(false);
    }
  }

  async function openInspect(docId: string) {
    setLoadingInspect(true);
    setError('');
    try {
      const res = await apiFetch<{
        doc: KnowledgeDocCard & { contentText?: string };
        chunks: KnowledgeChunkPreview[];
      }>(`/api/bot/knowledge/${docId}`);
      setInspectDoc(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load document preview');
    } finally {
      setLoadingInspect(false);
    }
  }

  async function openEdit(doc: KnowledgeDocCard) {
    setError('');
    try {
      const res = await apiFetch<{ doc: KnowledgeDocCard & { contentText?: string } }>(
        `/api/bot/knowledge/${doc.id}`
      );
      setEditingDoc(res.doc);
      setEditTitle(res.doc.title);
      setEditCollection(res.doc.collection || 'General');
      setEditContent(res.doc.contentText || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load document for editing');
    }
  }

  async function saveEditDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!editingDoc) return;
    setSavingEdit(true);
    setError('');
    try {
      await apiFetch(`/api/bot/knowledge/${editingDoc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTitle.trim(),
          collection: editCollection.trim() || 'General',
          contentText: editingDoc.docType !== 'pdf' || editContent.trim() ? editContent : undefined,
        }),
      });
      setEditingDoc(null);
      setNotice('Document updated and re-indexed.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save edits');
    } finally {
      setSavingEdit(false);
    }
  }

  async function reprocessDoc(id: string) {
    setBusyDocId(id);
    setError('');
    try {
      const res = await apiFetch<{ doc: KnowledgeDocCard }>(`/api/bot/knowledge/${id}/reprocess`, {
        method: 'POST',
      });
      setNotice(
        res.doc.status === 'ready'
          ? `Reprocessed "${res.doc.title}" — ${res.doc.chunkCount} chunks indexed.`
          : `Reprocess finished with status ${res.doc.status}: ${res.doc.errorMessage || ''}`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reprocess failed');
    } finally {
      setBusyDocId(null);
    }
  }

  async function deleteDoc(id: string) {
    setBusyDocId(id);
    setError('');
    try {
      await apiFetch(`/api/bot/knowledge/${id}`, { method: 'DELETE' });
      setNotice('Removed document and its indexed chunks.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete document');
    } finally {
      setBusyDocId(null);
    }
  }

  const allCollections = Array.from(
    new Set(['All', ...DEFAULT_COLLECTIONS, ...docs.map((d) => d.collection || 'General')])
  );

  const filteredDocs = docs.filter((d) => {
    if (collectionFilter !== 'All' && (d.collection || 'General') !== collectionFilter) return false;
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      return (
        d.title.toLowerCase().includes(q) ||
        d.fileName.toLowerCase().includes(q) ||
        d.preview.toLowerCase().includes(q) ||
        (d.collection || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const readyCount = docs.filter((d) => d.status === 'ready').length;
  const failedCount = docs.filter((d) => d.status === 'failed').length;

  return (
    <div className="space-y-5">
      {/* Prominent Test Knowledge Bar */}
      <section className="neon-glow-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div>
            <p className="font-mono text-xs font-semibold text-[#34D399]">KNOWLEDGE VERIFICATION</p>
            <h2 className="font-display text-lg font-semibold text-white">Test Knowledge Base</h2>
            <p className="mt-0.5 text-sm text-zinc-400">
              Ask a question your customers would ask and verify exact document + page citations before going live.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToPlayground}
            className="min-h-[38px] rounded-xl border border-[#10B981]/40 px-3.5 py-1.5 text-xs font-semibold text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B]"
          >
            Full Bot Playground →
          </button>
        </div>

        <form onSubmit={runTestKnowledge} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-zinc-500" />
            <input
              value={testQuery}
              onChange={(e) => setTestQuery(e.target.value)}
              placeholder="Ask anything inside your uploaded PDFs, FAQs, or code snippets..."
              className="glass-input w-full rounded-xl py-2.5 pr-4 pl-10 text-sm text-white placeholder:text-zinc-500"
            />
          </div>
          <button
            type="submit"
            disabled={testingKb || testQuery.trim().length < 2}
            className="neon-glow-btn inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#10B981] px-5 py-2.5 text-sm font-semibold text-[#04120B] disabled:opacity-45"
          >
            {testingKb ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            <span>{testingKb ? 'Searching...' : 'Test Knowledge'}</span>
          </button>
        </form>

        {testResponse && (
          <div className="mt-4 space-y-3 rounded-xl border border-white/10 bg-[#0D121A]/85 p-4 text-xs">
            <p className={`font-semibold ${testResponse.found ? 'text-[#34D399]' : 'text-amber-300'}`}>
              {testResponse.found
                ? `Answer grounded in ${testResponse.citations.length} indexed source chunk(s):`
                : 'No matching source found'}
            </p>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">{testResponse.answer}</p>
            {testResponse.citations.length > 0 && (
              <div className="space-y-2 border-t border-white/10 pt-3">
                <p className="font-mono text-[11px] uppercase text-zinc-400">Source Citations</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {testResponse.citations.map((cit, i) => (
                    <div
                      key={`${cit.docId}-${cit.chunkIndex}-${i}`}
                      className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5"
                    >
                      <p className="font-semibold text-white">
                        {cit.docTitle}
                        {cit.pageNumber ? ` · Page ${cit.pageNumber}` : ''}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#38BDF8]">
                        {cit.collection} · Chunk #{cit.chunkIndex + 1} · Score {cit.score}
                      </p>
                      <p className="mt-1 line-clamp-2 text-zinc-400">{cit.excerpt}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Multi-Mode Uploader & Structured Entry */}
      <section className="glass-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-white">Add Knowledge</h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Supports multi-file upload (.pdf, .md, .txt, .js, .ts, .py, .json, .sql), pasted notes, FAQs, and code snippets.
            </p>
          </div>
          <div className="flex flex-wrap rounded-xl border border-white/10 bg-[#0D121A]/85 p-1 text-xs">
            {(
              [
                { id: 'files', label: 'Upload Files' },
                { id: 'text', label: 'Paste Text' },
                { id: 'faq', label: 'FAQ Builder' },
                { id: 'code', label: 'Code Snippet' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setAddMode(m.id)}
                className={`min-h-[36px] rounded-lg px-3 py-1 font-semibold transition-colors ${
                  addMode === m.id ? 'bg-[#10B981] text-[#04120B]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs text-zinc-400">Title (Optional)</label>
            <input
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder="e.g. 2026 Price List"
              className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-zinc-400">Collection</label>
            <select
              value={collection}
              onChange={(e) => setCollection(e.target.value)}
              className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
            >
              {DEFAULT_COLLECTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-zinc-400">Or Custom Collection Name</label>
            <input
              value={customCollection}
              onChange={(e) => setCustomCollection(e.target.value)}
              placeholder="e.g. Nairobi Store"
              className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>
        </div>

        {addMode === 'files' && (
          <div className="mt-4 space-y-4">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.txt,.md,.mdx,.csv,.json,.ts,.tsx,.js,.jsx,.py,.sql,.html,.css,.yml,.yaml,.sh"
              onChange={(e) => {
                if (e.target.files) void uploadFilesList(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (e.dataTransfer.files?.length) void uploadFilesList(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-4 py-8 text-center transition-colors ${
                dragging
                  ? 'border-[#10B981] bg-[#10B981]/15'
                  : 'border-[#10B981]/45 bg-[#10B981]/[0.05] hover:bg-[#10B981]/10'
              }`}
            >
              <Upload className="h-7 w-7 text-[#34D399]" />
              <p className="text-sm font-semibold text-white">
                Drag &amp; Drop Files Here or Tap to Browse (Multi-File Supported)
              </p>
              <p className="font-mono text-xs text-zinc-400">
                Max 4.5 MB per file · PDF (page-level extraction + OCR fallback), TXT, MD, JS, TS, PY, JSON, SQL
              </p>
            </div>

            {uploadQueue.length > 0 && (
              <div className="space-y-2 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs">
                <p className="font-semibold text-zinc-300">Processing Status</p>
                {uploadQueue.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-2"
                  >
                    <span className="font-mono text-white">{item.fileName}</span>
                    <span
                      className={`font-mono font-semibold ${
                        item.stage === 'ready'
                          ? 'text-[#34D399]'
                          : item.stage === 'failed'
                            ? 'text-red-400'
                            : 'text-[#38BDF8]'
                      }`}
                    >
                      {item.stage.toUpperCase()}
                      {item.detail ? ` · ${item.detail}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {(addMode === 'text' || addMode === 'code') && (
          <form onSubmit={handleTextOrCodeSubmit} className="mt-4 space-y-3">
            {addMode === 'code' && (
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Snippet Language</label>
                <select
                  value={codeLangExt}
                  onChange={(e) => setCodeLangExt(e.target.value)}
                  className="glass-input w-full max-w-xs rounded-xl px-3 py-2 font-mono text-xs text-white"
                >
                  <option value="snippet.ts">TypeScript (.ts)</option>
                  <option value="script.js">JavaScript (.js)</option>
                  <option value="script.py">Python (.py)</option>
                  <option value="config.json">JSON (.json)</option>
                  <option value="schema.sql">SQL (.sql)</option>
                </select>
              </div>
            )}
            <textarea
              rows={7}
              value={rawTextInput}
              onChange={(e) => setRawTextInput(e.target.value)}
              placeholder={
                addMode === 'code'
                  ? 'Paste clean API helpers, SQL schemas, JSON payloads, or TypeScript/Python code...'
                  : 'Paste product catalogs, service descriptions, delivery terms, or training notes...'
              }
              className="glass-input w-full rounded-xl p-3.5 font-mono text-xs text-white placeholder:text-zinc-600"
            />
            <button
              type="submit"
              disabled={submittingEntry || rawTextInput.trim().length < 10}
              className="neon-glow-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#10B981] px-5 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-45"
            >
              {submittingEntry ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              <span>{submittingEntry ? 'Processing & Indexing...' : 'Index Into Knowledge Base'}</span>
            </button>
          </form>
        )}

        {addMode === 'faq' && (
          <form onSubmit={handleFaqSubmit} className="mt-4 space-y-3">
            {faqItems.map((pair, idx) => (
              <div key={idx} className="grid gap-2.5 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3 sm:grid-cols-12">
                <input
                  value={pair.q}
                  onChange={(e) =>
                    setFaqItems((prev) => prev.map((it, i) => (i === idx ? { ...it, q: e.target.value } : it)))
                  }
                  placeholder={`Question ${idx + 1} (e.g. How much is delivery to Westlands?)`}
                  className="glass-input rounded-xl px-3 py-2 text-xs text-white sm:col-span-5"
                />
                <input
                  value={pair.a}
                  onChange={(e) =>
                    setFaqItems((prev) => prev.map((it, i) => (i === idx ? { ...it, a: e.target.value } : it)))
                  }
                  placeholder="Exact answer..."
                  className="glass-input rounded-xl px-3 py-2 text-xs text-white sm:col-span-6"
                />
                <button
                  type="button"
                  onClick={() =>
                    setFaqItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))
                  }
                  className="flex items-center justify-center rounded-xl border border-white/10 p-2 text-zinc-400 hover:text-red-400 sm:col-span-1"
                  aria-label="Remove FAQ row"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setFaqItems((prev) => [...prev, { q: '', a: '' }])}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:border-[#10B981]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Another Q&amp;A
              </button>
              <button
                type="submit"
                disabled={submittingEntry}
                className="neon-glow-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#10B981] px-5 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-45"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                {submittingEntry ? 'Saving FAQs...' : 'Save & Index FAQs'}
              </button>
            </div>
          </form>
        )}

        {notice && <p className="mt-3 text-xs text-[#34D399]">{notice}</p>}
        {error && <p className="mt-3 text-xs text-red-400">{error}</p>}
      </section>

      {/* Search, Collections Filter & Card Grid */}
      <section className="glass-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              Knowledge Library ({docs.length})
            </h3>
            <p className="mt-0.5 font-mono text-xs tabular-nums text-zinc-400">
              {readyCount} ready{failedCount > 0 ? ` · ${failedCount} failed (review errors below)` : ''}
            </p>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="relative min-w-[200px] flex-1 sm:flex-initial">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-zinc-500" />
              <input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search title, file, or collection..."
                className="glass-input w-full rounded-xl py-2 pr-3 pl-9 text-xs text-white"
              />
            </div>
          </div>
        </div>

        {/* Collection Tabs */}
        <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
          {allCollections.map((col) => (
            <button
              key={col}
              type="button"
              onClick={() => setCollectionFilter(col)}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                collectionFilter === col
                  ? 'bg-[#10B981] font-semibold text-[#04120B]'
                  : 'border border-white/10 bg-[#0D121A]/85 text-zinc-300 hover:border-white/30'
              }`}
            >
              <FolderOpen className="h-3 w-3" />
              <span>{col}</span>
            </button>
          ))}
        </div>

        {filteredDocs.length === 0 ? (
          <p className="py-10 text-center text-xs text-zinc-500">
            No knowledge documents match this filter yet.
          </p>
        ) : (
          <div className="mt-4 grid gap-3.5 md:grid-cols-2">
            {filteredDocs.map((doc) => {
              const isFailed = doc.status === 'failed';
              const isReady = doc.status === 'ready';
              return (
                <article
                  key={doc.id}
                  className={`flex flex-col justify-between gap-3 rounded-xl border p-4 text-xs ${
                    isFailed
                      ? 'border-red-900/70 bg-red-950/20'
                      : 'border-white/10 bg-[#0D121A]/85'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          {doc.docType === 'code' ? (
                            <Code2 className="h-4 w-4 shrink-0 text-[#38BDF8]" />
                          ) : (
                            <FileText className="h-4 w-4 shrink-0 text-[#34D399]" />
                          )}
                          <h4 className="truncate text-sm font-semibold text-white">{doc.title}</h4>
                        </div>
                        <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-400">
                          {doc.docType.toUpperCase()} · {formatBytes(doc.fileSizeBytes || doc.charCount)}
                          {doc.pageCount ? ` · ${doc.pageCount} pg` : ''}
                          {` · ${doc.chunkCount} chunks`}
                          {` · ${doc.collection || 'General'}`}
                          {` · ${new Date(doc.createdAt).toLocaleDateString()}`}
                        </p>
                      </div>

                      <span
                        className={`shrink-0 font-mono text-[11px] font-semibold uppercase ${
                          isReady
                            ? 'text-[#34D399]'
                            : isFailed
                              ? 'text-red-400'
                              : 'text-[#38BDF8]'
                        }`}
                      >
                        {doc.status}
                      </span>
                    </div>

                    {isFailed && doc.errorMessage ? (
                      <div className="flex items-start gap-2 rounded-lg border border-red-900/60 bg-[#0D121A]/85 p-2.5 text-red-300">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
                        <span>{doc.errorMessage}</span>
                      </div>
                    ) : (
                      <p className="line-clamp-2 rounded-lg bg-white/[0.03] p-2.5 font-mono text-[11px] text-zinc-400">
                        {doc.preview || 'No preview available.'}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2.5">
                    <button
                      type="button"
                      disabled={loadingInspect}
                      onClick={() => void openInspect(doc.id)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-zinc-200 hover:border-[#10B981] hover:text-[#34D399]"
                    >
                      <Eye className="h-3.5 w-3.5" /> Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => void openEdit(doc)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-zinc-200 hover:border-[#38BDF8] hover:text-[#38BDF8]"
                    >
                      <Edit3 className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      disabled={busyDocId === doc.id}
                      onClick={() => void reprocessDoc(doc.id)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-zinc-200 hover:border-[#10B981] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${busyDocId === doc.id ? 'animate-spin' : ''}`} />
                      Reprocess
                    </button>
                    <button
                      type="button"
                      disabled={busyDocId === doc.id}
                      onClick={() => void deleteDoc(doc.id)}
                      className="ml-auto inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-900/60 px-2.5 py-1 text-red-400 hover:bg-red-950/35 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Inspect / Chunks Preview Modal */}
      {inspectDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#080B10]/90 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="neon-glow-card flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <h4 className="font-display text-base font-semibold text-white">{inspectDoc.doc.title}</h4>
                <p className="font-mono text-xs tabular-nums text-zinc-400">
                  {inspectDoc.doc.fileName} · {inspectDoc.chunks.length} indexed chunks
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectDoc(null)}
                className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="my-4 space-y-3 overflow-y-auto pr-1 text-xs">
              {inspectDoc.chunks.length === 0 ? (
                <p className="text-zinc-400">
                  {inspectDoc.doc.errorMessage || 'No indexed chunks exist for this document yet.'}
                </p>
              ) : (
                inspectDoc.chunks.map((c) => (
                  <div key={c.id} className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3">
                    <p className="font-mono text-[11px] text-[#34D399]">
                      Chunk #{c.chunkIndex + 1}
                      {c.pageNumber ? ` · Page ${c.pageNumber}` : ''} · ~{c.tokenEstimate} tokens
                    </p>
                    <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-zinc-200">{c.content}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Document Modal */}
      {editingDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#080B10]/90 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={saveEditDoc}
            className="neon-glow-card w-full max-w-xl space-y-4 rounded-2xl p-5 sm:p-6"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h4 className="font-display text-base font-semibold text-white">Edit Knowledge Document</h4>
              <button
                type="button"
                onClick={() => setEditingDoc(null)}
                className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Title</label>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Collection</label>
                <input
                  value={editCollection}
                  onChange={(e) => setEditCollection(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-400">Extracted Text / Content</label>
              <textarea
                rows={9}
                value={editContent}
                onChange={(e) => setEditContent(e.target.value)}
                className="glass-input w-full rounded-xl p-3 font-mono text-xs text-white"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-white/10 pt-3">
              <button
                type="button"
                onClick={() => setEditingDoc(null)}
                className="min-h-[40px] rounded-xl border border-white/15 px-4 py-2 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="neon-glow-btn min-h-[40px] rounded-xl bg-[#10B981] px-5 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-50"
              >
                {savingEdit ? 'Re-Indexing...' : 'Save & Re-Index'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
