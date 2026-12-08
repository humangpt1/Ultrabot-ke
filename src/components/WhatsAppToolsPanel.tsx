import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  CalendarClock,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { CompactListSkeleton } from './LoadingSkeletons';

type ToolsTab = 'contacts' | 'statuses' | 'vaults' | 'schedules' | 'settings';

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
  autoViewStatus?: boolean;
  autoReactStatus?: boolean;
  statusReactionEmojis?: string[];
  statusReactionMode?: 'single' | 'rotate' | 'random';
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
  viewedByBot?: boolean;
  reactedEmoji?: string | null;
  downloadedToOwner: boolean;
  postedAt: string;
  expiresAt: string;
}

interface StatusReactionLog {
  id: string;
  statusItemId?: string | null;
  senderJid: string;
  senderName: string | null;
  emoji: string;
  source: 'auto' | 'manual';
  statusPreview: string | null;
  createdAt: string;
}

interface ViewOnceItem {
  id: string;
  waMessageId: string;
  chatJid: string;
  senderJid: string;
  senderName: string | null;
  mediaType: 'image' | 'video' | 'audio';
  caption: string | null;
  mimetype: string | null;
  fileLength: number | null;
  mediaDataUrl?: string | null;
  forwardedToOwner: boolean;
  capturedAt: string;
}

interface AntiDeleteItem {
  id: string;
  waMessageId: string;
  chatJid: string;
  chatLabel: string | null;
  senderJid: string;
  senderName: string | null;
  mediaType: string;
  textContent: string | null;
  mimetype: string | null;
  fileName: string | null;
  mediaDataUrl?: string | null;
  deletedAt: string;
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
  botMode?: 'public' | 'private';
  menuStyle?: 1 | 2;
  ownerName?: string | null;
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
  antiDeleteEnabled?: boolean;
  viewOnceEnabled?: boolean;
  viewOnceAutoSave?: boolean;
  maxWarnings: number;
  statusViewerEnabled: boolean;
  mediaToolsEnabled: boolean;
  schedulingEnabled: boolean;
  utilitiesEnabled: boolean;
}

interface CommandCategorySpec {
  id: string;
  title: string;
  commands: Array<{ cmd: string; desc: string }>;
}

