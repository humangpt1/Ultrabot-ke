import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Download,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Trash2,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { CompactListSkeleton } from './LoadingSkeletons';

type ToolsTab = 'contacts' | 'statuses' | 'schedules' | 'settings';

interface ContactRecord {
  id: string;
  primaryJid: string;
  lidJid: string | null;
  phoneJid: string | null;
  phoneNumber: string | null;
  displayName: string | null;
  verifiedName: string | null;
  notifyName: string | null;
  isGroup: boolean;
  resolutionStatus: 'resolved' | 'unresolved_lid' | 'group';
  statusWatchMode: 'default' | 'watch' | 'exclude';
  customNotes: string | null;
  lastSeenAt: string | null;
}

interface StatusPreferences {
  enabled: boolean;
  monitorMode: 'all' | 'selected' | 'exclude';
  autoDownloadToOwner: boolean;
  notifyOnStatus: boolean;
  filterImages: boolean;
  filterVideos: boolean;
  filterTexts: boolean;
}

interface StatusItemRecord {
  id: string;
  senderRawJid: string;
  senderResolvedJid: string | null;
  senderPhoneNumber: string | null;
  senderName: string | null;
  mediaType: 'text' | 'image' | 'video' | 'audio';
  textContent: string | null;
  caption: string | null;
  downloadedToOwner: boolean;
  postedAt: string;
  expiresAt: string;
}

interface ScheduledMessageRecord {
  id: string;
  remoteJid: string;
  content: string;
  sendAt: string;
  recurrence: 'none' | 'daily' | 'weekly';
  status: string;
  lastError: string | null;
}

interface RetryRow {
  id: string;
  remoteJid: string;
  content: string;
  status: string;
  attempts?: number;
  retryCount?: number;
  lastError?: string | null;
  errorMessage?: string | null;
  createdAt: string;
}

interface UserBotSettings {
  commandPrefix: string;
  aiEnabled: boolean;
  autoReplyEnabled: boolean;
  aiModel: string | null;
  language: string;
  responseStyle: 'concise' | 'natural' | 'detailed';
  flirtLevel: 'off' | 'subtle' | 'playful' | 'romantic';
  personaGender: 'neutral' | 'female' | 'male' | 'custom';
  personaAge: number | null;
  memoryEnabled: boolean;
  groupManagementEnabled: boolean;
  welcomeEnabled: boolean;
  welcomeMessage: string | null;
  goodbyeEnabled: boolean;
  goodbyeMessage: string | null;
  antiLinkEnabled: boolean;
  antiSpamEnabled: boolean;
  maxWarnings: number;
  statusViewerEnabled: boolean;
  mediaToolsEnabled: boolean;
  schedulingEnabled: boolean;
  utilitiesEnabled: boolean;
}

