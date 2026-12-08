import { useState } from 'react';
import {
  BookmarkPlus,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Globe,
  HelpCircle,
  Loader2,
  Plus,
  ShieldAlert,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import {
  CUSTOMIZATION_CARD_DEFINITIONS,
  PERSONALITY_ARCHETYPES,
  PERSONALITY_SLIDER_META,
  STUDIO_PRESETS,
  type BotCompletionItem,
  type BotCompletionSummary,
  type BotCustomizationCards,
  type CustomizationCardDefinition,
  type PersonalityStudioConfig,
  type StudioPresetDefinition,
  type TraitSliderValues,
} from '../../shared/botTypes';
import { apiFetch } from '../lib/api';

interface PersonaPreset {
  id: string;
  name: string;
  tagline: string;
  tone: string;
  systemPrompt: string;
}

interface AiModel {
  id: string;
  name: string;
}

interface PersonalityStudioProps {
  botName: string;
  setBotName: (v: string) => void;
  personaPreset: string;
  setPersonaPreset: (v: string) => void;
  systemPrompt: string;
  setSystemPrompt: (v: string) => void;
  tone: string;
  setTone: (v: string) => void;
  language: string;
  setLanguage: (v: string) => void;
  responseLength: 'concise' | 'balanced' | 'detailed';
  setResponseLength: (v: 'concise' | 'balanced' | 'detailed') => void;
  welcomeMessage: string;
  setWelcomeMessage: (v: string) => void;
  signature: string;
  setSignature: (v: string) => void;
  commandPrefix: string;
  setCommandPrefix: (v: string) => void;
  enableWebSearch: boolean;
  setEnableWebSearch: (v: boolean) => void;
  enableUrlDownload: boolean;
  setEnableUrlDownload: (v: boolean) => void;
  enableGroupReplies: boolean;
  setEnableGroupReplies: (v: boolean) => void;
  modelId: string;
  setModelId: (v: string) => void;
  maxHistoryMessages: number;
  setMaxHistoryMessages: (v: number) => void;
  autoReplyEnabled: boolean;
  setAutoReplyEnabled: (v: boolean) => void;
  emergencyStop: boolean;
  setEmergencyStop: (v: boolean | ((prev: boolean) => boolean)) => void;
  studio: PersonalityStudioConfig;
  setStudio: (updater: (prev: PersonalityStudioConfig) => PersonalityStudioConfig) => void;
  completion: BotCompletionSummary;
  personaPresets: PersonaPreset[];
  models: AiModel[];
  availableOpenRouterChips: string[];
  aiReadyLabel: string;
  autoSaveState: 'idle' | 'saving' | 'saved' | 'offline';
  savingConfig: boolean;
  configNotice: string;
  configError: string;
  onSaveManual: (e: React.FormEvent) => void;
  onApplyQuickPreset: (preset: PersonaPreset) => void;
  onOpenCreator: () => void;
  onOpenPlayground: () => void;
  onOpenTrainTab: () => void;
  onOpenWhatsAppTab: () => void;
  onSnapshotSaved: () => Promise<void> | void;
}

export default function PersonalityStudio({
  botName,
  setBotName,
  personaPreset,
  systemPrompt,
  setSystemPrompt,
  tone,
  setTone,
  language,
  setLanguage,
  responseLength,
  setResponseLength,
  welcomeMessage,
  setWelcomeMessage,
  signature,
  setSignature,
  commandPrefix,
  setCommandPrefix,
  enableWebSearch,
  setEnableWebSearch,
  enableUrlDownload,
  setEnableUrlDownload,
  enableGroupReplies,
  setEnableGroupReplies,
  modelId,
  setModelId,
  maxHistoryMessages,
  setMaxHistoryMessages,
  autoReplyEnabled,
  setAutoReplyEnabled,
  emergencyStop,
  setEmergencyStop,
  studio,
  setStudio,
  completion,
  personaPresets,
  models,
  availableOpenRouterChips,
  aiReadyLabel,
  autoSaveState,
  savingConfig,
  configNotice,
  configError,
  onSaveManual,
  onApplyQuickPreset,
  onOpenCreator,
  onOpenPlayground,
  onOpenTrainTab,
  onOpenWhatsAppTab,
  onSnapshotSaved,
}: PersonalityStudioProps) {
  const [cardFilter, setCardFilter] = useState<'All' | 'Identity' | 'Voice & Culture' | 'Behavior' | 'Knowledge'>(
    'All'
  );
  const [editingCardKey, setEditingCardKey] = useState<keyof BotCustomizationCards | null>(null);
  const [newListEntry, setNewListEntry] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [studioMode, setStudioMode] = useState<'simple' | 'full'>('simple');
  const [ignoreInput, setIgnoreInput] = useState('');

  const [randomizing, setRandomizing] = useState(false);
  const [randomProposal, setRandomProposal] = useState<{
    presetLabel: string;
    botNameSuggestion: string;
    tone: string;
    language: string;
    responseLength: 'concise' | 'balanced' | 'detailed';
    studio: PersonalityStudioConfig;
    previewPitch: string;
  } | null>(null);

  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [studioBanner, setStudioBanner] = useState('');

  function handleCompletionClick(item: BotCompletionItem) {
    if (item.key === 'knowledge') onOpenTrainTab();
    else if (item.key === 'sandbox') onOpenPlayground();
    else if (item.key === 'whatsapp') onOpenWhatsAppTab();
    else setShowAdvanced(true);
  }

  function applyStudioPreset(preset: StudioPresetDefinition) {
    setTone(preset.tone);
    setLanguage(preset.language);
    setResponseLength(preset.responseLength);
    setStudio((prev) => ({
      ...prev,
      activePresetId: preset.id,
      archetypeWeights: { ...preset.archetypeWeights },
      traitSliders: { ...preset.traitSliders },
      cards: {
        ...prev.cards,
        ...preset.cardsPatch,
      },
    }));
    setStudioBanner(`Loaded "${preset.name}" preset — sliders, archetypes, and tone updated. Autosaves in 2s.`);
  }

  function toggleArchetype(id: string) {
    setStudio((prev) => {
      const current = prev.archetypeWeights[id] || 0;
      const nextWeights = { ...prev.archetypeWeights };
      if (current > 0) {
        delete nextWeights[id];
      } else {
        nextWeights[id] = 65;
      }
      return {
        ...prev,
        activePresetId: 'custom',
        archetypeWeights: nextWeights,
      };
    });
  }

  function setArchetypeWeight(id: string, val: number) {
    setStudio((prev) => {
      const nextWeights = { ...prev.archetypeWeights };
      if (val <= 0) delete nextWeights[id];
      else nextWeights[id] = val;
      return {
        ...prev,
        activePresetId: 'custom',
        archetypeWeights: nextWeights,
      };
    });
  }

  function setSliderValue(key: keyof TraitSliderValues, val: number) {
    setStudio((prev) => ({
      ...prev,
      activePresetId: 'custom',
      traitSliders: {
        ...prev.traitSliders,
        [key]: val,
      },
    }));
  }

  async function handleRandomize() {
    setRandomizing(true);
    setStudioBanner('');
    try {
      const res = await apiFetch<{
        proposal: {
          presetLabel: string;
          botNameSuggestion: string;
          tone: string;
          language: string;
          responseLength: 'concise' | 'balanced' | 'detailed';
          studio: PersonalityStudioConfig;
          previewPitch: string;
        };
      }>('/api/bot/randomize', { method: 'POST' });
      setRandomProposal(res.proposal);
    } catch {
      // ignore transient errors
    } finally {
      setRandomizing(false);
    }
  }

  function acceptRandomProposal() {
    if (!randomProposal) return;
    setTone(randomProposal.tone);
    setLanguage(randomProposal.language);
    setResponseLength(randomProposal.responseLength);
    setStudio((prev) => ({
      ...randomProposal.studio,
      trainingNotes: prev.trainingNotes,
      completionMeta: prev.completionMeta,
    }));
    setStudioBanner(`Applied randomized mix: ${randomProposal.presetLabel}`);
    setRandomProposal(null);
  }

  async function handleSaveSnapshot() {
    const clean = snapshotLabel.trim() || `Snapshot ${new Date().toLocaleTimeString()}`;
    setSavingSnapshot(true);
    try {
      await apiFetch('/api/bot/versions', {
        method: 'POST',
        body: JSON.stringify({ label: clean }),
      });
      setSnapshotLabel('');
      setStudioBanner(`Saved "${clean}" to comparison snapshots.`);
      await onSnapshotSaved();
    } catch {
      // handled gracefully
    } finally {
      setSavingSnapshot(false);
    }
  }

  const editingDef: CustomizationCardDefinition | undefined = editingCardKey
    ? CUSTOMIZATION_CARD_DEFINITIONS.find((c) => c.key === editingCardKey)
    : undefined;

  const activeArchetypePairs = Object.entries(studio.archetypeWeights)
    .filter(([, w]) => w > 0)
    .sort((a, b) => b[1] - a[1]);

  const filteredCards =
    cardFilter === 'All'
      ? CUSTOMIZATION_CARD_DEFINITIONS
      : CUSTOMIZATION_CARD_DEFINITIONS.filter((c) => c.category === cardFilter);

  return (
    <div className="space-y-6">
      {/* Bot Completion Tracker + Quick Guided Entry */}
      <section className="neon-glow-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#34D399]">
              Bot Completion Tracker
            </p>
            <div className="mt-0.5 flex items-baseline gap-3">
              <h2 className="font-display text-lg font-semibold text-white">
                {botName || 'Your Assistant'} Readiness
              </h2>
              <span className="font-mono text-base font-bold tabular-nums text-[#34D399]">
                {completion.percent}%
              </span>
              <span className="font-mono text-xs tabular-nums text-zinc-400">
                ({completion.completedCount} / {completion.totalCount} ready)
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenCreator}
              className="neon-glow-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#10B981] px-4 py-2 text-xs font-semibold text-[#04120B]"
            >
              <Wand2 className="h-3.5 w-3.5" /> Guided AI Bot Creator
            </button>
            <button
              type="button"
              onClick={handleRandomize}
              disabled={randomizing}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-4 py-2 text-xs font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/20 disabled:opacity-50"
            >
              {randomizing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Shuffle className="h-3.5 w-3.5" />}
              Randomize Personality
            </button>
          </div>
        </div>

        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-[#10B981] transition-all duration-300"
            style={{ width: `${completion.percent}%` }}
          />
        </div>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          {completion.items.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => handleCompletionClick(item)}
              className={`flex flex-col justify-between rounded-xl border p-3 text-left transition-colors ${
                item.completed
                  ? 'border-[#10B981]/30 bg-[#10B981]/[0.06]'
                  : 'border-white/10 bg-[#0D121A]/85 hover:border-white/25'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">{item.label}</span>
                <CheckCircle2
                  className={`h-4 w-4 shrink-0 ${item.completed ? 'text-[#34D399]' : 'text-zinc-600'}`}
                />
              </div>
              <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-zinc-400">{item.detail}</p>
            </button>
          ))}
        </div>

        {randomProposal && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#38BDF8]/40 bg-[#080B10]/90 p-4 text-xs">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-semibold text-[#38BDF8]">
                Random Blend · {randomProposal.presetLabel}
              </p>
              <p className="text-white">{randomProposal.studio.cards.personalitySummary}</p>
              <p className="text-zinc-400">{randomProposal.previewPitch}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={acceptRandomProposal}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-[#10B981] px-3.5 py-1.5 font-semibold text-[#04120B]"
              >
                <Check className="h-3.5 w-3.5" /> Apply Blend
              </button>
              <button
                type="button"
                onClick={() => void handleRandomize()}
                className="min-h-[38px] rounded-lg border border-white/15 px-3 py-1.5 text-zinc-300 hover:text-white"
              >
                Roll Again
              </button>
              <button
                type="button"
                onClick={() => setRandomProposal(null)}
                className="min-h-[38px] rounded-lg border border-white/15 px-3 py-1.5 text-zinc-400 hover:text-white"
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {studioBanner && (
          <p className="mt-3 text-xs text-[#34D399]">{studioBanner}</p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
          <div className="flex rounded-xl border border-white/10 bg-[#0D121A]/85 p-1 text-xs">
            <button
              type="button"
              onClick={() => setStudioMode('simple')}
              className={`min-h-[36px] rounded-lg px-3.5 py-1.5 font-semibold transition-colors ${
                studioMode === 'simple' ? 'bg-[#10B981] text-[#04120B]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Simple Setup
            </button>
            <button
              type="button"
              onClick={() => setStudioMode('full')}
              className={`min-h-[36px] rounded-lg px-3.5 py-1.5 font-semibold transition-colors ${
                studioMode === 'full' ? 'bg-[#10B981] text-[#04120B]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Full Studio (Archetypes, Sliders &amp; 20 Cards)
            </button>
          </div>
          <span className="font-mono text-[11px] text-zinc-400">
            {autoSaveState === 'offline'
              ? 'Saved offline'
              : autoSaveState === 'saving'
                ? 'Autosaving...'
                : 'Autosaves every 2s'}
          </span>
        </div>
      </section>

      {studioMode === 'simple' && (
        <section className="glass-card space-y-4 rounded-2xl p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <h3 className="font-display text-base font-semibold text-white">Quick AI &amp; Reply Setup</h3>
              <p className="text-xs text-zinc-400">
                Essential bot identity, model, short natural reply controls, and quiet hours in one place.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEmergencyStop((v) => !v)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
                emergencyStop
                  ? 'bg-red-600 text-white'
                  : 'border border-white/15 bg-[#0D121A]/85 text-zinc-300 hover:border-red-900/60'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {emergencyStop ? 'Replies Paused' : 'Pause All Replies'}
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs text-zinc-400">Assistant Name</label>
              <input
                value={botName}
                onChange={(e) => setBotName(e.target.value)}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-zinc-400">AI Model (Admin Pool / OpenRouter)</label>
              <select
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="glass-input w-full rounded-xl px-3 py-2.5 text-sm text-white"
              >
                <option value="auto">Auto (Best Active AI Engine)</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name || m.id}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs text-zinc-400">Reply Tone</label>
              <select
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
              >
                <option value="friendly">Friendly &amp; Natural</option>
                <option value="professional">Professional</option>
                <option value="concise">Short &amp; Direct</option>
                <option value="sales">Sales &amp; Bookings</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-zinc-400">Language</label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
              >
                <option value="Auto-detect">Auto-detect</option>
                <option value="English">English</option>
                <option value="Swahili">Swahili</option>
                <option value="English & Swahili">English + Swahili</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-zinc-400">Reply Length</label>
              <select
                value={responseLength}
                onChange={(e) => setResponseLength(e.target.value as 'concise' | 'balanced' | 'detailed')}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
              >
                <option value="concise">Short Human Replies</option>
                <option value="balanced">Balanced</option>
                <option value="detailed">Detailed</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-zinc-400">What Should Your Assistant Know &amp; Do?</label>
            <textarea
              rows={4}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="e.g. You assist customers of my Nairobi store. Keep replies short, warm, and accurate..."
              className="glass-input w-full rounded-xl p-3 text-sm text-white"
            />
          </div>

          <div className="grid gap-2.5 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
              <input
                type="checkbox"
                checked={autoReplyEnabled}
                onChange={(e) => setAutoReplyEnabled(e.target.checked)}
                className="accent-[#10B981]"
              />
              <Bot className="h-3.5 w-3.5 text-[#34D399]" />
              Auto-Reply to Direct Chats
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
              <input
                type="checkbox"
                checked={enableGroupReplies}
                onChange={(e) => setEnableGroupReplies(e.target.checked)}
                className="accent-[#10B981]"
              />
              <Users className="h-3.5 w-3.5 text-[#34D399]" />
              Reply in WhatsApp Groups
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
              <input
                type="checkbox"
                checked={enableWebSearch}
                onChange={(e) => setEnableWebSearch(e.target.checked)}
                className="accent-[#10B981]"
              />
              <Globe className="h-3.5 w-3.5 text-[#34D399]" />
              Live Web Search ({commandPrefix}search)
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
              <input
                type="checkbox"
                checked={enableUrlDownload}
                onChange={(e) => setEnableUrlDownload(e.target.checked)}
                className="accent-[#10B981]"
              />
              <Download className="h-3.5 w-3.5 text-[#34D399]" />
              Link &amp; Media Helper ({commandPrefix}dl)
            </label>
          </div>

          {/* Automation: Quiet Hours & Ignored Numbers */}
          <div className="space-y-3 rounded-xl border border-white/10 bg-[#0D121A]/85 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex cursor-pointer items-center gap-2 font-semibold text-white">
                <input
                  type="checkbox"
                  checked={studio.automationRules.quietHoursEnabled}
                  onChange={(e) =>
                    setStudio((prev) => ({
                      ...prev,
                      automationRules: { ...prev.automationRules, quietHoursEnabled: e.target.checked },
                    }))
                  }
                  className="accent-[#10B981]"
                />
                Quiet Hours (Pause Auto-Replies Overnight)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="time"
                  value={studio.automationRules.quietStart}
                  onChange={(e) =>
                    setStudio((prev) => ({
                      ...prev,
                      automationRules: { ...prev.automationRules, quietStart: e.target.value },
                    }))
                  }
                  className="glass-input rounded-lg px-2 py-1 font-mono text-xs text-white"
                />
                <span className="text-zinc-500">to</span>
                <input
                  type="time"
                  value={studio.automationRules.quietEnd}
                  onChange={(e) =>
                    setStudio((prev) => ({
                      ...prev,
                      automationRules: { ...prev.automationRules, quietEnd: e.target.value },
                    }))
                  }
                  className="glass-input rounded-lg px-2 py-1 font-mono text-xs text-white"
                />
              </div>
            </div>

            <div className="border-t border-white/10 pt-3">
              <p className="mb-2 text-zinc-400">Ignored Numbers (Bot will never auto-reply to these numbers)</p>
              <div className="flex flex-wrap gap-1.5">
                {studio.automationRules.ignoreNumbers.map((num) => (
                  <span
                    key={num}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#0D121A]/85 px-2.5 py-1 font-mono text-[11px] text-zinc-200"
                  >
                    {num}
                    <button
                      type="button"
                      onClick={() =>
                        setStudio((prev) => ({
                          ...prev,
                          automationRules: {
                            ...prev.automationRules,
                            ignoreNumbers: prev.automationRules.ignoreNumbers.filter((x) => x !== num),
                          },
                        }))
                      }
                      aria-label={`Remove ${num}`}
                    >
                      <X className="h-3 w-3 text-zinc-400 hover:text-red-400" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                <input
                  value={ignoreInput}
                  onChange={(e) => setIgnoreInput(e.target.value)}
                  placeholder="e.g. 254712345678"
                  className="glass-input flex-1 rounded-xl px-3 py-1.5 font-mono text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = ignoreInput.trim();
                    if (!clean) return;
                    setStudio((prev) => ({
                      ...prev,
                      automationRules: {
                        ...prev.automationRules,
                        ignoreNumbers: prev.automationRules.ignoreNumbers.includes(clean)
                          ? prev.automationRules.ignoreNumbers
                          : [...prev.automationRules.ignoreNumbers, clean],
                      },
                    }));
                    setIgnoreInput('');
                  }}
                  className="rounded-xl border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-[#34D399] hover:border-[#10B981]"
                >
                  + Ignore
                </button>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingConfig}
              onClick={(e) => onSaveManual(e as unknown as React.FormEvent)}
              className="neon-glow-btn min-h-[42px] rounded-xl bg-[#10B981] px-5 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-50"
            >
              {savingConfig ? 'Saving...' : 'Save Settings Now'}
            </button>
          </div>
          {configNotice && <p className="text-xs text-[#34D399]">{configNotice}</p>}
          {configError && <p className="text-xs text-red-400">{configError}</p>}
        </section>
      )}

      {studioMode === 'full' && (
      <>
      {/* One-Click Studio Presets */}
      <section className="glass-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3.5">
          <div>
            <h3 className="flex items-center gap-2 font-display text-base font-semibold text-white">
              <Sparkles className="h-4 w-4 text-[#34D399]" /> One-Click Personality Presets
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Start from a complete personality preset, then mix archetypes and sliders freely below.
            </p>
          </div>
          <span className="font-mono text-xs text-[#34D399]">{aiReadyLabel}</span>
        </div>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {STUDIO_PRESETS.map((preset) => {
            const active = studio.activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyStudioPreset(preset)}
                className={`rounded-xl p-3 text-left transition-all ${
                  active
                    ? 'neon-glow-card'
                    : 'border border-white/10 bg-[#0D121A]/85 hover:border-[#10B981]/40'
                }`}
              >
                <p className={`text-xs font-semibold ${active ? 'text-[#34D399]' : 'text-white'}`}>
                  {preset.name}
                </p>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-zinc-400">{preset.tagline}</p>
              </button>
            );
          })}
        </div>

        {personaPresets.length > 0 && (
          <div className="mt-4 border-t border-white/10 pt-4">
            <p className="mb-2 text-xs font-semibold text-zinc-300">Prompt Starter Templates</p>
            <div className="flex flex-wrap gap-2">
              {personaPresets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onApplyQuickPreset(p)}
                  className={`rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                    personaPreset === p.id
                      ? 'border-[#10B981] bg-[#10B981]/15 font-semibold text-[#34D399]'
                      : 'border-white/10 bg-[#0D121A]/85 text-zinc-300 hover:border-[#10B981]/40'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Archetype Blender (14 Interactive Archetype Cards) */}
      <section className="glass-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              Personality Archetype Mixer ({activeArchetypePairs.length} Active)
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Combine multiple archetypes and drag their intensity sliders (e.g. 70% Chill Friend + 60% Tech Nerd + 35% Sarcastic).
            </p>
          </div>
          {activeArchetypePairs.length > 0 && (
            <p className="font-mono text-xs tabular-nums text-[#34D399]">
              {activeArchetypePairs
                .slice(0, 3)
                .map(([id, pct]) => {
                  const found = PERSONALITY_ARCHETYPES.find((a) => a.id === id);
                  return `${pct}% ${found ? found.name.replace(/^The\s+/i, '') : id}`;
                })
                .join(' + ')}
            </p>
          )}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {PERSONALITY_ARCHETYPES.map((arch) => {
            const weight = studio.archetypeWeights[arch.id] || 0;
            const active = weight > 0;
            return (
              <div
                key={arch.id}
                className={`flex flex-col justify-between rounded-xl border p-3.5 transition-all ${
                  active
                    ? 'neon-glow-card'
                    : 'border-white/10 bg-[#0D121A]/85 hover:border-white/25'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleArchetype(arch.id)}
                  className="text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-semibold ${active ? 'text-[#34D399]' : 'text-white'}`}>
                      {arch.name}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-zinc-400">
                      {active ? `${weight}%` : 'Off'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-zinc-400">{arch.tagline}</p>
                  <p className="mt-2 rounded-lg bg-white/[0.03] px-2.5 py-1.5 text-[11px] italic text-zinc-300">
                    &ldquo;{arch.sampleLine}&rdquo;
                  </p>
                </button>

                {active && (
                  <div className="mt-3 pt-2 border-t border-white/10">
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={5}
                      value={weight}
                      onChange={(e) => setArchetypeWeight(arch.id, Number(e.target.value))}
                      aria-label={`${arch.name} blend percentage`}
                      className="w-full accent-[#10B981]"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 15 Continuous Personality Sliders */}
      <section className="glass-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3.5">
          <div>
            <h3 className="flex items-center gap-2 font-display text-base font-semibold text-white">
              <SlidersHorizontal className="h-4 w-4 text-[#38BDF8]" /> 15 Voice &amp; Trait Dials
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Fine-tune humour, sarcasm, empathy, technical depth, slang/Sheng usage, and pacing.
            </p>
          </div>
          <span className="font-mono text-xs text-zinc-400">Autosaves every 2s</span>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PERSONALITY_SLIDER_META.map((meta) => {
            const val = studio.traitSliders[meta.key];
            return (
              <div
                key={meta.key}
                className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-white">{meta.label}</span>
                  <span className="font-mono font-semibold tabular-nums text-[#34D399]">{val}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={val}
                  onChange={(e) => setSliderValue(meta.key, Number(e.target.value))}
                  aria-label={meta.label}
                  className="mt-2.5 w-full accent-[#10B981]"
                />
                <div className="mt-1 flex justify-between text-[10px] text-zinc-500">
                  <span>{meta.lowLabel}</span>
                  <span>{meta.highLabel}</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 20 Interactive Customization Cards */}
      <section className="glass-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              20 Personality &amp; Behaviour Cards
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Tap any card to customize expressions, music taste, memory rules, forbidden AI clichés, or starters.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {(['All', 'Identity', 'Voice & Culture', 'Behavior', 'Knowledge'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCardFilter(cat)}
                className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                  cardFilter === cat
                    ? 'bg-[#10B981] font-semibold text-[#04120B]'
                    : 'border border-white/10 bg-[#0D121A]/85 text-zinc-300 hover:border-white/30'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {filteredCards.map((def) => {
            const rawVal = studio.cards[def.key];
            const isFilled = Array.isArray(rawVal) ? rawVal.length > 0 : rawVal.trim().length > 0;
            const preview = Array.isArray(rawVal)
              ? rawVal.length > 0
                ? rawVal.slice(0, 3).join(' · ')
                : 'Not set yet — click to add'
              : rawVal.trim() || 'Not set yet — click to add';

            return (
              <button
                key={def.key}
                type="button"
                onClick={() => {
                  setEditingCardKey(def.key);
                  setNewListEntry('');
                }}
                className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition-colors ${
                  isFilled
                    ? 'border-white/15 bg-[#0D121A]/85 hover:border-[#10B981]/50'
                    : 'border-dashed border-white/10 bg-black/30 hover:border-[#38BDF8]/50'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{def.title}</span>
                    <span className="text-[10px] font-mono text-zinc-500">{def.category}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-zinc-400">{preview}</p>
                </div>
                <span className="mt-2.5 text-[11px] font-semibold text-[#34D399]">
                  {isFilled ? 'Edit →' : 'Configure →'}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Card Editor Modal */}
      {editingDef && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#080B10]/90 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="neon-glow-card w-full max-w-lg space-y-4 rounded-2xl p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <p className="font-mono text-[11px] uppercase text-[#34D399]">{editingDef.category}</p>
                <h4 className="font-display text-base font-semibold text-white">{editingDef.title}</h4>
                <p className="mt-0.5 text-xs text-zinc-400">{editingDef.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCardKey(null)}
                aria-label="Close card editor"
                className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {editingDef.kind === 'text' ? (
              <div className="space-y-3">
                <textarea
                  rows={4}
                  value={studio.cards[editingDef.key] as string}
                  onChange={(e) =>
                    setStudio((prev) => ({
                      ...prev,
                      cards: {
                        ...prev.cards,
                        [editingDef.key]: e.target.value,
                      },
                    }))
                  }
                  placeholder={editingDef.placeholder}
                  className="glass-input w-full rounded-xl p-3 text-sm text-white placeholder:text-zinc-600"
                />
                {editingDef.suggestions.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-zinc-400">One-Click Suggestions:</p>
                    <div className="flex flex-col gap-1.5">
                      {editingDef.suggestions.map((sug) => (
                        <button
                          key={sug}
                          type="button"
                          onClick={() =>
                            setStudio((prev) => ({
                              ...prev,
                              cards: {
                                ...prev.cards,
                                [editingDef.key]: sug,
                              },
                            }))
                          }
                          className="rounded-lg border border-white/10 bg-[#0D121A]/85 px-3 py-2 text-left text-xs text-zinc-300 hover:border-[#10B981]/50 hover:text-[#34D399]"
                        >
                          {sug}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {(studio.cards[editingDef.key] as string[]).map((item, i) => (
                    <span
                      key={`${item}-${i}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-1 text-xs text-[#34D399]"
                    >
                      <span>{item}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setStudio((prev) => ({
                            ...prev,
                            cards: {
                              ...prev.cards,
                              [editingDef.key]: (prev.cards[editingDef.key] as string[]).filter(
                                (_, idx) => idx !== i
                              ),
                            },
                          }))
                        }
                        aria-label={`Remove ${item}`}
                      >
                        <Trash2 className="h-3 w-3 text-zinc-300 hover:text-red-400" />
                      </button>
                    </span>
                  ))}
                </div>

                <div className="flex gap-2">
                  <input
                    value={newListEntry}
                    onChange={(e) => setNewListEntry(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const clean = newListEntry.trim();
                        if (!clean) return;
                        setStudio((prev) => {
                          const cur = prev.cards[editingDef.key] as string[];
                          if (cur.includes(clean)) return prev;
                          return {
                            ...prev,
                            cards: { ...prev.cards, [editingDef.key]: [...cur, clean] },
                          };
                        });
                        setNewListEntry('');
                      }
                    }}
                    placeholder={editingDef.placeholder}
                    className="glass-input flex-1 rounded-xl px-3 py-2 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = newListEntry.trim();
                      if (!clean) return;
                      setStudio((prev) => {
                        const cur = prev.cards[editingDef.key] as string[];
                        if (cur.includes(clean)) return prev;
                        return {
                          ...prev,
                          cards: { ...prev.cards, [editingDef.key]: [...cur, clean] },
                        };
                      });
                      setNewListEntry('');
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#10B981] px-3.5 py-2 text-xs font-semibold text-[#04120B]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add
                  </button>
                </div>

                {editingDef.suggestions.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-zinc-400">Quick Add:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {editingDef.suggestions.map((sug) => (
                        <button
                          key={sug}
                          type="button"
                          onClick={() =>
                            setStudio((prev) => {
                              const cur = prev.cards[editingDef.key] as string[];
                              if (cur.includes(sug)) return prev;
                              return {
                                ...prev,
                                cards: { ...prev.cards, [editingDef.key]: [...cur, sug] },
                              };
                            })
                          }
                          className="rounded-lg border border-white/10 bg-[#0D121A]/85 px-2.5 py-1 text-xs text-zinc-300 hover:border-[#10B981]/50 hover:text-[#34D399]"
                        >
                          + {sug}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end border-t border-white/10 pt-3">
              <button
                type="button"
                onClick={() => setEditingCardKey(null)}
                className="neon-glow-btn min-h-[40px] rounded-xl bg-[#10B981] px-5 py-2 text-xs font-semibold text-[#04120B]"
              >
                Done (Autosaves in 2s)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Progressive Disclosure: Collapsible Advanced Settings & Snapshot Save */}
      <section className="glass-card rounded-2xl p-4 sm:p-6">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex w-full items-center justify-between gap-3 text-left"
        >
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              Advanced Controls, AI Model &amp; WhatsApp Commands
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Model selector, raw business instructions, greeting, signature, skills, group toggle, and version snapshots.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-zinc-200">
            {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            {showAdvanced ? 'Hide' : 'Expand'}
          </span>
        </button>

        {showAdvanced && (
          <form onSubmit={onSaveManual} className="mt-5 space-y-4 border-t border-white/10 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-zinc-400">
                {autoSaveState === 'offline'
                  ? 'Saved locally offline — auto-syncs when online.'
                  : autoSaveState === 'saving'
                    ? 'Autosaving...'
                    : 'All changes autosave every 2 seconds.'}
              </p>
              <button
                type="button"
                onClick={() => setEmergencyStop((v) => !v)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold ${
                  emergencyStop
                    ? 'bg-red-600 text-white'
                    : 'border border-white/15 bg-[#0D121A]/85 text-zinc-300 hover:border-red-900/60'
                }`}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                {emergencyStop ? 'Replies Paused' : 'Pause All Replies'}
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">Bot Display Name</label>
                <input
                  value={botName}
                  onChange={(e) => setBotName(e.target.value)}
                  className="glass-input w-full rounded-xl px-3.5 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">AI Model (OpenRouter / Pool)</label>
                <select
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-sm text-white"
                >
                  <option value="auto">Auto (Best Active AI Engine)</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name || m.id}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {availableOpenRouterChips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-400">Quick Models:</span>
                {availableOpenRouterChips.map((slug) => (
                  <button
                    key={slug}
                    type="button"
                    onClick={() => setModelId(slug)}
                    className={`rounded-lg px-2 py-1 font-mono text-[10px] transition-colors ${
                      modelId === slug
                        ? 'bg-[#10B981] font-semibold text-[#04120B]'
                        : 'border border-white/10 bg-[#0D121A]/85 text-zinc-300 hover:border-[#10B981]/50'
                    }`}
                  >
                    {slug}
                  </button>
                ))}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">Reply Tone</label>
                <select
                  value={tone}
                  onChange={(e) => setTone(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="professional">Professional</option>
                  <option value="friendly">Friendly &amp; Fun</option>
                  <option value="concise">Short &amp; Direct</option>
                  <option value="sales">Sales &amp; Bookings</option>
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">Language</label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="Auto-detect">Auto-detect</option>
                  <option value="English">English</option>
                  <option value="Swahili">Swahili</option>
                  <option value="English & Swahili">English + Swahili</option>
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">Reply Length</label>
                <select
                  value={responseLength}
                  onChange={(e) => setResponseLength(e.target.value as 'concise' | 'balanced' | 'detailed')}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="concise">Concise</option>
                  <option value="balanced">Balanced</option>
                  <option value="detailed">Detailed</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs text-zinc-400">Core Instructions &amp; System Context</label>
              <textarea
                rows={4}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="Describe products, prices, working hours, delivery zones, or custom rules..."
                className="glass-input w-full rounded-xl p-3 text-sm text-white"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs text-zinc-400">Custom Footer Signature (Optional)</label>
                <input
                  value={signature}
                  onChange={(e) => setSignature(e.target.value)}
                  placeholder="e.g. Reply !help for commands"
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-600"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs text-zinc-400">Command Prefix</label>
                <select
                  value={commandPrefix}
                  onChange={(e) => setCommandPrefix(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 font-mono text-xs text-white"
                >
                  <option value="!">! (e.g. !search)</option>
                  <option value="/">/ (e.g. /search)</option>
                  <option value=".">. (e.g. .search)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs text-zinc-400">First-Time Greeting (Optional)</label>
              <input
                value={welcomeMessage}
                onChange={(e) => setWelcomeMessage(e.target.value)}
                placeholder="e.g. Karibu! Ask about our catalog or type !search to look up anything."
                className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-600"
              />
            </div>

            <div className="grid gap-2.5 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={enableWebSearch}
                  onChange={(e) => setEnableWebSearch(e.target.checked)}
                  className="accent-[#10B981]"
                />
                <Globe className="h-3.5 w-3.5 text-[#34D399]" />
                Live Web Search ({commandPrefix}search)
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={enableUrlDownload}
                  onChange={(e) => setEnableUrlDownload(e.target.checked)}
                  className="accent-[#10B981]"
                />
                <Download className="h-3.5 w-3.5 text-[#34D399]" />
                Link &amp; Media Helper ({commandPrefix}dl)
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={enableGroupReplies}
                  onChange={(e) => setEnableGroupReplies(e.target.checked)}
                  className="accent-[#10B981]"
                />
                <Users className="h-3.5 w-3.5 text-[#34D399]" />
                Reply in WhatsApp Groups
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={autoReplyEnabled}
                  onChange={(e) => setAutoReplyEnabled(e.target.checked)}
                  className="accent-[#10B981]"
                />
                <Bot className="h-3.5 w-3.5 text-[#34D399]" />
                Auto-Reply to Direct Chats
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <span>Chat memory:</span>
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={maxHistoryMessages}
                  onChange={(e) => setMaxHistoryMessages(Number(e.target.value))}
                  className="glass-input w-16 rounded-lg px-2 py-1 text-center font-mono text-xs text-white"
                />
                <span>msgs</span>
              </div>
              <button
                type="submit"
                disabled={savingConfig}
                className="neon-glow-btn min-h-[42px] whitespace-nowrap rounded-xl bg-[#10B981] px-5 py-2 text-xs font-semibold text-[#04120B] disabled:opacity-50"
              >
                {savingConfig ? 'Saving...' : 'Save Settings Now'}
              </button>
            </div>

            {/* Save Version Snapshot for Side-by-Side Comparison */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-[#0D121A]/85 p-3.5">
              <input
                value={snapshotLabel}
                onChange={(e) => setSnapshotLabel(e.target.value)}
                placeholder="Save a comparison snapshot (e.g. Funny Nairobi V1)"
                className="glass-input min-w-[200px] flex-1 rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-600"
              />
              <button
                type="button"
                disabled={savingSnapshot}
                onClick={() => void handleSaveSnapshot()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3.5 py-2 text-xs font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/20"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                {savingSnapshot ? 'Saving...' : 'Save Snapshot'}
              </button>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0D121A]/85 p-4 text-xs text-zinc-400">
              <p className="flex items-center gap-1.5 font-semibold text-white">
                <HelpCircle className="h-3.5 w-3.5 text-[#34D399]" /> WhatsApp Commands Cheat Sheet
              </p>
              <p className="mt-1.5 leading-relaxed">
                Customers chatting on WhatsApp can type <span className="font-mono text-zinc-200">{commandPrefix}help</span>,{' '}
                <span className="font-mono text-zinc-200">{commandPrefix}persona</span>,{' '}
                <span className="font-mono text-zinc-200">{commandPrefix}search &lt;topic&gt;</span>, or{' '}
                <span className="font-mono text-zinc-200">{commandPrefix}dl &lt;url&gt;</span>.
              </p>
            </div>

            {configNotice && <p className="text-xs text-[#34D399]">{configNotice}</p>}
            {configError && <p className="text-xs text-red-400">{configError}</p>}
          </form>
        )}
      </section>
      </>
      )}
    </div>
  );
}
