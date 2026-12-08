import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Cloud,
  CreditCard,
  ExternalLink,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  MessageSquare,
  Music,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  computeBotCompletion,
  createDefaultPersonalityStudioConfig,
  normalizePersonalityStudio,
  type BotCompletionSummary,
  type PersonalityStudioConfig,
} from '../../shared/botTypes';
import { useWorkerRealtime, type WorkerRealtimeEvent } from '../hooks/useWorkerRealtime';
import { ApiError, apiFetch } from '../lib/api';
import { readLocalDraft, writeLocalDraft } from '../lib/draftStorage';
import type { SessionUser } from './AuthView';
import type { SavedPersonalityVersion } from './BotPlayground';
import type { KnowledgeDocCard } from './KnowledgeBaseManager';
import { CompactListSkeleton, CustomerWorkspaceSkeleton } from './LoadingSkeletons';
import MobileBottomNav from './MobileBottomNav';
import PersonalityStudio from './PersonalityStudio';
import { PWAInstallButton } from './PWAInstallButton';
import TextSizeControl from './TextSizeControl';
import WhatsAppConnectCard from './WhatsAppConnectCard';
import bot3dBackdrop from '../assets/images/bot_3d_backdrop_1795944356076.jpg';

const BotCreatorStudio = lazy(() => import('./BotCreatorStudio'));
const BotPlayground = lazy(() => import('./BotPlayground'));
const KnowledgeBaseManager = lazy(() => import('./KnowledgeBaseManager'));
const TrainingChatPanel = lazy(() => import('./TrainingChatPanel'));
const WhatsAppToolsPanel = lazy(() => import('./WhatsAppToolsPanel'));

interface Plan {
  id: string;
  name: string;
  description: string;
  priceKes: number;
  durationDays: number;
  monthlyMessageLimit: number;
}

interface PaymentItem {
  id: string;
  amountKes: number;
  phone: string;
  status: string;
  receiptNumber: string | null;
  createdAt: string;
}

interface AiModel {
  id: string;
  name: string;
}

interface PersonaPreset {
  id: string;
  name: string;
  tagline: string;
  tone: string;
  systemPrompt: string;
}

interface RecentMessage {
  id: string;
  remoteJid: string;
  direction: string;
  content: string;
  createdAt: string;
}

interface FailedMessageItem {
  id: string;
  remoteJid: string;
  content: string;
  status: string;
  retryCount: number;
  lastError: string | null;
  nextRetryAt: string | null;
  createdAt: string;
}

type TabKey = 'whatsapp' | 'ai' | 'train' | 'activity' | 'billing' | 'settings';

const WHATSAPP_SUPPORT_URL =
  'https://wa.me/254746100508?text=Hello%20Ultimate%20Bot%20Support%2C%20I%20need%20help%20with%20my%20bot.';

const QUICK_OPENROUTER_SLUGS = [
  'openrouter/auto',
  'openai/gpt-4o-mini',
  'anthropic/claude-3.5-sonnet',
  'google/gemini-2.5-flash',
  'deepseek/deepseek-chat-v3-0324',
  'meta-llama/llama-3.3-70b-instruct:free',
];

const SURVEY_INTEREST_OPTIONS = [
  'Music & Entertainment',
  'Streetwear & Fashion',
  'Kenya E-Commerce & M-Pesa',
  'Software & Tech',
  'Finance & Markets',
  'Gaming & Esports',
  'Beauty & Skincare',
  'Food & Express Delivery',
  'Fitness & Wellness',
  'Real Estate & Rentals',
  'Events & Culture',
  'Travel & Hospitality',
];

const SURVEY_GOAL_OPTIONS = [
  'Close Sales & M-Pesa Orders',
  '24/7 Customer Support',
  'Engage Followers & Fans',
  'Explain Docs & Code',
  'Look Up Live Info & Links',
  'Reply in English & Swahili',
];

const MUSIC_GENRE_OPTIONS = [
  'Afrobeats & Amapiano',
  'Bongo & Kenyan Urban',
  'R&B & Neo-Soul',
  'Hip-Hop & Melodic Rap',
  'Lo-Fi & Chillhop',
  'Pop & Feel-Good Indie',
  'Reggae & Dancehall',
  'Gospel & Inspirational',
  'Electronic & House',
  'Acoustic & Rock',
];

function previewMusicPersona(genres: string[], artists: string): string {
  const joined = `${genres.join(' ')} ${artists}`.toLowerCase();
  if (!joined.trim()) {
    return 'Pick one or more genres above to match your assistant’s tone and pacing.';
  }
  if (/(bongo|gengetone|arbantone|kenyan|swahili)/.test(joined)) {
    return 'Warm Kenyan Hospitality — vibrant local rhythm with smooth English & Swahili phrasing.';
  }
  if (/(hip-hop|hip\s*hop|rap|trap|drill)/.test(joined)) {
    return 'Confident & Punchy Creator — sharp phrasing, upbeat openers, and direct answers.';
  }
  if (/(lo-fi|lofi|chill|ambient|acoustic|rock)/.test(joined)) {
    return 'Calm & Structured Guide — clear, focused replies with tidy bullet points and zero fluff.';
  }
  if (/(electronic|house|synth|edm)/.test(joined)) {
    return 'Fast & Precision Assistant — crisp structure, quick facts, and modern clarity.';
  }
  if (/(r&b|rnb|soul|gospel)/.test(joined)) {
    return 'Smooth & Empathetic Host — attentive, reassuring tone customers trust.';
  }
  if (/(afrobeat|amapiano|pop|indie|reggae|dancehall)/.test(joined)) {
    return 'Warm & Upbeat Concierge — friendly greetings, easy flow, and welcoming energy.';
  }
  return 'Balanced Personal Voice — adaptable, clear, and naturally conversational.';
}

function formatContactLabel(jid: string): { label: string; isGroup: boolean } {
  if (!jid) return { label: 'Unknown', isGroup: false };
  if (jid.endsWith('@g.us')) {
    return { label: `Group (${jid.split('@')[0].slice(-8)})`, isGroup: true };
  }
  const bare = jid.split(':')[0].split('@')[0];
  if (/^\d{9,15}$/.test(bare)) {
    return { label: `+${bare}`, isGroup: false };
  }
  return { label: bare || jid, isGroup: false };
}

interface SurveyCalibrationResponse {
  dossierTitle: string;
  calculatedPrompt: string;
  recommendedPreset: string;
  recommendedTone: string;
  recommendedResponseLength: 'concise' | 'balanced' | 'detailed';
  recommendedLanguage: string;
  recommendedHistoryMessages: number;
  musicPersonaSummary?: string;
  metrics: {
    energyScore: number;
    witScore: number;
    researchDepth: number;
    salesFocus: number;
    musicMatchScore?: number;
  };
  researchedSources: Array<{ topic: string; title: string; url: string }>;
  engineUsed: string;
}

interface PersonalityPayload {
  botName: string;
  personaPreset: string;
  systemPrompt: string;
  tone: string;
  language: string;
  responseLength: 'concise' | 'balanced' | 'detailed';
  welcomeMessage: string;
  signature: string;
  commandPrefix: string;
  enableWebSearch: boolean;
  enableUrlDownload: boolean;
  enableGroupReplies: boolean;
  modelId: string;
  maxHistoryMessages: number;
  autoReplyEnabled: boolean;
  emergencyStop: boolean;
  personalityStudio?: PersonalityStudioConfig;
}

