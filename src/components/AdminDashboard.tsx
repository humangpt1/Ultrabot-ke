import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Cpu,
  CreditCard,
  Download,
  DownloadCloud,
  Edit3,
  LayoutDashboard,
  Loader2,
  LogOut,
  Music,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import { resolveWhatsAppCapabilities, type WorkerCapabilitiesMap } from '../../shared/botTypes';
import { ApiError, apiFetch } from '../lib/api';
import { readLocalDraft, writeLocalDraft } from '../lib/draftStorage';
import { AdminWorkspaceSkeleton } from './LoadingSkeletons';
import MobileBottomNav from './MobileBottomNav';
import { PWAInstallButton } from './PWAInstallButton';
import TextSizeControl from './TextSizeControl';
import bot3dBackdrop from '../assets/images/bot_3d_backdrop_1795944356076.jpg';

interface ProviderPreset {
  label: string;
  baseUrl: string;
  defaultModel: string;
}

interface PlanRow {
  id: string;
  name: string;
  description: string;
  priceKes: number;
  durationDays: number;
  monthlyMessageLimit: number;
  active: boolean;
}

interface AdminOverviewData {
  customers: Array<{
    id: string;
    phone: string | null;
    email: string | null;
    fullName: string;
    role: string;
    status: string;
    createdAt?: string;
    botStatus: string | null;
    botPhone: string | null;
    botMethod?: string | null;
    botLastError?: string | null;
    lastActivityAt?: string | null;
    subStatus: string | null;
    subPlanId: string | null;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
  }>;
  providers: Array<{
    id: string;
    name: string;
    providerType: string;
    baseUrl: string;
    defaultModel: string;
    priority: number;
    enabled: boolean;
  }>;
  models: Array<{
    id: string;
    name: string;
    contextLength: number;
    enabled: boolean;
    isDefault: boolean;
  }>;
  plans: PlanRow[];
  recentPayments: Array<{
    id: string;
    phone: string;
    amountKes: number;
    receiptNumber: string | null;
    status: string;
    createdAt: string;
  }>;
  logs: Array<{
    id: string;
    action: string;
    targetType: string;
    targetId: string | null;
    createdAt: string;
  }>;
  lipwa: {
    configured: boolean;
    email: string;
    channelId: string;
  };
  workerUrl: string;
  engineStatus?: {
    mode: 'built-in' | 'external' | 'worker_queue' | 'worker_required';
    ready: boolean;
    remoteUrl?: string;
    activeSockets?: number;
    connectedSessions?: number;
    workerDatabase?: string;
    workerVersion?: string | null;
    capabilities?: WorkerCapabilitiesMap;
    featureFlags?: Record<string, boolean>;
    uptimeSec?: number;
    lastSweepAt?: string | null;
    lastHeartbeatAt?: string | null;
  };
  workerHeartbeat?: {
    alive: boolean;
    activeSessions: number;
    lastSeenAt: string | null;
  };
  recentMessages?: Array<{
    id: string;
    userId: string;
    remoteJid: string;
    direction: string;
    content: string;
    ownerLabel: string;
    createdAt: string;
  }>;
  geminiConfigured?: boolean;
  aiUsageSummary?: {
    totalTokens: number;
    totalRequests: number;
    totalMessages: number;
  };
  deviceSummary?: {
    total: number;
    connected: number;
    disconnected: number;
    initializing: number;
    error: number;
  };
  paymentSummary?: {
    totalConfirmedKes: number;
    confirmedCount: number;
    pendingCount: number;
    timeoutCount: number;
  };
  failedMessages?: Array<{
    id: string;
    userId: string;
    remoteJid: string;
    status: string;
    retryCount: number;
    lastError: string | null;
    ownerLabel: string;
    createdAt: string;
  }>;
  openRouterRecommendedModels?: string[];
  providerPresets: Record<string, ProviderPreset>;
  adminBotPersonality?: {
    botName: string;
    personaPreset: string;
    tone: string;
    systemPrompt: string;
  };
  adminSignaturePresets?: Array<{
    id: string;
    name: string;
    tagline: string;
    tone: string;
    systemPrompt: string;
  }>;
}

const ADMIN_MUSIC_SOUNDS = [
  'Juice WRLD (999)',
  'XXXTentacion',
  'Playboi Carti (Vamp)',
  'Lil Uzi Vert',
  'Kraff Street',
  'Afrobeats & Amapiano',
  'Gengetone & Sheng',
];

type AdminTab = 'overview' | 'ai' | 'users' | 'billing' | 'engine';

const ADMIN_TAB_KEY = 'ub_admin_tab';
const ADMIN_DRAFT_KEY = 'ub_admin_drafts';
const ADMIN_CACHE_KEY = 'ub_admin_overview_cache';
const ADMIN_QUEUE_KEY = 'ub_admin_offline_queue';

interface AdminDraftState {
  providerType: string;
  providerName: string;
  baseUrl: string;
  defaultModel: string;
  priority: number;
  customModelSlug: string;
  userSearch: string;
  modelSearch: string;
  logSearch: string;
  paymentStatusFilter: string;
  lipwaEmail: string;
  lipwaChannel: string;
  testStkPhone: string;
  testStkAmount: number;
  planName: string;
  planDesc: string;
  planPrice: number;
  planDays: number;
  planLimit: number;
  editingPlanId: string | null;
  editPlanDraft: Partial<PlanRow>;
  workerUrlInput: string;
}

interface QueuedAdminOp {
  url: string;
  method: string;
  body: string;
  label: string;
}