const COMMAND_CATEGORIES: CommandCategorySpec[] = [
  {
    id: 'OWNER',
    title: 'Owner & Bot Modes',
    commands: [
      { cmd: 'mode public', desc: 'Allow everyone to run public bot commands' },
      { cmd: 'mode private', desc: 'Restrict commands to bot owner only' },
      { cmd: 'setmenu 2', desc: 'Use boxed quote card menu (Style 2)' },
      { cmd: 'setmenu 1', desc: 'Use compact clean menu (Style 1)' },
      { cmd: 'setownername khamic inc', desc: 'Update owner label displayed in menu' },
      { cmd: 'setprefix .', desc: 'Change command prefix (., !, /, #)' },
      { cmd: 'setbotname', desc: 'Set custom bot display name' },
      { cmd: 'pair 254712345678', desc: 'Generate 8-digit pairing code' },
      { cmd: 'alwaysonline on', desc: 'Maintain continuous online presence' },
      { cmd: 'block', desc: 'Block a user from bot replies' },
      { cmd: 'unblock', desc: 'Unblock a user for bot replies' },
    ],
  },
  {
    id: 'AI',
    title: 'AI & Memory',
    commands: [
      { cmd: 'ai', desc: 'Ask the active AI model directly' },
      { cmd: 'aimenu', desc: 'Open AI and personality commands' },
      { cmd: 'reset', desc: 'Clear conversation context for current chat' },
      { cmd: 'remember', desc: 'Save a custom memory note for this contact' },
      { cmd: 'memories', desc: 'Inspect saved conversation memories' },
      { cmd: 'summarize', desc: 'Summarize recent messages in thread' },
    ],
  },
  {
    id: 'STATUS',
    title: 'Status Viewer & Reactions',
    commands: [
      { cmd: 'status', desc: 'View active 24h status updates' },
      { cmd: 'statusmenu', desc: 'Open status automation commands' },
      { cmd: 'autoview on', desc: 'Toggle automatic status viewing' },
      { cmd: 'autoreact on', desc: 'Toggle automatic emoji reactions on statuses' },
      { cmd: 'status emojis ❤️ 🔥 😍', desc: 'Set reaction emoji list' },
      { cmd: 'status react 1 ❤️', desc: 'React manually to a listed status' },
      { cmd: 'status reactions', desc: 'View status reaction history' },
      { cmd: 'savestatus', desc: 'Forward latest status media to self-chat' },
      { cmd: 'autostatusview', desc: 'Auto-view all status broadcasts' },
    ],
  },
  {
    id: 'ADMIN',
    title: 'Group Admin & Security',
    commands: [
      { cmd: 'adminmenu', desc: 'Show group administration tools' },
      { cmd: 'hidetag', desc: 'Notify all group members cleanly' },
      { cmd: 'mute', desc: 'Lock group chat to admins only' },
      { cmd: 'unmute', desc: 'Allow all participants to message' },
      { cmd: 'getgdesc', desc: 'Show current group metadata & description' },
      { cmd: 'setgname', desc: 'Rename the current WhatsApp group' },
      { cmd: 'setgdesc', desc: 'Update group description' },
      { cmd: 'warn', desc: 'Issue a moderation warning' },
      { cmd: 'kick', desc: 'Remove user from group' },
    ],
  },
  {
    id: 'AUTOMATION',
    title: 'Anti-Delete & Protection',
    commands: [
      { cmd: 'automationmenu', desc: 'List automation & protection commands' },
      { cmd: 'antidelete on', desc: 'Recover revoked messages & media' },
      { cmd: 'antidelete off', desc: 'Disable deleted message recovery' },
      { cmd: 'antilink on', desc: 'Enable group invite link guard' },
      { cmd: 'antispam on', desc: 'Enable anti-flood protection' },
      { cmd: 'welcome on', desc: 'Toggle automatic group welcome messages' },
    ],
  },
  {
    id: 'MEDIA',
    title: 'View-Once & Media Vault',
    commands: [
      { cmd: 'vv', desc: 'Open/unwrap view-once photo, video, or audio' },
      { cmd: 'vv list', desc: 'List captured view-once vault items' },
      { cmd: 'vv save 1', desc: 'Send captured view-once item #1 to self-chat' },
      { cmd: 'viewonce', desc: 'Alias for view-once media inspector' },
      { cmd: 'mediamenu', desc: 'Show media & sticker commands' },
      { cmd: 'dl', desc: 'Inspect/download public link media' },
      { cmd: 'del', desc: 'Delete bot message cleanly' },
      { cmd: 'forward', desc: 'Forward replied message cleanly' },
    ],
  },
  {
    id: 'SCHEDULING',
    title: 'Schedules & Delivery',
    commands: [
      { cmd: 'schedulemenu', desc: 'Open scheduled messaging commands' },
      { cmd: 'schedule', desc: 'Queue a timed or recurring WhatsApp message' },
      { cmd: 'schedules', desc: 'List active pending schedules' },
      { cmd: 'pinmsg', desc: 'Pin a message inside a chat' },
      { cmd: 'unpinmsg', desc: 'Unpin a pinned message' },
    ],
  },
  {
    id: 'GENERAL',
    title: 'General & Diagnostics',
    commands: [
      { cmd: 'menu', desc: 'Display interactive main command menu' },
      { cmd: 'allmenu', desc: 'Display complete 87-command catalog' },
      { cmd: 'generalmenu', desc: 'Show general bot utilities' },
      { cmd: 'ping', desc: 'Check live worker & socket latency' },
      { cmd: 'alive', desc: 'Confirm bot uptime and health' },
      { cmd: 'uptime', desc: 'Inspect continuous worker uptime' },
      { cmd: 'botinfo', desc: 'View bot version, mode, and config' },
      { cmd: 'owner', desc: 'Show bot owner contact card' },
    ],
  },
  {
    id: 'TOOLS',
    title: 'Tools & WhatsApp Lookup',
    commands: [
      { cmd: 'utilmenu', desc: 'Open utility & lookup commands' },
      { cmd: 'jid', desc: 'Print canonical WhatsApp JID' },
      { cmd: 'lid', desc: 'Inspect LID-to-phone mapping status' },
      { cmd: 'checkwa', desc: 'Verify whether a number is on WhatsApp' },
      { cmd: 'wame', desc: 'Generate direct wa.me chat link' },
      { cmd: 'getpp', desc: 'Fetch contact profile photo' },
      { cmd: 'qr', desc: 'Generate a QR code image from text/URL' },
      { cmd: 'poll', desc: 'Create an interactive WhatsApp poll' },
      { cmd: 'fancy', desc: 'Convert text into stylized Unicode fonts' },
      { cmd: 'define', desc: 'Dictionary & term lookup' },
      { cmd: 'time', desc: 'Check local & world timezones' },
    ],
  },
  {
    id: 'FUN',
    title: 'Fun & Social Prompts',
    commands: [
      { cmd: 'funmenu', desc: 'List interactive icebreakers & games' },
      { cmd: 'joke', desc: 'Get a clean random joke' },
      { cmd: 'quote', desc: 'Share an inspiring quote' },
      { cmd: 'fact', desc: 'Reveal a quick science/world fact' },
      { cmd: 'truth', desc: 'Draw a truth prompt' },
      { cmd: 'dare', desc: 'Draw a fun dare prompt' },
      { cmd: 'wyr', desc: 'Would You Rather question' },
      { cmd: 'compliment', desc: 'Send a tailored compliment' },
      { cmd: 'ship', desc: 'Playful compatibility meter' },
    ],
  },
];