export default function WhatsAppToolsPanel({
  refreshNonce = 0,
}: {
  refreshNonce?: number;
}) {
  const [subTab, setSubTab] = useState<ToolsTab>('contacts');
  const [upgradeRequired, setUpgradeRequired] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Contacts & LID state
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [contactStats, setContactStats] = useState({ total: 0, resolved: 0, unresolvedLid: 0, groups: 0 });
  const [contactSearch, setContactSearch] = useState('');
  const [contactFilter, setContactFilter] = useState<'all' | 'resolved' | 'unresolved_lid' | 'group'>('all');
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [syncingContacts, setSyncingContacts] = useState(false);
  const [updatingContactId, setUpdatingContactId] = useState<string | null>(null);

  // Status viewer state
  const [statuses, setStatuses] = useState<StatusItemRecord[]>([]);
  const [statusPrefs, setStatusPrefs] = useState<StatusPreferences | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'image' | 'video' | 'text'>('all');
  const [loadingStatuses, setLoadingStatuses] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [downloadingStatusId, setDownloadingStatusId] = useState<string | null>(null);

  // Schedules & retries state
  const [schedules, setSchedules] = useState<ScheduledMessageRecord[]>([]);
  const [retries, setRetries] = useState<RetryRow[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [schedTo, setSchedTo] = useState('');
  const [schedContent, setSchedContent] = useState('');
  const [schedSendAt, setSchedSendAt] = useState('');
  const [schedRecurrence, setSchedRecurrence] = useState<'none' | 'daily' | 'weekly'>('none');
  const [creatingSchedule, setCreatingSchedule] = useState(false);
  const [busyQueueId, setBusyQueueId] = useState<string | null>(null);

  // Bot automation settings
  const [settings, setSettings] = useState<UserBotSettings | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const handleApiErr = useCallback((err: unknown, fallback: string) => {
    const msg = err instanceof Error ? err.message : fallback;
    if (/upgrade|v3\.0\.0|external worker/i.test(msg)) {
      setUpgradeRequired(true);
    }
    setError(msg);
  }, []);

  const loadContacts = useCallback(async () => {
    setLoadingContacts(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (contactSearch.trim()) qs.set('search', contactSearch.trim());
      if (contactFilter !== 'all') qs.set('resolutionStatus', contactFilter);
      const res = await apiFetch<{
        contacts?: ContactRecord[];
        stats?: { total: number; resolved: number; unresolvedLid: number; groups: number };
      }>(`/api/whatsapp/contacts?${qs.toString()}`);
      setUpgradeRequired(false);
      setContacts(res.contacts || []);
      if (res.stats) setContactStats(res.stats);
    } catch (err) {
      handleApiErr(err, 'Unable to load WhatsApp contacts');
    } finally {
      setLoadingContacts(false);
    }
  }, [contactFilter, contactSearch, handleApiErr]);

  const loadStatuses = useCallback(async () => {
    setLoadingStatuses(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('mediaType', statusFilter);
      const res = await apiFetch<{
        statuses?: StatusItemRecord[];
        preferences?: StatusPreferences | null;
      }>(`/api/whatsapp/statuses?${qs.toString()}`);
      setUpgradeRequired(false);
      setStatuses(res.statuses || []);
      if (res.preferences) setStatusPrefs(res.preferences);
    } catch (err) {
      handleApiErr(err, 'Unable to load status viewer');
    } finally {
      setLoadingStatuses(false);
    }
  }, [statusFilter, handleApiErr]);

  const loadSchedulesAndRetries = useCallback(async () => {
    setLoadingSchedules(true);
    setError('');
    try {
      const [sRes, rRes] = await Promise.all([
        apiFetch<{ schedules?: ScheduledMessageRecord[] }>('/api/whatsapp/schedules'),
        apiFetch<{ retries?: RetryRow[] }>('/api/whatsapp/retries'),
      ]);
      setUpgradeRequired(false);
      setSchedules(sRes.schedules || []);
      setRetries(rRes.retries || []);
    } catch (err) {
      handleApiErr(err, 'Unable to load schedules & retries');
    } finally {
      setLoadingSchedules(false);
    }
  }, [handleApiErr]);

  const loadSettings = useCallback(async () => {
    setLoadingSettings(true);
    setError('');
    try {
      const res = await apiFetch<{ settings?: UserBotSettings }>('/api/whatsapp/settings');
      setUpgradeRequired(false);
      if (res.settings) setSettings(res.settings);
    } catch (err) {
      handleApiErr(err, 'Unable to load bot module settings');
    } finally {
      setLoadingSettings(false);
    }
  }, [handleApiErr]);

  useEffect(() => {
    if (subTab === 'contacts') void loadContacts();
    else if (subTab === 'statuses') void loadStatuses();
    else if (subTab === 'schedules') void loadSchedulesAndRetries();
    else if (subTab === 'settings') void loadSettings();
  }, [subTab, refreshNonce, loadContacts, loadStatuses, loadSchedulesAndRetries, loadSettings]);

  async function syncContacts() {
    setSyncingContacts(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{
        syncedContacts?: number;
        syncedGroups?: number;
        retroactivelyResolved?: number;
      }>('/api/whatsapp/contacts', { method: 'POST', body: JSON.stringify({}) });
      setNotice(
        `Synced ${res.syncedContacts ?? 0} contacts, ${res.syncedGroups ?? 0} groups (${res.retroactivelyResolved ?? 0} LIDs resolved).`
      );
      await loadContacts();
    } catch (err) {
      handleApiErr(err, 'Contact sync failed');
    } finally {
      setSyncingContacts(false);
    }
  }

  async function updateContactWatch(idOrJid: string, statusWatchMode: 'default' | 'watch' | 'exclude') {
    setUpdatingContactId(idOrJid);
    setError('');
    try {
      await apiFetch('/api/whatsapp/contacts', {
        method: 'PATCH',
        body: JSON.stringify({ idOrJid, statusWatchMode }),
      });
      setContacts((prev) =>
        prev.map((c) => (c.id === idOrJid || c.primaryJid === idOrJid ? { ...c, statusWatchMode } : c))
      );
    } catch (err) {
      handleApiErr(err, 'Unable to update contact watch mode');
    } finally {
      setUpdatingContactId(null);
    }
  }

  async function patchStatusPrefs(patch: Partial<StatusPreferences>) {
    if (!statusPrefs) return;
    setSavingPrefs(true);
    setError('');
    try {
      const res = await apiFetch<{ preferences?: StatusPreferences }>('/api/whatsapp/statuses', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setStatusPrefs(res.preferences || { ...statusPrefs, ...patch });
      setNotice('Status viewer preferences updated.');
    } catch (err) {
      handleApiErr(err, 'Failed to update status preferences');
    } finally {
      setSavingPrefs(false);
    }
  }

  async function downloadStatusToOwner(statusId: string) {
    setDownloadingStatusId(statusId);
    setError('');
    try {
      await apiFetch('/api/whatsapp/statuses', {
        method: 'POST',
        body: JSON.stringify({ statusId }),
      });
      setStatuses((prev) => prev.map((s) => (s.id === statusId ? { ...s, downloadedToOwner: true } : s)));
      setNotice('Status downloaded to your WhatsApp self-chat.');
    } catch (err) {
      handleApiErr(err, 'Status download failed');
    } finally {
      setDownloadingStatusId(null);
    }
  }

  async function createSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!schedTo.trim() || !schedContent.trim() || !schedSendAt) return;
    setCreatingSchedule(true);
    setError('');
    try {
      const isoSendAt = new Date(schedSendAt).toISOString();
      await apiFetch('/api/whatsapp/schedules', {
        method: 'POST',
        body: JSON.stringify({
          to: schedTo.trim(),
          content: schedContent.trim(),
          sendAt: isoSendAt,
          recurrence: schedRecurrence,
        }),
      });
      setSchedTo('');
      setSchedContent('');
      setSchedSendAt('');
      setNotice('Scheduled message queued.');
      await loadSchedulesAndRetries();
    } catch (err) {
      handleApiErr(err, 'Unable to create schedule');
    } finally {
      setCreatingSchedule(false);
    }
  }

  async function cancelSchedule(id: string) {
    setBusyQueueId(id);
    try {
      await apiFetch(`/api/whatsapp/schedules?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      setSchedules((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      handleApiErr(err, 'Unable to cancel schedule');
    } finally {
      setBusyQueueId(null);
    }
  }

  async function handleRetryAction(id: string, mode: 'retry' | 'cancel') {
    setBusyQueueId(id);
    try {
      if (mode === 'retry') {
        await apiFetch('/api/whatsapp/retries', { method: 'POST', body: JSON.stringify({ id }) });
        setNotice('Retry queued immediately.');
      } else {
        await apiFetch(`/api/whatsapp/retries?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      await loadSchedulesAndRetries();
    } catch (err) {
      handleApiErr(err, 'Retry action failed');
    } finally {
      setBusyQueueId(null);
    }
  }

  async function saveWorkerSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    setError('');
    try {
      const res = await apiFetch<{ settings?: UserBotSettings }>('/api/whatsapp/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      if (res.settings) setSettings(res.settings);
      setNotice('WhatsApp .menu & automation settings saved to worker.');
    } catch (err) {
      handleApiErr(err, 'Failed to save bot module settings');
    } finally {
      setSavingSettings(false);
    }
  }

  return (
    <section className="glass-card rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
        <div>
          <h3 className="font-display text-sm font-semibold text-white">
            WhatsApp Directory, Status Viewer &amp; Automation
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400">
            Manage synced contacts, 24h status monitoring, scheduled broadcasts, and modular `.menu` commands.
          </p>
        </div>

        <div className="flex flex-wrap gap-1 rounded-xl border border-white/10 bg-black/50 p-1 text-xs">
          {(
            [
              { id: 'contacts', label: 'Contacts & LIDs', icon: <Users className="h-3.5 w-3.5" /> },
              { id: 'statuses', label: 'Status Viewer', icon: <Eye className="h-3.5 w-3.5" /> },
              { id: 'schedules', label: 'Schedules & Retries', icon: <CalendarClock className="h-3.5 w-3.5" /> },
              { id: 'settings', label: 'Modules & .menu', icon: <Settings2 className="h-3.5 w-3.5" /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                subTab === t.id
                  ? 'bg-[#00FF88] font-semibold text-black'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <p className="mt-3 rounded-xl border border-[#00FF88]/40 bg-[#00FF88]/10 px-3.5 py-2 text-xs text-[#00FF88]">
          {notice}
        </p>
      )}

      {upgradeRequired ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-600/40 bg-amber-950/25 p-4 text-xs text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <div>
              <p className="font-semibold text-white">Worker v3.0.0 Endpoints Not Active Yet</p>
              <p className="mt-0.5 text-zinc-300">
                {error || 'Connect or update your external WhatsApp worker to v3.0.0 to unlock live Contacts/LID sync, Status Viewer, Schedules, and `.menu` module controls.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setUpgradeRequired(false);
              if (subTab === 'contacts') void loadContacts();
              else if (subTab === 'statuses') void loadStatuses();
              else if (subTab === 'schedules') void loadSchedulesAndRetries();
              else void loadSettings();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/50 px-3 py-1.5 font-medium text-white hover:border-[#00FF88]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry Check
          </button>
        </div>
      ) : (
        error && (
          <p className="mt-3 rounded-xl border border-red-900/60 bg-red-950/35 px-3.5 py-2 text-xs text-red-400">
            {error}
          </p>
        )
      )}

      {/* CONTACTS & LID DIRECTORY */}
      {subTab === 'contacts' && !upgradeRequired && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {(
                [
                  { id: 'all', label: `All (${contactStats.total})` },
                  { id: 'resolved', label: `Resolved (${contactStats.resolved})` },
                  { id: 'unresolved_lid', label: `Unresolved LID (${contactStats.unresolvedLid})` },
                  { id: 'group', label: `Groups (${contactStats.groups})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setContactFilter(f.id)}
                  className={`rounded-lg px-2.5 py-1 font-medium tabular-nums ${
                    contactFilter === f.id
                      ? 'bg-[#00FF88]/20 text-[#00FF88] ring-1 ring-[#00FF88]/40'
                      : 'border border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-zinc-500" />
                <input
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  placeholder="Search contact or phone..."
                  className="glass-input h-8 rounded-lg pr-3 pl-8 text-xs text-white"
                />
              </div>
              <button
                type="button"
                disabled={syncingContacts}
                onClick={() => void syncContacts()}
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#00FF88] px-3 text-xs font-semibold text-black disabled:opacity-50"
              >
                {syncingContacts ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                {syncingContacts ? 'Syncing...' : 'Sync Contacts'}
              </button>
            </div>
          </div>

          {loadingContacts ? (
            <CompactListSkeleton rows={4} />
          ) : contacts.length === 0 ? (
            <p className="rounded-xl border border-white/10 bg-black/40 p-6 text-center text-xs text-zinc-500">
              No contacts synced yet. Link WhatsApp and click Sync Contacts.
            </p>
          ) : (
            <div className="max-h-[340px] divide-y divide-white/[0.06] overflow-y-auto rounded-xl border border-white/10 bg-black/45 text-xs">
              {contacts.map((c) => {
                const display = c.displayName || c.verifiedName || c.notifyName || (c.phoneNumber ? `+${c.phoneNumber}` : 'WhatsApp Contact');
                return (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{display}</p>
                      <p className="font-mono text-[11px] text-zinc-400">
                        {c.isGroup
                          ? 'WhatsApp Group'
                          : c.resolutionStatus === 'unresolved_lid' || !c.phoneNumber
                            ? 'Unresolved LID (awaiting phone mapping)'
                            : `+${c.phoneNumber}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {updatingContactId === c.id && <Loader2 className="h-3 w-3 animate-spin text-[#00FF88]" />}
                      <select
                        value={c.statusWatchMode}
                        disabled={updatingContactId === c.id}
                        onChange={(e) =>
                          void updateContactWatch(c.id, e.target.value as 'default' | 'watch' | 'exclude')
                        }
                        aria-label={`Status watch mode for ${display}`}
                        className="glass-input h-7 rounded-md px-2 text-[11px] text-white"
                      >
                        <option value="default">Status: Default</option>
                        <option value="watch">Status: Watch</option>
                        <option value="exclude">Status: Exclude</option>
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* PRIORITY STATUS VIEWER */}
      {subTab === 'statuses' && !upgradeRequired && (
        <div className="mt-4 space-y-4">
          {statusPrefs && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/45 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={statusPrefs.monitorMode}
                  disabled={savingPrefs}
                  onChange={(e) =>
                    void patchStatusPrefs({ monitorMode: e.target.value as 'all' | 'selected' | 'exclude' })
                  }
                  className="glass-input h-8 rounded-lg px-2.5 text-xs text-white"
                >
                  <option value="all">Monitor: All Contacts</option>
                  <option value="selected">Monitor: Watched Only</option>
                  <option value="exclude">Monitor: Exclude List</option>
                </select>
                <label className="inline-flex items-center gap-1.5 text-zinc-300">
                  <input
                    type="checkbox"
                    checked={statusPrefs.autoDownloadToOwner}
                    disabled={savingPrefs}
                    onChange={(e) => void patchStatusPrefs({ autoDownloadToOwner: e.target.checked })}
                  />
                  Auto-download to self-chat
                </label>
                <label className="inline-flex items-center gap-1.5 text-zinc-300">
                  <input
                    type="checkbox"
                    checked={statusPrefs.notifyOnStatus}
                    disabled={savingPrefs}
                    onChange={(e) => void patchStatusPrefs({ notifyOnStatus: e.target.checked })}
                  />
                  Notify me
                </label>
              </div>

              <div className="flex items-center gap-1">
                {(['all', 'image', 'video', 'text'] as const).map((mf) => (
                  <button
                    key={mf}
                    type="button"
                    onClick={() => setStatusFilter(mf)}
                    className={`rounded-md px-2 py-1 text-[11px] capitalize ${
                      statusFilter === mf ? 'bg-[#00FF88] font-semibold text-black' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {mf}
                  </button>
                ))}
              </div>
            </div>
          )}

          {loadingStatuses ? (
            <CompactListSkeleton rows={4} />
          ) : statuses.length === 0 ? (
            <p className="rounded-xl border border-white/10 bg-black/40 p-6 text-center text-xs text-zinc-500">
              No active 24h status updates captured yet. View-once protected statuses are automatically skipped for privacy.
            </p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {statuses.map((st) => (
                <div key={st.id} className="flex flex-col justify-between gap-2 rounded-xl border border-white/10 bg-black/45 p-3.5 text-xs">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold text-white">
                        {st.senderName || (st.senderPhoneNumber ? `+${st.senderPhoneNumber}` : 'Unresolved LID')}
                      </span>
                      <span className="font-mono text-[10px] uppercase text-[#00A3FF]">{st.mediaType}</span>
                    </div>
                    {(st.caption || st.textContent) && (
                      <p className="mt-1.5 line-clamp-2 text-zinc-300">{st.caption || st.textContent}</p>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                    <span className="font-mono text-[10px] tabular-nums text-zinc-500">
                      {new Date(st.postedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <button
                      type="button"
                      disabled={downloadingStatusId === st.id}
                      onClick={() => void downloadStatusToOwner(st.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#00FF88]/40 px-2.5 py-1 text-[11px] font-medium text-[#00FF88] hover:bg-[#00FF88] hover:text-black disabled:opacity-50"
                    >
                      {downloadingStatusId === st.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : st.downloadedToOwner ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Download className="h-3 w-3" />
                      )}
                      {st.downloadedToOwner ? 'Sent to Self-Chat' : 'Send to My WhatsApp'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SCHEDULES & RETRIES */}
      {subTab === 'schedules' && !upgradeRequired && (
        <div className="mt-4 space-y-4">
          <form onSubmit={createSchedule} className="grid gap-2.5 rounded-xl border border-white/10 bg-black/45 p-3.5 sm:grid-cols-12">
            <input
              required
              placeholder="Recipient phone (e.g. 254712345678)"
              value={schedTo}
              onChange={(e) => setSchedTo(e.target.value)}
              className="glass-input h-9 rounded-lg px-3 font-mono text-xs text-white sm:col-span-4"
            />
            <input
              type="datetime-local"
              required
              value={schedSendAt}
              onChange={(e) => setSchedSendAt(e.target.value)}
              className="glass-input h-9 rounded-lg px-2.5 text-xs text-white sm:col-span-3"
            />
            <select
              value={schedRecurrence}
              onChange={(e) => setSchedRecurrence(e.target.value as 'none' | 'daily' | 'weekly')}
              className="glass-input h-9 rounded-lg px-2.5 text-xs text-white sm:col-span-2"
            >
              <option value="none">Once</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
            <button
              type="submit"
              disabled={creatingSchedule}
              className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-[#00FF88] px-3 text-xs font-semibold text-black sm:col-span-3 disabled:opacity-50"
            >
              {creatingSchedule ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarClock className="h-3.5 w-3.5" />}
              Schedule Message
            </button>
            <input
              required
              placeholder="Message text to send automatically..."
              value={schedContent}
              onChange={(e) => setSchedContent(e.target.value)}
              className="glass-input h-9 rounded-lg px-3 text-xs text-white sm:col-span-12"
            />
          </form>

          {loadingSchedules ? (
            <CompactListSkeleton rows={4} />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-white/10 bg-black/45 p-3.5 text-xs">
                <p className="font-semibold text-white">Scheduled Messages ({schedules.length})</p>
                {schedules.length === 0 ? (
                  <p className="py-4 text-zinc-500">No scheduled messages queued.</p>
                ) : (
                  <div className="max-h-56 divide-y divide-white/[0.06] overflow-y-auto">
                    {schedules.map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-white">
                            {s.remoteJid.replace(/@.+$/, '')} · <span className="text-[#00FF88]">{s.status}</span>
                          </p>
                          <p className="truncate text-zinc-400">{s.content}</p>
                          <p className="font-mono text-[10px] tabular-nums text-zinc-500">
                            {new Date(s.sendAt).toLocaleString()} ({s.recurrence})
                          </p>
                        </div>
                        {s.status === 'pending' && (
                          <button
                            type="button"
                            disabled={busyQueueId === s.id}
                            onClick={() => void cancelSchedule(s.id)}
                            className="rounded border border-red-900/60 p-1.5 text-red-400 hover:bg-red-950/40"
                            aria-label="Cancel schedule"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-white/10 bg-black/45 p-3.5 text-xs">
                <p className="font-semibold text-white">Failed Delivery Retries ({retries.length})</p>
                {retries.length === 0 ? (
                  <p className="py-4 text-zinc-500">All outbound deliveries clean.</p>
                ) : (
                  <div className="max-h-56 divide-y divide-white/[0.06] overflow-y-auto">
                    {retries.map((r) => (
                      <div key={r.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-white">
                            {r.remoteJid.replace(/@.+$/, '')} · <span className="text-amber-300">{r.status}</span>
                          </p>
                          <p className="truncate text-zinc-400">{r.content}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={busyQueueId === r.id}
                            onClick={() => void handleRetryAction(r.id, 'retry')}
                            className="inline-flex items-center gap-1 rounded border border-[#00FF88]/40 px-2 py-1 text-[11px] text-[#00FF88]"
                          >
                            <RotateCcw className="h-3 w-3" /> Retry
                          </button>
                          <button
                            type="button"
                            disabled={busyQueueId === r.id}
                            onClick={() => void handleRetryAction(r.id, 'cancel')}
                            className="rounded border border-white/15 p-1 text-zinc-400 hover:text-red-400"
                            aria-label="Dismiss failed retry"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* BOT MODULAR SETTINGS */}
      {subTab === 'settings' && !upgradeRequired && (
        <div className="mt-4">
          {loadingSettings || !settings ? (
            <CompactListSkeleton rows={5} />
          ) : (
            <form onSubmit={saveWorkerSettings} className="space-y-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-zinc-400">Command Prefix</label>
                  <input
                    value={settings.commandPrefix}
                    maxLength={3}
                    onChange={(e) => setSettings({ ...settings, commandPrefix: e.target.value })}
                    className="glass-input h-9 w-full rounded-lg px-3 font-mono text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Response Style</label>
                  <select
                    value={settings.responseStyle}
                    onChange={(e) =>
                      setSettings({ ...settings, responseStyle: e.target.value as 'concise' | 'natural' | 'detailed' })
                    }
                    className="glass-input h-9 w-full rounded-lg px-2.5 text-white"
                  >
                    <option value="concise">Concise</option>
                    <option value="natural">Natural</option>
                    <option value="detailed">Detailed</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Flirt Mode</label>
                  <select
                    value={settings.flirtLevel}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        flirtLevel: e.target.value as 'off' | 'subtle' | 'playful' | 'romantic',
                      })
                    }
                    className="glass-input h-9 w-full rounded-lg px-2.5 text-white"
                  >
                    <option value="off">Off</option>
                    <option value="subtle">Subtle</option>
                    <option value="playful">Playful</option>
                    <option value="romantic">Romantic</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Max Warnings Before Kick</label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={settings.maxWarnings}
                    onChange={(e) => setSettings({ ...settings, maxWarnings: Number(e.target.value) })}
                    className="glass-input h-9 w-full rounded-lg px-3 font-mono text-white"
                  />
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {(
                  [
                    ['aiEnabled', 'AI Assistant'],
                    ['autoReplyEnabled', 'Auto-Reply DMs'],
                    ['memoryEnabled', 'Contact Memory'],
                    ['statusViewerEnabled', 'Status Viewer (.status)'],
                    ['groupManagementEnabled', 'Group Moderation'],
                    ['welcomeEnabled', 'Group Welcome Msg'],
                    ['goodbyeEnabled', 'Group Goodbye Msg'],
                    ['antiLinkEnabled', 'Group Anti-Link'],
                    ['antiSpamEnabled', 'Group Anti-Spam'],
                    ['mediaToolsEnabled', 'Media & Stickers'],
                    ['schedulingEnabled', 'Schedules (.schedule)'],
                    ['utilitiesEnabled', 'Weather / Calc / Polls'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-black/45 px-3 py-2 text-zinc-200 hover:border-[#00FF88]/40"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings[key])}
                      onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })}
                    />
                  </label>
                ))}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#00FF88] px-4 py-2 text-xs font-semibold text-black disabled:opacity-50"
                >
                  {savingSettings ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  {savingSettings ? 'Saving Settings...' : 'Save Bot Modules'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