export default function AdminDashboard({
  onBackToClient,
  onLogout,
}: {
  onBackToClient: () => void;
  onLogout: () => void;
}) {
  const initialDraft = useMemo(() => readLocalDraft<AdminDraftState>(ADMIN_DRAFT_KEY)?.data, []);

  const [tab, setTab] = useState<AdminTab>(() => {
    const saved = readLocalDraft<AdminTab>(ADMIN_TAB_KEY)?.data;
    return saved && ['overview', 'ai', 'users', 'billing', 'engine'].includes(saved) ? saved : 'overview';
  });
  const [data, setData] = useState<AdminOverviewData | null>(
    () => readLocalDraft<AdminOverviewData>(ADMIN_CACHE_KEY)?.data ?? null
  );
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [quickSearch, setQuickSearch] = useState('');
  const [showAddProvider, setShowAddProvider] = useState(() => !(readLocalDraft<AdminOverviewData>(ADMIN_CACHE_KEY)?.data?.providers?.length));
  const [showAdminVibe, setShowAdminVibe] = useState(false);
  const [showLipwaForm, setShowLipwaForm] = useState(() => !readLocalDraft<AdminOverviewData>(ADMIN_CACHE_KEY)?.data?.lipwa?.configured);
  const [showNewPlanForm, setShowNewPlanForm] = useState(() => !(readLocalDraft<AdminOverviewData>(ADMIN_CACHE_KEY)?.data?.plans?.length));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draftState, setDraftState] = useState<'saved' | 'saving' | 'offline'>('saved');

  // Add AI Provider form (non-secret fields restored across reloads)
  const [providerType, setProviderType] = useState(initialDraft?.providerType ?? 'openrouter');
  const [providerName, setProviderName] = useState(initialDraft?.providerName ?? 'OpenRouter Pool');
  const [baseUrl, setBaseUrl] = useState(initialDraft?.baseUrl ?? 'https://openrouter.ai/api/v1');
  const [apiKey, setApiKey] = useState('');
  const [defaultModel, setDefaultModel] = useState(initialDraft?.defaultModel ?? 'openai/gpt-4o-mini');
  const [priority, setPriority] = useState(initialDraft?.priority ?? 1);
  const [addingProvider, setAddingProvider] = useState(false);
  const [importingEnv, setImportingEnv] = useState(false);
  const [modelSearch, setModelSearch] = useState(initialDraft?.modelSearch ?? '');
  const [customModelSlug, setCustomModelSlug] = useState(initialDraft?.customModelSlug ?? '');
  const [addingModel, setAddingModel] = useState(false);
  const [confirmDeleteProvider, setConfirmDeleteProvider] = useState<string | null>(null);

  // User filter + assign plan + compact row drawer
  const [userSearch, setUserSearch] = useState(initialDraft?.userSearch ?? '');
  const [userFilter, setUserFilter] = useState<'all' | 'connected' | 'active_sub' | 'error' | 'suspended'>('all');
  const [userSort, setUserSort] = useState<'newest' | 'bot_status' | 'last_active'>('newest');
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [userPlanDraft, setUserPlanDraft] = useState<Record<string, string>>({});
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<string | null>(null);
  const [modelFilter, setModelFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [msgDirFilter, setMsgDirFilter] = useState<'all' | 'inbound' | 'outbound'>('all');

  // Lipwa M-Pesa config + Test STK
  const [lipwaEmail, setLipwaEmail] = useState(initialDraft?.lipwaEmail ?? '');
  const [lipwaPassword, setLipwaPassword] = useState('');
  const [lipwaChannel, setLipwaChannel] = useState(initialDraft?.lipwaChannel ?? '');
  const [savingLipwa, setSavingLipwa] = useState(false);
  const [testStkPhone, setTestStkPhone] = useState(initialDraft?.testStkPhone ?? '');
  const [testStkAmount, setTestStkAmount] = useState(initialDraft?.testStkAmount ?? 1);
  const [sendingTestStk, setSendingTestStk] = useState(false);

  // Payment manual confirmation
  const [paymentStatusFilter, setPaymentStatusFilter] = useState(initialDraft?.paymentStatusFilter ?? 'all');
  const [receiptInputs, setReceiptInputs] = useState<Record<string, string>>({});

  // Subscription plans create / edit / delete
  const [planName, setPlanName] = useState(initialDraft?.planName ?? '');
  const [planDesc, setPlanDesc] = useState(initialDraft?.planDesc ?? '');
  const [planPrice, setPlanPrice] = useState(initialDraft?.planPrice ?? 1500);
  const [planDays, setPlanDays] = useState(initialDraft?.planDays ?? 30);
  const [planLimit, setPlanLimit] = useState(initialDraft?.planLimit ?? 5000);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(initialDraft?.editingPlanId ?? null);
  const [editPlanDraft, setEditPlanDraft] = useState<Partial<PlanRow>>(initialDraft?.editPlanDraft ?? {});
  const [confirmDeletePlan, setConfirmDeletePlan] = useState<string | null>(null);

  // WhatsApp Engine URL
  const [workerUrlInput, setWorkerUrlInput] = useState(initialDraft?.workerUrlInput ?? '');
  const [savingWorker, setSavingWorker] = useState(false);
  const [logSearch, setLogSearch] = useState(initialDraft?.logSearch ?? '');

  // Admin-only 999 WRLD × Kraff Sound & Persona Studio
  const [adminMusicPicks, setAdminMusicPicks] = useState<string[]>([
    'Juice WRLD (999)',
    'XXXTentacion',
    'Playboi Carti (Vamp)',
    'Lil Uzi Vert',
    'Kraff Street',
  ]);
  const [adminVibeBusy, setAdminVibeBusy] = useState(false);
  const [adminTestMsg, setAdminTestMsg] = useState('');
  const [adminTestReply, setAdminTestReply] = useState('');

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await apiFetch<AdminOverviewData>('/api/admin/overview');
      setData(res);
      writeLocalDraft(ADMIN_CACHE_KEY, res, false);
      setLipwaEmail((prev) => prev || res.lipwa.email || '');
      setLipwaChannel((prev) => prev || res.lipwa.channelId || '');
      setWorkerUrlInput((prev) => (prev === '' && res.workerUrl ? res.workerUrl : prev));
      setError('');
      setDraftState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'saved');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onLogout();
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setDraftState('offline');
        setError('You appear to be offline. Reconnect and tap Retry.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load admin console');
      }
    } finally {
      setRefreshing(false);
    }
  }, [onLogout]);

  const flushOfflineQueue = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const queued = readLocalDraft<QueuedAdminOp[]>(ADMIN_QUEUE_KEY)?.data;
    if (!queued || queued.length === 0) return;
    const remaining: QueuedAdminOp[] = [];
    for (const op of queued) {
      try {
        await apiFetch(op.url, { method: op.method, body: op.body });
      } catch {
        remaining.push(op);
      }
    }
    writeLocalDraft(ADMIN_QUEUE_KEY, remaining, remaining.length > 0);
    if (remaining.length < queued.length) {
      setNotice('Synced offline admin changes back to server.');
      void load();
    }
  }, [load]);

  useEffect(() => {
    void load();
    void flushOfflineQueue();
    const onOnline = () => {
      setDraftState('saved');
      void flushOfflineQueue();
    };
    const onOffline = () => setDraftState('offline');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [load, flushOfflineQueue]);

  // Persist active admin tab immediately
  useEffect(() => {
    writeLocalDraft(ADMIN_TAB_KEY, tab, false);
  }, [tab]);

  // 2-Second Autosave of all non-secret Admin drafts offline so accidental reloads never lose progress
  useEffect(() => {
    setDraftState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'saving');
    const snapshot: AdminDraftState = {
      providerType,
      providerName,
      baseUrl,
      defaultModel,
      priority,
      customModelSlug,
      userSearch,
      modelSearch,
      logSearch,
      paymentStatusFilter,
      lipwaEmail,
      lipwaChannel,
      testStkPhone,
      testStkAmount,
      planName,
      planDesc,
      planPrice,
      planDays,
      planLimit,
      editingPlanId,
      editPlanDraft,
      workerUrlInput,
    };
    const timer = setTimeout(() => {
      writeLocalDraft(ADMIN_DRAFT_KEY, snapshot, false);
      setDraftState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'saved');
    }, 2000);
    return () => clearTimeout(timer);
  }, [
    providerType,
    providerName,
    baseUrl,
    defaultModel,
    priority,
    customModelSlug,
    userSearch,
    modelSearch,
    logSearch,
    paymentStatusFilter,
    lipwaEmail,
    lipwaChannel,
    testStkPhone,
    testStkAmount,
    planName,
    planDesc,
    planPrice,
    planDays,
    planLimit,
    editingPlanId,
    editPlanDraft,
    workerUrlInput,
  ]);

  function queueOfflineOp(op: QueuedAdminOp) {
    const existing = readLocalDraft<QueuedAdminOp[]>(ADMIN_QUEUE_KEY)?.data ?? [];
    writeLocalDraft(ADMIN_QUEUE_KEY, [...existing, op], true);
    setDraftState('offline');
    setNotice(`${op.label} saved offline — will auto-sync when connected.`);
  }

  function onPresetChange(nextType: string) {
    setProviderType(nextType);
    const preset = data?.providerPresets?.[nextType];
    if (preset) {
      setProviderName(preset.label);
      setBaseUrl(preset.baseUrl);
      setDefaultModel(preset.defaultModel);
    }
  }

  async function addProvider(e: React.FormEvent) {
    e.preventDefault();
    setAddingProvider(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ modelsSynced: number }>('/api/admin/ai-providers', {
        method: 'POST',
        body: JSON.stringify({
          name: providerName,
          providerType,
          baseUrl,
          apiKey,
          defaultModel,
          priority: Number(priority),
        }),
      });
      setApiKey('');
      setNotice(`Added "${providerName}" (${res.modelsSynced} models synced) to the multi-AI pool.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add AI provider');
    } finally {
      setAddingProvider(false);
    }
  }

  async function testProvider(id: string, name: string) {
    setBusyAction(`test:${id}`);
    setError('');
    setNotice(`Testing "${name}"...`);
    try {
      const res = await apiFetch<{ latencyMs: number; model: string; reply: string }>(
        `/api/admin/ai-providers/${id}/test`,
        { method: 'POST' }
      );
      setNotice(`"${name}" verified in ${res.latencyMs}ms using ${res.model}: ${res.reply}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Test failed for "${name}"`);
    } finally {
      setBusyAction(null);
    }
  }

  async function syncProvider(id: string, name: string) {
    setBusyAction(`sync:${id}`);
    setError('');
    try {
      const res = await apiFetch<{ discovered: number }>(`/api/admin/ai-providers/${id}/sync`, {
        method: 'POST',
      });
      setNotice(`Synced ${res.discovered} model(s) from "${name}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model sync failed');
    } finally {
      setBusyAction(null);
    }
  }

  async function toggleProvider(id: string, enabled: boolean) {
    setBusyAction(`toggle_provider:${id}`);
    setError('');
    try {
      await apiFetch(`/api/admin/ai-providers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update provider');
    } finally {
      setBusyAction(null);
    }
  }

  async function deleteProvider(id: string) {
    setBusyAction(`delete_provider:${id}`);
    setError('');
    try {
      await apiFetch(`/api/admin/ai-providers/${id}`, { method: 'DELETE' });
      setConfirmDeleteProvider(null);
      setNotice('AI provider removed.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove provider');
    } finally {
      setBusyAction(null);
    }
  }

  async function importEnvProviders() {
    setImportingEnv(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ importedCount: number }>('/api/admin/ai-providers/import-env', {
        method: 'POST',
      });
      setNotice(
        res.importedCount > 0
          ? `Imported/synced ${res.importedCount} AI key(s) from .env variables successfully.`
          : 'No OPENROUTER_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, or DEEPSEEK_API_KEY found in environment.'
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import .env AI keys');
    } finally {
      setImportingEnv(false);
    }
  }

  async function addCustomModel(e: React.FormEvent) {
    e.preventDefault();
    if (!customModelSlug.trim()) return;
    setAddingModel(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ modelId: string }>('/api/admin/models', {
        method: 'POST',
        body: JSON.stringify({ modelId: customModelSlug.trim() }),
      });
      setCustomModelSlug('');
      setNotice(`Added "${res.modelId}" to available AI models.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add model slug');
    } finally {
      setAddingModel(false);
    }
  }

  async function saveLipwa(e: React.FormEvent) {
    e.preventDefault();
    setSavingLipwa(true);
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/admin/lipwa', {
        method: 'POST',
        body: JSON.stringify({ email: lipwaEmail, password: lipwaPassword, channelId: lipwaChannel }),
      });
      setLipwaPassword('');
      setNotice('Lipwa M-Pesa credentials verified and saved securely.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lipwa verification failed');
    } finally {
      setSavingLipwa(false);
    }
  }

  async function sendTestStk(e: React.FormEvent) {
    e.preventDefault();
    setSendingTestStk(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ pushId: string }>('/api/admin/lipwa/test-stk', {
        method: 'POST',
        body: JSON.stringify({ phone: testStkPhone, amountKes: Number(testStkAmount) }),
      });
      setNotice(`M-Pesa checkout prompt sent! Reference ID: ${res.pushId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test M-Pesa prompt failed');
    } finally {
      setSendingTestStk(false);
    }
  }

  async function confirmPayment(paymentId: string) {
    const receipt = (receiptInputs[paymentId] || '').trim();
    if (receipt.length < 4) {
      setError('Enter the M-Pesa receipt code before confirming.');
      return;
    }
    setBusyAction(`confirm:${paymentId}`);
    setError('');
    try {
      await apiFetch(`/api/admin/payments/${paymentId}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ receiptNumber: receipt }),
      });
      setNotice(`Payment confirmed (${receipt.toUpperCase()}) and user subscription activated.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment confirmation failed');
    } finally {
      setBusyAction(null);
    }
  }

  async function createPlan(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction('create_plan');
    setError('');
    try {
      await apiFetch('/api/admin/plans', {
        method: 'POST',
        body: JSON.stringify({
          name: planName,
          description: planDesc,
          priceKes: Number(planPrice),
          durationDays: Number(planDays),
          monthlyMessageLimit: Number(planLimit),
        }),
      });
      setPlanName('');
      setPlanDesc('');
      setShowNewPlanForm(false);
      setNotice('New subscription plan created.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create plan');
    } finally {
      setBusyAction(null);
    }
  }

  async function saveEditedPlan(planId: string) {
    setError('');
    const body = JSON.stringify({
      name: editPlanDraft.name,
      description: editPlanDraft.description,
      priceKes: Number(editPlanDraft.priceKes),
      durationDays: Number(editPlanDraft.durationDays),
      monthlyMessageLimit: Number(editPlanDraft.monthlyMessageLimit),
    });
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueOfflineOp({ url: `/api/admin/plans/${planId}`, method: 'PATCH', body, label: 'Plan edit' });
      setEditingPlanId(null);
      return;
    }
    try {
      await apiFetch(`/api/admin/plans/${planId}`, {
        method: 'PATCH',
        body,
      });
      setEditingPlanId(null);
      setNotice('Subscription plan updated.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update plan');
    }
  }

  async function deletePlan(planId: string) {
    setError('');
    try {
      await apiFetch(`/api/admin/plans/${planId}`, { method: 'DELETE' });
      setConfirmDeletePlan(null);
      setNotice('Subscription plan deleted.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot delete active plan; pause it instead.');
    }
  }

  async function saveWorkerConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingWorker(true);
    setError('');
    const nextUrl = workerUrlInput.trim();
    const body = JSON.stringify({ url: nextUrl });
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueOfflineOp({ url: '/api/admin/worker', method: 'POST', body, label: 'Engine setting' });
      setSavingWorker(false);
      return;
    }
    try {
      const res = await apiFetch<{ engineStatus?: AdminOverviewData['engineStatus'] }>('/api/admin/worker', {
        method: 'POST',
        body,
      });
      setWorkerUrlInput(nextUrl);
      setNotice(
        nextUrl
          ? `External WhatsApp worker URL saved (${res.engineStatus?.mode === 'external' ? 'Reachable & Active' : 'Saved to shared database'}).`
          : 'Cleared external worker URL — using built-in WhatsApp engine.'
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update WhatsApp engine URL');
    } finally {
      setSavingWorker(false);
    }
  }

  async function checkEngineStatus() {
    setBusyAction('pingWorker');
    setError('');
    try {
      const res = await apiFetch<{
        engine: {
          mode: string;
          ready: boolean;
          remoteUrl?: string;
          activeSockets?: number;
          connectedSessions?: number;
          workerDatabase?: string;
        };
        remoteHealthy: boolean;
      }>('/api/admin/worker/status');
      const socketInfo =
        typeof res.engine.connectedSessions === 'number'
          ? ` · Connected sockets: ${res.engine.connectedSessions}`
          : '';
      const dbInfo = res.engine.workerDatabase ? ` · Worker DB: ${res.engine.workerDatabase}` : '';
      setNotice(
        `Engine mode: ${res.engine.mode.toUpperCase()} · Ready: ${res.engine.ready ? 'YES' : 'NO'}${
          res.engine.mode === 'external' ? ` · Remote health: ${res.remoteHealthy ? 'OK' : 'Unreachable'}` : ''
        }${socketInfo}${dbInfo}`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Engine status check failed');
    } finally {
      setBusyAction(null);
    }
  }

  async function pingWorkerFleet() {
    setBusyAction('pingFleet');
    setError('');
    try {
      const res = await apiFetch<{
        checked?: number;
        ensured?: number;
        online?: boolean;
        workerHealthy?: boolean;
        detail?: string;
      }>('/api/admin/worker/ping-fleet', { method: 'POST' });
      const checkedCount = res.checked ?? res.ensured ?? 0;
      setNotice(
        res.detail ||
          `Fleet keepalive sweep complete (${checkedCount} session${checkedCount === 1 ? '' : 's'} verified).`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fleet keepalive ping failed');
    } finally {
      setBusyAction(null);
    }
  }

  async function runAction(
    payload: Record<string, unknown>,
    successText?: string,
    actionKey?: string
  ) {
    if (actionKey) setBusyAction(actionKey);
    setError('');
    const body = JSON.stringify(payload);
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueOfflineOp({ url: '/api/admin/actions', method: 'POST', body, label: successText || 'Admin update' });
      if (actionKey) setBusyAction(null);
      return;
    }
    try {
      await apiFetch('/api/admin/actions', {
        method: 'POST',
        body,
      });
      setConfirmDeleteUser(null);
      if (successText) setNotice(successText);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      if (actionKey) setBusyAction(null);
    }
  }

  async function applyAdminSignaturePreset(preset: {
    id: string;
    name: string;
    tone: string;
    systemPrompt: string;
  }) {
    setAdminVibeBusy(true);
    setError('');
    try {
      await apiFetch('/api/bot/config', {
        method: 'PATCH',
        body: JSON.stringify({
          personaPreset: preset.id,
          tone: preset.tone,
          systemPrompt: preset.systemPrompt,
        }),
      });
      setNotice(`Admin bot switched to "${preset.name}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch Admin persona');
    } finally {
      setAdminVibeBusy(false);
    }
  }

  async function calibrateAdminSoundPersona() {
    setAdminVibeBusy(true);
    setError('');
    try {
      await apiFetch('/api/bot/survey-train', {
        method: 'POST',
        body: JSON.stringify({
          interests: ['Music & Culture', 'Kenya E-Commerce & M-Pesa', 'Streetwear & Fashion'],
          goals: ['Close Sales & M-Pesa Orders', 'Engage Followers & Fans'],
          musicPreferences: adminMusicPicks,
          favoriteArtists: adminMusicPicks.join(', '),
          preferredVibe: 'auto',
          slangLevel: 85,
          humorLevel: 75,
          depthLevel: 65,
          applyToPersonality: true,
        }),
      });
      setNotice('Admin bot calibrated from your selected artists & sound.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to calibrate Admin sound persona');
    } finally {
      setAdminVibeBusy(false);
    }
  }

  async function testAdminVibeReply(e: React.FormEvent) {
    e.preventDefault();
    if (!adminTestMsg.trim()) return;
    setAdminVibeBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ reply: string }>('/api/bot/test', {
        method: 'POST',
        body: JSON.stringify({ message: adminTestMsg.trim() }),
      });
      setAdminTestReply(res.reply);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview reply failed');
    } finally {
      setAdminVibeBusy(false);
    }
  }

  const filteredCustomers = useMemo(() => {
    const customers = data?.customers ?? [];
    const filtered = customers.filter((c) => {
      if (userFilter === 'connected' && c.botStatus !== 'connected') return false;
      if (userFilter === 'active_sub' && c.subStatus !== 'active') return false;
      if (userFilter === 'error' && c.botStatus !== 'error') return false;
      if (userFilter === 'suspended' && c.status !== 'suspended') return false;
      if (!userSearch.trim()) return true;
      const q = userSearch.toLowerCase();
      return (
        (c.phone || '').toLowerCase().includes(q) ||
        (c.fullName || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.botStatus || '').toLowerCase().includes(q) ||
        (c.subStatus || '').toLowerCase().includes(q)
      );
    });
    return [...filtered].sort((a, b) => {
      if (userSort === 'bot_status') {
        const rank = (s: string | null) => (s === 'connected' ? 0 : s === 'error' ? 1 : s === 'reconnecting' ? 2 : 3);
        return rank(a.botStatus) - rank(b.botStatus);
      }
      if (userSort === 'last_active') {
        return (b.lastActivityAt || '').localeCompare(a.lastActivityAt || '');
      }
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }, [data?.customers, userFilter, userSearch, userSort]);

  if (!data) {
    if (error && !refreshing) {
      return (
        <div className="pt-safe pb-safe flex min-h-screen items-center justify-center bg-[#080B10] px-4 py-8 text-[#F1F5F9]">
          <div className="neon-glow-card w-full max-w-md space-y-4 rounded-2xl p-6 text-center">
            <AlertTriangle className="mx-auto h-9 w-9 text-amber-400" />
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Unable to Open Admin Console
              </h2>
              <p className="mt-1.5 text-sm text-[#94A3B8]">{error}</p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => void load()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#10B981] px-4 py-2 text-sm font-semibold text-[#04120B] hover:bg-[#34D399]"
              >
                <RefreshCw className="h-4 w-4" /> Retry Loading
              </button>
              <button
                type="button"
                onClick={onBackToClient}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-400/20 bg-[#10151D] px-4 py-2 text-sm font-medium text-slate-200 hover:border-[#34D399]/50"
              >
                <ArrowLeft className="h-4 w-4" /> My Bot
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-400/20 px-4 py-2 text-sm font-medium text-slate-300 hover:text-white"
              >
                <LogOut className="h-4 w-4" /> Sign Out
              </button>
            </div>
          </div>
        </div>
      );
    }
    return <AdminWorkspaceSkeleton />;
  }

  const tabs: Array<{ key: AdminTab; label: string; shortLabel: string; icon: React.ReactNode }> = [
    { key: 'overview', label: 'Overview', shortLabel: 'Overview', icon: <LayoutDashboard className="h-3.5 w-3.5" /> },
    { key: 'ai', label: 'AI Integrations', shortLabel: 'AI Pool', icon: <Cpu className="h-3.5 w-3.5" /> },
    { key: 'users', label: 'Users & Bots', shortLabel: 'Users', icon: <Users className="h-3.5 w-3.5" /> },
    { key: 'billing', label: 'Lipwa & Plans', shortLabel: 'Lipwa', icon: <CreditCard className="h-3.5 w-3.5" /> },
    { key: 'engine', label: 'Engine & Logs', shortLabel: 'Engine', icon: <Server className="h-3.5 w-3.5" /> },
  ];

  const filteredModels = data.models.filter((m) => {
    if (modelFilter === 'enabled' && !m.enabled) return false;
    if (modelFilter === 'disabled' && m.enabled) return false;
    return modelSearch.trim() ? m.id.toLowerCase().includes(modelSearch.toLowerCase()) : true;
  });

  const filteredPayments = data.recentPayments.filter((p) =>
    paymentStatusFilter === 'all' ? true : p.status === paymentStatusFilter
  );

  const filteredLogs = data.logs.filter((l) =>
    logSearch.trim()
      ? l.action.toLowerCase().includes(logSearch.toLowerCase()) ||
        l.targetType.toLowerCase().includes(logSearch.toLowerCase())
      : true
  );

  const filteredRecentMessages = (data.recentMessages ?? []).filter((m) =>
    msgDirFilter === 'all' ? true : m.direction === msgDirFilter
  );

  const resolvedCapabilities = resolveWhatsAppCapabilities(data.engineStatus?.capabilities);
  const supportedCapabilitiesCount = resolvedCapabilities.filter((c) => c.support === 'SUPPORTED').length;

  function exportUsersCsv() {
    const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const headers = ['ID', 'Name', 'Phone', 'Email', 'Role', 'AccountStatus', 'BotStatus', 'BotPhone', 'SubStatus', 'ExpiresAt', 'LastActivity'];
    const rows = filteredCustomers.map((c) =>
      [
        c.id,
        c.fullName,
        c.phone ? `+${c.phone}` : '',
        c.email || '',
        c.role,
        c.status,
        c.botStatus || 'disconnected',
        c.botPhone ? `+${c.botPhone}` : '',
        c.subStatus || 'none',
        c.currentPeriodEnd || c.trialEndsAt || '',
        c.lastActivityAt || '',
      ]
        .map(escapeCsv)
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ultimate-bot-users-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setNotice(`Exported ${filteredCustomers.length} user record(s) to CSV.`);
  }

  const userCounts = {
    all: data.customers.length,
    connected: data.customers.filter((c) => c.botStatus === 'connected').length,
    active_sub: data.customers.filter((c) => c.subStatus === 'active').length,
    error: data.customers.filter((c) => c.botStatus === 'error').length,
    suspended: data.customers.filter((c) => c.status === 'suspended').length,
  };

  return (
    <div className="relative min-h-screen overflow-x-clip bg-[#080B10] pb-28 text-zinc-100 lg:pb-12">
      {/* Subtle 3D Ultimate Bot Logo Ambient Backdrop */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <img
          src={bot3dBackdrop}
          alt=""
          decoding="async"
          className="h-full w-full object-cover object-center opacity-[0.07] mix-blend-screen"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#080B10]/75 via-[#080B10]/85 to-[#080B10]" />
      </div>

      {/* Slim Single-Row Frosted Command Header */}
      <header className="glass-panel pt-safe sticky top-0 z-30 border-x-0 border-t-0">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2.5 px-3.5 py-2.5 sm:gap-4 sm:px-6">
          {/* Zone 1: Brand */}
          <div className="flex shrink-0 items-center gap-2.5">
            <img
              src="/icon.svg"
              alt="Ultimate Bot"
              className="h-8 w-8 rounded-lg shadow-[0_0_16px_rgba(16,185,129,0.25)]"
            />
            <span className="whitespace-nowrap font-display text-sm font-semibold tracking-tight text-white sm:text-base">
              Ultimate Bot Admin
            </span>
          </div>

          {/* Zone 2: Inline Desktop Nav Links */}
          <nav className="hidden items-center gap-1 lg:flex">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  tab === t.key
                    ? 'bg-[#10B981]/12 text-[#34D399] ring-1 ring-[#10B981]/35'
                    : 'text-zinc-400 hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </nav>

          {/* Zone 3: Compact Actions */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div className="sm:hidden">
              <TextSizeControl compact />
            </div>
            <div className="hidden xl:block">
              <TextSizeControl />
            </div>
            <span
              className={`hidden items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 font-mono text-[11px] md:inline-flex ${
                draftState === 'offline'
                  ? 'border-amber-500/40 bg-amber-950/30 text-amber-300'
                  : draftState === 'saving'
                    ? 'border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#38BDF8]'
                    : 'border-white/10 bg-white/[0.03] text-zinc-400'
              }`}
              title="All admin drafts & offline changes autosave every 2 seconds"
            >
              {draftState === 'offline' ? (
                <Cloud className="h-3 w-3 text-amber-300" />
              ) : (
                <CheckCircle2 className="h-3 w-3 text-[#34D399]" />
              )}
              <span>{draftState === 'offline' ? 'Offline' : draftState === 'saving' ? 'Saving' : 'Synced'}</span>
            </span>
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => void load()}
              disabled={refreshing}
              aria-label="Refresh admin data"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-300 hover:border-[#10B981] hover:text-[#34D399] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-[#34D399]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onBackToClient}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/15 bg-[#0D121A]/85 px-2.5 text-xs text-zinc-200 hover:border-[#10B981]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">My Bot</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign out"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/15 px-2.5 text-xs text-zinc-400 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-7xl space-y-5 p-3.5 sm:space-y-6 sm:p-6">
        {error && (
          <p className="rounded-xl border border-red-900/60 bg-red-950/35 px-4 py-3 text-xs text-red-400">
            {error}
          </p>
        )}
        {notice && (
          <p className="rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 px-4 py-3 text-xs text-[#34D399]">
            {notice}
          </p>
        )}

        {/* TAB 1: OVERVIEW */}
        {tab === 'overview' && (
          <div className="space-y-4">
            {/* Quick Command Search & Direct Actions */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setUserSearch(quickSearch.trim());
                setUserFilter('all');
                setTab('users');
              }}
              className="glass-card flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-3"
            >
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-zinc-500" />
                <input
                  value={quickSearch}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  placeholder="Find user by phone, name, email, or bot status and press Enter..."
                  className="glass-input h-9 w-full rounded-xl pr-3 pl-8 text-xs text-white placeholder:text-zinc-500"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="submit"
                  className="h-9 whitespace-nowrap rounded-xl bg-[#10B981] px-3.5 text-xs font-semibold text-[#04120B] hover:opacity-90"
                >
                  Jump to Users
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddProvider(true);
                    setTab('ai');
                  }}
                  className="h-9 whitespace-nowrap rounded-xl border border-white/15 bg-[#0D121A]/85 px-3 text-xs text-zinc-200 hover:border-[#10B981]"
                >
                  + AI Key
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'pingFleet'}
                  onClick={() => void pingWorkerFleet()}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-[#0D121A]/85 px-3 text-xs text-zinc-200 hover:border-[#10B981] disabled:opacity-50"
                >
                  {busyAction === 'pingFleet' && <Loader2 className="h-3 w-3 animate-spin" />}
                  Ping Fleet
                </button>
              </div>
            </form>

            {/* 4-Card High-Density KPI Strip */}
            <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
              <button
                type="button"
                onClick={() => {
                  setUserFilter('all');
                  setTab('users');
                }}
                className="glass-card rounded-2xl p-4 text-left transition-colors hover:border-white/25"
              >
                <p className="text-xs text-zinc-400">Total Accounts</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
                  {data.customers.length}
                </p>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-400">
                  {userCounts.active_sub} paid · {userCounts.suspended} suspended
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setUserFilter(userCounts.error > 0 ? 'error' : 'connected');
                  setTab('users');
                }}
                className="neon-glow-card rounded-2xl p-4 text-left transition-colors hover:border-[#10B981]/50"
              >
                <p className="text-xs text-zinc-400">WhatsApp Fleet</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#34D399]">
                  {data.deviceSummary?.connected ?? userCounts.connected}
                  <span className="ml-1.5 text-xs font-normal text-zinc-400">/ {data.deviceSummary?.total ?? data.customers.length}</span>
                </p>
                <div className="mt-1.5 flex h-1 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="bg-[#10B981]"
                    style={{
                      width: `${Math.round(((data.deviceSummary?.connected ?? 0) / Math.max(1, data.customers.length)) * 100)}%`,
                    }}
                  />
                  <div
                    className="bg-[#38BDF8]"
                    style={{
                      width: `${Math.round(((data.deviceSummary?.initializing ?? 0) / Math.max(1, data.customers.length)) * 100)}%`,
                    }}
                  />
                  <div
                    className="bg-red-500"
                    style={{
                      width: `${Math.round(((data.deviceSummary?.error ?? 0) / Math.max(1, data.customers.length)) * 100)}%`,
                    }}
                  />
                </div>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-400">
                  {data.deviceSummary?.initializing ?? 0} linking · {data.deviceSummary?.error ?? 0} error
                </p>
              </button>

              <button
                type="button"
                onClick={() => setTab('ai')}
                className="glass-card rounded-2xl p-4 text-left transition-colors hover:border-white/25"
              >
                <p className="text-xs text-zinc-400">AI Pool &amp; Tokens</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
                  {data.providers.filter((p) => p.enabled).length}
                  <span className="ml-1.5 text-xs font-normal text-zinc-400">
                    providers · {data.models.filter((m) => m.enabled).length} models
                  </span>
                </p>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-[#38BDF8]">
                  {(data.aiUsageSummary?.totalTokens ?? 0).toLocaleString()} tokens processed
                </p>
              </button>

              <button
                type="button"
                onClick={() => setTab('billing')}
                className="glass-card rounded-2xl p-4 text-left transition-colors hover:border-white/25"
              >
                <p className="text-xs text-zinc-400">M-Pesa Confirmed</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#34D399]">
                  KES {(data.paymentSummary?.totalConfirmedKes ?? 0).toLocaleString()}
                </p>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-400">
                  {data.paymentSummary?.confirmedCount ?? data.recentPayments.filter((p) => p.status === 'CONFIRMED').length} confirmed ·{' '}
                  {data.paymentSummary?.pendingCount ?? 0} pending
                </p>
              </button>
            </section>

            {/* Actionable Triage Bar */}
            {((data.paymentSummary?.pendingCount ?? 0) > 0 ||
              userCounts.error > 0 ||
              (data.failedMessages?.length ?? 0) > 0 ||
              !data.lipwa.configured ||
              !data.engineStatus?.ready) && (
              <section className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs">
                <span className="flex items-center gap-2 font-semibold text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                  Items Needing Attention
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {(data.paymentSummary?.pendingCount ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentStatusFilter('PENDING');
                        setTab('billing');
                      }}
                      className="rounded-lg border border-amber-400/40 bg-[#0D121A]/85 px-2.5 py-1 font-medium text-amber-200 hover:border-amber-300"
                    >
                      Review {data.paymentSummary?.pendingCount} Pending M-Pesa
                    </button>
                  )}
                  {userCounts.error > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserFilter('error');
                        setTab('users');
                      }}
                      className="rounded-lg border border-red-400/40 bg-[#0D121A]/85 px-2.5 py-1 font-medium text-red-200 hover:border-red-300"
                    >
                      Inspect {userCounts.error} Bot Error{userCounts.error === 1 ? '' : 's'}
                    </button>
                  )}
                  {(data.failedMessages?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setTab('engine')}
                      className="rounded-lg border border-amber-400/40 bg-[#0D121A]/85 px-2.5 py-1 font-medium text-amber-200 hover:border-amber-300"
                    >
                      Check {data.failedMessages?.length} Failed Sends
                    </button>
                  )}
                  {!data.lipwa.configured && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowLipwaForm(true);
                        setTab('billing');
                      }}
                      className="rounded-lg border border-amber-400/40 bg-[#0D121A]/85 px-2.5 py-1 font-medium text-amber-200 hover:border-amber-300"
                    >
                      Configure Lipwa M-Pesa
                    </button>
                  )}
                  {!data.engineStatus?.ready && (
                    <button
                      type="button"
                      onClick={() => setTab('engine')}
                      className="rounded-lg border border-amber-400/40 bg-[#0D121A]/85 px-2.5 py-1 font-medium text-amber-200 hover:border-amber-300"
                    >
                      Connect Worker URL
                    </button>
                  )}
                </div>
              </section>
            )}

            {/* Operational Snapshot + Triage */}
            <section className="grid gap-4 md:grid-cols-3">
              <div className="glass-card rounded-2xl p-4">
                <p className="text-xs font-semibold text-white">Traffic &amp; AI Metrics</p>
                <div className="mt-3 space-y-1.5 text-xs text-zinc-400">
                  <div className="flex justify-between">
                    <span>WhatsApp Messages</span>
                    <span className="font-mono tabular-nums text-white">
                      {(data.aiUsageSummary?.totalMessages ?? 0).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>AI Requests Logged</span>
                    <span className="font-mono tabular-nums text-white">
                      {(data.aiUsageSummary?.totalRequests ?? 0).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Failed Send Retries</span>
                    <span className={`font-mono tabular-nums ${(data.failedMessages?.length ?? 0) > 0 ? 'text-amber-300' : 'text-zinc-400'}`}>
                      {data.failedMessages?.length ?? 0}
                    </span>
                  </div>
                </div>
              </div>

              <div className="glass-card rounded-2xl p-4">
                <p className="text-xs font-semibold text-white">Live Integrations</p>
                <div className="mt-3 space-y-1.5 text-xs text-zinc-400">
                  <div className="flex justify-between">
                    <span>WhatsApp Engine</span>
                    <span className="font-mono text-[#34D399]">
                      {(data.engineStatus?.mode || 'built-in').replace('_', ' ').toUpperCase()}
                      {data.engineStatus?.workerVersion ? ` v${data.engineStatus.workerVersion}` : ''}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Worker Heartbeat</span>
                    <span className={`font-mono ${data.workerHeartbeat?.alive ? 'text-[#34D399]' : 'text-zinc-400'}`}>
                      {data.workerHeartbeat?.alive ? `ALIVE (${data.workerHeartbeat.activeSessions} sockets)` : 'STANDBY'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Worker Capabilities</span>
                    <span className="font-mono tabular-nums text-[#38BDF8]">
                      {supportedCapabilitiesCount}/{resolvedCapabilities.length} active
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Lipwa M-Pesa</span>
                    <span className={`font-mono ${data.lipwa.configured ? 'text-[#34D399]' : 'text-amber-300'}`}>
                      {data.lipwa.configured ? 'ACTIVE' : 'NEEDS SETUP'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="glass-card rounded-2xl p-4">
                <p className="text-xs font-semibold text-white">Quick Command Actions</p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddProvider(true);
                      setTab('ai');
                    }}
                    className="rounded-lg border border-white/10 bg-[#0D121A]/85 py-1.5 text-xs text-zinc-200 hover:border-[#10B981]"
                  >
                    + Add AI Key
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentStatusFilter('PENDING');
                      setTab('billing');
                    }}
                    className="rounded-lg border border-white/10 bg-[#0D121A]/85 py-1.5 text-xs text-zinc-200 hover:border-[#10B981]"
                  >
                    Pending M-Pesa
                  </button>
                  <button
                    type="button"
                    disabled={busyAction === 'pingWorker'}
                    onClick={() => void checkEngineStatus()}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-white/10 bg-[#0D121A]/85 py-1.5 text-xs text-zinc-200 hover:border-[#10B981] disabled:opacity-50"
                  >
                    {busyAction === 'pingWorker' && <Loader2 className="h-3 w-3 animate-spin" />}
                    Ping Worker
                  </button>
                  <button
                    type="button"
                    onClick={exportUsersCsv}
                    className="rounded-lg border border-white/10 bg-[#0D121A]/85 py-1.5 text-xs text-zinc-200 hover:border-[#10B981]"
                  >
                    Export Users CSV
                  </button>
                </div>
              </div>
            </section>

            {/* Compact Activity & Live WhatsApp Feed */}
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="glass-card rounded-2xl p-5">
                <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                  <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-white">
                    <Activity className="h-4 w-4 text-[#34D399]" /> Audit Trail
                  </h2>
                  <button
                    type="button"
                    onClick={() => setTab('engine')}
                    className="text-xs text-[#34D399] hover:underline"
                  >
                    Inspect all
                  </button>
                </div>
                <div className="mt-2.5 divide-y divide-white/[0.06] text-xs">
                  {data.logs.slice(0, 8).map((l) => (
                    <div key={l.id} className="flex items-center justify-between gap-3 py-1.5">
                      <span className="truncate font-mono text-zinc-200">{l.action}</span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500">
                        {new Date(l.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="glass-card rounded-2xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                  <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-white">
                    <Send className="h-4 w-4 text-[#38BDF8]" /> Live WhatsApp Stream
                  </h2>
                  <div className="flex items-center gap-1 rounded-lg bg-[#0D121A]/85 p-0.5 text-[11px]">
                    {(['all', 'inbound', 'outbound'] as const).map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => setMsgDirFilter(dir)}
                        className={`rounded-md px-2 py-0.5 capitalize transition-colors ${
                          msgDirFilter === dir ? 'bg-[#10B981] font-semibold text-[#04120B]' : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {dir}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-2.5 max-h-[290px] divide-y divide-white/[0.06] overflow-y-auto pr-1 text-xs">
                  {filteredRecentMessages.length === 0 ? (
                    <p className="py-6 text-center text-zinc-500">No WhatsApp messages match the filter.</p>
                  ) : (
                    filteredRecentMessages.slice(0, 20).map((m) => (
                      <div key={m.id} className="py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-[11px] text-white">
                            {m.ownerLabel} · <span className="text-zinc-400">{m.remoteJid.replace(/@.+$/, '')}</span>
                          </span>
                          <span
                            className={`shrink-0 font-mono text-[10px] uppercase ${
                              m.direction === 'inbound' ? 'text-[#38BDF8]' : 'text-[#34D399]'
                            }`}
                          >
                            {m.direction} · {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-zinc-300">{m.content}</p>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </div>
        )}

        {/* TAB 2: AI INTEGRATIONS */}
        {tab === 'ai' && (
          <div className="grid gap-6 lg:grid-cols-12">
            <section className="neon-glow-card space-y-4 rounded-2xl p-6 lg:col-span-7">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3">
                <div>
                  <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
                    <Cpu className="h-4 w-4 text-[#34D399]" /> AI Chatbots &amp; OpenRouter Pool ({data.providers.length})
                  </h2>
                  <p className="mt-1 text-xs text-zinc-400">
                    Active keys run simultaneously with round-robin balancing and instant failover.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={importingEnv}
                    onClick={() => void importEnvProviders()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/15 bg-[#0D121A]/85 px-3 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:border-[#10B981]/50 hover:text-[#34D399] disabled:opacity-50"
                  >
                    {importingEnv ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <DownloadCloud className="h-3.5 w-3.5" />}
                    {importingEnv ? 'Checking .env...' : 'Sync .env'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddProvider((v) => !v)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#10B981] px-3 py-1.5 text-[11px] font-semibold text-[#04120B]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {showAddProvider ? 'Hide Form' : 'Add AI Key'}
                  </button>
                </div>
              </div>

              {showAddProvider && (
                <form onSubmit={addProvider} className="grid gap-3 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 sm:grid-cols-2">
                  <select
                    value={providerType}
                    onChange={(e) => onPresetChange(e.target.value)}
                    className="glass-input rounded-xl px-3 py-2 text-xs text-white"
                  >
                    {Object.entries(data.providerPresets || {}).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    placeholder="Display Name (e.g. OpenRouter Key 1)"
                    value={providerName}
                    onChange={(e) => setProviderName(e.target.value)}
                    className="glass-input rounded-xl px-3 py-2 text-xs text-white"
                  />
                  <input
                    required
                    placeholder="API Base URL (https://...)"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    className="glass-input rounded-xl px-3 py-2 font-mono text-xs text-white sm:col-span-2"
                  />
                  <input
                    required
                    type="password"
                    placeholder="Provider API Key"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    className="glass-input rounded-xl px-3 py-2 font-mono text-xs text-white"
                  />
                  <div className="flex gap-2">
                    <input
                      required
                      placeholder="Default Model ID"
                      value={defaultModel}
                      onChange={(e) => setDefaultModel(e.target.value)}
                      className="glass-input flex-1 rounded-xl px-3 py-2 font-mono text-xs text-white"
                    />
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={priority}
                      onChange={(e) => setPriority(Number(e.target.value))}
                      title="Priority"
                      className="glass-input w-16 rounded-xl px-2 py-2 font-mono text-xs text-white"
                    />
                  </div>

                  {providerType === 'openrouter' && (data.openRouterRecommendedModels?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2">
                      <span className="text-[11px] text-zinc-400">OpenRouter Presets:</span>
                      {data.openRouterRecommendedModels!.map((slug) => (
                        <button
                          key={slug}
                          type="button"
                          onClick={() => setDefaultModel(slug)}
                          className={`rounded-lg px-2 py-0.5 font-mono text-[10px] transition-colors ${
                            defaultModel === slug
                              ? 'bg-[#10B981] font-semibold text-[#04120B]'
                              : 'border border-white/10 bg-[#0D121A]/85 text-zinc-300 hover:border-[#10B981]/50'
                          }`}
                        >
                          {slug}
                        </button>
                      ))}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={addingProvider}
                    className="neon-glow-btn inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#10B981] py-2.5 text-xs font-semibold text-[#04120B] sm:col-span-2 disabled:opacity-50"
                  >
                    {addingProvider ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    {addingProvider ? 'Adding & Syncing...' : 'Add AI Provider'}
                  </button>
                </form>
              )}

              <div className="space-y-2.5">
                {data.providers.length === 0 ? (
                  <p className="text-xs text-zinc-500">No external AI providers added yet.</p>
                ) : (
                  data.providers.map((p) => (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0D121A]/85 px-3.5 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-white">
                          {p.name} <span className="font-mono text-[11px] text-zinc-500">· P{p.priority}</span>
                        </p>
                        <p className="truncate font-mono text-[11px] text-zinc-400">
                          {p.defaultModel} · {p.baseUrl}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyAction === `test:${p.id}`}
                          onClick={() => void testProvider(p.id, p.name)}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-50"
                        >
                          {busyAction === `test:${p.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Zap className="h-3 w-3" />}
                          Test
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `sync:${p.id}`}
                          onClick={() => void syncProvider(p.id, p.name)}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] text-zinc-200 hover:border-[#10B981] disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3 w-3 ${busyAction === `sync:${p.id}` ? 'animate-spin' : ''}`} />
                          Sync
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `toggle_provider:${p.id}`}
                          onClick={() => void toggleProvider(p.id, !p.enabled)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50 ${
                            p.enabled ? 'bg-[#10B981] text-[#04120B]' : 'border border-white/15 text-zinc-400'
                          }`}
                        >
                          {p.enabled ? 'Active' : 'Paused'}
                        </button>
                        {confirmDeleteProvider === p.id ? (
                          <button
                            type="button"
                            disabled={busyAction === `delete_provider:${p.id}`}
                            onClick={() => void deleteProvider(p.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                          >
                            {busyAction === `delete_provider:${p.id}` && <Loader2 className="h-3 w-3 animate-spin" />}
                            Confirm
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteProvider(p.id)}
                            className="rounded-lg border border-red-900/60 p-1 text-red-400 hover:bg-red-950/40"
                            aria-label="Delete provider"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Synced Models */}
            <section className="glass-card space-y-4 rounded-2xl p-6 lg:col-span-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                <h2 className="font-display text-sm font-semibold text-white">
                  Synced AI Models ({data.models.length})
                </h2>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-zinc-500" />
                  <input
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder="Filter models..."
                    className="glass-input rounded-lg py-1 pr-2.5 pl-7 text-xs text-white"
                  />
                </div>
              </div>

              <form onSubmit={addCustomModel} className="flex gap-2">
                <input
                  value={customModelSlug}
                  onChange={(e) => setCustomModelSlug(e.target.value)}
                  placeholder="Add OpenRouter slug (e.g. anthropic/claude-sonnet-4)"
                  className="glass-input flex-1 rounded-lg px-3 py-1.5 font-mono text-xs text-white placeholder:text-zinc-600"
                />
                <button
                  type="submit"
                  disabled={addingModel || !customModelSlug.trim()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 px-3 py-1.5 text-xs font-semibold text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" /> {addingModel ? 'Adding...' : 'Add Model'}
                </button>
              </form>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 rounded-lg bg-[#0D121A]/85 p-0.5 text-[11px]">
                  {(['all', 'enabled', 'disabled'] as const).map((mf) => (
                    <button
                      key={mf}
                      type="button"
                      onClick={() => setModelFilter(mf)}
                      className={`rounded-md px-2 py-0.5 capitalize transition-colors ${
                        modelFilter === mf ? 'bg-[#10B981] font-semibold text-[#04120B]' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {mf}
                    </button>
                  ))}
                </div>
                <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                  {filteredModels.length} shown
                </span>
              </div>

              <div className="max-h-[380px] divide-y divide-white/[0.06] overflow-y-auto rounded-xl border border-white/10 bg-[#0D121A]/85">
                {filteredModels.length === 0 ? (
                  <p className="p-4 text-xs text-zinc-500">No models matching filter.</p>
                ) : (
                  filteredModels.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs transition-colors hover:bg-white/[0.02]"
                    >
                      <span className="truncate font-mono text-zinc-200">{m.id}</span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyAction === `default_model:${m.id}`}
                          onClick={() =>
                            void runAction(
                              { type: 'set_default_model', modelId: m.id },
                              `Default model set to ${m.id}`,
                              `default_model:${m.id}`
                            )
                          }
                          className={`rounded px-2 py-0.5 text-[11px] disabled:opacity-50 ${
                            m.isDefault
                              ? 'border border-[#10B981]/50 text-[#34D399]'
                              : 'border border-white/10 text-zinc-400 hover:text-white'
                          }`}
                        >
                          {busyAction === `default_model:${m.id}` ? '...' : m.isDefault ? 'Default' : 'Set Default'}
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `toggle_model:${m.id}`}
                          onClick={() =>
                            void runAction(
                              { type: 'toggle_model', modelId: m.id, enabled: !m.enabled },
                              undefined,
                              `toggle_model:${m.id}`
                            )
                          }
                          className={`rounded px-2 py-0.5 text-[11px] font-semibold disabled:opacity-50 ${
                            m.enabled ? 'bg-[#10B981] text-[#04120B]' : 'border border-white/15 text-zinc-500'
                          }`}
                        >
                          {m.enabled ? 'On' : 'Off'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Exclusive Admin-Side 999 WRLD × Kraff Persona & Music Studio (Collapsible) */}
            <section className="neon-glow-card space-y-4 rounded-2xl p-5 lg:col-span-12">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
                    <Sparkles className="h-4 w-4 text-[#34D399]" /> Admin Signature Vibe &amp; Music Studio (Private to Admin)
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Admin-only Kraff, 999 WRLD, and artist voice controls.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {data.adminBotPersonality && (
                    <span className="rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-1 font-mono text-[11px] text-[#34D399]">
                      Active: {data.adminBotPersonality.personaPreset}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAdminVibe((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-[#0D121A]/85 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-[#10B981]"
                  >
                    {showAdminVibe ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    {showAdminVibe ? 'Hide Studio' : 'Open Studio'}
                  </button>
                </div>
              </div>

              {showAdminVibe && (
              <div className="space-y-4 border-t border-white/10 pt-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(data.adminSignaturePresets || []).map((preset) => {
                  const isCurrent = data.adminBotPersonality?.personaPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={adminVibeBusy}
                      onClick={() => void applyAdminSignaturePreset(preset)}
                      className={`rounded-xl p-3.5 text-left transition-all disabled:opacity-50 ${
                        isCurrent
                          ? 'neon-glow-card'
                          : 'border border-white/10 bg-[#0D121A]/85 hover:border-[#10B981]/40'
                      }`}
                    >
                      <p className={`text-xs font-semibold ${isCurrent ? 'text-[#34D399]' : 'text-white'}`}>
                        {preset.name}
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">{preset.tagline}</p>
                    </button>
                  );
                })}
              </div>

              <div className="grid gap-4 border-t border-white/10 pt-4 lg:grid-cols-12">
                <div className="space-y-3 lg:col-span-7">
                  <p className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Music className="h-3.5 w-3.5 text-[#34D399]" /> Admin Sound &amp; Artist Mix
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {ADMIN_MUSIC_SOUNDS.map((sound) => {
                      const picked = adminMusicPicks.includes(sound);
                      return (
                        <button
                          key={sound}
                          type="button"
                          onClick={() =>
                            setAdminMusicPicks((prev) =>
                              prev.includes(sound) ? prev.filter((x) => x !== sound) : [...prev, sound]
                            )
                          }
                          className={`rounded-xl px-3 py-1.5 text-xs transition-all ${
                            picked
                              ? 'bg-[#10B981] font-semibold text-[#04120B]'
                              : 'border border-white/10 bg-[#0D121A]/85 text-zinc-300 hover:border-[#10B981]/40'
                          }`}
                        >
                          {sound}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    disabled={adminVibeBusy || adminMusicPicks.length === 0}
                    onClick={() => void calibrateAdminSoundPersona()}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 px-4 py-2 text-xs font-semibold text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B] disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {adminVibeBusy ? 'Updating...' : 'Apply Music Mix to Admin Bot'}
                  </button>
                </div>

                <form onSubmit={testAdminVibeReply} className="space-y-2.5 lg:col-span-5">
                  <label className="block text-xs font-semibold text-white">Quick Admin Vibe Preview</label>
                  <div className="flex gap-2">
                    <input
                      value={adminTestMsg}
                      onChange={(e) => setAdminTestMsg(e.target.value)}
                      placeholder="Say something to test your Admin bot voice..."
                      className="glass-input flex-1 rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <button
                      type="submit"
                      disabled={adminVibeBusy || !adminTestMsg.trim()}
                      className="rounded-xl bg-[#10B981] px-3.5 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-40"
                    >
                      Test
                    </button>
                  </div>
                  {adminTestReply && (
                    <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3 text-xs leading-relaxed text-zinc-200">
                      {adminTestReply}
                    </div>
                  )}
                </form>
              </div>
              </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 3: USERS & BOTS (HIGH-DENSITY COMPACT TABLE) */}
        {tab === 'users' && (
          <section className="glass-card rounded-2xl p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  Users &amp; Bot Sessions
                </h2>
                <p className="text-xs text-zinc-400">
                  Compact live directory ({filteredCustomers.length} of {data.customers.length}). Click Manage on any row for full plan &amp; session controls.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-zinc-500" />
                  <input
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search phone, email, name..."
                    className="glass-input h-8 rounded-lg pr-3 pl-8 text-xs text-white"
                  />
                </div>
                <select
                  value={userSort}
                  onChange={(e) => setUserSort(e.target.value as 'newest' | 'bot_status' | 'last_active')}
                  className="glass-input h-8 rounded-lg px-2.5 text-xs text-white"
                >
                  <option value="newest">Sort: Newest</option>
                  <option value="bot_status">Sort: Bot Status</option>
                  <option value="last_active">Sort: Last Activity</option>
                </select>
                <button
                  type="button"
                  onClick={exportUsersCsv}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/15 bg-[#0D121A]/85 px-3 text-xs text-zinc-200 hover:border-[#10B981] hover:text-[#34D399]"
                >
                  <Download className="h-3.5 w-3.5" /> CSV
                </button>
              </div>
            </div>

            {/* Segmented Filter Bar */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${userCounts.all})` },
                  { id: 'connected', label: `Connected (${userCounts.connected})` },
                  { id: 'active_sub', label: `Paid (${userCounts.active_sub})` },
                  { id: 'error', label: `Errors (${userCounts.error})` },
                  { id: 'suspended', label: `Suspended (${userCounts.suspended})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setUserFilter(f.id)}
                  className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium tabular-nums transition-colors ${
                    userFilter === f.id
                      ? 'bg-[#10B981] font-semibold text-[#04120B]'
                      : 'border border-white/10 bg-[#0D121A]/85 text-zinc-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-[#0D121A]/85">
              {filteredCustomers.length === 0 ? (
                <p className="p-6 text-center text-xs text-zinc-500">No users matching current search or filter.</p>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="border-b border-white/10 bg-white/[0.02] text-[11px] font-medium text-zinc-400">
                    <tr>
                      <th className="whitespace-nowrap py-2 pr-3 pl-3">User / Phone</th>
                      <th className="whitespace-nowrap px-2.5 py-2">Account</th>
                      <th className="whitespace-nowrap px-2.5 py-2">WhatsApp</th>
                      <th className="whitespace-nowrap px-2.5 py-2">Subscription</th>
                      <th className="whitespace-nowrap px-2.5 py-2">Last Active</th>
                      <th className="whitespace-nowrap py-2 pr-3 pl-2.5 text-right">Quick Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {filteredCustomers.map((c) => {
                      const isExpanded = expandedUserId === c.id;
                      const selectedPlan = userPlanDraft[c.id] || c.subPlanId || data.plans[0]?.id || '';
                      const endDateStr = c.currentPeriodEnd || c.trialEndsAt;
                      const activePlanName = data.plans.find((p) => p.id === c.subPlanId)?.name;

                      return (
                        <Fragment key={c.id}>
                          <tr
                            className={`transition-colors hover:bg-white/[0.03] ${isExpanded ? 'bg-white/[0.03]' : ''}`}
                          >
                            <td className="max-w-[210px] py-1.5 pr-3 pl-3 align-middle whitespace-nowrap font-mono text-white">
                              <div className="flex items-center gap-1.5 truncate">
                                <span className="truncate">{c.phone ? `+${c.phone}` : c.email || c.fullName}</span>
                                {c.role === 'admin' && (
                                  <span className="shrink-0 text-[10px] font-semibold text-[#38BDF8]">ADMIN</span>
                                )}
                              </div>
                            </td>

                            <td className="px-2.5 py-1.5 align-middle whitespace-nowrap font-mono text-[11px]">
                              <span className={c.status === 'active' ? 'text-[#34D399]' : 'text-red-400'}>
                                {c.status}
                              </span>
                            </td>

                            <td
                              className="max-w-[160px] truncate px-2.5 py-1.5 align-middle whitespace-nowrap font-mono text-[11px]"
                              title={c.botLastError || undefined}
                            >
                              <span
                                className={
                                  c.botStatus === 'connected'
                                    ? 'text-[#34D399]'
                                    : c.botStatus === 'error'
                                      ? 'text-red-400'
                                      : c.botStatus === 'reconnecting'
                                        ? 'text-amber-300'
                                        : 'text-zinc-400'
                                }
                              >
                                {c.botStatus || 'disconnected'}
                              </span>
                            </td>

                            <td className="px-2.5 py-1.5 align-middle whitespace-nowrap font-mono text-[11px] tabular-nums text-zinc-300">
                              <span>{activePlanName || c.subStatus || 'none'}</span>
                              {endDateStr && (
                                <span className="text-zinc-500"> · {new Date(endDateStr).toLocaleDateString()}</span>
                              )}
                            </td>

                            <td className="px-2.5 py-1.5 align-middle whitespace-nowrap font-mono text-[11px] tabular-nums text-zinc-500">
                              {c.lastActivityAt ? new Date(c.lastActivityAt).toLocaleDateString() : '—'}
                            </td>

                            <td className="py-1.5 pr-3 pl-2.5 text-right align-middle whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busyAction === `+7d:${c.id}`}
                                  onClick={() =>
                                    void runAction(
                                      { type: 'extend_subscription', userId: c.id, days: 7 },
                                      '+7 days added.',
                                      `+7d:${c.id}`
                                    )
                                  }
                                  className="inline-flex h-6 items-center gap-1 rounded border border-white/15 px-1.5 font-mono text-[11px] text-[#34D399] hover:border-[#10B981]/50 disabled:opacity-50"
                                >
                                  {busyAction === `+7d:${c.id}` ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : '+7d'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction === `+30d:${c.id}`}
                                  onClick={() =>
                                    void runAction(
                                      { type: 'extend_subscription', userId: c.id, days: 30 },
                                      '+30 days added.',
                                      `+30d:${c.id}`
                                    )
                                  }
                                  className="inline-flex h-6 items-center gap-1 rounded border border-white/15 px-1.5 font-mono text-[11px] text-[#34D399] hover:border-[#10B981]/50 disabled:opacity-50"
                                >
                                  {busyAction === `+30d:${c.id}` ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : '+30d'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction === `reconnect:${c.id}`}
                                  onClick={() =>
                                    void runAction(
                                      { type: 'reconnect_bot', userId: c.id },
                                      'Reconnect queued.',
                                      `reconnect:${c.id}`
                                    )
                                  }
                                  className="inline-flex h-6 items-center gap-1 rounded border border-white/15 px-2 text-[11px] text-[#38BDF8] hover:border-[#38BDF8]/50 disabled:opacity-50"
                                >
                                  {busyAction === `reconnect:${c.id}` && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                                  Reconnect
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setExpandedUserId(isExpanded ? null : c.id)}
                                  className={`inline-flex h-6 items-center gap-0.5 rounded border px-2 text-[11px] transition-colors ${
                                    isExpanded
                                      ? 'border-[#10B981] bg-[#10B981]/15 text-[#34D399]'
                                      : 'border-white/15 text-zinc-300 hover:border-white/35'
                                  }`}
                                >
                                  Manage
                                  {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                                </button>
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr key={`${c.id}-drawer`} className="bg-white/[0.025]">
                              <td colSpan={6} className="px-3 py-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-zinc-400">
                                    <span>Name: <strong className="text-zinc-200">{c.fullName}</strong></span>
                                    {c.email && <span>Email: <strong className="text-zinc-200">{c.email}</strong></span>}
                                    {c.botPhone && <span>WA Phone: <strong className="text-zinc-200">+{c.botPhone}</strong></span>}
                                    {c.botMethod && <span>Link: <strong className="text-zinc-200">{c.botMethod}</strong></span>}
                                    {c.botLastError && (
                                      <span className="text-red-400">Last Error: {c.botLastError}</span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <select
                                      value={selectedPlan}
                                      onChange={(e) =>
                                        setUserPlanDraft((prev) => ({ ...prev, [c.id]: e.target.value }))
                                      }
                                      className="glass-input h-7 rounded-md px-2 text-[11px] text-white"
                                    >
                                      {data.plans.map((p) => (
                                        <option key={p.id} value={p.id}>
                                          {p.name}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      disabled={busyAction === `assign:${c.id}`}
                                      onClick={() =>
                                        selectedPlan &&
                                        void runAction(
                                          { type: 'assign_plan', userId: c.id, planId: selectedPlan },
                                          'Subscription plan assigned.',
                                          `assign:${c.id}`
                                        )
                                      }
                                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[#10B981]/40 px-2.5 text-[11px] font-medium text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B] disabled:opacity-50"
                                    >
                                      {busyAction === `assign:${c.id}` && <Loader2 className="h-3 w-3 animate-spin" />}
                                      Assign Plan
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyAction === `revoke:${c.id}`}
                                      onClick={() =>
                                        void runAction(
                                          { type: 'revoke_subscription', userId: c.id },
                                          'Subscription revoked.',
                                          `revoke:${c.id}`
                                        )
                                      }
                                      className="h-7 rounded-md border border-white/15 px-2.5 text-[11px] text-amber-300 disabled:opacity-50"
                                    >
                                      Revoke Sub
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyAction === `status:${c.id}`}
                                      onClick={() =>
                                        void runAction(
                                          {
                                            type: 'set_user_status',
                                            userId: c.id,
                                            status: c.status === 'active' ? 'suspended' : 'active',
                                          },
                                          undefined,
                                          `status:${c.id}`
                                        )
                                      }
                                      className="h-7 rounded-md border border-white/15 px-2.5 text-[11px] text-zinc-200 disabled:opacity-50"
                                    >
                                      {c.status === 'active' ? 'Suspend User' : 'Activate User'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyAction === `disconnect:${c.id}`}
                                      onClick={() =>
                                        void runAction(
                                          { type: 'disconnect_bot', userId: c.id },
                                          'Bot disconnected.',
                                          `disconnect:${c.id}`
                                        )
                                      }
                                      className="h-7 rounded-md border border-red-900/60 px-2.5 text-[11px] text-red-400 disabled:opacity-50"
                                    >
                                      Disconnect Bot
                                    </button>
                                    {c.role !== 'admin' &&
                                      (confirmDeleteUser === c.id ? (
                                        <button
                                          type="button"
                                          disabled={busyAction === `delete_user:${c.id}`}
                                          onClick={() =>
                                            void runAction(
                                              { type: 'delete_user', userId: c.id },
                                              'User deleted.',
                                              `delete_user:${c.id}`
                                            )
                                          }
                                          className="inline-flex h-7 items-center gap-1 rounded-md bg-red-600 px-2.5 text-[11px] font-semibold text-white disabled:opacity-50"
                                        >
                                          {busyAction === `delete_user:${c.id}` && <Loader2 className="h-3 w-3 animate-spin" />}
                                          Confirm Delete
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteUser(c.id)}
                                          className="inline-flex h-7 items-center gap-1 rounded-md border border-red-900/60 px-2 text-[11px] text-red-400 hover:bg-red-950/40"
                                        >
                                          <Trash2 className="h-3 w-3" /> Delete
                                        </button>
                                      ))}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        )}

        {/* TAB 4: LIPWA M-PESA, PLANS & LEDGER */}
        {tab === 'billing' && (
          <div className="space-y-6">
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Lipwa Setup + Test STK */}
              <section className="neon-glow-card space-y-5 rounded-2xl p-6 lg:col-span-5">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/10 pb-3">
                  <div>
                    <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
                      <CreditCard className="h-4 w-4 text-[#34D399]" /> Lipwa M-Pesa Configuration
                    </h2>
                    <p className="mt-1 text-xs text-zinc-400">
                      Status:{' '}
                      <span className={data.lipwa.configured ? 'text-[#34D399]' : 'text-amber-300'}>
                        {data.lipwa.configured ? `Active (${data.lipwa.channelId})` : 'Not configured yet'}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowLipwaForm((v) => !v)}
                    className="rounded-lg border border-white/15 bg-[#0D121A]/85 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-[#10B981]"
                  >
                    {showLipwaForm ? 'Hide Credentials' : data.lipwa.configured ? 'Update Credentials' : 'Setup'}
                  </button>
                </div>

                {showLipwaForm && (
                  <form onSubmit={saveLipwa} className="space-y-3 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5">
                    <input
                      type="email"
                      required
                      placeholder="Lipwa Account Email"
                      value={lipwaEmail}
                      onChange={(e) => setLipwaEmail(e.target.value)}
                      className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="password"
                      required
                      placeholder="Lipwa Password"
                      value={lipwaPassword}
                      onChange={(e) => setLipwaPassword(e.target.value)}
                      className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <input
                      required
                      placeholder="Lipwa Channel ID (e.g. CH_...)"
                      value={lipwaChannel}
                      onChange={(e) => setLipwaChannel(e.target.value)}
                      className="glass-input w-full rounded-xl px-3 py-2 font-mono text-xs text-white"
                    />
                    <button
                      type="submit"
                      disabled={savingLipwa}
                      className="neon-glow-btn inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#10B981] py-2.5 text-xs font-semibold text-[#04120B] disabled:opacity-50"
                    >
                      {savingLipwa && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {savingLipwa ? 'Verifying with Lipwa...' : 'Verify & Save Lipwa'}
                    </button>
                  </form>
                )}

                <form onSubmit={sendTestStk} className="space-y-2.5">
                  <p className="text-sm font-semibold text-white">Test Live M-Pesa Checkout</p>
                  <p className="text-xs text-zinc-400">
                    Pay via M-Pesa — get reconnected instantly test prompt.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="tel"
                      required
                      placeholder="0746100508"
                      value={testStkPhone}
                      onChange={(e) => setTestStkPhone(e.target.value)}
                      className="glass-input flex-1 rounded-xl px-3 py-2 font-mono text-sm text-white"
                    />
                    <input
                      type="number"
                      min={1}
                      value={testStkAmount}
                      onChange={(e) => setTestStkAmount(Number(e.target.value))}
                      className="glass-input w-20 rounded-xl px-2.5 py-2 font-mono text-sm text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={sendingTestStk || !data.lipwa.configured}
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#10B981]/40 bg-[#0D121A]/85 py-2 text-sm font-semibold text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B] disabled:opacity-40"
                  >
                    {sendingTestStk ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    {sendingTestStk ? 'Sending M-Pesa Prompt...' : 'Send M-Pesa Test Prompt'}
                  </button>
                </form>
              </section>

              {/* Subscription Plans Full CRUD */}
              <section className="glass-card space-y-5 rounded-2xl p-6 lg:col-span-7">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/10 pb-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-white">
                      Subscription Plans ({data.plans.length})
                    </h2>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      Create, edit pricing/limits, pause, or remove plans shown to customers.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNewPlanForm((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#10B981] px-3 py-1.5 text-[11px] font-semibold text-[#04120B]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {showNewPlanForm ? 'Cancel' : 'New Plan'}
                  </button>
                </div>

                {showNewPlanForm && (
                  <form onSubmit={createPlan} className="grid gap-2.5 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 sm:grid-cols-2">
                    <input
                      required
                      placeholder="Plan Name"
                      value={planName}
                      onChange={(e) => setPlanName(e.target.value)}
                      className="glass-input rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <input
                      required
                      placeholder="Short Description"
                      value={planDesc}
                      onChange={(e) => setPlanDesc(e.target.value)}
                      className="glass-input rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                      <input
                        type="number"
                        min={1}
                        value={planPrice}
                        onChange={(e) => setPlanPrice(Number(e.target.value))}
                        placeholder="Price KES"
                        className="glass-input rounded-xl px-2.5 py-2 font-mono text-xs text-white"
                      />
                      <input
                        type="number"
                        min={1}
                        value={planDays}
                        onChange={(e) => setPlanDays(Number(e.target.value))}
                        placeholder="Days"
                        className="glass-input rounded-xl px-2.5 py-2 font-mono text-xs text-white"
                      />
                      <input
                        type="number"
                        min={10}
                        value={planLimit}
                        onChange={(e) => setPlanLimit(Number(e.target.value))}
                        placeholder="Msgs"
                        className="glass-input rounded-xl px-2.5 py-2 font-mono text-xs text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busyAction === 'create_plan'}
                      className="neon-glow-btn inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#10B981] py-2 text-xs font-semibold text-[#04120B] sm:col-span-2 disabled:opacity-50"
                    >
                      {busyAction === 'create_plan' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {busyAction === 'create_plan' ? 'Creating...' : '+ Create Subscription Plan'}
                    </button>
                  </form>
                )}

                <div className="space-y-2.5">
                  {data.plans.map((pl) => {
                    const isEditing = editingPlanId === pl.id;
                    return (
                      <div
                        key={pl.id}
                        className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs"
                      >
                        {isEditing ? (
                          <div className="space-y-2.5">
                            <div className="grid gap-2 sm:grid-cols-2">
                              <input
                                value={editPlanDraft.name || ''}
                                onChange={(e) =>
                                  setEditPlanDraft((d) => ({ ...d, name: e.target.value }))
                                }
                                className="glass-input rounded-lg px-2.5 py-1.5 text-xs text-white"
                              />
                              <input
                                value={editPlanDraft.description || ''}
                                onChange={(e) =>
                                  setEditPlanDraft((d) => ({ ...d, description: e.target.value }))
                                }
                                className="glass-input rounded-lg px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                            <div className="grid grid-cols-3 gap-2">
                              <input
                                type="number"
                                value={editPlanDraft.priceKes ?? 0}
                                onChange={(e) =>
                                  setEditPlanDraft((d) => ({ ...d, priceKes: Number(e.target.value) }))
                                }
                                className="glass-input rounded-lg px-2 py-1.5 font-mono text-xs text-white"
                              />
                              <input
                                type="number"
                                value={editPlanDraft.durationDays ?? 30}
                                onChange={(e) =>
                                  setEditPlanDraft((d) => ({ ...d, durationDays: Number(e.target.value) }))
                                }
                                className="glass-input rounded-lg px-2 py-1.5 font-mono text-xs text-white"
                              />
                              <input
                                type="number"
                                value={editPlanDraft.monthlyMessageLimit ?? 1000}
                                onChange={(e) =>
                                  setEditPlanDraft((d) => ({
                                    ...d,
                                    monthlyMessageLimit: Number(e.target.value),
                                  }))
                                }
                                className="glass-input rounded-lg px-2 py-1.5 font-mono text-xs text-white"
                              />
                            </div>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingPlanId(null)}
                                className="rounded-lg border border-white/15 px-3 py-1 text-zinc-300"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => void saveEditedPlan(pl.id)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#10B981] px-3 py-1 font-semibold text-[#04120B]"
                              >
                                <Check className="h-3 w-3" /> Save
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-semibold text-white">
                                {pl.name}{' '}
                                <span className="font-mono text-[#34D399]">
                                  · KES {pl.priceKes.toLocaleString()}
                                </span>{' '}
                                <span className="font-mono text-zinc-500">
                                  / {pl.durationDays}d · {pl.monthlyMessageLimit.toLocaleString()} msgs
                                </span>
                              </p>
                              <p className="mt-0.5 text-[11px] text-zinc-400">{pl.description}</p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPlanId(pl.id);
                                  setEditPlanDraft(pl);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] text-zinc-200 hover:border-[#10B981]"
                              >
                                <Edit3 className="h-3 w-3" /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void runAction({ type: 'toggle_plan', planId: pl.id, active: !pl.active })
                                }
                                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                                  pl.active ? 'bg-[#10B981] text-[#04120B]' : 'border border-white/15 text-zinc-400'
                                }`}
                              >
                                {pl.active ? 'Active' : 'Hidden'}
                              </button>
                              {confirmDeletePlan === pl.id ? (
                                <button
                                  type="button"
                                  onClick={() => void deletePlan(pl.id)}
                                  className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-semibold text-white"
                                >
                                  Confirm
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeletePlan(pl.id)}
                                  className="rounded-lg border border-red-900/60 p-1 text-red-400 hover:bg-red-950/40"
                                  aria-label="Delete plan"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>

            {/* M-Pesa Payments Ledger */}
            <section className="glass-card rounded-2xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                <div>
                  <h2 className="font-display text-sm font-semibold text-white">M-Pesa Payments Ledger</h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Payments verify and reconnect users automatically. Manual confirmation below is only for edge overrides.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['all', 'CONFIRMED', 'PENDING', 'TIMEOUT'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setPaymentStatusFilter(st)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        paymentStatusFilter === st
                          ? 'bg-[#10B981] font-semibold text-[#04120B]'
                          : 'border border-white/10 bg-[#0D121A]/85 text-zinc-400 hover:text-white'
                      }`}
                    >
                      {st === 'all' ? 'All' : st}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mt-3 overflow-x-auto rounded-xl border border-white/10 bg-[#0D121A]/85">
                {filteredPayments.length === 0 ? (
                  <p className="p-4 text-xs text-zinc-500">No payments matching filter.</p>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/10 bg-white/[0.02] text-[11px] text-zinc-400">
                      <tr>
                        <th className="py-2 pr-3 pl-3">Date</th>
                        <th className="px-2.5 py-2">Phone</th>
                        <th className="px-2.5 py-2">Receipt</th>
                        <th className="px-2.5 py-2 text-right">Amount</th>
                        <th className="px-2.5 py-2">Status</th>
                        <th className="py-2 pr-3 pl-2.5 text-right">Manual Confirm</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {filteredPayments.map((p) => (
                        <tr key={p.id} className="hover:bg-white/[0.02]">
                          <td className="py-1.5 pr-3 pl-3 font-mono text-[11px] tabular-nums text-zinc-400">
                            {new Date(p.createdAt).toLocaleDateString()}
                          </td>
                          <td className="px-2.5 py-1.5 font-mono text-zinc-200">{p.phone}</td>
                          <td className="px-2.5 py-1.5 font-mono text-zinc-300">{p.receiptNumber || '—'}</td>
                          <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-white">
                            KES {p.amountKes.toLocaleString()}
                          </td>
                          <td
                            className={`px-2.5 py-1.5 font-mono text-[11px] font-semibold ${
                              p.status === 'CONFIRMED' ? 'text-[#34D399]' : 'text-amber-300'
                            }`}
                          >
                            {p.status}
                          </td>
                          <td className="py-1.5 pr-3 pl-2.5 text-right">
                            {p.status !== 'CONFIRMED' ? (
                              <div className="inline-flex items-center gap-1.5">
                                <input
                                  placeholder="Receipt code"
                                  value={receiptInputs[p.id] || ''}
                                  onChange={(e) =>
                                    setReceiptInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                                  }
                                  className="glass-input h-6 w-28 rounded px-2 font-mono text-[11px] text-white"
                                />
                                <button
                                  type="button"
                                  disabled={busyAction === `confirm:${p.id}`}
                                  onClick={() => void confirmPayment(p.id)}
                                  className="inline-flex h-6 items-center gap-1 rounded bg-[#10B981] px-2 text-[11px] font-semibold text-[#04120B] disabled:opacity-50"
                                >
                                  {busyAction === `confirm:${p.id}` && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                                  Confirm
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-zinc-500">Settled</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          </div>
        )}

        {/* TAB 5: ENGINE & AUDIT LOGS */}
        {tab === 'engine' && (
          <div className="grid gap-6 lg:grid-cols-12">
            <section className="neon-glow-card space-y-4 rounded-2xl p-6 lg:col-span-5">
              <div className="border-b border-white/10 pb-3">
                <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
                  <Server className="h-4 w-4 text-[#34D399]" /> WhatsApp Persistent Worker Engine
                </h2>
                <p className="mt-1 text-xs text-zinc-400">
                  Your web app and persistent <code className="text-zinc-200">/worker</code> share the same Neon
                  database. Set OpenRouter keys, Lipwa M-Pesa credentials, and the live worker URL right here in the
                  Admin Console.
                </p>
              </div>

              <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-zinc-400">Active Mode</span>
                  <span className="font-mono font-semibold text-[#34D399]">
                    {(data.engineStatus?.mode || 'built-in').replace('_', ' ').toUpperCase()}
                    {data.engineStatus?.workerVersion ? ` · v${data.engineStatus.workerVersion}` : ''}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Ready For Linking</span>
                  <span className="font-mono tabular-nums text-white">
                    {data.engineStatus?.ready
                      ? `YES (${data.engineStatus.connectedSessions ?? data.engineStatus.activeSockets ?? 0} connected)`
                      : 'WORKER URL REQUIRED'}
                  </span>
                </div>
                {data.engineStatus?.workerDatabase && (
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Worker Database</span>
                    <span className="font-mono text-[#34D399]">
                      {data.engineStatus.workerDatabase.toUpperCase()}
                    </span>
                  </div>
                )}
                {typeof data.engineStatus?.uptimeSec === 'number' && (
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Worker Uptime</span>
                    <span className="font-mono tabular-nums text-zinc-200">
                      {Math.floor(data.engineStatus.uptimeSec / 3600)}h {Math.floor((data.engineStatus.uptimeSec % 3600) / 60)}m
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-zinc-400">Worker Heartbeat</span>
                  <span
                    className={`font-mono ${data.workerHeartbeat?.alive ? 'text-[#34D399]' : 'text-zinc-400'}`}
                  >
                    {data.workerHeartbeat?.alive
                      ? `ALIVE (${data.workerHeartbeat.activeSessions} sockets)`
                      : 'OFFLINE / STANDBY'}
                  </span>
                </div>
                {(data.engineStatus?.lastSweepAt || data.workerHeartbeat?.lastSeenAt) && (
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Last Keepalive</span>
                    <span className="font-mono tabular-nums text-zinc-300">
                      {new Date(data.engineStatus?.lastSweepAt || data.workerHeartbeat?.lastSeenAt || '').toLocaleTimeString()}
                    </span>
                  </div>
                )}
              </div>

              <form onSubmit={saveWorkerConfig} className="space-y-3">
                <label className="block text-xs text-zinc-400">
                  External WhatsApp Worker URL (Saved to shared database; leave empty for built-in)
                </label>
                <input
                  placeholder="https://your-worker.up.railway.app"
                  value={workerUrlInput}
                  onChange={(e) => setWorkerUrlInput(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 font-mono text-xs text-white"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={savingWorker}
                    className="neon-glow-btn inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#10B981] px-3 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-50"
                  >
                    {savingWorker && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {savingWorker ? 'Saving...' : 'Save Engine Setting'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction === 'pingWorker'}
                    onClick={() => void checkEngineStatus()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0D121A]/85 px-3.5 py-2 text-xs font-semibold text-white hover:border-[#10B981] disabled:opacity-50"
                  >
                    {busyAction === 'pingWorker' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Test Engine
                  </button>
                  <button
                    type="button"
                    disabled={busyAction === 'pingFleet'}
                    onClick={() => void pingWorkerFleet()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 px-3.5 py-2 text-xs font-semibold text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B] disabled:opacity-50"
                  >
                    {busyAction === 'pingFleet' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Ping Fleet
                  </button>
                </div>
              </form>
            </section>

            <section className="glass-card space-y-3 rounded-2xl p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                <h2 className="font-display text-sm font-semibold text-white">Platform Audit Logs</h2>
                <input
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filter actions..."
                  className="glass-input h-8 rounded-lg px-3 text-xs text-white"
                />
              </div>
              <div className="max-h-[300px] divide-y divide-white/[0.06] overflow-y-auto pr-1 text-xs">
                {filteredLogs.map((l) => (
                  <div key={l.id} className="flex items-center justify-between gap-3 py-1.5">
                    <div className="min-w-0">
                      <span className="font-mono font-medium text-white">{l.action}</span>
                      <span className="ml-2 font-mono text-[11px] text-zinc-500">
                        {l.targetType}
                        {l.targetId ? ` · ${l.targetId.slice(0, 12)}` : ''}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-400">
                      {new Date(l.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="glass-card space-y-3 rounded-2xl p-5 lg:col-span-12">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-white">
                  <ShieldCheck className="h-4 w-4 text-[#38BDF8]" /> Dynamic Worker Capabilities ({supportedCapabilitiesCount}/{resolvedCapabilities.length} Active)
                </h2>
                <span className="text-xs text-zinc-400">
                  Auto-updates from worker /health capabilities (upgrade guide in WHATSAPPBOT_README.md §11–16)
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {resolvedCapabilities.map((cap) => (
                  <div
                    key={cap.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0D121A]/85 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{cap.feature}</p>
                      <p className="truncate text-[11px] text-zinc-500">{cap.category}</p>
                    </div>
                    <span
                      className={`shrink-0 font-mono text-[10px] font-semibold ${
                        cap.support === 'SUPPORTED'
                          ? 'text-[#34D399]'
                          : cap.support === 'PARTIALLY_SUPPORTED'
                            ? 'text-[#38BDF8]'
                            : 'text-zinc-500'
                      }`}
                    >
                      {cap.support === 'SUPPORTED' ? 'ACTIVE' : cap.support === 'PARTIALLY_SUPPORTED' ? 'PARTIAL' : 'PENDING WORKER'}
                    </span>
                  </div>
                ))}
              </div>
              {data.engineStatus?.featureFlags && Object.keys(data.engineStatus.featureFlags).length > 0 && (
                <div className="border-t border-white/10 pt-3">
                  <p className="mb-2 text-xs font-semibold text-zinc-200">
                    Live Worker Global Feature Flags
                  </p>
                  <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
                    {Object.entries(data.engineStatus.featureFlags).map(([flag, enabled]) => (
                      <div
                        key={flag}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0D121A]/85 px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="truncate font-mono text-zinc-300">{flag}</span>
                        <span className={`font-mono font-semibold ${enabled ? 'text-[#34D399]' : 'text-zinc-500'}`}>
                          {enabled ? 'ON' : 'OFF'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="glass-card space-y-3 rounded-2xl p-5 lg:col-span-12">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-white">
                  <AlertTriangle className="h-4 w-4 text-amber-300" /> Delivery Error Logs ({(data.failedMessages ?? []).length})
                </h2>
                <span className="text-xs text-zinc-400">
                  Recent failed or retrying outbound WhatsApp deliveries (sanitized)
                </span>
              </div>
              {(data.failedMessages ?? []).length === 0 ? (
                <p className="py-3 text-xs text-zinc-500">No failed outbound deliveries recorded.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {(data.failedMessages ?? []).map((fm) => (
                    <div
                      key={fm.id}
                      className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-white">{fm.ownerLabel}</span>
                        <span className="font-mono text-[10px] uppercase text-amber-300">
                          {fm.status} · {fm.retryCount} retries
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-zinc-400">
                        Target: {fm.remoteJid.replace(/@.+$/, '')}
                      </p>
                      {fm.lastError && <p className="mt-1 line-clamp-2 text-red-400">{fm.lastError}</p>}
                      <p className="mt-1 font-mono text-[10px] tabular-nums text-zinc-500">
                        {new Date(fm.createdAt).toLocaleString()}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Telegram-Style Mobile Bottom Navigation */}
      <MobileBottomNav
        activeKey={tab}
        onSelect={(key) => setTab(key as AdminTab)}
        items={tabs.map((t) => ({
          key: t.key,
          label: t.shortLabel,
          icon: t.icon,
        }))}
      />
    </div>
  );
}