const QUICK_REACTION_EMOJIS = ['❤️', '🔥', '😍', '😂', '👏'];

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

  // Status viewer & reactions state
  const [statuses, setStatuses] = useState<StatusItemRecord[]>([]);
  const [statusPrefs, setStatusPrefs] = useState<StatusPreferences | null>(null);
  const [statusReactions, setStatusReactions] = useState<StatusReactionLog[]>([]);
  const [emojiListDraft, setEmojiListDraft] = useState('❤️ 🔥 😍 👏');
  const [statusFilter, setStatusFilter] = useState<'all' | 'image' | 'video' | 'text'>('all');
  const [loadingStatuses, setLoadingStatuses] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [downloadingStatusId, setDownloadingStatusId] = useState<string | null>(null);
  const [reactingKey, setReactingKey] = useState<string | null>(null);

  // View-Once & Anti-Delete Vaults state
  const [viewOnceItems, setViewOnceItems] = useState<ViewOnceItem[]>([]);
  const [antiDeleteItems, setAntiDeleteItems] = useState<AntiDeleteItem[]>([]);
  const [loadingVaults, setLoadingVaults] = useState(false);
  const [forwardingViewOnceId, setForwardingViewOnceId] = useState<string | null>(null);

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

  // Bot automation settings & command explorer
  const [settings, setSettings] = useState<UserBotSettings | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [cmdCategory, setCmdCategory] = useState<string>('ALL');
  const [cmdSearch, setCmdSearch] = useState('');
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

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
        reactions?: StatusReactionLog[];
      }>(`/api/whatsapp/statuses?${qs.toString()}`);
      setUpgradeRequired(false);
      setStatuses(res.statuses || []);
      if (res.preferences) {
        setStatusPrefs(res.preferences);
        if (Array.isArray(res.preferences.statusReactionEmojis) && res.preferences.statusReactionEmojis.length > 0) {
          setEmojiListDraft(res.preferences.statusReactionEmojis.join(' '));
        }
      }
      setStatusReactions(res.reactions || []);
    } catch (err) {
      handleApiErr(err, 'Unable to load status viewer');
    } finally {
      setLoadingStatuses(false);
    }
  }, [statusFilter, handleApiErr]);

  const loadVaults = useCallback(async () => {
    setLoadingVaults(true);
    setError('');
    try {
      const [voRes, adRes] = await Promise.all([
        apiFetch<{ items?: ViewOnceItem[] }>('/api/whatsapp/view-once?includeMedia=true&limit=40'),
        apiFetch<{ items?: AntiDeleteItem[]; messages?: AntiDeleteItem[] }>(
          '/api/whatsapp/anti-delete?includeMedia=true&limit=50'
        ),
      ]);
      setUpgradeRequired(false);
      setViewOnceItems(voRes.items || []);
      setAntiDeleteItems(adRes.items || adRes.messages || []);
    } catch (err) {
      handleApiErr(err, 'Unable to load View-Once & Anti-Delete vaults');
    } finally {
      setLoadingVaults(false);
    }
  }, [handleApiErr]);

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
    else if (subTab === 'vaults') void loadVaults();
    else if (subTab === 'schedules') void loadSchedulesAndRetries();
    else if (subTab === 'settings') void loadSettings();
  }, [subTab, refreshNonce, loadContacts, loadStatuses, loadVaults, loadSchedulesAndRetries, loadSettings]);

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
      setNotice('Status & reaction preferences updated.');
    } catch (err) {
      handleApiErr(err, 'Failed to update status preferences');
    } finally {
      setSavingPrefs(false);
    }
  }

  async function saveReactionEmojiList() {
    const parsed = emojiListDraft
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 24);
    if (parsed.length === 0) return;
    await patchStatusPrefs({ statusReactionEmojis: parsed });
  }

  async function downloadStatusToOwner(statusId: string) {
    setDownloadingStatusId(statusId);
    setError('');
    try {
      await apiFetch('/api/whatsapp/statuses', {
        method: 'POST',
        body: JSON.stringify({ action: 'download', statusId }),
      });
      setStatuses((prev) => prev.map((s) => (s.id === statusId ? { ...s, downloadedToOwner: true } : s)));
      setNotice('Status downloaded to your WhatsApp self-chat.');
    } catch (err) {
      handleApiErr(err, 'Status download failed');
    } finally {
      setDownloadingStatusId(null);
    }
  }

  async function reactToStatus(statusId: string, emoji: string) {
    setReactingKey(`${statusId}:${emoji}`);
    setError('');
    try {
      await apiFetch('/api/whatsapp/statuses', {
        method: 'POST',
        body: JSON.stringify({ action: 'react', statusId, emoji }),
      });
      setStatuses((prev) => prev.map((s) => (s.id === statusId ? { ...s, reactedEmoji: emoji } : s)));
      setNotice(`Sent ${emoji} reaction to status.`);
      await loadStatuses();
    } catch (err) {
      handleApiErr(err, 'Unable to react to status');
    } finally {
      setReactingKey(null);
    }
  }

  async function forwardViewOnceToWhatsApp(itemId: string) {
    setForwardingViewOnceId(itemId);
    setError('');
    try {
      await apiFetch('/api/whatsapp/view-once', {
        method: 'POST',
        body: JSON.stringify({ itemId }),
      });
      setViewOnceItems((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, forwardedToOwner: true } : it))
      );
      setNotice('View-once media forwarded to your WhatsApp self-chat.');
    } catch (err) {
      handleApiErr(err, 'Unable to send view-once media to WhatsApp');
    } finally {
      setForwardingViewOnceId(null);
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
      setNotice('WhatsApp .menu, modes & automation settings saved to worker.');
    } catch (err) {
      handleApiErr(err, 'Failed to save bot module settings');
    } finally {
      setSavingSettings(false);
    }
  }

  const activePrefix = settings?.commandPrefix || '.';

  const filteredCommandGroups = useMemo(() => {
    const q = cmdSearch.trim().toLowerCase();
    return COMMAND_CATEGORIES.filter((cat) => cmdCategory === 'ALL' || cat.id === cmdCategory)
      .map((cat) => ({
        ...cat,
        commands: cat.commands.filter(
          (c) =>
            !q ||
            c.cmd.toLowerCase().includes(q) ||
            c.desc.toLowerCase().includes(q) ||
            cat.title.toLowerCase().includes(q)
        ),
      }))
      .filter((cat) => cat.commands.length > 0);
  }, [cmdCategory, cmdSearch]);

  function copyCommand(cmdText: string) {
    const full = `${activePrefix}${cmdText}`;
    void navigator.clipboard?.writeText(full).catch(() => {});
    setCopiedCmd(full);
    setTimeout(() => setCopiedCmd((prev) => (prev === full ? null : prev)), 1800);
  }

  return (
    <section className="glass-card rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
        <div>
          <h3 className="font-display text-sm font-semibold text-white">
            WhatsApp Directory, Status Reactions, Vaults &amp; Commands
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400">
            Manage synced contacts, status auto-view &amp; reactions, View-Once &amp; Anti-Delete vaults, and `.menu` modes.
          </p>
        </div>

        <div className="flex flex-wrap gap-1 rounded-xl border border-white/10 bg-[#0D121A]/85 p-1 text-xs">
          {(
            [
              { id: 'contacts', label: 'Contacts & LIDs', icon: <Users className="h-3.5 w-3.5" /> },
              { id: 'statuses', label: 'Status & React', icon: <Eye className="h-3.5 w-3.5" /> },
              { id: 'vaults', label: 'View-Once & Recovery', icon: <ArchiveRestore className="h-3.5 w-3.5" /> },
              { id: 'schedules', label: 'Schedules & Retries', icon: <CalendarClock className="h-3.5 w-3.5" /> },
              { id: 'settings', label: 'Modes & Commands', icon: <Settings2 className="h-3.5 w-3.5" /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                subTab === t.id
                  ? 'bg-[#10B981] font-semibold text-[#04120B]'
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
        <p className="mt-3 rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 px-3.5 py-2 text-xs text-[#34D399]">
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
                {error ||
                  'Connect or update your external WhatsApp worker to v3.0.0 to unlock Contacts/LID sync, Status Viewer, View-Once Vault, Anti-Delete Recovery, and `.menu` controls.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setUpgradeRequired(false);
              if (subTab === 'contacts') void loadContacts();
              else if (subTab === 'statuses') void loadStatuses();
              else if (subTab === 'vaults') void loadVaults();
              else if (subTab === 'schedules') void loadSchedulesAndRetries();
              else void loadSettings();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0D121A]/85 px-3 py-1.5 font-medium text-white hover:border-[#10B981]"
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
                      ? 'bg-[#10B981]/20 text-[#34D399] ring-1 ring-[#10B981]/40'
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
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#10B981] px-3 text-xs font-semibold text-[#04120B] disabled:opacity-50"
              >
                {syncingContacts ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                {syncingContacts ? 'Syncing...' : 'Sync Contacts'}
              </button>
            </div>
          </div>

          {loadingContacts ? (
            <CompactListSkeleton rows={4} />
          ) : contacts.length === 0 ? (
            <p className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-6 text-center text-xs text-zinc-500">
              No contacts synced yet. Link WhatsApp and click Sync Contacts.
            </p>
          ) : (
            <div className="max-h-[340px] divide-y divide-white/[0.06] overflow-y-auto rounded-xl border border-white/10 bg-[#0D121A]/85 text-xs">
              {contacts.map((c) => {
                const display =
                  c.displayName || c.verifiedName || c.notifyName || (c.phoneNumber ? `+${c.phoneNumber}` : 'WhatsApp Contact');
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
                      {updatingContactId === c.id && <Loader2 className="h-3 w-3 animate-spin text-[#34D399]" />}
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

      {/* PRIORITY STATUS VIEWER & REACTIONS */}
      {subTab === 'statuses' && !upgradeRequired && (
        <div className="mt-4 space-y-4">
          {statusPrefs && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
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
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-200">
                    <input
                      type="checkbox"
                      checked={statusPrefs.autoViewStatus ?? true}
                      disabled={savingPrefs}
                      onChange={(e) => void patchStatusPrefs({ autoViewStatus: e.target.checked })}
                    />
                    Auto-view statuses
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-200">
                    <input
                      type="checkbox"
                      checked={Boolean(statusPrefs.autoReactStatus)}
                      disabled={savingPrefs}
                      onChange={(e) => void patchStatusPrefs({ autoReactStatus: e.target.checked })}
                    />
                    Auto-react with emoji
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-300">
                    <input
                      type="checkbox"
                      checked={statusPrefs.autoDownloadToOwner}
                      disabled={savingPrefs}
                      onChange={(e) => void patchStatusPrefs({ autoDownloadToOwner: e.target.checked })}
                    />
                    Auto-download to self-chat
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-300">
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
                        statusFilter === mf ? 'bg-[#10B981] font-semibold text-[#04120B]' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {mf}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5">
                <span className="text-zinc-400">Reaction Mode:</span>
                <select
                  value={statusPrefs.statusReactionMode || 'rotate'}
                  disabled={savingPrefs}
                  onChange={(e) =>
                    void patchStatusPrefs({
                      statusReactionMode: e.target.value as 'single' | 'rotate' | 'random',
                    })
                  }
                  className="glass-input h-8 rounded-lg px-2 text-xs text-white"
                >
                  <option value="rotate">Rotate list</option>
                  <option value="random">Random from list</option>
                  <option value="single">Single first emoji</option>
                </select>
                <input
                  value={emojiListDraft}
                  onChange={(e) => setEmojiListDraft(e.target.value)}
                  placeholder="❤️ 🔥 😍 👏"
                  className="glass-input h-8 min-w-[160px] flex-1 rounded-lg px-2.5 text-xs text-white"
                />
                <button
                  type="button"
                  disabled={savingPrefs}
                  onClick={() => void saveReactionEmojiList()}
                  className="h-8 whitespace-nowrap rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 px-3 text-xs font-semibold text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B] disabled:opacity-50"
                >
                  Save Emojis
                </button>
              </div>
            </div>
          )}

          {loadingStatuses ? (
            <CompactListSkeleton rows={4} />
          ) : statuses.length === 0 ? (
            <p className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-6 text-center text-xs text-zinc-500">
              No active 24h status updates captured yet. View-once protected statuses are automatically skipped for privacy.
            </p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {statuses.map((st) => (
                <div key={st.id} className="flex flex-col justify-between gap-2 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold text-white">
                        {st.senderName || (st.senderPhoneNumber ? `+${st.senderPhoneNumber}` : 'Unresolved LID')}
                      </span>
                      <span className="font-mono text-[10px] uppercase text-[#38BDF8]">
                        {st.mediaType}
                        {st.reactedEmoji ? ` · ${st.reactedEmoji}` : ''}
                      </span>
                    </div>
                    {(st.caption || st.textContent) && (
                      <p className="mt-1.5 line-clamp-2 text-zinc-300">{st.caption || st.textContent}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                    <div className="flex items-center gap-1">
                      <span className="mr-1 font-mono text-[10px] tabular-nums text-zinc-500">
                        {new Date(st.postedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      {QUICK_REACTION_EMOJIS.slice(0, 4).map((em) => (
                        <button
                          key={em}
                          type="button"
                          disabled={reactingKey === `${st.id}:${em}`}
                          onClick={() => void reactToStatus(st.id, em)}
                          title={`React ${em}`}
                          className={`rounded px-1.5 py-0.5 text-xs transition-colors ${
                            st.reactedEmoji === em
                              ? 'bg-[#10B981]/25 ring-1 ring-[#10B981]/50'
                              : 'bg-white/[0.04] hover:bg-white/[0.12]'
                          }`}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={downloadingStatusId === st.id}
                      onClick={() => void downloadStatusToOwner(st.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#10B981]/40 px-2.5 py-1 text-[11px] font-medium text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B] disabled:opacity-50"
                    >
                      {downloadingStatusId === st.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : st.downloadedToOwner ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Download className="h-3 w-3" />
                      )}
                      {st.downloadedToOwner ? 'Sent to Self-Chat' : 'Send to WhatsApp'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {statusReactions.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs">
              <p className="mb-2 flex items-center gap-1.5 font-semibold text-white">
                <Sparkles className="h-3.5 w-3.5 text-[#34D399]" /> Recent Status Emoji Reactions ({statusReactions.length})
              </p>
              <div className="max-h-44 divide-y divide-white/[0.06] overflow-y-auto">
                {statusReactions.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 py-1.5">
                    <div className="min-w-0">
                      <span className="mr-1.5">{r.emoji}</span>
                      <span className="font-medium text-white">
                        {r.senderName || r.senderJid.replace(/@.+$/, '')}
                      </span>
                      {r.statusPreview && <span className="ml-2 text-zinc-400">· {r.statusPreview}</span>}
                    </div>
                    <span className="shrink-0 font-mono text-[10px] uppercase tabular-nums text-zinc-500">
                      {r.source} · {new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW-ONCE & ANTI-DELETE VAULTS */}
      {subTab === 'vaults' && !upgradeRequired && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-zinc-400">
              Captured view-once photos, videos, voice notes &amp; recovered deleted messages from your WhatsApp account.
            </p>
            <button
              type="button"
              onClick={() => void loadVaults()}
              disabled={loadingVaults}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-[#0D121A]/85 px-3 text-xs font-medium text-white hover:border-[#10B981]"
            >
              {loadingVaults ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Refresh Vaults
            </button>
          </div>

          {loadingVaults ? (
            <CompactListSkeleton rows={4} />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {/* View-Once Media Vault */}
              <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs">
                <div className="flex items-center justify-between border-b border-white/10 pb-2">
                  <span className="flex items-center gap-1.5 font-semibold text-white">
                    <EyeOff className="h-3.5 w-3.5 text-[#34D399]" /> View-Once Media Vault ({viewOnceItems.length})
                  </span>
                  <span className="font-mono text-[10px] text-zinc-400">.vv list</span>
                </div>
                {viewOnceItems.length === 0 ? (
                  <p className="py-6 text-center text-zinc-500">
                    No view-once items captured yet. Enable View-Once Saver in Modes &amp; Commands.
                  </p>
                ) : (
                  <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
                    {viewOnceItems.map((item) => (
                      <div key={item.id} className="space-y-2 rounded-lg border border-white/10 bg-[#0D121A]/85 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold text-white">
                            {item.senderName || item.senderJid.replace(/@.+$/, '')}
                          </span>
                          <span className="font-mono text-[10px] uppercase text-[#38BDF8]">
                            {item.mediaType}
                          </span>
                        </div>
                        {item.caption && <p className="text-zinc-300">{item.caption}</p>}
                        {item.mediaDataUrl && item.mediaType === 'image' && (
                          <img
                            src={item.mediaDataUrl}
                            alt={item.caption || 'Captured view-once'}
                            className="max-h-48 w-full rounded-lg border border-white/10 object-cover"
                          />
                        )}
                        {item.mediaDataUrl && item.mediaType === 'video' && (
                          <video
                            src={item.mediaDataUrl}
                            controls
                            className="max-h-48 w-full rounded-lg border border-white/10 bg-black"
                          />
                        )}
                        {item.mediaDataUrl && item.mediaType === 'audio' && (
                          <audio src={item.mediaDataUrl} controls className="w-full" />
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                          <span className="font-mono text-[10px] tabular-nums text-zinc-500">
                            {new Date(item.capturedAt).toLocaleString()}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {item.mediaDataUrl && (
                              <a
                                href={item.mediaDataUrl}
                                download={`view-once-${item.id}`}
                                className="inline-flex items-center gap-1 rounded border border-white/15 px-2 py-1 text-[11px] text-zinc-200 hover:border-[#10B981]"
                              >
                                <Download className="h-3 w-3" /> Save File
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={forwardingViewOnceId === item.id}
                              onClick={() => void forwardViewOnceToWhatsApp(item.id)}
                              className="inline-flex items-center gap-1 rounded border border-[#10B981]/40 px-2 py-1 text-[11px] font-medium text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B] disabled:opacity-50"
                            >
                              {forwardingViewOnceId === item.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : item.forwardedToOwner ? (
                                <Check className="h-3 w-3" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              {item.forwardedToOwner ? 'Sent to WhatsApp' : 'Send to WhatsApp'}
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Anti-Delete Recovery Vault */}
              <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs">
                <div className="flex items-center justify-between border-b border-white/10 pb-2">
                  <span className="flex items-center gap-1.5 font-semibold text-white">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#38BDF8]" /> Anti-Delete Recovery Vault ({antiDeleteItems.length})
                  </span>
                  <span className="font-mono text-[10px] text-zinc-400">.antidelete</span>
                </div>
                {antiDeleteItems.length === 0 ? (
                  <p className="py-6 text-center text-zinc-500">
                    No deleted messages captured yet. Deleted texts &amp; media appear here automatically.
                  </p>
                ) : (
                  <div className="max-h-[420px] divide-y divide-white/[0.06] overflow-y-auto pr-1">
                    {antiDeleteItems.map((ad) => (
                      <div key={ad.id} className="space-y-1.5 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold text-white">
                            {ad.senderName || ad.senderJid.replace(/@.+$/, '')}
                            {ad.chatLabel ? ` · ${ad.chatLabel}` : ''}
                          </span>
                          <span className="font-mono text-[10px] uppercase text-amber-300">{ad.mediaType}</span>
                        </div>
                        {ad.textContent && (
                          <p className="rounded-lg border border-white/10 bg-[#0D121A]/85 px-2.5 py-1.5 text-zinc-200">
                            {ad.textContent}
                          </p>
                        )}
                        {ad.mediaDataUrl && ad.mediaType === 'image' && (
                          <img
                            src={ad.mediaDataUrl}
                            alt={ad.fileName || 'Recovered deleted image'}
                            className="max-h-40 w-full rounded-lg border border-white/10 object-cover"
                          />
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] tabular-nums text-zinc-500">
                            Deleted {new Date(ad.deletedAt).toLocaleString()}
                          </span>
                          {ad.mediaDataUrl && (
                            <a
                              href={ad.mediaDataUrl}
                              download={ad.fileName || `recovered-${ad.id}`}
                              className="inline-flex items-center gap-1 rounded border border-[#10B981]/40 px-2 py-0.5 text-[11px] text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B]"
                            >
                              <Download className="h-3 w-3" /> Download Media
                            </a>
                          )}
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

      {/* SCHEDULES & RETRIES */}
      {subTab === 'schedules' && !upgradeRequired && (
        <div className="mt-4 space-y-4">
          <form onSubmit={createSchedule} className="grid gap-2.5 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 sm:grid-cols-12">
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
              className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-[#10B981] px-3 text-xs font-semibold text-[#04120B] sm:col-span-3 disabled:opacity-50"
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
              <div className="space-y-2 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs">
                <p className="font-semibold text-white">Scheduled Messages ({schedules.length})</p>
                {schedules.length === 0 ? (
                  <p className="py-4 text-zinc-500">No scheduled messages queued.</p>
                ) : (
                  <div className="max-h-56 divide-y divide-white/[0.06] overflow-y-auto">
                    {schedules.map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-white">
                            {s.remoteJid.replace(/@.+$/, '')} · <span className="text-[#34D399]">{s.status}</span>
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

              <div className="space-y-2 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs">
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
                            className="inline-flex items-center gap-1 rounded border border-[#10B981]/40 px-2 py-1 text-[11px] text-[#34D399]"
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

      {/* MODES, MENU STYLE & 87-COMMAND EXPLORER */}
      {subTab === 'settings' && !upgradeRequired && (
        <div className="mt-4 space-y-6">
          {loadingSettings || !settings ? (
            <CompactListSkeleton rows={5} />
          ) : (
            <form onSubmit={saveWorkerSettings} className="space-y-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-zinc-400">Bot Mode</label>
                  <select
                    value={settings.botMode || 'public'}
                    onChange={(e) =>
                      setSettings({ ...settings, botMode: e.target.value as 'public' | 'private' })
                    }
                    className="glass-input h-9 w-full rounded-lg px-2.5 text-white"
                  >
                    <option value="public">Public (All users can run commands)</option>
                    <option value="private">Private (Owner-only commands)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Menu Style</label>
                  <select
                    value={String(settings.menuStyle ?? 2)}
                    onChange={(e) =>
                      setSettings({ ...settings, menuStyle: Number(e.target.value) === 1 ? 1 : 2 })
                    }
                    className="glass-input h-9 w-full rounded-lg px-2.5 text-white"
                  >
                    <option value="2">Style 2 — Boxed Quote Cards</option>
                    <option value="1">Style 1 — Compact Clean</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Owner Name (.menu Footer)</label>
                  <input
                    value={settings.ownerName ?? 'khamic inc'}
                    maxLength={60}
                    placeholder="khamic inc"
                    onChange={(e) => setSettings({ ...settings, ownerName: e.target.value })}
                    className="glass-input h-9 w-full rounded-lg px-3 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Command Prefix</label>
                  <input
                    value={settings.commandPrefix}
                    maxLength={3}
                    onChange={(e) => setSettings({ ...settings, commandPrefix: e.target.value })}
                    className="glass-input h-9 w-full rounded-lg px-3 font-mono text-white"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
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
                    ['antiDeleteEnabled', 'Anti-Delete Shield'],
                    ['viewOnceEnabled', 'View-Once Saver (.vv)'],
                    ['viewOnceAutoSave', 'Auto-Save View-Once'],
                    ['statusViewerEnabled', 'Status Viewer (.status)'],
                    ['groupManagementEnabled', 'Group Moderation'],
                    ['welcomeEnabled', 'Group Welcome Msg'],
                    ['goodbyeEnabled', 'Group Goodbye Msg'],
                    ['antiLinkEnabled', 'Group Anti-Link'],
                    ['antiSpamEnabled', 'Group Anti-Spam'],
                    ['mediaToolsEnabled', 'Media & Stickers'],
                    ['schedulingEnabled', 'Schedules (.schedule)'],
                    ['utilitiesEnabled', 'Tools / Weather / Polls'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-[#0D121A]/85 px-3 py-2 text-zinc-200 hover:border-[#10B981]/40"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={key === 'antiDeleteEnabled' || key === 'viewOnceEnabled' || key === 'viewOnceAutoSave' ? settings[key] ?? true : Boolean(settings[key])}
                      onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })}
                    />
                  </label>
                ))}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#10B981] px-4 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-50"
                >
                  {savingSettings ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  {savingSettings ? 'Saving Settings...' : 'Save Bot Modules'}
                </button>
              </div>
            </form>
          )}

          {/* 10-Category Command Explorer */}
          <div className="space-y-3 border-t border-white/10 pt-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-display text-sm font-semibold text-white">
                  WhatsApp Command Directory (10 Categories)
                </h4>
                <p className="text-zinc-400">
                  Tap any command below to copy with your active prefix (<span className="font-mono text-[#34D399]">{activePrefix}</span>).
                </p>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-zinc-500" />
                <input
                  value={cmdSearch}
                  onChange={(e) => setCmdSearch(e.target.value)}
                  placeholder="Search command..."
                  className="glass-input h-8 rounded-lg pr-3 pl-8 text-xs text-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setCmdCategory('ALL')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                  cmdCategory === 'ALL'
                    ? 'bg-[#10B981] font-semibold text-[#04120B]'
                    : 'border border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                All (10)
              </button>
              {COMMAND_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCmdCategory(cat.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                    cmdCategory === cat.id
                      ? 'bg-[#10B981] font-semibold text-[#04120B]'
                      : 'border border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {cat.id}
                </button>
              ))}
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {filteredCommandGroups.map((cat) => (
                <div key={cat.id} className="space-y-2 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5">
                  <p className="font-mono text-[11px] font-semibold text-[#34D399]">
                    {cat.id} · {cat.title}
                  </p>
                  <div className="divide-y divide-white/[0.06]">
                    {cat.commands.map((item) => {
                      const fullCmd = `${activePrefix}${item.cmd}`;
                      const isCopied = copiedCmd === fullCmd;
                      return (
                        <div key={item.cmd} className="flex items-center justify-between gap-2 py-1.5">
                          <div className="min-w-0">
                            <p className="font-mono font-medium text-white">{fullCmd}</p>
                            <p className="truncate text-[11px] text-zinc-400">{item.desc}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyCommand(item.cmd)}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-white/10 px-2 py-1 text-[10px] text-zinc-300 hover:border-[#10B981] hover:text-[#34D399]"
                          >
                            {isCopied ? <Check className="h-3 w-3 text-[#34D399]" /> : <Copy className="h-3 w-3" />}
                            {isCopied ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