export default function CustomerDashboard({
  user,
  onLogout,
  onOpenAdmin,
  initialTabOverride,
  mustSetPassword = false,
  onPasswordUpdated,
}: {
  user: SessionUser;
  onLogout: () => void;
  onOpenAdmin?: () => void;
  initialTabOverride?: TabKey;
  mustSetPassword?: boolean;
  onPasswordUpdated?: () => void;
}) {
  const tabKey = `ub_cust_tab_${user.id}`;
  const workspaceCacheKey = `ub_cust_cache_${user.id}`;
  const personalityDraftKey = `ub_cust_personality_${user.id}`;
  const surveyDraftKey = `ub_cust_survey_${user.id}`;
  const miscDraftKey = `ub_cust_misc_${user.id}`;

  const cachedWorkspace = useMemo(
    () =>
      readLocalDraft<{
        waStatus?: string;
        waPhoneNumber?: string | null;
        waLastConnectedAt?: string | null;
        subStatus?: string;
        subEnd?: string | null;
        models?: AiModel[];
        activeProviderCount?: number;
        builtInAiReady?: boolean;
        personaPresets?: PersonaPreset[];
        knowledgeDocs?: KnowledgeDocCard[];
        versions?: SavedPersonalityVersion[];
        recentMessages?: RecentMessage[];
        plans?: Plan[];
        payments?: PaymentItem[];
        lipwaConfigured?: boolean;
      }>(workspaceCacheKey)?.data,
    [workspaceCacheKey]
  );

  const [tab, setTab] = useState<TabKey>(() => {
    if (initialTabOverride) return initialTabOverride;
    if (mustSetPassword) return 'settings';
    const saved = readLocalDraft<TabKey>(tabKey)?.data;
    return saved && ['whatsapp', 'ai', 'train', 'activity', 'billing', 'settings'].includes(saved)
      ? saved
      : 'whatsapp';
  });
  const [waSubView, setWaSubView] = useState<'device' | 'tools'>('device');
  const [aiSubView, setAiSubView] = useState<'studio' | 'creator' | 'playground'>('studio');
  const [trainSubView, setTrainSubView] = useState<'chat' | 'knowledge' | 'survey'>('chat');
  const [loadingWorkspace, setLoadingWorkspace] = useState(() => !cachedWorkspace);
  const [refreshingWorkspace, setRefreshingWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [toolsRefreshNonce, setToolsRefreshNonce] = useState(0);

  // Settings / Password & Relink state
  const [waLastPhone, setWaLastPhone] = useState<string | null>(
    cachedWorkspace?.waPhoneNumber || user.phone || null
  );
  const [waLastConnectedAt, setWaLastConnectedAt] = useState<string | null>(
    cachedWorkspace?.waLastConnectedAt || null
  );
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwNotice, setPwNotice] = useState('');
  const [relinkingWa, setRelinkingWa] = useState(false);
  const [relinkError, setRelinkError] = useState('');

  const [botName, setBotName] = useState(user.role === 'admin' ? 'Ultimate Bot 999' : 'Ultimate Bot');
  const [personaPreset, setPersonaPreset] = useState(
    user.role === 'admin' ? 'wrld_vibe' : 'smart_assistant'
  );
  const [systemPrompt, setSystemPrompt] = useState('');
  const [tone, setTone] = useState('friendly');
  const [language, setLanguage] = useState('Auto-detect');
  const [responseLength, setResponseLength] = useState<'concise' | 'balanced' | 'detailed'>('balanced');
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [signature, setSignature] = useState('');
  const [commandPrefix, setCommandPrefix] = useState('!');
  const [enableWebSearch, setEnableWebSearch] = useState(true);
  const [enableUrlDownload, setEnableUrlDownload] = useState(true);
  const [enableGroupReplies, setEnableGroupReplies] = useState(false);
  const [modelId, setModelId] = useState('auto');
  const [maxHistoryMessages, setMaxHistoryMessages] = useState(12);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(true);
  const [emergencyStop, setEmergencyStop] = useState(false);
  const [personalityStudio, setPersonalityStudio] = useState<PersonalityStudioConfig>(() =>
    createDefaultPersonalityStudioConfig()
  );

  const [personaPresets, setPersonaPresets] = useState<PersonaPreset[]>(cachedWorkspace?.personaPresets || []);
  const [models, setModels] = useState<AiModel[]>(cachedWorkspace?.models || []);
  const [activeProviderCount, setActiveProviderCount] = useState(cachedWorkspace?.activeProviderCount ?? 0);
  const [builtInAiReady, setBuiltInAiReady] = useState(Boolean(cachedWorkspace?.builtInAiReady));
  const [recentMessages, setRecentMessages] = useState<RecentMessage[]>(cachedWorkspace?.recentMessages || []);
  const [failedMessages, setFailedMessages] = useState<FailedMessageItem[]>([]);
  const [retryingFailedId, setRetryingFailedId] = useState<string | null>(null);
  const [knowledgeDocs, setKnowledgeDocs] = useState<KnowledgeDocCard[]>(cachedWorkspace?.knowledgeDocs || []);
  const [savedVersions, setSavedVersions] = useState<SavedPersonalityVersion[]>(cachedWorkspace?.versions || []);
  const [plans, setPlans] = useState<Plan[]>(cachedWorkspace?.plans || []);
  const [paymentHistory, setPaymentHistory] = useState<PaymentItem[]>(cachedWorkspace?.payments || []);
  const [lipwaConfigured, setLipwaConfigured] = useState(Boolean(cachedWorkspace?.lipwaConfigured));

  const [subStatus, setSubStatus] = useState(cachedWorkspace?.subStatus || 'active');
  const [subEnd, setSubEnd] = useState<string | null>(cachedWorkspace?.subEnd ?? null);

  const [savingConfig, setSavingConfig] = useState(false);
  const [autoSaveState, setAutoSaveState] = useState<'idle' | 'saving' | 'saved' | 'offline'>('idle');
  const [lastAutosavedAt, setLastAutosavedAt] = useState<number | null>(null);
  const [configNotice, setConfigNotice] = useState('');
  const [configError, setConfigError] = useState('');
  const [trainNotice, setTrainNotice] = useState('');

  // Topic & Music Style Survey State (restored from offline draft)
  const initialSurveyDraft = useMemo(() => {
    const d = readLocalDraft<{
      interests: string[];
      goals: string[];
      musicPreferences?: string[];
      favoriteArtists?: string;
      preferredVibe: string;
      slangLevel: number;
      humorLevel: number;
      depthLevel: number;
      customFocus: string;
      result: SurveyCalibrationResponse | null;
    }>(surveyDraftKey)?.data;
    if (!d) return undefined;
    if (user.role !== 'admin') {
      const cleanedInterests = (d.interests || []).filter((x) => !/999|kraff|carti|uzi|juice/i.test(x));
      const cleanVibe = ['wrld_vibe', 'vamp_carti', 'kraff_street', 'melodic_999'].includes(d.preferredVibe)
        ? 'auto'
        : d.preferredVibe;
      return { ...d, interests: cleanedInterests, preferredVibe: cleanVibe };
    }
    return d;
  }, [surveyDraftKey, user.role]);

  const [surveyInterests, setSurveyInterests] = useState<string[]>(
    initialSurveyDraft?.interests?.length
      ? initialSurveyDraft.interests
      : ['Kenya E-Commerce & M-Pesa', 'Music & Entertainment']
  );
  const [customTopicInput, setCustomTopicInput] = useState('');
  const [surveyGoals, setSurveyGoals] = useState<string[]>(
    initialSurveyDraft?.goals ?? ['Close Sales & M-Pesa Orders', '24/7 Customer Support']
  );
  const [musicPreferences, setMusicPreferences] = useState<string[]>(
    initialSurveyDraft?.musicPreferences ?? ['Afrobeats & Amapiano']
  );
  const [favoriteArtists, setFavoriteArtists] = useState(initialSurveyDraft?.favoriteArtists ?? '');
  const [surveyVibe, setSurveyVibe] = useState(initialSurveyDraft?.preferredVibe ?? 'auto');
  const [slangLevel, setSlangLevel] = useState(initialSurveyDraft?.slangLevel ?? 60);
  const [humorLevel, setHumorLevel] = useState(initialSurveyDraft?.humorLevel ?? 55);
  const [depthLevel, setDepthLevel] = useState(initialSurveyDraft?.depthLevel ?? 65);
  const [customFocus, setCustomFocus] = useState(initialSurveyDraft?.customFocus ?? '');
  const [surveyTraining, setSurveyTraining] = useState(false);
  const [surveyResult, setSurveyResult] = useState<SurveyCalibrationResponse | null>(
    initialSurveyDraft?.result ?? null
  );
  const [surveyError, setSurveyError] = useState('');

  // Misc drafts (Billing phone)
  const initialMiscDraft = useMemo(
    () => readLocalDraft<{ mpesaPhone: string }>(miscDraftKey)?.data,
    [miscDraftKey]
  );

  // Messages & live inbox state
  const [msgFilter, setMsgFilter] = useState<'all' | 'inbound' | 'outbound'>('all');
  const [threadScope, setThreadScope] = useState<'all' | 'contacts' | 'groups'>('all');
  const [msgQuery, setMsgQuery] = useState('');
  const [msgViewMode, setMsgViewMode] = useState<'threads' | 'table'>('threads');
  const [selectedContact, setSelectedContact] = useState<string>('');
  const [newRecipient, setNewRecipient] = useState<string>('');
  const [replyText, setReplyText] = useState<string>('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [summarizingJid, setSummarizingJid] = useState<string | null>(null);
  const [showContactRules, setShowContactRules] = useState(false);
  const [msgError, setMsgError] = useState('');
  const [waStatus, setWaStatus] = useState<string>(cachedWorkspace?.waStatus || 'disconnected');

  // Billing state
  const [mpesaPhone, setMpesaPhone] = useState(initialMiscDraft?.mpesaPhone || user.phone || '');
  const [payNotice, setPayNotice] = useState('');
  const [payingPlanId, setPayingPlanId] = useState<string | null>(null);
  const payPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hydratedRef = useRef(Boolean(cachedWorkspace));
  const ensuredOnMountRef = useRef(false);
  const lastSavedJsonRef = useRef('');

  const stopPayPoll = useCallback(() => {
    if (payPollRef.current) {
      clearInterval(payPollRef.current);
      payPollRef.current = null;
    }
  }, []);

  useEffect(() => stopPayPoll, [stopPayPoll]);

  const loadWorkspace = useCallback(async () => {
    setRefreshingWorkspace(true);
    setWorkspaceError('');
    try {
      const [botData, payData] = await Promise.all([
        apiFetch<{
          personality: {
            botName: string;
            personaPreset: string;
            systemPrompt: string;
            tone: string;
            language: string;
            responseLength: 'concise' | 'balanced' | 'detailed';
            welcomeMessage: string;
            signature: string;
            commandPrefix: string;
            enableWebSearch: boolean;
            enableUrlDownload: boolean;
            enableGroupReplies: boolean;
            modelId: string | null;
            maxHistoryMessages: number;
            autoReplyEnabled: boolean;
            emergencyStop: boolean;
            personalityStudio?: PersonalityStudioConfig;
          };
          connection?: {
            status: string;
            phoneNumber?: string | null;
            lastConnectedAt?: string | null;
            lastActivityAt?: string | null;
          };
          subscription: { status: string; trialEndsAt: string | null; currentPeriodEnd: string | null };
          models: AiModel[];
          activeProviderCount: number;
          builtInAiReady: boolean;
          personaPresets: PersonaPreset[];
          knowledgeDocs: KnowledgeDocCard[];
          versions?: SavedPersonalityVersion[];
          recentMessages: RecentMessage[];
        }>('/api/bot/config'),
        apiFetch<{
          plans: Plan[];
          subscription: { status: string; trialEndsAt: string | null; currentPeriodEnd: string | null } | null;
          payments: PaymentItem[];
          lipwaConfigured: boolean;
        }>('/api/payments'),
      ]);

      const pendingDraft = readLocalDraft<PersonalityPayload>(personalityDraftKey);
      const fallbackPreset = user.role === 'admin' ? 'wrld_vibe' : 'smart_assistant';
      if (pendingDraft?.pendingSync && pendingDraft.data) {
        const d = pendingDraft.data;
        setBotName(d.botName);
        setPersonaPreset(d.personaPreset || fallbackPreset);
        setSystemPrompt(d.systemPrompt);
        setTone(d.tone);
        setLanguage(d.language || 'Auto-detect');
        setResponseLength(d.responseLength || 'balanced');
        setWelcomeMessage(d.welcomeMessage || '');
        setSignature(d.signature || '');
        setCommandPrefix(d.commandPrefix || '!');
        setEnableWebSearch(d.enableWebSearch);
        setEnableUrlDownload(d.enableUrlDownload);
        setEnableGroupReplies(d.enableGroupReplies);
        setModelId(d.modelId || 'auto');
        setMaxHistoryMessages(d.maxHistoryMessages);
        setAutoReplyEnabled(d.autoReplyEnabled);
        setEmergencyStop(d.emergencyStop);
        setPersonalityStudio(
          normalizePersonalityStudio(d.personalityStudio ?? botData.personality?.personalityStudio)
        );
        setAutoSaveState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'saving');
      } else if (botData.personality) {
        const p = botData.personality;
        const normalizedStudio = normalizePersonalityStudio(p.personalityStudio);
        const normalized: PersonalityPayload = {
          botName: p.botName,
          personaPreset: p.personaPreset || fallbackPreset,
          systemPrompt: p.systemPrompt,
          tone: p.tone,
          language: p.language || 'Auto-detect',
          responseLength: p.responseLength || 'balanced',
          welcomeMessage: p.welcomeMessage || '',
          signature: p.signature || '',
          commandPrefix: p.commandPrefix || '!',
          enableWebSearch: p.enableWebSearch ?? true,
          enableUrlDownload: p.enableUrlDownload ?? true,
          enableGroupReplies: p.enableGroupReplies ?? false,
          modelId: p.modelId || 'auto',
          maxHistoryMessages: p.maxHistoryMessages,
          autoReplyEnabled: p.autoReplyEnabled,
          emergencyStop: p.emergencyStop,
          personalityStudio: normalizedStudio,
        };
        setBotName(normalized.botName);
        setPersonaPreset(normalized.personaPreset);
        setSystemPrompt(normalized.systemPrompt);
        setTone(normalized.tone);
        setLanguage(normalized.language);
        setResponseLength(normalized.responseLength);
        setWelcomeMessage(normalized.welcomeMessage);
        setSignature(normalized.signature);
        setCommandPrefix(normalized.commandPrefix);
        setEnableWebSearch(normalized.enableWebSearch);
        setEnableUrlDownload(normalized.enableUrlDownload);
        setEnableGroupReplies(normalized.enableGroupReplies);
        setModelId(normalized.modelId);
        setMaxHistoryMessages(normalized.maxHistoryMessages);
        setAutoReplyEnabled(normalized.autoReplyEnabled);
        setEmergencyStop(normalized.emergencyStop);
        setPersonalityStudio(normalizedStudio);
        lastSavedJsonRef.current = JSON.stringify(normalized);
        writeLocalDraft(personalityDraftKey, normalized, false);
      }
      if (botData.connection?.status) setWaStatus(botData.connection.status);
      if (botData.connection?.phoneNumber) setWaLastPhone(botData.connection.phoneNumber);
      if (botData.connection?.lastConnectedAt !== undefined) {
        setWaLastConnectedAt(botData.connection.lastConnectedAt || null);
      }
      setPersonaPresets(botData.personaPresets || []);
      setModels(botData.models || []);
      setActiveProviderCount(botData.activeProviderCount ?? 0);
      setBuiltInAiReady(Boolean(botData.builtInAiReady));
      setKnowledgeDocs(botData.knowledgeDocs || []);
      setSavedVersions(botData.versions || []);
      setRecentMessages(botData.recentMessages || []);
      setPlans(payData.plans || []);
      setPaymentHistory(payData.payments || []);
      setLipwaConfigured(payData.lipwaConfigured);

      const sub = payData.subscription || botData.subscription;
      if (sub) {
        setSubStatus(sub.status);
        setSubEnd(sub.currentPeriodEnd || sub.trialEndsAt);
      }

      writeLocalDraft(
        workspaceCacheKey,
        {
          waStatus: botData.connection?.status,
          waPhoneNumber: botData.connection?.phoneNumber ?? null,
          waLastConnectedAt: botData.connection?.lastConnectedAt ?? null,
          subStatus: sub?.status,
          subEnd: sub?.currentPeriodEnd || sub?.trialEndsAt || null,
          models: botData.models || [],
          activeProviderCount: botData.activeProviderCount ?? 0,
          builtInAiReady: Boolean(botData.builtInAiReady),
          personaPresets: botData.personaPresets || [],
          knowledgeDocs: (botData.knowledgeDocs || []).slice(0, 20),
          versions: (botData.versions || []).slice(0, 12),
          recentMessages: (botData.recentMessages || []).slice(0, 30),
          plans: payData.plans || [],
          payments: (payData.payments || []).slice(0, 20),
          lipwaConfigured: payData.lipwaConfigured,
        },
        false
      );

      if (!ensuredOnMountRef.current && botData.connection?.status) {
        const lastActMs = botData.connection.lastActivityAt
          ? Date.parse(botData.connection.lastActivityAt)
          : 0;
        const stale = !lastActMs || Date.now() - lastActMs > 90_000;
        if (botData.connection.status === 'reconnecting' || (botData.connection.status === 'connected' && stale)) {
          ensuredOnMountRef.current = true;
          void apiFetch('/api/whatsapp/channel/ensure', { method: 'POST' }).catch(() => {});
        } else {
          ensuredOnMountRef.current = true;
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onLogout();
        return;
      }
      // Offline reload fallback: restore local personality draft even when network is unreachable
      const cached = readLocalDraft<PersonalityPayload>(personalityDraftKey);
      if (cached?.data) {
        const d = cached.data;
        setBotName(d.botName);
        setPersonaPreset(d.personaPreset || (user.role === 'admin' ? 'wrld_vibe' : 'smart_assistant'));
        setSystemPrompt(d.systemPrompt);
        setTone(d.tone);
        setLanguage(d.language || 'Auto-detect');
        setResponseLength(d.responseLength || 'balanced');
        setWelcomeMessage(d.welcomeMessage || '');
        setSignature(d.signature || '');
        setCommandPrefix(d.commandPrefix || '!');
        setEnableWebSearch(d.enableWebSearch);
        setEnableUrlDownload(d.enableUrlDownload);
        setEnableGroupReplies(d.enableGroupReplies);
        setModelId(d.modelId || 'auto');
        setMaxHistoryMessages(d.maxHistoryMessages);
        setAutoReplyEnabled(d.autoReplyEnabled);
        setEmergencyStop(d.emergencyStop);
        setPersonalityStudio(normalizePersonalityStudio(d.personalityStudio));
      } else if (!cachedWorkspace) {
        setWorkspaceError(
          err instanceof Error
            ? err.message
            : 'Unable to load your workspace right now. Please check your connection and retry.'
        );
      }
      setAutoSaveState('offline');
    } finally {
      hydratedRef.current = true;
      setLoadingWorkspace(false);
      setRefreshingWorkspace(false);
    }
  }, [cachedWorkspace, onLogout, personalityDraftKey, user.role, workspaceCacheKey]);

  const loadMessages = useCallback(async () => {
    try {
      const res = await apiFetch<{
        messages: RecentMessage[];
        failedMessages?: FailedMessageItem[];
        connectionStatus?: string;
      }>('/api/messages?limit=120');
      setRecentMessages(res.messages || []);
      setFailedMessages(res.failedMessages || []);
      if (res.connectionStatus) setWaStatus(res.connectionStatus);
    } catch {
      // ignore transient message poll errors
    }
  }, []);

  const handleRealtimeEvent = useCallback(
    (event: WorkerRealtimeEvent) => {
      const eventType = event.type;
      if (eventType === 'connection.update' || eventType === 'session.ready') {
        void loadWorkspace();
      }
      if (
        eventType === 'message.inbound' ||
        eventType === 'message.outbound' ||
        eventType === 'message.retry'
      ) {
        void loadMessages();
      }
      if (
        eventType === 'contact.updated' ||
        eventType === 'status.received' ||
        eventType === 'status.reacted' ||
        eventType === 'view_once.captured' ||
        eventType === 'anti_delete.recovered' ||
        eventType === 'queue.updated' ||
        eventType === 'settings.updated' ||
        eventType === 'activity.logged'
      ) {
        setToolsRefreshNonce((n) => n + 1);
      }
    },
    [loadMessages, loadWorkspace]
  );

  const { wsState } = useWorkerRealtime({
    enabled: tab === 'whatsapp' || tab === 'activity' || waStatus === 'connected',
    onEvent: handleRealtimeEvent,
  });
  const wsLive = wsState === 'live';

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Live WhatsApp message streaming poll (faster when WS isn't connected)
  useEffect(() => {
    const intervalMs = wsLive ? 15000 : tab === 'whatsapp' || tab === 'activity' ? 3500 : 12000;
    const timer = setInterval(() => {
      void loadMessages();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [loadMessages, tab, wsLive]);

  // Route directly to Settings when user completes password recovery
  useEffect(() => {
    if (initialTabOverride === 'settings' || mustSetPassword) {
      setTab('settings');
    }
  }, [initialTabOverride, mustSetPassword]);

  // Persist active tab locally
  useEffect(() => {
    writeLocalDraft(tabKey, tab, false);
  }, [tab, tabKey]);

  const currentPersonalityPayload = useMemo<PersonalityPayload>(
    () => ({
      botName,
      personaPreset,
      systemPrompt,
      tone,
      language,
      responseLength,
      welcomeMessage,
      signature,
      commandPrefix: commandPrefix || '!',
      enableWebSearch,
      enableUrlDownload,
      enableGroupReplies,
      modelId: modelId || 'auto',
      maxHistoryMessages: Number(maxHistoryMessages) || 12,
      autoReplyEnabled,
      emergencyStop,
      personalityStudio,
    }),
    [
      botName,
      personaPreset,
      systemPrompt,
      tone,
      language,
      responseLength,
      welcomeMessage,
      signature,
      commandPrefix,
      enableWebSearch,
      enableUrlDownload,
      enableGroupReplies,
      modelId,
      maxHistoryMessages,
      autoReplyEnabled,
      emergencyStop,
      personalityStudio,
    ]
  );

  const botCompletion = useMemo<BotCompletionSummary>(
    () =>
      computeBotCompletion({
        personality: {
          botName,
          systemPrompt,
          language,
          welcomeMessage,
          autoReplyEnabled,
        },
        studio: personalityStudio,
        readyDocCount: knowledgeDocs.filter((d) => d.status === 'ready').length,
        whatsappStatus: waStatus,
      }),
    [
      botName,
      systemPrompt,
      language,
      welcomeMessage,
      autoReplyEnabled,
      personalityStudio,
      knowledgeDocs,
      waStatus,
    ]
  );

  const syncPersonalityPayload = useCallback(
    async (payload: PersonalityPayload, isManual = false) => {
      const json = JSON.stringify(payload);
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        writeLocalDraft(personalityDraftKey, payload, true);
        setAutoSaveState('offline');
        if (isManual) {
          setConfigNotice('Saved offline — will automatically sync when you are back online.');
        }
        return;
      }
      if (payload.botName.trim().length < 2 || payload.systemPrompt.trim().length < 5) {
        writeLocalDraft(personalityDraftKey, payload, true);
        return;
      }
      setAutoSaveState('saving');
      try {
        await apiFetch('/api/bot/config', {
          method: 'PATCH',
          body: json,
        });
        lastSavedJsonRef.current = json;
        writeLocalDraft(personalityDraftKey, payload, false);
        setAutoSaveState('saved');
        setLastAutosavedAt(Date.now());
        setConfigError('');
        if (isManual) {
          setConfigNotice('Your bot personality, model, and skills have been saved.');
        }
      } catch (err) {
        writeLocalDraft(personalityDraftKey, payload, true);
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setAutoSaveState('offline');
        } else {
          setAutoSaveState('offline');
          if (isManual) {
            setConfigError(err instanceof Error ? err.message : 'Unable to save settings');
          }
        }
      }
    },
    [personalityDraftKey]
  );

  // 2-Second Autosave + Instant Offline Draft Protection for Personality
  useEffect(() => {
    if (!hydratedRef.current || loadingWorkspace) return;
    const json = JSON.stringify(currentPersonalityPayload);
    if (json === lastSavedJsonRef.current) return;

    writeLocalDraft(personalityDraftKey, currentPersonalityPayload, true);
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setAutoSaveState('offline');
      return;
    }
    setAutoSaveState('saving');
    const timer = setTimeout(() => {
      void syncPersonalityPayload(currentPersonalityPayload, false);
    }, 2000);
    return () => clearTimeout(timer);
  }, [currentPersonalityPayload, loadingWorkspace, personalityDraftKey, syncPersonalityPayload]);

  useEffect(() => {
    const timer = setTimeout(() => {
      writeLocalDraft(
        surveyDraftKey,
        {
          interests: surveyInterests,
          goals: surveyGoals,
          musicPreferences,
          favoriteArtists,
          preferredVibe: surveyVibe,
          slangLevel,
          humorLevel,
          depthLevel,
          customFocus,
          result: surveyResult,
        },
        false
      );
    }, 2000);
    return () => clearTimeout(timer);
  }, [
    surveyInterests,
    surveyGoals,
    musicPreferences,
    favoriteArtists,
    surveyVibe,
    slangLevel,
    humorLevel,
    depthLevel,
    customFocus,
    surveyResult,
    surveyDraftKey,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      writeLocalDraft(miscDraftKey, { mpesaPhone }, false);
    }, 2000);
    return () => clearTimeout(timer);
  }, [mpesaPhone, miscDraftKey]);

  // Flush pending offline personality changes as soon as connection comes back
  useEffect(() => {
    const handleOnline = () => {
      const pending = readLocalDraft<PersonalityPayload>(personalityDraftKey);
      if (pending?.pendingSync && pending.data) {
        void syncPersonalityPayload(pending.data, false);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [personalityDraftKey, syncPersonalityPayload]);

  function applyPreset(preset: PersonaPreset) {
    setPersonaPreset(preset.id);
    setTone(preset.tone);
    setSystemPrompt(preset.systemPrompt);
    setConfigNotice(`Loaded "${preset.name}" persona — autosaving in 2s.`);
    setConfigError('');
  }

  async function saveBotConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingConfig(true);
    setConfigNotice('');
    setConfigError('');
    await syncPersonalityPayload(currentPersonalityPayload, true);
    setSavingConfig(false);
  }

  function toggleSurveyInterest(topic: string) {
    setSurveyInterests((prev) =>
      prev.includes(topic) ? prev.filter((x) => x !== topic) : prev.length < 8 ? [...prev, topic] : prev
    );
  }

  function addCustomSurveyInterest() {
    const clean = customTopicInput.trim();
    if (!clean) return;
    if (!surveyInterests.includes(clean) && surveyInterests.length < 8) {
      setSurveyInterests((prev) => [...prev, clean]);
    }
    setCustomTopicInput('');
  }

  function toggleSurveyGoal(goal: string) {
    setSurveyGoals((prev) =>
      prev.includes(goal) ? prev.filter((x) => x !== goal) : prev.length < 6 ? [...prev, goal] : prev
    );
  }

  function toggleMusicPreference(genre: string) {
    setMusicPreferences((prev) =>
      prev.includes(genre) ? prev.filter((x) => x !== genre) : prev.length < 6 ? [...prev, genre] : prev
    );
  }

  async function runSurveyTrain(e: React.FormEvent) {
    e.preventDefault();
    if (surveyInterests.length === 0) {
      setSurveyError('Pick or add at least one topic to research.');
      return;
    }
    setSurveyTraining(true);
    setSurveyError('');
    setTrainNotice('');
    try {
      const res = await apiFetch<{
        calibration: SurveyCalibrationResponse;
        updatedPersonality: PersonalityPayload;
        doc: KnowledgeDocCard;
      }>('/api/bot/survey-train', {
        method: 'POST',
        body: JSON.stringify({
          interests: surveyInterests,
          goals: surveyGoals,
          musicPreferences,
          favoriteArtists,
          preferredVibe: surveyVibe,
          slangLevel,
          humorLevel,
          depthLevel,
          customFocus,
          applyToPersonality: true,
        }),
      });
      setSurveyResult(res.calibration);
      setKnowledgeDocs((prev) => [res.doc, ...prev]);
      if (res.updatedPersonality) {
        setPersonaPreset(res.updatedPersonality.personaPreset);
        setTone(res.updatedPersonality.tone);
        setResponseLength(res.updatedPersonality.responseLength);
        setLanguage(res.updatedPersonality.language);
        setMaxHistoryMessages(res.updatedPersonality.maxHistoryMessages);
        setSystemPrompt(res.updatedPersonality.systemPrompt);
        setEnableWebSearch(true);
        const synced: PersonalityPayload = {
          ...currentPersonalityPayload,
          personaPreset: res.updatedPersonality.personaPreset,
          tone: res.updatedPersonality.tone,
          responseLength: res.updatedPersonality.responseLength,
          language: res.updatedPersonality.language,
          maxHistoryMessages: res.updatedPersonality.maxHistoryMessages,
          systemPrompt: res.updatedPersonality.systemPrompt,
          enableWebSearch: true,
        };
        lastSavedJsonRef.current = JSON.stringify(synced);
        writeLocalDraft(personalityDraftKey, synced, false);
        setAutoSaveState('saved');
      }
      setTrainNotice(
        `Updated your assistant profile from ${surveyInterests.length} topic(s) and your music taste, and saved "${res.doc.title}".`
      );
    } catch (err) {
      setSurveyError(err instanceof Error ? err.message : 'Unable to update profile right now');
    } finally {
      setSurveyTraining(false);
    }
  }

  async function retryFailedMessage(failedId: string) {
    setRetryingFailedId(failedId);
    setMsgError('');
    try {
      await apiFetch(`/api/messages/retry/${failedId}`, { method: 'POST' });
      await loadMessages();
    } catch (err) {
      setMsgError(err instanceof Error ? err.message : 'Retry failed');
    } finally {
      setRetryingFailedId(null);
    }
  }

  async function checkPaymentStatus(paymentId: string) {
    try {
      const check = await apiFetch<{ payment: PaymentItem; botReconnected?: boolean }>(
        `/api/payments/${paymentId}`
      );
      if (check.payment.status === 'CONFIRMED') {
        stopPayPoll();
        setPayingPlanId(null);
        setPayNotice(
          check.botReconnected
            ? `Payment confirmed (Receipt: ${check.payment.receiptNumber})! Your plan is active and your bot reconnected automatically.`
            : `Payment confirmed (Receipt: ${check.payment.receiptNumber})! Your subscription is active automatically.`
        );
        void loadWorkspace();
      } else if (check.payment.status === 'TIMEOUT' || check.payment.status === 'FAILED') {
        stopPayPoll();
        setPayingPlanId(null);
        setPayNotice(
          'Payment did not complete within 2 minutes. If you entered your M-Pesa PIN, tap Verify M-Pesa in your payment history below.'
        );
        void loadWorkspace();
      }
    } catch {
      // continue polling
    }
  }

  async function initiatePayment(plan: Plan) {
    stopPayPoll();
    setPayingPlanId(plan.id);
    const isFree = plan.priceKes <= 0;
    setPayNotice(
      isFree
        ? `Activating ${plan.name}...`
        : 'Sending M-Pesa prompt to your phone — pay via M-Pesa to get reconnected instantly...'
    );
    try {
      const res = await apiFetch<{
        paymentId?: string;
        freeActivated?: boolean;
        message?: string;
      }>('/api/payments/initiate', {
        method: 'POST',
        body: JSON.stringify({ planId: plan.id, phone: mpesaPhone }),
      });

      if (res.freeActivated || isFree) {
        setPayingPlanId(null);
        setPayNotice(res.message || `${plan.name} activated immediately!`);
        void loadWorkspace();
        return;
      }

      setPayNotice('M-Pesa prompt sent! Approve on your phone to get reconnected instantly...');

      if (res.paymentId) {
        const payId = res.paymentId;
        payPollRef.current = setInterval(() => {
          void checkPaymentStatus(payId);
        }, 3000);
      }
    } catch (err) {
      setPayingPlanId(null);
      setPayNotice(err instanceof Error ? err.message : 'Unable to initiate payment');
    }
  }

  async function sendWhatsAppReply(e: React.FormEvent) {
    e.preventDefault();
    const target = (selectedContact === '__new__' ? newRecipient : selectedContact).trim();
    const text = replyText.trim();
    if (!target || !text) return;
    setSendingMsg(true);
    setMsgError('');
    try {
      const res = await apiFetch<{ ok: boolean; remoteJid: string }>('/api/messages/send', {
        method: 'POST',
        body: JSON.stringify({ to: target, text }),
      });
      setReplyText('');
      if (res.remoteJid) {
        setSelectedContact(res.remoteJid);
        setNewRecipient('');
      }
      await loadMessages();
    } catch (err) {
      setMsgError(err instanceof Error ? err.message : 'Unable to send WhatsApp message');
    } finally {
      setSendingMsg(false);
    }
  }

  async function summarizeConversation(jid: string, label: string) {
    if (!jid || jid === '__new__') return;
    setSummarizingJid(jid);
    setMsgError('');
    try {
      const res = await apiFetch<{
        summary: string;
        updatedAt: string;
        messageCount: number;
      }>('/api/messages/summarize', {
        method: 'POST',
        body: JSON.stringify({ remoteJid: jid, contactLabel: label }),
      });
      setPersonalityStudio((prev) => ({
        ...prev,
        conversationSummaries: {
          ...prev.conversationSummaries,
          [jid]: {
            summary: res.summary,
            updatedAt: res.updatedAt,
            messageCount: res.messageCount,
          },
        },
      }));
    } catch (err) {
      setMsgError(err instanceof Error ? err.message : 'Unable to summarize chat');
    } finally {
      setSummarizingJid(null);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError('');
    setPwNotice('');
    if (newPassword.length < 6) {
      setPwError('New password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New passwords do not match.');
      return;
    }
    if (!mustSetPassword && !currentPassword) {
      setPwError('Enter your current password to confirm this change.');
      return;
    }
    setPwSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; message?: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: mustSetPassword ? undefined : currentPassword,
          newPassword,
        }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwNotice(res.message || 'Password updated! Your session stays active for 25 days.');
      onPasswordUpdated?.();
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Unable to update password right now.');
    } finally {
      setPwSaving(false);
    }
  }

  async function handleRelinkLastDevice() {
    const phoneTarget = waLastPhone || user.phone;
    if (!phoneTarget) {
      setTab('whatsapp');
      setWaSubView('device');
      return;
    }
    setRelinkingWa(true);
    setRelinkError('');
    try {
      await apiFetch('/api/whatsapp/connect', {
        method: 'POST',
        body: JSON.stringify({ method: 'pairing_code', phoneNumber: phoneTarget }),
      });
      setTab('whatsapp');
      setWaSubView('device');
      void loadWorkspace();
    } catch (err) {
      setRelinkError(err instanceof Error ? err.message : 'Unable to request pairing code.');
    } finally {
      setRelinkingWa(false);
    }
  }

  if (loadingWorkspace && !hydratedRef.current) {
    return <CustomerWorkspaceSkeleton />;
  }

  const navItems: Array<{ key: TabKey; label: string; shortLabel: string; icon: React.ReactNode }> = [
    { key: 'whatsapp', label: 'WhatsApp Link', shortLabel: 'WhatsApp', icon: <MessageSquare className="h-4 w-4" /> },
    { key: 'ai', label: 'Bot Studio', shortLabel: 'Studio', icon: <Sparkles className="h-4 w-4" /> },
    { key: 'train', label: 'Train & Knowledge', shortLabel: 'Training', icon: <BookOpen className="h-4 w-4" /> },
    { key: 'activity', label: 'Messages', shortLabel: 'Chats', icon: <Activity className="h-4 w-4" /> },
    { key: 'billing', label: 'Billing & Plans', shortLabel: 'Billing', icon: <CreditCard className="h-4 w-4" /> },
    { key: 'settings', label: 'Account Settings', shortLabel: 'Settings', icon: <Settings className="h-4 w-4" /> },
  ];

  const filteredMessages = recentMessages.filter((m) => {
    if (msgFilter !== 'all' && m.direction !== msgFilter) return false;
    if (msgQuery.trim()) {
      const q = msgQuery.toLowerCase();
      return (
        m.content.toLowerCase().includes(q) ||
        m.remoteJid.toLowerCase().includes(q) ||
        formatContactLabel(m.remoteJid).label.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const conversationThreads = (() => {
    const map = new Map<
      string,
      {
        remoteJid: string;
        label: string;
        isGroup: boolean;
        lastMessage: RecentMessage;
        count: number;
      }
    >();
    for (const m of recentMessages) {
      const existing = map.get(m.remoteJid);
      const formatted = formatContactLabel(m.remoteJid);
      if (!existing) {
        map.set(m.remoteJid, {
          remoteJid: m.remoteJid,
          label: formatted.label,
          isGroup: formatted.isGroup,
          lastMessage: m,
          count: 1,
        });
      } else {
        existing.count += 1;
        if (m.createdAt > existing.lastMessage.createdAt) {
          existing.lastMessage = m;
        }
      }
    }
    const list = [...map.values()].sort((a, b) =>
      b.lastMessage.createdAt.localeCompare(a.lastMessage.createdAt)
    );
    const scoped = list.filter((t) => {
      if (threadScope === 'contacts') return !t.isGroup;
      if (threadScope === 'groups') return t.isGroup;
      return true;
    });
    if (!msgQuery.trim()) return scoped;
    const q = msgQuery.toLowerCase();
    return scoped.filter(
      (t) =>
        t.label.toLowerCase().includes(q) ||
        t.remoteJid.toLowerCase().includes(q) ||
        t.lastMessage.content.toLowerCase().includes(q)
    );
  })();

  const activeThreadContact =
    selectedContact || conversationThreads[0]?.remoteJid || '__new__';
  const activeThreadInfo = formatContactLabel(activeThreadContact);
  const activeThreadSummary =
    activeThreadContact !== '__new__' ? personalityStudio.conversationSummaries[activeThreadContact] : undefined;
  const activeContactRule =
    activeThreadContact !== '__new__' ? personalityStudio.contactOverrides[activeThreadContact] : undefined;
  const activeGroupRule =
    activeThreadContact !== '__new__' && activeThreadInfo.isGroup
      ? personalityStudio.groupInstructions[activeThreadContact]
      : undefined;

  const activeThreadMessages = recentMessages
    .filter((m) => m.remoteJid === activeThreadContact)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const aiReadyLabel =
    activeProviderCount > 0
      ? `${activeProviderCount} AI engine${activeProviderCount > 1 ? 's' : ''} active`
      : builtInAiReady
        ? 'Built-in AI engine ready'
        : 'Waiting for admin to enable AI engines';

  const availableOpenRouterChips = QUICK_OPENROUTER_SLUGS.filter((slug) =>
    models.some((m) => m.id === slug)
  );

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-[#080B10] text-slate-100 lg:flex-row">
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

      {/* Desktop Frosted Glass Sidebar */}
      <aside className="glass-panel relative z-20 hidden w-64 shrink-0 flex-col justify-between border-t-0 border-b-0 border-l-0 p-5 lg:flex">
        <div className="space-y-6">
          <div className="flex items-center gap-3">
            <img
              src="/icon.svg"
              alt="Ultimate Bot"
              className="h-9 w-9 rounded-xl shadow-[0_0_20px_rgba(16,185,129,0.28)]"
            />
            <div>
              <span className="block font-display text-base font-semibold text-white">Ultimate Bot</span>
              <span className="text-[11px] text-[#34D399]">Personal Workspace</span>
            </div>
          </div>

          <nav className="flex flex-col gap-1.5">
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`flex items-center justify-between gap-2.5 whitespace-nowrap rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-all ${
                  tab === item.key
                    ? 'neon-glow-card text-[#34D399]'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.key === 'train' && knowledgeDocs.length > 0 && (
                  <span className="rounded-md bg-[#10B981]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#34D399]">
                    {knowledgeDocs.length}
                  </span>
                )}
                {item.key === 'activity' && recentMessages.length > 0 && (
                  <span className="rounded-md bg-[#38BDF8]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#38BDF8]">
                    {recentMessages.length}
                  </span>
                )}
                {item.key === 'settings' && mustSetPassword && (
                  <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                    Set PW
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>

        <div className="mt-6 space-y-3 border-t border-white/10 pt-4">
          <TextSizeControl />
          <div className="text-xs">
            <p className="truncate font-mono font-medium text-white">
              {user.phone ? `+${user.phone}` : user.fullName}
            </p>
            <p className="truncate text-[#34D399]">25-Day Active Session</p>
          </div>
          {onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="flex w-full items-center gap-2 rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 px-3 py-2.5 text-xs font-semibold text-[#34D399] hover:bg-[#10B981]/20"
            >
              <ShieldCheck className="h-4 w-4" /> Admin Console
            </button>
          )}
          <a
            href={WHATSAPP_SUPPORT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex w-full items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-xs text-slate-300 transition-colors hover:border-[#10B981]/40 hover:text-[#34D399]"
          >
            <MessageCircle className="h-4 w-4 text-[#34D399]" /> WhatsApp Help
          </a>
          <button
            type="button"
            onClick={onLogout}
            className="flex w-full items-center gap-2 rounded-xl border border-white/10 bg-[#0D121A] px-3 py-2.5 text-xs text-slate-300 hover:border-red-900/60 hover:text-white"
          >
            <LogOut className="h-4 w-4" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="relative z-10 min-w-0 flex-1">
        <header className="glass-panel pt-safe sticky top-0 z-20 flex items-center justify-between gap-2 border-x-0 border-t-0 px-3.5 py-2.5 sm:px-6 sm:py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <img
              src="/icon.svg"
              alt="Ultimate Bot"
              className="h-8 w-8 shrink-0 rounded-lg lg:hidden"
            />
            <div className="min-w-0 text-sm text-slate-400">
              <span className="hidden sm:inline">Bot Console / </span>
              <span className="truncate font-semibold text-white">
                {navItems.find((n) => n.key === tab)?.label}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 text-xs sm:gap-2">
            {refreshingWorkspace && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#34D399]" />
                <span className="hidden sm:inline">Syncing...</span>
              </span>
            )}
            <div className="hidden sm:block lg:hidden">
              <TextSizeControl />
            </div>
            <span
              className={`hidden items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-xs sm:inline-flex ${
                autoSaveState === 'offline'
                  ? 'border-amber-500/40 bg-amber-950/30 text-amber-300'
                  : autoSaveState === 'saving'
                    ? 'border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#38BDF8]'
                    : 'border-[#10B981]/30 bg-[#10B981]/10 text-[#34D399]'
              }`}
              title={
                lastAutosavedAt
                  ? `Last synced ${new Date(lastAutosavedAt).toLocaleTimeString()}`
                  : 'Changes autosave every 2s & offline'
              }
            >
              {autoSaveState === 'offline' ? (
                <Cloud className="h-3.5 w-3.5" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>
                {autoSaveState === 'offline'
                  ? 'Saved Offline'
                  : autoSaveState === 'saving'
                    ? 'Autosaving...'
                    : '2s Autosave On'}
              </span>
            </span>
            <span className="hidden text-slate-400 sm:inline">
              Plan:{' '}
              <span className="font-mono font-semibold text-[#34D399]">
                {subStatus === 'pending_trial' ? 'FREE ACTIVE' : subStatus.replace(/_/g, ' ').toUpperCase()}
              </span>
              {subEnd ? <span className="hidden md:inline"> · Ends {new Date(subEnd).toLocaleDateString()}</span> : ''}
            </span>
            <PWAInstallButton compact />
            {onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="rounded-lg border border-[#10B981]/35 bg-[#10B981]/10 px-2.5 py-1.5 font-semibold text-[#34D399] hover:bg-[#10B981]/20 lg:hidden"
              >
                Admin
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('settings')}
              aria-label="Open Settings"
              className={`rounded-lg border px-2 py-1.5 lg:hidden ${
                tab === 'settings'
                  ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#34D399]'
                  : 'border-white/10 text-slate-300 hover:text-white'
              }`}
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-5xl space-y-4 p-3.5 pb-28 sm:space-y-6 sm:p-6 lg:pb-12">
          {workspaceError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-950/35 px-4 py-3 text-xs text-amber-200"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>{workspaceError}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadWorkspace()}
                  disabled={refreshingWorkspace}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#10B981] px-3 py-1.5 font-semibold text-[#04120B] hover:bg-[#34D399] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingWorkspace ? 'animate-spin' : ''}`} />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-white/15 px-3 py-1.5 font-medium text-slate-200 hover:text-white"
                >
                  Sign Out
                </button>
              </div>
            </div>
          )}

          {/* Compact Workspace Overview Strip */}
          <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => setTab('whatsapp')}
              className="glass-card rounded-xl p-3 text-left transition-colors hover:border-[#10B981]/40"
            >
              <p className="text-[11px] text-zinc-400">WhatsApp Link</p>
              <p
                className={`mt-1 truncate font-mono text-xs font-semibold uppercase ${
                  waStatus === 'connected' ? 'text-[#34D399]' : 'text-amber-300'
                }`}
              >
                {waStatus.replace(/_/g, ' ')}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setTab('ai')}
              className="glass-card rounded-xl p-3 text-left transition-colors hover:border-[#10B981]/40"
            >
              <p className="text-[11px] text-zinc-400">Bot Readiness</p>
              <p className="mt-1 font-mono text-xs font-semibold tabular-nums text-[#34D399]">
                {botCompletion.percent}% · {botName}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setTab('activity')}
              className="glass-card rounded-xl p-3 text-left transition-colors hover:border-[#38BDF8]/40"
            >
              <p className="text-[11px] text-zinc-400">Synced Messages</p>
              <p className="mt-1 font-mono text-xs font-semibold tabular-nums text-[#38BDF8]">
                {recentMessages.length} msgs
              </p>
            </button>
            <button
              type="button"
              onClick={() => setTab('train')}
              className="glass-card rounded-xl p-3 text-left transition-colors hover:border-[#10B981]/40"
            >
              <p className="text-[11px] text-zinc-400">Memory &amp; Docs</p>
              <p className="mt-1 font-mono text-xs font-semibold tabular-nums text-white">
                {knowledgeDocs.filter((d) => d.status === 'ready').length} docs ·{' '}
                {Object.values(personalityStudio.trainingNotes).reduce((s, arr) => s + arr.length, 0)} notes
              </p>
            </button>
          </section>

          {tab === 'whatsapp' && (
            <div className="space-y-4 sm:space-y-5">
              <div className="glass-card flex items-center justify-between gap-2 rounded-2xl p-1.5 sm:p-2.5">
                <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto text-xs">
                  <button
                    type="button"
                    onClick={() => setWaSubView('device')}
                    className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 font-semibold transition-colors sm:px-4 ${
                      waSubView === 'device'
                        ? 'bg-[#10B981] text-[#04120B]'
                        : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                    }`}
                  >
                    Device Link &amp; Live Feed
                  </button>
                  <button
                    type="button"
                    onClick={() => setWaSubView('tools')}
                    className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 font-semibold transition-colors sm:px-4 ${
                      waSubView === 'tools'
                        ? 'bg-[#10B981] text-[#04120B]'
                        : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                    }`}
                  >
                    Contacts, Status &amp; Vault
                  </button>
                </div>
                <span className={`hidden shrink-0 px-2 font-mono text-[11px] sm:inline ${wsLive ? 'text-[#34D399]' : 'text-slate-400'}`}>
                  {wsLive ? 'Live WebSocket Active' : 'Auto-Sync Active'}
                </span>
              </div>

              {waSubView === 'device' ? (
                <>
                  <WhatsAppConnectCard
                    isLiveWs={wsLive}
                    onConnectedChange={() => {
                      void loadWorkspace();
                      void loadMessages();
                    }}
                  />

                  {/* Live WhatsApp Messages Preview right inside WhatsApp Link tab */}
                  <section className="glass-card rounded-2xl p-4 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
                      <div>
                        <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-white">
                          <MessageCircle className="h-4 w-4 text-[#34D399]" /> Live WhatsApp Messages (
                          {recentMessages.length})
                        </h3>
                        <p className="mt-0.5 text-xs text-zinc-400">
                          Incoming chats and bot replies appear here automatically in real time.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void loadMessages()}
                          className="rounded-lg border border-white/10 bg-[#0D121A]/85 p-2 text-zinc-300 hover:border-[#10B981] hover:text-[#34D399]"
                          aria-label="Refresh live messages"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setWaSubView('tools')}
                          className="rounded-xl border border-white/15 bg-[#0D121A]/85 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-[#38BDF8] hover:text-[#38BDF8]"
                        >
                          Contacts &amp; Vault
                        </button>
                        <button
                          type="button"
                          onClick={() => setTab('activity')}
                          className="rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 px-3.5 py-1.5 text-xs font-semibold text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B]"
                        >
                          Open Inbox &amp; Reply
                        </button>
                      </div>
                    </div>

                    {recentMessages.length === 0 ? (
                      <p className="py-6 text-center text-xs text-zinc-500">
                        No WhatsApp messages logged yet. Once linked, any incoming chat or bot reply will show up here automatically.
                      </p>
                    ) : (
                      <div className="mt-4 space-y-2.5">
                        {recentMessages.slice(0, 5).map((m) => {
                          const who = formatContactLabel(m.remoteJid);
                          return (
                            <div
                              key={m.id}
                              onClick={() => {
                                setSelectedContact(m.remoteJid);
                                setTab('activity');
                              }}
                              className="flex cursor-pointer flex-wrap items-start justify-between gap-2 rounded-xl border border-white/10 bg-[#0D121A]/85 px-4 py-3 text-xs transition-colors hover:border-[#10B981]/40"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`font-mono text-[10px] font-semibold uppercase ${
                                      m.direction === 'inbound' ? 'text-[#38BDF8]' : 'text-[#34D399]'
                                    }`}
                                  >
                                    {m.direction === 'inbound' ? 'Inbound' : 'Bot Reply'}
                                  </span>
                                  <span className="font-mono text-zinc-300">{who.label}</span>
                                </div>
                                <p className="mt-1 line-clamp-2 text-zinc-200">{m.content}</p>
                              </div>
                              <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500">
                                {new Date(m.createdAt).toLocaleTimeString()}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </>
              ) : (
                <Suspense fallback={<CompactListSkeleton rows={4} />}>
                  <WhatsAppToolsPanel refreshNonce={toolsRefreshNonce} />
                </Suspense>
              )}
            </div>
          )}

          {tab === 'ai' && (
            <div className="space-y-4 sm:space-y-5">
              <div className="glass-card flex items-center justify-between gap-2 rounded-2xl p-1.5 sm:p-2.5">
                <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto text-xs">
                  {(
                    [
                      { id: 'studio', label: 'Personality Mixer & 20 Cards' },
                      { id: 'creator', label: 'Create Bot With AI' },
                      { id: 'playground', label: 'Playground & Compare' },
                    ] as const
                  ).map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setAiSubView(sub.id)}
                      className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 font-semibold transition-colors sm:px-4 ${
                        aiSubView === sub.id
                          ? 'bg-[#10B981] text-[#04120B]'
                          : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                      }`}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>
                <span className="shrink-0 px-2 font-mono text-xs tabular-nums text-[#34D399]">
                  {botCompletion.percent}%
                </span>
              </div>

              {aiSubView === 'studio' && (
                <PersonalityStudio
                  botName={botName}
                  setBotName={setBotName}
                  personaPreset={personaPreset}
                  setPersonaPreset={setPersonaPreset}
                  systemPrompt={systemPrompt}
                  setSystemPrompt={setSystemPrompt}
                  tone={tone}
                  setTone={setTone}
                  language={language}
                  setLanguage={setLanguage}
                  responseLength={responseLength}
                  setResponseLength={setResponseLength}
                  welcomeMessage={welcomeMessage}
                  setWelcomeMessage={setWelcomeMessage}
                  signature={signature}
                  setSignature={setSignature}
                  commandPrefix={commandPrefix}
                  setCommandPrefix={setCommandPrefix}
                  enableWebSearch={enableWebSearch}
                  setEnableWebSearch={setEnableWebSearch}
                  enableUrlDownload={enableUrlDownload}
                  setEnableUrlDownload={setEnableUrlDownload}
                  enableGroupReplies={enableGroupReplies}
                  setEnableGroupReplies={setEnableGroupReplies}
                  modelId={modelId}
                  setModelId={setModelId}
                  maxHistoryMessages={maxHistoryMessages}
                  setMaxHistoryMessages={setMaxHistoryMessages}
                  autoReplyEnabled={autoReplyEnabled}
                  setAutoReplyEnabled={setAutoReplyEnabled}
                  emergencyStop={emergencyStop}
                  setEmergencyStop={setEmergencyStop}
                  studio={personalityStudio}
                  setStudio={setPersonalityStudio}
                  completion={botCompletion}
                  personaPresets={personaPresets}
                  models={models}
                  availableOpenRouterChips={availableOpenRouterChips}
                  aiReadyLabel={aiReadyLabel}
                  autoSaveState={autoSaveState}
                  savingConfig={savingConfig}
                  configNotice={configNotice}
                  configError={configError}
                  onSaveManual={(e) => void saveBotConfig(e)}
                  onApplyQuickPreset={applyPreset}
                  onOpenCreator={() => setAiSubView('creator')}
                  onOpenPlayground={() => setAiSubView('playground')}
                  onOpenTrainTab={() => {
                    setTab('train');
                    setTrainSubView('knowledge');
                  }}
                  onOpenWhatsAppTab={() => setTab('whatsapp')}
                  onSnapshotSaved={loadWorkspace}
                />
              )}

              {aiSubView === 'creator' && (
                <Suspense fallback={<CompactListSkeleton rows={4} />}>
                  <BotCreatorStudio
                    currentProfile={{
                      botName,
                      tone,
                      language,
                      responseLength,
                      systemPrompt,
                      welcomeMessage,
                      studio: personalityStudio,
                    }}
                    readyDocCount={knowledgeDocs.filter((d) => d.status === 'ready').length}
                    onApplied={async () => {
                      writeLocalDraft(personalityDraftKey, currentPersonalityPayload, false);
                      await loadWorkspace();
                    }}
                    onGoToStudio={() => setAiSubView('studio')}
                  />
                </Suspense>
              )}

              {aiSubView === 'playground' && (
                <Suspense fallback={<CompactListSkeleton rows={4} />}>
                  <BotPlayground
                    commandPrefix={commandPrefix}
                    readyDocCount={knowledgeDocs.filter((d) => d.status === 'ready').length}
                    currentStudio={personalityStudio}
                    currentTone={tone}
                    currentResponseLength={responseLength}
                    currentSystemPrompt={systemPrompt}
                    versions={savedVersions}
                    onApplyPresetOrVariant={(patch) => {
                      if (patch.tone) setTone(patch.tone);
                      if (patch.responseLength) setResponseLength(patch.responseLength);
                      if (patch.studio) setPersonalityStudio(normalizePersonalityStudio(patch.studio));
                      if (patch.systemPrompt) setSystemPrompt(patch.systemPrompt);
                      setConfigNotice(`Loaded "${patch.label}" — autosaving in 2s.`);
                    }}
                    onSandboxTested={loadWorkspace}
                  />
                </Suspense>
              )}
            </div>
          )}

          {/* TAB 3: TRAIN & KNOWLEDGE — TRAINING CHAT, KNOWLEDGE BASE & SURVEY */}
          {tab === 'train' && (
            <div className="space-y-4 sm:space-y-5">
              <div className="glass-card flex flex-col gap-2 rounded-2xl p-1.5 sm:flex-row sm:items-center sm:justify-between sm:p-2.5">
                <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto text-xs">
                  {(
                    [
                      { id: 'chat', label: 'Training Chat & Notes' },
                      { id: 'knowledge', label: `Knowledge Base (${knowledgeDocs.length})` },
                      { id: 'survey', label: 'Topic & Music Survey' },
                    ] as const
                  ).map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setTrainSubView(sub.id)}
                      className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 font-semibold transition-colors sm:px-4 ${
                        trainSubView === sub.id
                          ? 'bg-[#10B981] text-[#04120B]'
                          : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                      }`}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>
                {trainNotice && <span className="px-2 text-xs text-[#34D399]">{trainNotice}</span>}
              </div>

              {trainSubView === 'chat' && (
                <Suspense fallback={<CompactListSkeleton rows={4} />}>
                  <TrainingChatPanel onNotesOrConfigChanged={loadWorkspace} />
                </Suspense>
              )}

              {trainSubView === 'knowledge' && (
                <Suspense fallback={<CompactListSkeleton rows={4} />}>
                  <KnowledgeBaseManager
                    docs={knowledgeDocs}
                    onRefresh={loadWorkspace}
                    onGoToPlayground={() => {
                      setTab('ai');
                      setAiSubView('playground');
                    }}
                  />
                </Suspense>
              )}

              {trainSubView === 'survey' && (
              <section className="neon-glow-card space-y-5 rounded-2xl p-6">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#34D399]">
                      Topic &amp; Music Style Setup
                    </p>
                    <h2 className="mt-0.5 flex items-center gap-2 font-display text-lg font-semibold text-white">
                      <SlidersHorizontal className="h-4 w-4 text-[#34D399]" /> Tailor Your Assistant From Topics &amp; Music Taste
                    </h2>
                    <p className="mt-1 text-xs text-zinc-400">
                      Pick the topics you cover and the music that matches your brand. We look up fresh context
                      online, tune your tone and reply rhythm, and save a summary note to your assistant&apos;s memory.
                    </p>
                  </div>
                  <span className="rounded-lg border border-white/10 bg-[#0D121A]/85 px-2.5 py-1 font-mono text-[11px] text-zinc-300">
                    {surveyInterests.length} / 8 topics · {musicPreferences.length} genres
                  </span>
                </div>

                <form onSubmit={runSurveyTrain} className="space-y-5">
                  <div>
                    <p className="mb-2 text-xs font-semibold text-white">1. Topics You Cover</p>
                    <div className="flex flex-wrap gap-2">
                      {Array.from(new Set([...SURVEY_INTEREST_OPTIONS, ...surveyInterests])).map((topic) => {
                        const selected = surveyInterests.includes(topic);
                        return (
                          <button
                            key={topic}
                            type="button"
                            onClick={() => toggleSurveyInterest(topic)}
                            className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-all ${
                              selected
                                ? 'bg-[#10B981] font-semibold text-[#04120B] shadow-[0_0_16px_rgba(16,185,129,0.28)]'
                                : 'border border-white/10 bg-[#0D121A]/85 text-zinc-300 hover:border-[#10B981]/50'
                            }`}
                          >
                            {topic}
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-3 flex gap-2">
                      <input
                        value={customTopicInput}
                        onChange={(e) => setCustomTopicInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addCustomSurveyInterest();
                          }
                        }}
                        placeholder="Add your own topic (e.g. Nairobi Sneakers, Solar Kits, Catering)..."
                        className="glass-input flex-1 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-zinc-600"
                      />
                      <button
                        type="button"
                        onClick={addCustomSurveyInterest}
                        className="rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 px-3.5 py-2 text-xs font-semibold text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B]"
                      >
                        + Add Topic
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className="mb-2 text-xs font-semibold text-white">2. Main Goals</p>
                    <div className="flex flex-wrap gap-2">
                      {SURVEY_GOAL_OPTIONS.map((goal) => {
                        const selected = surveyGoals.includes(goal);
                        return (
                          <button
                            key={goal}
                            type="button"
                            onClick={() => toggleSurveyGoal(goal)}
                            className={`rounded-xl px-3 py-1.5 text-xs transition-all ${
                              selected
                                ? 'border border-[#38BDF8] bg-[#38BDF8]/15 font-semibold text-[#38BDF8]'
                                : 'border border-white/10 bg-[#0D121A]/85 text-zinc-300 hover:border-white/25'
                            }`}
                          >
                            {goal}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Step 3: Music Preferences that shape persona */}
                  <div className="space-y-3 rounded-xl border border-white/10 bg-[#0D121A]/85 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="flex items-center gap-2 text-xs font-semibold text-white">
                        <Music className="h-3.5 w-3.5 text-[#34D399]" /> 3. Music Preferences (Determines Voice &amp; Rhythm)
                      </p>
                      <span className="text-[11px] text-zinc-400">Up to 6 styles</span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {MUSIC_GENRE_OPTIONS.map((genre) => {
                        const picked = musicPreferences.includes(genre);
                        return (
                          <button
                            key={genre}
                            type="button"
                            onClick={() => toggleMusicPreference(genre)}
                            className={`rounded-xl px-3 py-1.5 text-xs transition-all ${
                              picked
                                ? 'border border-[#10B981] bg-[#10B981]/15 font-semibold text-[#34D399]'
                                : 'border border-white/10 bg-[#0D121A]/85 text-zinc-300 hover:border-[#10B981]/40'
                            }`}
                          >
                            {genre}
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid gap-3 pt-1 sm:grid-cols-2 sm:items-center">
                      <input
                        value={favoriteArtists}
                        onChange={(e) => setFavoriteArtists(e.target.value)}
                        placeholder="Favorite artists or mood (optional, e.g. Sauti Sol, Burna Boy, Frank Ocean)"
                        className="glass-input rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-zinc-600"
                      />
                      <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 px-3 py-2 text-[11px] text-zinc-300">
                        <span className="font-semibold text-[#34D399]">Matched Voice: </span>
                        {previewMusicPersona(musicPreferences, favoriteArtists)}
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-4">
                    <div>
                      <label className="mb-1.5 block text-xs text-zinc-300">Starting Style</label>
                      <select
                        value={surveyVibe}
                        onChange={(e) => setSurveyVibe(e.target.value)}
                        className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
                      >
                        <option value="auto">Auto-match from music &amp; topics</option>
                        {personaPresets.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">Casualness</span>
                        <span className="font-mono text-[#34D399]">{slangLevel}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={slangLevel}
                        onChange={(e) => setSlangLevel(Number(e.target.value))}
                        className="mt-2 w-full accent-[#10B981]"
                      />
                    </div>

                    <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">Playfulness</span>
                        <span className="font-mono text-[#34D399]">{humorLevel}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={humorLevel}
                        onChange={(e) => setHumorLevel(Number(e.target.value))}
                        className="mt-2 w-full accent-[#10B981]"
                      />
                    </div>

                    <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-zinc-400">Answer Detail</span>
                        <span className="font-mono text-[#38BDF8]">{depthLevel}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={depthLevel}
                        onChange={(e) => setDepthLevel(Number(e.target.value))}
                        className="mt-2 w-full accent-[#38BDF8]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-3 sm:flex-row">
                    <input
                      value={customFocus}
                      onChange={(e) => setCustomFocus(e.target.value)}
                      placeholder="Optional shop or brand focus (e.g. 'Nairobi sneaker store, KES 3,500, same-day delivery')..."
                      className="glass-input flex-1 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-zinc-600"
                    />
                    <button
                      type="submit"
                      disabled={surveyTraining || surveyInterests.length === 0}
                      className="neon-glow-btn inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#10B981] px-5 py-2.5 text-xs font-semibold text-[#04120B] disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {surveyTraining ? 'Researching & Updating...' : 'Research Topics & Update Style'}
                    </button>
                  </div>
                </form>

                {surveyError && (
                  <p className="rounded-xl border border-red-900/60 bg-red-950/35 px-3.5 py-2.5 text-xs text-red-400">
                    {surveyError}
                  </p>
                )}

                {surveyResult && (
                  <div className="space-y-4 rounded-xl border border-[#10B981]/30 bg-[#0D121A]/85 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                      <span className="font-semibold text-[#34D399]">
                        Updated Assistant Profile ({surveyResult.engineUsed})
                      </span>
                      <span className="font-mono text-[11px] text-zinc-400">
                        Style: {surveyResult.recommendedPreset} · Tone: {surveyResult.recommendedTone} · Memory:{' '}
                        {surveyResult.recommendedHistoryMessages} msgs
                      </span>
                    </div>

                    {surveyResult.musicPersonaSummary && (
                      <p className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] text-zinc-200">
                        <span className="font-semibold text-[#34D399]">Music Profile: </span>
                        {surveyResult.musicPersonaSummary}
                      </p>
                    )}

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                      {[
                        { label: 'Warmth', val: surveyResult.metrics.energyScore },
                        { label: 'Playfulness', val: surveyResult.metrics.witScore },
                        { label: 'Detail Level', val: surveyResult.metrics.researchDepth },
                        { label: 'Sales Focus', val: surveyResult.metrics.salesFocus },
                        { label: 'Music Fit', val: surveyResult.metrics.musicMatchScore ?? 85 },
                      ].map((stat) => (
                        <div key={stat.label} className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-zinc-400">{stat.label}</span>
                            <span className="font-mono font-semibold text-[#34D399]">{stat.val}%</span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                            <div
                              className="h-full rounded-full bg-[#10B981]"
                              style={{ width: `${stat.val}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {surveyResult.researchedSources.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-[11px] font-semibold text-zinc-300">Sources Checked:</p>
                        <div className="flex flex-wrap gap-2">
                          {surveyResult.researchedSources.slice(0, 6).map((src, i) => (
                            <a
                              key={`${src.url}-${i}`}
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0D121A]/85 px-2.5 py-1 text-[11px] text-[#38BDF8] hover:border-[#38BDF8]"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span className="max-w-[180px] truncate">{src.title}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
              )}
            </div>
          )}

          {tab === 'activity' && (
            <div className="space-y-5">
              {failedMessages.length > 0 && (
                <section className="rounded-2xl border border-amber-700/50 bg-amber-950/25 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-700/30 pb-2.5">
                    <p className="flex items-center gap-2 font-semibold text-amber-300">
                      <AlertTriangle className="h-4 w-4" /> Pending / Failed Outbound Messages ({failedMessages.length})
                    </p>
                    <span className="text-zinc-400">Auto-retry runs automatically when WhatsApp is connected</span>
                  </div>
                  <div className="mt-3 space-y-2">
                    {failedMessages.slice(0, 5).map((fm) => (
                      <div
                        key={fm.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-mono text-white">
                            {formatContactLabel(fm.remoteJid).label} · {fm.status.toUpperCase()} (attempts {fm.retryCount})
                          </p>
                          <p className="mt-0.5 line-clamp-1 text-zinc-300">{fm.content}</p>
                          {fm.lastError && <p className="mt-0.5 text-red-400">{fm.lastError}</p>}
                        </div>
                        <button
                          type="button"
                          disabled={retryingFailedId === fm.id}
                          onClick={() => void retryFailedMessage(fm.id)}
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 px-3 py-1.5 font-semibold text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B] disabled:opacity-50"
                        >
                          <RotateCcw className={`h-3.5 w-3.5 ${retryingFailedId === fm.id ? 'animate-spin' : ''}`} />
                          Retry Now
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

            <section className="glass-card rounded-2xl p-4 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-white">
                    WhatsApp Messages ({recentMessages.length})
                  </h2>
                  <p className="text-sm text-zinc-400">
                    Live incoming chats, AI replies, and manual WhatsApp replies synced 24/7.
                  </p>
                </div>
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  <div className="flex rounded-xl border border-white/10 bg-[#0D121A]/85 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setMsgViewMode('threads')}
                      className={`min-h-[36px] rounded-lg px-3 py-1 font-semibold transition-colors ${
                        msgViewMode === 'threads' ? 'bg-[#10B981] text-[#04120B]' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Chats
                    </button>
                    <button
                      type="button"
                      onClick={() => setMsgViewMode('table')}
                      className={`min-h-[36px] rounded-lg px-3 py-1 font-semibold transition-colors ${
                        msgViewMode === 'table' ? 'bg-[#10B981] text-[#04120B]' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      All Log
                    </button>
                  </div>
                  <div className="relative min-w-0 flex-1 sm:w-52 sm:flex-initial">
                    <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-zinc-500" />
                    <input
                      value={msgQuery}
                      onChange={(e) => setMsgQuery(e.target.value)}
                      placeholder="Filter messages or number..."
                      className="glass-input w-full rounded-xl py-2 pr-3 pl-9 text-sm text-white"
                    />
                  </div>
                  {msgViewMode === 'table' && (
                    <select
                      value={msgFilter}
                      onChange={(e) => setMsgFilter(e.target.value as 'all' | 'inbound' | 'outbound')}
                      className="glass-input min-h-[38px] rounded-xl px-3 py-1.5 text-sm text-white"
                    >
                      <option value="all">All</option>
                      <option value="inbound">Inbound</option>
                      <option value="outbound">Outbound</option>
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadMessages()}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-[#0D121A]/85 text-zinc-300 hover:border-[#10B981] hover:text-[#34D399]"
                    aria-label="Refresh messages"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {msgViewMode === 'threads' ? (
                <div className="mt-5 grid gap-4 lg:grid-cols-12">
                  {/* Conversation List */}
                  <div className="space-y-2.5 lg:col-span-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                        Conversations ({conversationThreads.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedContact('__new__');
                          setMsgError('');
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 px-3 py-1 text-xs font-semibold text-[#34D399] hover:bg-[#10B981] hover:text-[#04120B]"
                      >
                        <Plus className="h-3.5 w-3.5" /> New Chat
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1 text-[11px]">
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'contacts', label: 'Contacts' },
                          { id: 'groups', label: 'Groups' },
                        ] as const
                      ).map((sc) => (
                        <button
                          key={sc.id}
                          type="button"
                          onClick={() => setThreadScope(sc.id)}
                          className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                            threadScope === sc.id
                              ? 'bg-[#10B981] font-semibold text-[#04120B]'
                              : 'border border-white/10 bg-[#0D121A]/85 text-zinc-400 hover:text-white'
                          }`}
                        >
                          {sc.label}
                        </button>
                      ))}
                    </div>

                    <div className="max-h-[220px] space-y-2 overflow-y-auto pr-1 lg:max-h-[440px]">
                      {conversationThreads.length === 0 ? (
                        <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-5 text-center text-sm text-zinc-400">
                          <p>No conversations matching filter.</p>
                          {waStatus !== 'connected' && (
                            <button
                              type="button"
                              onClick={() => setTab('whatsapp')}
                              className="neon-glow-btn mt-3 min-h-[40px] rounded-xl bg-[#10B981] px-4 py-2 text-xs font-semibold text-[#04120B]"
                            >
                              Connect WhatsApp
                            </button>
                          )}
                        </div>
                      ) : (
                        conversationThreads.map((t) => {
                          const active = activeThreadContact === t.remoteJid;
                          return (
                            <button
                              key={t.remoteJid}
                              type="button"
                              onClick={() => {
                                setSelectedContact(t.remoteJid);
                                setMsgError('');
                              }}
                              className={`min-h-[52px] w-full rounded-xl p-3 text-left text-sm transition-all ${
                                active
                                  ? 'neon-glow-card'
                                  : 'border border-white/10 bg-[#0D121A]/85 hover:border-[#10B981]/40'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex min-w-0 items-center gap-1.5 truncate font-mono font-semibold text-white">
                                  {t.isGroup && <Users className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />}
                                  <span className="truncate">
                                    {personalityStudio.contactOverrides[t.remoteJid]?.label ||
                                      personalityStudio.groupInstructions[t.remoteJid]?.groupName ||
                                      t.label}
                                  </span>
                                </span>
                                <span className="shrink-0 font-mono text-xs text-zinc-400">{t.count}</span>
                              </div>
                              <p className="mt-1 truncate text-xs text-zinc-400">
                                {t.lastMessage.direction === 'outbound' ? 'You: ' : ''}
                                {t.lastMessage.content}
                              </p>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Active Thread & Composer */}
                  <div className="flex flex-col justify-between rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 sm:p-4 lg:col-span-8">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                      {activeThreadContact === '__new__' ? (
                        <input
                          type="tel"
                          value={newRecipient}
                          onChange={(e) => setNewRecipient(e.target.value)}
                          placeholder="Recipient WhatsApp number (e.g. 254712345678)"
                          className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono text-sm text-white"
                        />
                      ) : (
                        <>
                          <div>
                            <p className="font-mono text-base font-semibold text-white">
                              {activeContactRule?.label || activeGroupRule?.groupName || activeThreadInfo.label}
                            </p>
                            <p className="font-mono text-xs text-zinc-500">
                              {activeThreadContact}
                              {activeThreadInfo.isGroup ? ' · WhatsApp Group' : ' · Direct Contact'}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={summarizingJid === activeThreadContact || activeThreadMessages.length === 0}
                              onClick={() =>
                                void summarizeConversation(activeThreadContact, activeThreadInfo.label)
                              }
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-2.5 py-1 text-xs font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/20 disabled:opacity-45"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              {summarizingJid === activeThreadContact ? 'Summarizing...' : 'Summarize Chat'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowContactRules((v) => !v)}
                              className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                                showContactRules
                                  ? 'border-[#10B981] bg-[#10B981]/15 text-[#34D399]'
                                  : 'border-white/15 bg-[#0D121A]/85 text-zinc-300 hover:border-[#10B981]/50'
                              }`}
                            >
                              <Sliders className="h-3.5 w-3.5" />
                              {activeThreadInfo.isGroup ? 'Group Rules' : 'Contact Rules'}
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    {showContactRules && activeThreadContact !== '__new__' && (
                      <div className="mt-3 space-y-2.5 rounded-xl border border-[#10B981]/30 bg-[#0D121A]/85 p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#34D399]">
                            {activeThreadInfo.isGroup ? 'Group-Specific AI Rules' : 'Contact-Specific AI Personality'}
                          </span>
                          <label className="flex cursor-pointer items-center gap-1.5 text-zinc-300">
                            <input
                              type="checkbox"
                              checked={Boolean(activeContactRule?.paused)}
                              onChange={(e) =>
                                setPersonalityStudio((prev) => ({
                                  ...prev,
                                  contactOverrides: {
                                    ...prev.contactOverrides,
                                    [activeThreadContact]: {
                                      ...prev.contactOverrides[activeThreadContact],
                                      paused: e.target.checked,
                                    },
                                  },
                                }))
                              }
                              className="accent-[#10B981]"
                            />
                            Pause Auto-Replies for this chat
                          </label>
                        </div>

                        <div className="grid gap-2.5 sm:grid-cols-2">
                          <input
                            value={
                              activeThreadInfo.isGroup
                                ? activeGroupRule?.groupName || ''
                                : activeContactRule?.label || ''
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              if (activeThreadInfo.isGroup) {
                                setPersonalityStudio((prev) => ({
                                  ...prev,
                                  groupInstructions: {
                                    ...prev.groupInstructions,
                                    [activeThreadContact]: {
                                      ...prev.groupInstructions[activeThreadContact],
                                      groupName: val,
                                    },
                                  },
                                }));
                              } else {
                                setPersonalityStudio((prev) => ({
                                  ...prev,
                                  contactOverrides: {
                                    ...prev.contactOverrides,
                                    [activeThreadContact]: {
                                      ...prev.contactOverrides[activeThreadContact],
                                      label: val,
                                    },
                                  },
                                }));
                              }
                            }}
                            placeholder={activeThreadInfo.isGroup ? 'Group display name' : 'Contact name / label'}
                            className="glass-input rounded-lg px-3 py-1.5 text-xs text-white"
                          />
                          {!activeThreadInfo.isGroup ? (
                            <select
                              value={activeContactRule?.tone || ''}
                              onChange={(e) =>
                                setPersonalityStudio((prev) => ({
                                  ...prev,
                                  contactOverrides: {
                                    ...prev.contactOverrides,
                                    [activeThreadContact]: {
                                      ...prev.contactOverrides[activeThreadContact],
                                      tone: e.target.value,
                                    },
                                  },
                                }))
                              }
                              className="glass-input rounded-lg px-3 py-1.5 text-xs text-white"
                            >
                              <option value="">Default Bot Tone</option>
                              <option value="friendly">Friendly &amp; Warm</option>
                              <option value="professional">Formal &amp; Executive</option>
                              <option value="concise">Ultra-Short &amp; Direct</option>
                              <option value="sales">Sales Closer</option>
                            </select>
                          ) : (
                            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 px-3 py-1.5 text-zinc-200">
                              <input
                                type="checkbox"
                                checked={Boolean(activeGroupRule?.onlyWhenMentioned)}
                                onChange={(e) =>
                                  setPersonalityStudio((prev) => ({
                                    ...prev,
                                    groupInstructions: {
                                      ...prev.groupInstructions,
                                      [activeThreadContact]: {
                                        ...prev.groupInstructions[activeThreadContact],
                                        onlyWhenMentioned: e.target.checked,
                                      },
                                    },
                                  }))
                                }
                                className="accent-[#10B981]"
                              />
                              Reply only when bot is mentioned
                            </label>
                          )}
                        </div>

                        <textarea
                          rows={2}
                          value={
                            activeThreadInfo.isGroup
                              ? activeGroupRule?.instructions || ''
                              : activeContactRule?.customPrompt || ''
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            if (activeThreadInfo.isGroup) {
                              setPersonalityStudio((prev) => ({
                                ...prev,
                                groupInstructions: {
                                  ...prev.groupInstructions,
                                  [activeThreadContact]: {
                                    ...prev.groupInstructions[activeThreadContact],
                                    instructions: val,
                                  },
                                },
                              }));
                            } else {
                              setPersonalityStudio((prev) => ({
                                ...prev,
                                contactOverrides: {
                                  ...prev.contactOverrides,
                                  [activeThreadContact]: {
                                    ...prev.contactOverrides[activeThreadContact],
                                    customPrompt: val,
                                  },
                                },
                              }));
                            }
                          }}
                          placeholder="Custom instructions for this specific contact or group (autosaves in 2s)..."
                          className="glass-input w-full rounded-lg p-2.5 text-xs text-white"
                        />
                      </div>
                    )}

                    {activeThreadSummary && (
                      <div className="mt-3 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 p-3 text-xs">
                        <div className="flex items-center justify-between gap-2 text-[#38BDF8]">
                          <span className="font-semibold">Saved Conversation Summary</span>
                          <span className="font-mono text-[10px]">
                            {new Date(activeThreadSummary.updatedAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap leading-relaxed text-zinc-200">
                          {activeThreadSummary.summary}
                        </p>
                      </div>
                    )}

                    <div className="my-4 max-h-[340px] min-h-[210px] space-y-3 overflow-y-auto pr-1 text-sm">
                      {activeThreadContact === '__new__' ? (
                        <p className="py-12 text-center text-zinc-400">
                          Enter a WhatsApp number above and type your message below to send directly.
                        </p>
                      ) : activeThreadMessages.length === 0 ? (
                        <p className="py-12 text-center text-zinc-400">No messages in this thread yet.</p>
                      ) : (
                        activeThreadMessages.map((m) => (
                          <div
                            key={m.id}
                            className={`flex ${m.direction === 'outbound' ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[88%] rounded-2xl px-4 py-2.5 ${
                                m.direction === 'outbound'
                                  ? 'border border-[#10B981]/40 bg-[#10B981]/10 text-zinc-100'
                                  : 'border border-white/10 bg-white/[0.04] text-zinc-200'
                              }`}
                            >
                              <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                              <p className="mt-1 text-right font-mono text-[11px] tabular-nums text-zinc-400">
                                {m.direction === 'outbound' ? 'Sent · ' : 'Received · '}
                                {new Date(m.createdAt).toLocaleTimeString()}
                              </p>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    <form onSubmit={sendWhatsAppReply} className="space-y-2 border-t border-white/10 pt-3">
                      {msgError && (
                        <p className="rounded-lg border border-red-900/60 bg-red-950/35 px-3 py-2 text-xs text-red-400">
                          {msgError}
                        </p>
                      )}
                      <div className="flex gap-2">
                        <input
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder={
                            waStatus === 'connected'
                              ? 'Type a manual WhatsApp reply...'
                              : 'Connect WhatsApp first to send messages directly'
                          }
                          className="glass-input min-w-0 flex-1 rounded-xl px-3.5 py-2.5 text-sm text-white"
                        />
                        <button
                          type="submit"
                          disabled={
                            sendingMsg ||
                            !replyText.trim() ||
                            (activeThreadContact === '__new__' && !newRecipient.trim())
                          }
                          className="neon-glow-btn inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[#10B981] px-4 py-2 text-sm font-semibold text-[#04120B] disabled:opacity-40"
                        >
                          <Send className="h-4 w-4" />
                          <span>{sendingMsg ? 'Sending...' : 'Send'}</span>
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              ) : filteredMessages.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-base text-zinc-400">
                    {recentMessages.length === 0
                      ? 'No messages recorded for your bot yet.'
                      : 'No messages match your filter.'}
                  </p>
                  {recentMessages.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setTab('whatsapp')}
                      className="neon-glow-btn mt-4 min-h-[44px] rounded-xl bg-[#10B981] px-5 py-2.5 text-sm font-semibold text-[#04120B]"
                    >
                      Connect WhatsApp
                    </button>
                  )}
                </div>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/10 text-zinc-500">
                      <tr>
                        <th className="py-2.5 pr-4">Direction</th>
                        <th className="py-2.5 pr-4">Contact</th>
                        <th className="py-2.5 pr-4">Message</th>
                        <th className="py-2.5 text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filteredMessages.map((m) => (
                        <tr key={m.id}>
                          <td
                            className={`py-2.5 pr-4 font-mono font-medium ${
                              m.direction === 'inbound' ? 'text-[#38BDF8]' : 'text-[#34D399]'
                            }`}
                          >
                            {m.direction.toUpperCase()}
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-zinc-300">
                            {formatContactLabel(m.remoteJid).label}
                          </td>
                          <td className="py-2.5 pr-4 text-zinc-200">{m.content}</td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-zinc-500">
                            {new Date(m.createdAt).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            </div>
          )}

          {tab === 'billing' && (
            <div className="space-y-6">
              <section className="neon-glow-card rounded-2xl p-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-white">
                      Plans &amp; Instant M-Pesa Reconnection
                    </h2>
                    <p className="mt-0.5 text-sm text-zinc-400">
                      Your Free Plan is included automatically on signup. Pay via M-Pesa — get reconnected instantly.
                    </p>
                  </div>
                  {!lipwaConfigured && (
                    <a
                      href={WHATSAPP_SUPPORT_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-amber-300 hover:underline"
                    >
                      M-Pesa checkout activating soon · Need help? WhatsApp +254 746 100 508
                    </a>
                  )}
                </div>

                <div className="mt-4 max-w-sm">
                  <label className="mb-1.5 block text-sm text-zinc-300">
                    M-Pesa Phone Number (for paid upgrades)
                  </label>
                  <input
                    type="tel"
                    placeholder="0712345678 or 254712345678"
                    value={mpesaPhone}
                    onChange={(e) => setMpesaPhone(e.target.value)}
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono text-base text-white"
                  />
                </div>

                {payNotice && (
                  <p className="mt-4 rounded-xl border border-[#10B981]/40 bg-[#0D121A]/85 px-4 py-3 text-sm text-[#34D399]">
                    {payNotice}
                  </p>
                )}

                <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  {plans.map((p) => {
                    const isFree = p.priceKes <= 0;
                    return (
                      <div
                        key={p.id}
                        className={`flex flex-col justify-between rounded-xl border p-4 ${
                          isFree
                            ? 'border-[#10B981]/35 bg-[#10B981]/[0.06]'
                            : 'border-white/10 bg-[#0D121A]/85'
                        }`}
                      >
                        <div>
                          <p className="text-base font-semibold text-white">{p.name}</p>
                          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#34D399]">
                            {isFree ? 'FREE' : `KES ${p.priceKes.toLocaleString()}`}{' '}
                            <span className="text-xs font-normal text-zinc-400">
                              / {p.durationDays}d
                            </span>
                          </p>
                          <p className="mt-2 text-sm text-zinc-300">{p.description}</p>
                          <p className="mt-1.5 font-mono text-xs text-zinc-400">
                            Up to {p.monthlyMessageLimit.toLocaleString()} replies
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={payingPlanId !== null}
                          onClick={() => initiatePayment(p)}
                          className="neon-glow-btn mt-4 min-h-[44px] w-full rounded-xl bg-[#10B981] py-2.5 text-sm font-semibold text-[#04120B] disabled:opacity-50"
                        >
                          {payingPlanId === p.id
                            ? isFree
                              ? 'Activating...'
                              : 'Waiting for M-Pesa...'
                            : isFree
                              ? 'Activate Free Plan'
                              : 'Pay via M-Pesa'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="glass-card rounded-2xl p-6">
                <h3 className="border-b border-white/10 pb-3 text-sm font-semibold text-white">
                  Account Settings &amp; Usage Summary
                </h3>
                <div className="mt-4 grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5">
                    <p className="text-zinc-400">Account Profile</p>
                    <p className="mt-1 font-semibold text-white">{user.fullName}</p>
                    <p className="mt-0.5 font-mono text-zinc-400">
                      {user.phone ? `+${user.phone}` : user.email || 'Active Account'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5">
                    <p className="text-zinc-400">Message Volume</p>
                    <p className="mt-1 font-mono text-base font-semibold text-[#34D399]">
                      {recentMessages.length} synced
                    </p>
                    <p className="mt-0.5 font-mono text-zinc-400">
                      {recentMessages.filter((m) => m.direction === 'inbound').length} inbound ·{' '}
                      {recentMessages.filter((m) => m.direction === 'outbound').length} outbound
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5">
                    <p className="text-zinc-400">Long-Term Memory</p>
                    <p className="mt-1 font-mono text-base font-semibold text-[#38BDF8]">
                      {knowledgeDocs.filter((d) => d.status === 'ready').length} docs
                    </p>
                    <p className="mt-0.5 font-mono text-zinc-400">
                      {Object.keys(personalityStudio.conversationSummaries).length} chat summaries ·{' '}
                      {Object.keys(personalityStudio.contactOverrides).length} contact rules
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5">
                    <p className="text-zinc-400">Subscription Status</p>
                    <p className="mt-1 font-mono text-base font-semibold text-[#34D399]">
                      {subStatus === 'pending_trial' ? 'FREE ACTIVE' : subStatus.replace(/_/g, ' ').toUpperCase()}
                    </p>
                    <p className="mt-0.5 font-mono text-zinc-400">
                      {subEnd ? `Renews ${new Date(subEnd).toLocaleDateString()}` : 'Always-On Trial/Free Tier'}
                    </p>
                  </div>
                </div>
              </section>

              <section className="glass-card rounded-2xl p-6">
                <h3 className="border-b border-white/10 pb-3 text-sm font-semibold text-white">
                  Your Payment History
                </h3>
                {paymentHistory.length === 0 ? (
                  <p className="pt-4 text-xs text-zinc-500">No payments made yet.</p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-white/10 text-zinc-500">
                        <tr>
                          <th className="py-2">Date</th>
                          <th>Phone</th>
                          <th>Receipt</th>
                          <th className="text-right">Amount</th>
                          <th className="text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {paymentHistory.map((p) => (
                          <tr key={p.id}>
                            <td className="py-2.5 font-mono tabular-nums text-zinc-400">
                              {new Date(p.createdAt).toLocaleDateString()}
                            </td>
                            <td className="font-mono text-zinc-300">{p.phone}</td>
                            <td className="font-mono text-zinc-300">{p.receiptNumber || '—'}</td>
                            <td className="text-right font-mono tabular-nums text-white">
                              KES {p.amountKes.toLocaleString()}
                            </td>
                            <td
                              className={`text-right font-mono font-semibold ${
                                p.status === 'CONFIRMED' ? 'text-[#34D399]' : 'text-zinc-400'
                              }`}
                            >
                              <div className="inline-flex items-center gap-2">
                                <span>{p.status}</span>
                                {(p.status === 'PENDING' || p.status === 'TIMEOUT') && (
                                  <button
                                    type="button"
                                    onClick={() => void checkPaymentStatus(p.id)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-xs font-normal text-[#34D399] hover:border-[#10B981]"
                                  >
                                    <RefreshCw className="h-3 w-3" /> Verify M-Pesa
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
          {tab === 'settings' && (
            <div className="space-y-4 sm:space-y-6">
              {mustSetPassword && (
                <div className="rounded-2xl border border-[#10B981]/45 bg-[#10B981]/12 p-4 text-sm text-[#34D399]">
                  <p className="font-semibold text-white">WhatsApp recovery verified — set your new password</p>
                  <p className="mt-1 text-xs text-slate-200">
                    You are signed in for 25 days. Create a new password below so you can sign in normally anytime.
                  </p>
                </div>
              )}

              <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
                {/* Change / Set Password Card */}
                <section className="neon-glow-card rounded-2xl p-4 sm:p-6">
                  <div className="flex items-center gap-3 border-b border-white/10 pb-3.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#10B981]/30 bg-[#10B981]/10 text-[#34D399]">
                      <KeyRound className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="font-display text-base font-semibold text-white sm:text-lg">
                        {mustSetPassword ? 'Set New Account Password' : 'Change Password'}
                      </h2>
                      <p className="text-xs text-slate-400">
                        {mustSetPassword
                          ? 'No old password required right now.'
                          : 'Keep your workspace protected while staying signed in for 25 days.'}
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleChangePassword} className="mt-4 space-y-3.5">
                    {!mustSetPassword && (
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-slate-300">
                          Current Password
                        </label>
                        <div className="relative">
                          <Lock className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-slate-500" />
                          <input
                            type="password"
                            required
                            autoComplete="current-password"
                            placeholder="Enter current password"
                            value={currentPassword}
                            onChange={(e) => setCurrentPassword(e.target.value)}
                            className="glass-input min-h-[44px] w-full rounded-xl py-2.5 pr-4 pl-10 text-sm text-white placeholder:text-slate-500"
                          />
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">New Password</label>
                      <div className="relative">
                        <KeyRound className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-slate-500" />
                        <input
                          type="password"
                          required
                          minLength={6}
                          autoComplete="new-password"
                          placeholder="At least 6 characters"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          className="glass-input min-h-[44px] w-full rounded-xl py-2.5 pr-4 pl-10 text-sm text-white placeholder:text-slate-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-300">
                        Confirm New Password
                      </label>
                      <div className="relative">
                        <Lock className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-slate-500" />
                        <input
                          type="password"
                          required
                          minLength={6}
                          autoComplete="new-password"
                          placeholder="Re-enter new password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          className="glass-input min-h-[44px] w-full rounded-xl py-2.5 pr-4 pl-10 text-sm text-white placeholder:text-slate-500"
                        />
                      </div>
                    </div>

                    {pwError && (
                      <p className="rounded-xl border border-red-900/60 bg-red-950/35 px-3.5 py-2.5 text-xs text-red-400">
                        {pwError}
                      </p>
                    )}

                    {pwNotice && (
                      <p className="rounded-xl border border-[#10B981]/35 bg-[#10B981]/12 px-3.5 py-2.5 text-xs text-[#34D399]">
                        {pwNotice}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={pwSaving}
                      className="neon-glow-btn inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#10B981] px-4 py-2.5 text-sm font-semibold text-[#04120B] hover:bg-[#34D399] disabled:opacity-50"
                    >
                      {pwSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      {pwSaving ? 'Saving Password...' : mustSetPassword ? 'Save New Password' : 'Update Password'}
                    </button>
                  </form>
                </section>

                {/* Relink Last Connected WhatsApp Device Card */}
                <section className="glass-card flex flex-col justify-between rounded-2xl p-4 sm:p-6">
                  <div>
                    <div className="flex items-center gap-3 border-b border-white/10 pb-3.5">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#38BDF8]/30 bg-[#38BDF8]/10 text-[#38BDF8]">
                        <Smartphone className="h-5 w-5" />
                      </div>
                      <div>
                        <h2 className="font-display text-base font-semibold text-white sm:text-lg">
                          Relink Last WhatsApp Device
                        </h2>
                        <p className="text-xs text-slate-400">
                          Reconnect quickly using your saved WhatsApp number.
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 space-y-2.5 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">Saved Device Number</span>
                        <span className="font-mono font-semibold text-white">
                          {waLastPhone || user.phone ? `+${waLastPhone || user.phone}` : 'Not linked yet'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">Connection Status</span>
                        <span
                          className={`font-mono font-semibold uppercase ${
                            waStatus === 'connected' ? 'text-[#34D399]' : 'text-amber-300'
                          }`}
                        >
                          {waStatus.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">Last Linked</span>
                        <span className="font-mono text-slate-300">
                          {waLastConnectedAt ? new Date(waLastConnectedAt).toLocaleString() : 'Ready to pair'}
                        </span>
                      </div>
                    </div>

                    {relinkError && (
                      <p className="mt-3 rounded-xl border border-red-900/60 bg-red-950/35 px-3.5 py-2.5 text-xs text-red-400">
                        {relinkError}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                    <button
                      type="button"
                      disabled={relinkingWa}
                      onClick={() => void handleRelinkLastDevice()}
                      className="neon-glow-btn inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#10B981] px-4 py-2.5 text-xs font-semibold text-[#04120B] hover:bg-[#34D399] disabled:opacity-50"
                    >
                      {relinkingWa ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                      {relinkingWa
                        ? 'Requesting Code...'
                        : waLastPhone || user.phone
                          ? `Relink +${waLastPhone || user.phone}`
                          : 'Link WhatsApp Device'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTab('whatsapp');
                        setWaSubView('device');
                      }}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-xs font-semibold text-slate-200 hover:border-[#38BDF8] hover:text-[#38BDF8]"
                    >
                      Open Linker / QR
                    </button>
                  </div>
                </section>
              </div>

              {/* Account Info, Mobile Preferences & App Controls */}
              <section className="glass-card rounded-2xl p-4 sm:p-6">
                <h3 className="border-b border-white/10 pb-3 text-sm font-semibold text-white">
                  Account, Display &amp; Mobile App Settings
                </h3>

                <div className="mt-4 grid gap-3 text-xs sm:grid-cols-3">
                  <div className="rounded-xl border border-white/10 bg-[#0D121A]/80 p-3.5">
                    <p className="text-slate-400">Signed-In User</p>
                    <p className="mt-1 font-semibold text-white">{user.fullName}</p>
                    <p className="mt-0.5 font-mono text-slate-400">
                      {user.phone ? `+${user.phone}` : user.email || 'Active'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#0D121A]/80 p-3.5">
                    <p className="text-slate-400">Session Persistence</p>
                    <p className="mt-1 font-mono font-semibold text-[#34D399]">25 Days Remembered</p>
                    <p className="mt-0.5 text-slate-400">Auto-refreshed across reloads &amp; Android</p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#0D121A]/80 p-3.5">
                    <p className="text-slate-400">Active Plan</p>
                    <p className="mt-1 font-mono font-semibold text-[#38BDF8]">
                      {subStatus === 'pending_trial' ? 'FREE ACTIVE' : subStatus.replace(/_/g, ' ').toUpperCase()}
                    </p>
                    <p className="mt-0.5 text-slate-400">
                      {subEnd ? `Renews ${new Date(subEnd).toLocaleDateString()}` : 'Always-On Trial/Free Tier'}
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <TextSizeControl />
                    <PWAInstallButton />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onOpenAdmin && (
                      <button
                        type="button"
                        onClick={onOpenAdmin}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#10B981]/35 bg-[#10B981]/10 px-3.5 py-2 text-xs font-semibold text-[#34D399] hover:bg-[#10B981]/20"
                      >
                        <ShieldCheck className="h-4 w-4" /> Open Admin Console
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onLogout}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-900/60 bg-red-950/30 px-4 py-2 text-xs font-semibold text-red-300 hover:bg-red-950/60"
                    >
                      <LogOut className="h-4 w-4" /> Sign Out
                    </button>
                  </div>
                </div>
              </section>
            </div>
          )}
        </main>
      </div>

      {/* Telegram-Style Mobile Bottom Navigation */}
      <MobileBottomNav
        activeKey={tab}
        onSelect={(key) => setTab(key as TabKey)}
        items={navItems.map((n) => ({
          key: n.key,
          label: n.shortLabel,
          icon: n.icon,
          badge:
            n.key === 'train' && knowledgeDocs.length > 0
              ? knowledgeDocs.length
              : n.key === 'activity' && recentMessages.length > 0
                ? recentMessages.length
                : undefined,
        }))}
      />
    </div>
  );
}
