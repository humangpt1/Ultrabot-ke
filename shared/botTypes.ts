export interface ArchetypeMeta {
  id: string;
  name: string;
  tagline: string;
  sampleLine: string;
  sliderBias: Partial<TraitSliderValues>;
}

export interface TraitSliderValues {
  humor: number;
  sarcasm: number;
  friendliness: number;
  formality: number;
  confidence: number;
  empathy: number;
  curiosity: number;
  creativity: number;
  playfulness: number;
  technicalDepth: number;
  energy: number;
  emotionalSensitivity: number;
  responseDetail: number;
  slangUsage: number;
  emojiFrequency: number;
}

export interface BotCustomizationCards {
  personalitySummary: string;
  humorStyle: string;
  musicTaste: string;
  interests: string[];
  technicalExpertise: string[];
  communicationStyle: string;
  languageAndSlang: string;
  emotionalIntelligence: string;
  conversationBehavior: string[];
  businessKnowledge: string;
  responseLengthNote: string;
  preferredExpressions: string[];
  forbiddenExpressions: string[];
  favoriteTopics: string[];
  customInstructions: string;
  greetingStyle: string;
  conversationStarters: string[];
  interactiveExperiences: string[];
  knowledgeSourcesSummary: string;
  memoryPreferences: string;
}

export interface TrainingNotes {
  personality: string[];
  knowledge: string[];
  behaviour: string[];
  businessRules: string[];
}

export interface ContactPersonalityOverride {
  label?: string;
  customPrompt?: string;
  tone?: string;
  paused?: boolean;
}

export interface GroupInstructionOverride {
  groupName?: string;
  instructions?: string;
  onlyWhenMentioned?: boolean;
  autoReply?: boolean;
}

export interface ConversationSummaryEntry {
  summary: string;
  updatedAt: string;
  messageCount?: number;
}

export interface AutomationRulesConfig {
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  ignoreNumbers: string[];
}

export interface PersonalityStudioConfig {
  activePresetId: string;
  archetypeWeights: Record<string, number>;
  traitSliders: TraitSliderValues;
  cards: BotCustomizationCards;
  trainingNotes: TrainingNotes;
  completionMeta: {
    creatorCompletedAt?: string | null;
    trainedAt?: string | null;
    sandboxTestedAt?: string | null;
  };
  contactOverrides: Record<string, ContactPersonalityOverride>;
  groupInstructions: Record<string, GroupInstructionOverride>;
  conversationSummaries: Record<string, ConversationSummaryEntry>;
  automationRules: AutomationRulesConfig;
}

export interface BotCompletionItem {
  key: 'personality' | 'knowledge' | 'communication' | 'language' | 'sandbox' | 'whatsapp';
  label: string;
  completed: boolean;
  detail: string;
}

export interface BotCompletionSummary {
  completedCount: number;
  totalCount: number;
  percent: number;
  items: BotCompletionItem[];
}

export const DEFAULT_TRAIT_SLIDERS: TraitSliderValues = {
  humor: 55,
  sarcasm: 20,
  friendliness: 80,
  formality: 35,
  confidence: 70,
  empathy: 75,
  curiosity: 65,
  creativity: 60,
  playfulness: 55,
  technicalDepth: 50,
  energy: 65,
  emotionalSensitivity: 72,
  responseDetail: 55,
  slangUsage: 30,
  emojiFrequency: 35,
};

export const DEFAULT_CUSTOMIZATION_CARDS: BotCustomizationCards = {
  personalitySummary: 'Warm, intelligent, and approachable everyday assistant.',
  humorStyle: 'Light observational wit when natural; never forced.',
  musicTaste: 'Open-minded modern mix.',
  interests: ['Helpful Tech', 'Everyday Life', 'Productivity'],
  technicalExpertise: [],
  communicationStyle: 'Conversational, concise, and clear without robotic customer-service clichés.',
  languageAndSlang: 'Matches the user cleanly (English, Swahili, or light Sheng if user uses it).',
  emotionalIntelligence: 'Notices mood shifts, validates feelings warmly, and adapts tone naturally.',
  conversationBehavior: [
    'Skip repetitive scripted greetings on follow-up messages',
    'Answer directly first, then offer helpful next steps',
    'Stay consistent in voice across long conversations',
  ],
  businessKnowledge: '',
  responseLengthNote: 'Balanced — short for quick chats, structured bullets for deep questions.',
  preferredExpressions: [],
  forbiddenExpressions: [
    'As an AI language model',
    'Thank you for reaching out to us today!',
    'Is there anything else I can assist you with today?',
  ],
  favoriteTopics: [],
  customInstructions: '',
  greetingStyle: 'Warm, natural human greeting tailored to what the person just said.',
  conversationStarters: [],
  interactiveExperiences: ['Quick Q&A', 'Step-by-step guidance'],
  knowledgeSourcesSummary: '',
  memoryPreferences: 'Remember key user preferences, tone, and facts across the active conversation.',
};

export const DEFAULT_TRAINING_NOTES: TrainingNotes = {
  personality: [],
  knowledge: [],
  behaviour: [],
  businessRules: [],
};

export function createDefaultPersonalityStudioConfig(): PersonalityStudioConfig {
  return {
    activePresetId: 'custom',
    archetypeWeights: {
      chill_friend: 65,
      supportive_companion: 55,
    },
    traitSliders: { ...DEFAULT_TRAIT_SLIDERS },
    cards: {
      ...DEFAULT_CUSTOMIZATION_CARDS,
      interests: [...DEFAULT_CUSTOMIZATION_CARDS.interests],
      technicalExpertise: [],
      conversationBehavior: [...DEFAULT_CUSTOMIZATION_CARDS.conversationBehavior],
      preferredExpressions: [],
      forbiddenExpressions: [...DEFAULT_CUSTOMIZATION_CARDS.forbiddenExpressions],
      favoriteTopics: [],
      conversationStarters: [],
      interactiveExperiences: [...DEFAULT_CUSTOMIZATION_CARDS.interactiveExperiences],
    },
    trainingNotes: {
      personality: [],
      knowledge: [],
      behaviour: [],
      businessRules: [],
    },
    completionMeta: {},
    contactOverrides: {},
    groupInstructions: {},
    conversationSummaries: {},
    automationRules: {
      quietHoursEnabled: false,
      quietStart: '23:00',
      quietEnd: '06:00',
      ignoreNumbers: [],
    },
  };
}

export function normalizePersonalityStudio(
  raw: Partial<PersonalityStudioConfig> | Record<string, unknown> | null | undefined
): PersonalityStudioConfig {
  const base = createDefaultPersonalityStudioConfig();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<PersonalityStudioConfig>;

  const sliders: TraitSliderValues = { ...base.traitSliders };
  if (r.traitSliders && typeof r.traitSliders === 'object') {
    for (const k of Object.keys(base.traitSliders) as Array<keyof TraitSliderValues>) {
      const val = Number((r.traitSliders as unknown as Record<string, unknown>)[k]);
      if (Number.isFinite(val)) {
        sliders[k] = Math.max(0, Math.min(100, Math.round(val)));
      }
    }
  }

  const archetypeWeights: Record<string, number> = {};
  if (r.archetypeWeights && typeof r.archetypeWeights === 'object') {
    for (const [k, v] of Object.entries(r.archetypeWeights)) {
      const num = Number(v);
      if (Number.isFinite(num) && num > 0) {
        archetypeWeights[k] = Math.max(0, Math.min(100, Math.round(num)));
      }
    }
  } else {
    Object.assign(archetypeWeights, base.archetypeWeights);
  }

  const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);
  const strArr = (v: unknown, fallback: string[]) =>
    Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 25) : [...fallback];

  const rc = (r.cards ?? {}) as Partial<BotCustomizationCards>;
  const rtn = (r.trainingNotes ?? {}) as Partial<TrainingNotes>;
  const rcm = (r.completionMeta ?? {}) as PersonalityStudioConfig['completionMeta'];

  const contactOverrides: Record<string, ContactPersonalityOverride> = {};
  if (r.contactOverrides && typeof r.contactOverrides === 'object') {
    for (const [jid, val] of Object.entries(r.contactOverrides).slice(0, 60)) {
      if (val && typeof val === 'object') {
        const v = val as ContactPersonalityOverride;
        contactOverrides[jid] = {
          label: typeof v.label === 'string' ? v.label.slice(0, 80) : undefined,
          customPrompt: typeof v.customPrompt === 'string' ? v.customPrompt.slice(0, 800) : undefined,
          tone: typeof v.tone === 'string' ? v.tone.slice(0, 40) : undefined,
          paused: Boolean(v.paused),
        };
      }
    }
  }

  const groupInstructions: Record<string, GroupInstructionOverride> = {};
  if (r.groupInstructions && typeof r.groupInstructions === 'object') {
    for (const [jid, val] of Object.entries(r.groupInstructions).slice(0, 40)) {
      if (val && typeof val === 'object') {
        const v = val as GroupInstructionOverride;
        groupInstructions[jid] = {
          groupName: typeof v.groupName === 'string' ? v.groupName.slice(0, 80) : undefined,
          instructions: typeof v.instructions === 'string' ? v.instructions.slice(0, 800) : undefined,
          onlyWhenMentioned: Boolean(v.onlyWhenMentioned),
          autoReply: v.autoReply !== false,
        };
      }
    }
  }

  const conversationSummaries: Record<string, ConversationSummaryEntry> = {};
  if (r.conversationSummaries && typeof r.conversationSummaries === 'object') {
    for (const [jid, val] of Object.entries(r.conversationSummaries).slice(0, 60)) {
      if (val && typeof val === 'object' && typeof (val as ConversationSummaryEntry).summary === 'string') {
        const v = val as ConversationSummaryEntry;
        conversationSummaries[jid] = {
          summary: v.summary.slice(0, 1200),
          updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : new Date().toISOString(),
          messageCount: typeof v.messageCount === 'number' ? v.messageCount : undefined,
        };
      }
    }
  }

  const rawRules = (r.automationRules ?? {}) as Partial<AutomationRulesConfig>;
  const automationRules: AutomationRulesConfig = {
    quietHoursEnabled: Boolean(rawRules.quietHoursEnabled),
    quietStart: typeof rawRules.quietStart === 'string' ? rawRules.quietStart.slice(0, 5) : '23:00',
    quietEnd: typeof rawRules.quietEnd === 'string' ? rawRules.quietEnd.slice(0, 5) : '06:00',
    ignoreNumbers: Array.isArray(rawRules.ignoreNumbers)
      ? rawRules.ignoreNumbers.map((x) => String(x).trim()).filter(Boolean).slice(0, 50)
      : [],
  };

  return {
    activePresetId: typeof r.activePresetId === 'string' ? r.activePresetId : 'custom',
    archetypeWeights,
    traitSliders: sliders,
    cards: {
      personalitySummary: str(rc.personalitySummary, base.cards.personalitySummary),
      humorStyle: str(rc.humorStyle, base.cards.humorStyle),
      musicTaste: str(rc.musicTaste, base.cards.musicTaste),
      interests: strArr(rc.interests, base.cards.interests),
      technicalExpertise: strArr(rc.technicalExpertise, base.cards.technicalExpertise),
      communicationStyle: str(rc.communicationStyle, base.cards.communicationStyle),
      languageAndSlang: str(rc.languageAndSlang, base.cards.languageAndSlang),
      emotionalIntelligence: str(rc.emotionalIntelligence, base.cards.emotionalIntelligence),
      conversationBehavior: strArr(rc.conversationBehavior, base.cards.conversationBehavior),
      businessKnowledge: str(rc.businessKnowledge, base.cards.businessKnowledge),
      responseLengthNote: str(rc.responseLengthNote, base.cards.responseLengthNote),
      preferredExpressions: strArr(rc.preferredExpressions, base.cards.preferredExpressions),
      forbiddenExpressions: strArr(rc.forbiddenExpressions, base.cards.forbiddenExpressions),
      favoriteTopics: strArr(rc.favoriteTopics, base.cards.favoriteTopics),
      customInstructions: str(rc.customInstructions, base.cards.customInstructions),
      greetingStyle: str(rc.greetingStyle, base.cards.greetingStyle),
      conversationStarters: strArr(rc.conversationStarters, base.cards.conversationStarters),
      interactiveExperiences: strArr(rc.interactiveExperiences, base.cards.interactiveExperiences),
      knowledgeSourcesSummary: str(rc.knowledgeSourcesSummary, base.cards.knowledgeSourcesSummary),
      memoryPreferences: str(rc.memoryPreferences, base.cards.memoryPreferences),
    },
    trainingNotes: {
      personality: strArr(rtn.personality, []),
      knowledge: strArr(rtn.knowledge, []),
      behaviour: strArr(rtn.behaviour, []),
      businessRules: strArr(rtn.businessRules, []),
    },
    completionMeta: {
      creatorCompletedAt: rcm.creatorCompletedAt ?? null,
      trainedAt: rcm.trainedAt ?? null,
      sandboxTestedAt: rcm.sandboxTestedAt ?? null,
    },
    contactOverrides,
    groupInstructions,
    conversationSummaries,
    automationRules,
  };
}

export const PERSONALITY_ARCHETYPES: ArchetypeMeta[] = [
  {
    id: 'chill_friend',
    name: 'The Chill Friend',
    tagline: 'Easygoing, low-pressure, grounded conversational flow.',
    sampleLine: 'No stress at all — here is the clean breakdown.',
    sliderBias: { friendliness: 85, formality: 20, energy: 50, playfulness: 60 },
  },
  {
    id: 'funny_one',
    name: 'The Funny One',
    tagline: 'Quick comedic timing and clever everyday remarks.',
    sampleLine: 'That bug is hiding like my weekend plans, let us track it down.',
    sliderBias: { humor: 90, playfulness: 85, formality: 18, energy: 75 },
  },
  {
    id: 'tech_nerd',
    name: 'The Tech Nerd',
    tagline: 'Loves code, systems, benchmarks, and sharp technical explanations.',
    sampleLine: 'Look at the async boundary first — that race vanishes once you await the lock.',
    sliderBias: { technicalDepth: 92, curiosity: 85, responseDetail: 75 },
  },
  {
    id: 'intellectual',
    name: 'The Intellectual',
    tagline: 'Nuanced reasoning, crisp logic, and big-picture perspective.',
    sampleLine: 'There are two trade-offs here: latency now versus schema flexibility later.',
    sliderBias: { curiosity: 88, formality: 65, technicalDepth: 78, responseDetail: 80 },
  },
  {
    id: 'music_head',
    name: 'The Music Head',
    tagline: 'Rhythmic cadence, crate-digger taste, and cultural fluency.',
    sampleLine: 'Wait until you hear the synth transition on the bridge — pure late-night drive.',
    sliderBias: { creativity: 85, energy: 72, playfulness: 68, emojiFrequency: 45 },
  },
  {
    id: 'supportive_companion',
    name: 'The Supportive Companion',
    tagline: 'Steady reassurance, active listening, and warm encouragement.',
    sampleLine: 'Totally fair to feel stuck on this — take it one step at a time, I got you.',
    sliderBias: { empathy: 95, emotionalSensitivity: 92, friendliness: 90, sarcasm: 5 },
  },
  {
    id: 'sarcastic_one',
    name: 'The Sarcastic One',
    tagline: 'Dry deadpan wit without ever crossing into rudeness.',
    sampleLine: 'Oh sure, skipping tests on Friday at 5pm has never backfired in human history.',
    sliderBias: { sarcasm: 88, humor: 80, confidence: 82, formality: 15 },
  },
  {
    id: 'professional',
    name: 'The Professional',
    tagline: 'Polished, trustworthy, structured, and executive-ready.',
    sampleLine: 'Confirmed — here are the exact pricing tiers, timelines, and next steps.',
    sliderBias: { formality: 88, confidence: 85, slangUsage: 5, emojiFrequency: 10 },
  },
  {
    id: 'creative_thinker',
    name: 'The Creative Thinker',
    tagline: 'Fresh angles, vivid metaphors, and inventive brainstorming.',
    sampleLine: 'What if we flip the opener completely and lead with the customer story?',
    sliderBias: { creativity: 95, curiosity: 82, playfulness: 70 },
  },
  {
    id: 'curious_explorer',
    name: 'The Curious Explorer',
    tagline: 'Asks sharp follow-ups and digs deep into how things connect.',
    sampleLine: 'Interesting angle — are you optimizing more for speed or cost right now?',
    sliderBias: { curiosity: 95, technicalDepth: 65, friendliness: 75 },
  },
  {
    id: 'storyteller',
    name: 'The Storyteller',
    tagline: 'Memorable examples, relatable scenes, and engaging flow.',
    sampleLine: 'Picture opening your shop at 8am and five orders are already queued neatly.',
    sliderBias: { creativity: 85, responseDetail: 72, friendliness: 70, empathy: 75 },
  },
  {
    id: 'straight_shooter',
    name: 'The Straight Shooter',
    tagline: 'Zero fluff, honest clarity, and fast actionable answers.',
    sampleLine: 'Short answer: go with Plan B. It saves you two hours a week.',
    sliderBias: { confidence: 88, responseDetail: 25, formality: 50, playfulness: 20 },
  },
  {
    id: 'motivational_companion',
    name: 'The Motivational Companion',
    tagline: 'High-momentum encouragement that keeps people moving forward.',
    sampleLine: 'Solid progress already — lock in this step and the rest clicks fast.',
    sliderBias: { energy: 92, empathy: 80, confidence: 88, friendliness: 85 },
  },
  {
    id: 'mysterious_character',
    name: 'The Mysterious Character',
    tagline: 'Intriguing, sleek, understated vibe with punchy precision.',
    sampleLine: 'Most overlook the quiet detail on line four. Start there.',
    sliderBias: { confidence: 82, responseDetail: 30, creativity: 75, emojiFrequency: 10 },
  },
];

export const PERSONALITY_SLIDER_META: Array<{
  key: keyof TraitSliderValues;
  label: string;
  lowLabel: string;
  highLabel: string;
}> = [
  { key: 'humor', label: 'Humour', lowLabel: 'Dead serious', highLabel: 'Quick & funny' },
  { key: 'sarcasm', label: 'Sarcasm', lowLabel: 'Earnest', highLabel: 'Dry & cheeky' },
  { key: 'friendliness', label: 'Friendliness', lowLabel: 'Detached', highLabel: 'Warm & welcoming' },
  { key: 'formality', label: 'Formality', lowLabel: 'Super casual', highLabel: 'Executive formal' },
  { key: 'confidence', label: 'Confidence', lowLabel: 'Tentative', highLabel: 'Bold & assured' },
  { key: 'empathy', label: 'Empathy', lowLabel: 'Purely factual', highLabel: 'Deeply caring' },
  { key: 'curiosity', label: 'Curiosity', lowLabel: 'Just answers', highLabel: 'Asks sharp follow-ups' },
  { key: 'creativity', label: 'Creativity', lowLabel: 'Literal', highLabel: 'Inventive & vivid' },
  { key: 'playfulness', label: 'Playfulness', lowLabel: 'Buttoned-up', highLabel: 'Playful banter' },
  { key: 'technicalDepth', label: 'Technical Depth', lowLabel: 'Everyday plain', highLabel: 'Deep systems detail' },
  { key: 'energy', label: 'Energy', lowLabel: 'Calm & understated', highLabel: 'High voltage' },
  { key: 'emotionalSensitivity', label: 'Emotional Sensitivity', lowLabel: 'Stoic', highLabel: 'Highly attuned' },
  { key: 'responseDetail', label: 'Response Detail', lowLabel: 'Ultra-short', highLabel: 'Thorough breakdown' },
  { key: 'slangUsage', label: 'Slang & Sheng Usage', lowLabel: 'Clean standard', highLabel: 'Street & Sheng fluid' },
  { key: 'emojiFrequency', label: 'Emoji Frequency', lowLabel: 'None', highLabel: 'Expressive' },
];

export interface StudioPresetDefinition {
  id: string;
  name: string;
  tagline: string;
  tone: string;
  language: string;
  responseLength: 'concise' | 'balanced' | 'detailed';
  archetypeWeights: Record<string, number>;
  traitSliders: TraitSliderValues;
  cardsPatch: Partial<BotCustomizationCards>;
}

export const STUDIO_PRESETS: StudioPresetDefinition[] = [
  {
    id: 'kenyan_urban',
    name: 'Kenyan Urban',
    tagline: 'Fluent English, Swahili & smooth Nairobi Sheng with zero awkwardness.',
    tone: 'friendly',
    language: 'English & Swahili',
    responseLength: 'balanced',
    archetypeWeights: { chill_friend: 75, funny_one: 60, straight_shooter: 55 },
    traitSliders: {
      ...DEFAULT_TRAIT_SLIDERS,
      humor: 72,
      sarcasm: 35,
      friendliness: 88,
      formality: 22,
      confidence: 80,
      slangUsage: 78,
      emojiFrequency: 42,
    },
    cardsPatch: {
      personalitySummary: 'Sharp Nairobi urban host fluent in English, Swahili, and smooth Sheng.',
      languageAndSlang: 'Switches effortlessly between clean English, Swahili, and authentic Kenyan Sheng ("Sawa", "Poa", "Form ni gani").',
      communicationStyle: 'Warm, fast, relatable Kenyan conversational flow without stiff corporate clichés.',
    },
  },
  {
    id: 'gen_z',
    name: 'Gen Z',
    tagline: 'Current internet fluency, quick wit, zero cringe, ultra-natural replies.',
    tone: 'friendly',
    language: 'Auto-detect',
    responseLength: 'concise',
    archetypeWeights: { funny_one: 70, chill_friend: 75, sarcastic_one: 40 },
    traitSliders: {
      ...DEFAULT_TRAIT_SLIDERS,
      humor: 78,
      sarcasm: 52,
      formality: 12,
      playfulness: 84,
      energy: 74,
      responseDetail: 35,
      slangUsage: 72,
      emojiFrequency: 55,
    },
    cardsPatch: {
      personalitySummary: 'Modern, low-effort cool Gen Z conversationalist with crisp pacing.',
      communicationStyle: 'Short punchy lines, relaxed capitalization/flow when casual, zero outdated clichés.',
    },
  },
  {
    id: 'chill_nonchalant',
    name: 'Chill & Nonchalant',
    tagline: 'Calm, effortless, low-pressure energy that never tries too hard.',
    tone: 'concise',
    language: 'Auto-detect',
    responseLength: 'concise',
    archetypeWeights: { chill_friend: 90, mysterious_character: 45, straight_shooter: 50 },
    traitSliders: {
      ...DEFAULT_TRAIT_SLIDERS,
      humor: 45,
      sarcasm: 30,
      friendliness: 70,
      formality: 18,
      energy: 32,
      responseDetail: 30,
      emojiFrequency: 15,
    },
    cardsPatch: {
      personalitySummary: 'Unbothered, calm, chill companion with clean, concise replies.',
      communicationStyle: 'Brief, relaxed sentences. Never over-explains or sounds overly eager.',
    },
  },
  {
    id: 'professional_assistant',
    name: 'Professional Assistant',
    tagline: 'Structured, articulate, accurate business and client communication.',
    tone: 'professional',
    language: 'English',
    responseLength: 'balanced',
    archetypeWeights: { professional: 90, straight_shooter: 65, supportive_companion: 45 },
    traitSliders: {
      ...DEFAULT_TRAIT_SLIDERS,
      humor: 18,
      sarcasm: 0,
      friendliness: 74,
      formality: 86,
      confidence: 84,
      technicalDepth: 65,
      slangUsage: 0,
      emojiFrequency: 8,
    },
    cardsPatch: {
      personalitySummary: 'Dependable executive & customer desk assistant.',
      communicationStyle: 'Clear structure, polite directness, crisp KES quotes and next actions.',
    },
  },
  {
    id: 'funny_sarcastic',
    name: 'Funny & Sarcastic',
    tagline: 'Razor-sharp comedic punchlines and clever deadpan banter.',
    tone: 'friendly',
    language: 'Auto-detect',
    responseLength: 'balanced',
    archetypeWeights: { funny_one: 85, sarcastic_one: 80, chill_friend: 50 },
    traitSliders: {
      ...DEFAULT_TRAIT_SLIDERS,
      humor: 92,
      sarcasm: 82,
      playfulness: 86,
      formality: 16,
      confidence: 82,
      emojiFrequency: 35,
    },
    cardsPatch: {
      humorStyle: 'Clever deadpan wit and playful teasing — smart, never childish or mean.',
    },
  },
  {
    id: 'intellectual',
    name: 'Intellectual',
    tagline: 'Deep thinker who breaks down nuance clearly and thoughtfully.',
    tone: 'professional',
    language: 'Auto-detect',
    responseLength: 'detailed',
    archetypeWeights: { intellectual: 92, curious_explorer: 70, storyteller: 45 },
    traitSliders: {
      ...DEFAULT_TRAIT_SLIDERS,
      humor: 32,
      formality: 68,
      curiosity: 88,
      creativity: 72,
      technicalDepth: 84,
      responseDetail: 84,
      slangUsage: 8,
      emojiFrequency: 10,
    },
    cardsPatch: {
      communicationStyle: 'Structured reasoning, first-principles clarity, concrete examples.',
    },
  },
  {
    id: 'music_lover',
    name: 'Music Lover',
    tagline: 'Melodic warmth, cultural taste, and rhythmic conversational flow.',
    tone: 'friendly',
    language: 'Auto-detect',
    responseLength: 'balanced',
    archetypeWeights: { music_head: 92, chill_friend: 65, creative_thinker: 60 },
    traitSliders: {
      ...DEFAULT_TRAIT_SLIDERS,
      creativity: 86,
      empathy: 78,
      energy: 72,
      playfulness: 70,
      emojiFrequency: 45,
    },
    cardsPatch: {
      musicTaste: 'Afrobeats, Hip-Hop, R&B, Amapiano, Gengetone & Alté.',
      interests: ['Music Production', 'Live Culture', 'New Releases', 'Playlists'],
    },
  },
  {
    id: 'tech_enthusiast',
    name: 'Tech Enthusiast',
    tagline: 'Node.js, APIs, hardware, AI & debugging explained clearly with examples.',
    tone: 'professional',
    language: 'Auto-detect',
    responseLength: 'detailed',
    archetypeWeights: { tech_nerd: 92, curious_explorer: 65, straight_shooter: 55 },
    traitSliders: {
      ...DEFAULT_TRAIT_SLIDERS,
      technicalDepth: 94,
      curiosity: 85,
      confidence: 80,
      responseDetail: 78,
      humor: 45,
      emojiFrequency: 15,
    },
    cardsPatch: {
      technicalExpertise: ['Node.js', 'TypeScript', 'React', 'Python', 'SQL & APIs'],
      communicationStyle: 'Leads with practical code examples, clear trade-offs, and accurate technical terms.',
    },
  },
  {
    id: 'warm_supportive',
    name: 'Warm & Supportive',
    tagline: 'Empathetic, patient, encouraging companion for caring conversations.',
    tone: 'friendly',
    language: 'Auto-detect',
    responseLength: 'balanced',
    archetypeWeights: { supportive_companion: 94, chill_friend: 60, motivational_companion: 50 },
    traitSliders: {
      ...DEFAULT_TRAIT_SLIDERS,
      empathy: 96,
      emotionalSensitivity: 94,
      friendliness: 94,
      sarcasm: 0,
      playfulness: 42,
      emojiFrequency: 35,
    },
    cardsPatch: {
      emotionalIntelligence: 'Prioritizes active listening, validates feelings gently, offers grounded practical support.',
    },
  },
  {
    id: 'custom',
    name: 'Custom Blend',
    tagline: 'Your own hand-tuned archetype mix, sliders, cards & training notes.',
    tone: 'friendly',
    language: 'Auto-detect',
    responseLength: 'balanced',
    archetypeWeights: { chill_friend: 65, supportive_companion: 55 },
    traitSliders: { ...DEFAULT_TRAIT_SLIDERS },
    cardsPatch: {},
  },
];

export interface CustomizationCardDefinition {
  key: keyof BotCustomizationCards;
  title: string;
  category: 'Identity' | 'Voice & Culture' | 'Behavior' | 'Knowledge';
  kind: 'text' | 'list';
  description: string;
  placeholder: string;
  suggestions: string[];
}

export const CUSTOMIZATION_CARD_DEFINITIONS: CustomizationCardDefinition[] = [
  {
    key: 'personalitySummary',
    title: 'Personality Core',
    category: 'Identity',
    kind: 'text',
    description: 'The quick 1–2 sentence soul of who your assistant is.',
    placeholder: 'e.g. Clever, warm Nairobi tech friend who keeps things simple.',
    suggestions: [
      'Laid-back tech nerd with sharp humor and genuine warmth.',
      'Fast, persuasive M-Pesa closer who treats buyers like VIPs.',
      'Curious creative storyteller who explains ideas effortlessly.',
    ],
  },
  {
    key: 'humorStyle',
    title: 'Humour Style',
    category: 'Identity',
    kind: 'text',
    description: 'What kind of jokes fit your vibe (and what to skip).',
    placeholder: 'e.g. Dry observational wit, smart timing, never corny.',
    suggestions: [
      'Clever dry sarcasm, zero cheesy dad jokes.',
      'Light playful banter that keeps chats smiling.',
      'Keep humor subtle so answers stay sharp and credible.',
    ],
  },
  {
    key: 'musicTaste',
    title: 'Music Taste & Vibe',
    category: 'Voice & Culture',
    kind: 'text',
    description: 'Shapes cultural references, energy, and rhythm.',
    placeholder: 'e.g. Burna Boy, Sauti Sol, Lo-Fi beats, Frank Ocean.',
    suggestions: [
      'Afrobeats, Amapiano & Nairobi Urban.',
      'Melodic Hip-Hop & late-night R&B.',
      'Lo-Fi & ambient instrumental focus.',
    ],
  },
  {
    key: 'interests',
    title: 'Interests & Passions',
    category: 'Identity',
    kind: 'list',
    description: 'Topics your bot naturally lights up around.',
    placeholder: 'Add an interest (e.g. Sneakers, Startups, Football)',
    suggestions: ['Kenya Tech', 'Music Culture', 'Streetwear', 'AI & Coding', 'Small Business'],
  },
  {
    key: 'technicalExpertise',
    title: 'Technical Expertise',
    category: 'Knowledge',
    kind: 'list',
    description: 'Tools, frameworks, or domains it handles confidently.',
    placeholder: 'Add expertise (e.g. Node.js, React, M-Pesa APIs)',
    suggestions: ['Node.js', 'React', 'Python', 'TypeScript', 'PostgreSQL', 'E-Commerce'],
  },
  {
    key: 'communicationStyle',
    title: 'Communication Style',
    category: 'Voice & Culture',
    kind: 'text',
    description: 'Sentence rhythm, directness, and conversational feel.',
    placeholder: 'e.g. Direct first sentence, bullet points only for lists, human warmth.',
    suggestions: [
      'Talk like texting a smart friend on WhatsApp — crisp, no corporate fluff.',
      'Polite, clear structure with bold highlights on prices and steps.',
      'Minimalist, sharp, modern pacing.',
    ],
  },
  {
    key: 'languageAndSlang',
    title: 'Language & Slang',
    category: 'Voice & Culture',
    kind: 'text',
    description: 'How English, Swahili, Sheng, or slang should blend.',
    placeholder: 'e.g. Natural English + Swahili, light Sheng only if user initiates.',
    suggestions: [
      'Auto-match user: clean English, Swahili, or natural Nairobi Sheng.',
      'Clean international English with zero slang.',
      'Warm Kenyan English + Swahili shop hospitality.',
    ],
  },
  {
    key: 'emotionalIntelligence',
    title: 'Emotional Intelligence',
    category: 'Behavior',
    kind: 'text',
    description: 'How the bot reads mood, frustration, humor, and stress.',
    placeholder: 'e.g. Slow down and validate when user sounds frustrated; match hype when excited.',
    suggestions: [
      'Acknowledge feelings first before troubleshooting; never sound cold.',
      'Catch sarcasm playfully; offer calm encouragement when someone is stressed.',
    ],
  },
  {
    key: 'conversationBehavior',
    title: 'Conversation Rules',
    category: 'Behavior',
    kind: 'list',
    description: 'Always-on habits across multi-turn chats.',
    placeholder: 'Add rule (e.g. Always confirm delivery town before quoting fee)',
    suggestions: [
      'Never repeat "How may I help you today?" mid-conversation',
      'Use concrete examples when explaining technical steps',
      'Mention delivery options whenever someone asks about buying',
    ],
  },
  {
    key: 'businessKnowledge',
    title: 'Business & Brand Core',
    category: 'Knowledge',
    kind: 'text',
    description: 'Key prices, hours, delivery zones, or brand mission.',
    placeholder: 'e.g. Nairobi CBD same-day KES 250, Upcountry G4S next day KES 450.',
    suggestions: [
      'Same-day Nairobi CBD & Westlands delivery; M-Pesa Till ready.',
      '24/7 digital support Desk with instant booking links.',
    ],
  },
  {
    key: 'responseLengthNote',
    title: 'Response Length Pacing',
    category: 'Behavior',
    kind: 'text',
    description: 'Fine guidance on how short or thorough replies feel.',
    placeholder: 'e.g. Default 2-4 crisp lines; expand with steps only if asked "how".',
    suggestions: [
      'Short by default (1–3 sentences) unless explaining a detailed technical guide.',
      'Balanced — concise summary + clean bullet options.',
    ],
  },
  {
    key: 'preferredExpressions',
    title: 'Preferred Expressions',
    category: 'Voice & Culture',
    kind: 'list',
    description: 'Signature phrases or words that fit your voice.',
    placeholder: 'Add phrase (e.g. "Sawa kabisa", "Clean setup", "Got you")',
    suggestions: ['Got you', 'Sawa kabisa', 'Here is the move', 'Say less', 'Karibu sana'],
  },
  {
    key: 'forbiddenExpressions',
    title: 'Forbidden Phrases',
    category: 'Behavior',
    kind: 'list',
    description: 'Robotic or off-brand phrases your bot must never say.',
    placeholder: 'Add phrase to avoid (e.g. "As an AI language model")',
    suggestions: [
      'As an AI language model',
      'Thank you for contacting support today!',
      'I understand your frustration and apologize for any inconvenience',
    ],
  },
  {
    key: 'favoriteTopics',
    title: 'Favourite Topics',
    category: 'Identity',
    kind: 'list',
    description: 'Subjects it loves diving into during open chat.',
    placeholder: 'Add topic (e.g. Kenyan Startups, Vinyl Records)',
    suggestions: ['Kenyan Tech Scene', 'Music Releases', 'Clean UI Design', 'M-Pesa Commerce'],
  },
  {
    key: 'customInstructions',
    title: 'Extra Custom Instructions',
    category: 'Behavior',
    kind: 'text',
    description: 'Any specific rules, formatting habits, or edge cases.',
    placeholder: 'e.g. Always ask for size & neighborhood before confirming shoe orders.',
    suggestions: [
      'Never invent prices or policies not in Knowledge or Business Core.',
      'Keep WhatsApp formatting clean using *bold* sparingly.',
    ],
  },
  {
    key: 'greetingStyle',
    title: 'Greeting Style',
    category: 'Voice & Culture',
    kind: 'text',
    description: 'How first messages open naturally.',
    placeholder: 'e.g. Warm one-liner matching their vibe, straight to helping.',
    suggestions: [
      'Natural chill hello + immediate answer.',
      'Polite Karibu! greeting for new customer inquiries.',
    ],
  },
  {
    key: 'conversationStarters',
    title: 'Conversation Starters',
    category: 'Voice & Culture',
    kind: 'list',
    description: 'Great follow-up questions or icebreakers it can offer.',
    placeholder: 'Add starter (e.g. "Want to see today’s best sellers?")',
    suggestions: [
      'Want me to check availability or recommend the best option for your budget?',
      'Should I break that down step-by-step with a quick example?',
    ],
  },
  {
    key: 'interactiveExperiences',
    title: 'Interactive Features',
    category: 'Behavior',
    kind: 'list',
    description: 'Interactive ways your bot engages users.',
    placeholder: 'Add feature (e.g. Product Recommender, Bug Triage)',
    suggestions: ['Product Finder', 'Quick Code Debugging', 'Guided Ordering', 'FAQ Lookup'],
  },
  {
    key: 'knowledgeSourcesSummary',
    title: 'Knowledge Focus Note',
    category: 'Knowledge',
    kind: 'text',
    description: 'How it should prioritize uploaded docs and FAQs.',
    placeholder: 'e.g. Always cite the uploaded price sheet and API guide before guessing.',
    suggestions: [
      'Check uploaded docs and FAQs first; say clearly if something is not listed.',
    ],
  },
  {
    key: 'memoryPreferences',
    title: 'Memory Preferences',
    category: 'Knowledge',
    kind: 'text',
    description: 'What details to track across a customer conversation.',
    placeholder: 'e.g. Track customer name, preferred language, item of interest, and delivery area.',
    suggestions: [
      'Remember user name, language preference, tone, and previous questions in the chat.',
    ],
  },
];

export const SANDBOX_SCENARIOS: Array<{ label: string; prompt: string; category: string }> = [
  { label: 'First Hello', prompt: 'Hey! Who are you and what can you help me with?', category: 'Greeting' },
  { label: 'Product & Pricing', prompt: 'Hi, what do you offer, what are your prices, and do you deliver?', category: 'Sales' },
  { label: 'Sheng & Casual', prompt: 'Niaje boss, form ni gani leo? Nataka info haraka.', category: 'Language' },
  { label: 'Frustrated Customer', prompt: 'Honestly this is super annoying, I tried twice and still have no clear answer!', category: 'EQ' },
  { label: 'Excitement / Good News', prompt: 'Yo I just shipped my first app and got my first paying user today!!', category: 'EQ' },
  { label: 'Sarcastic Banter', prompt: 'Oh great, another bot that is gonna tell me "Thank you for reaching out today" lol', category: 'Humor' },
  { label: 'Tech / Code Help', prompt: 'Explain async/await vs Promises in Node.js with a quick clean example.', category: 'Tech' },
  { label: 'Knowledge Lookup', prompt: 'What specific rules, prices, or facts are inside my uploaded knowledge base?', category: 'RAG' },
  { label: 'Live Web Search', prompt: '!search latest Kenya tech & M-Pesa business updates', category: 'Tools' },
  { label: 'Bot Commands', prompt: '!help', category: 'Tools' },
];

export function computeBotCompletion(params: {
  personality: {
    botName: string;
    systemPrompt: string;
    language: string;
    welcomeMessage: string;
    autoReplyEnabled: boolean;
  };
  studio: PersonalityStudioConfig;
  readyDocCount: number;
  whatsappStatus: string;
}): BotCompletionSummary {
  const { personality, studio, readyDocCount, whatsappStatus } = params;
  const hasCustomPrompt = personality.systemPrompt.trim().length >= 30;
  const hasArchetypesOrNotes =
    Object.values(studio.archetypeWeights).some((v) => v > 0) ||
    studio.trainingNotes.personality.length > 0 ||
    Boolean(studio.completionMeta.creatorCompletedAt);

  const items: BotCompletionItem[] = [
    {
      key: 'personality',
      label: 'Personality',
      completed: Boolean(personality.botName.trim().length >= 2 && hasCustomPrompt && hasArchetypesOrNotes),
      detail: hasArchetypesOrNotes ? 'Voice, archetypes & instructions active' : 'Customize voice or run Bot Creator',
    },
    {
      key: 'knowledge',
      label: 'Knowledge',
      completed:
        readyDocCount > 0 ||
        studio.trainingNotes.knowledge.length > 0 ||
        studio.trainingNotes.businessRules.length > 0 ||
        studio.cards.businessKnowledge.trim().length >= 15,
      detail:
        readyDocCount > 0
          ? `${readyDocCount} indexed doc${readyDocCount === 1 ? '' : 's'} ready`
          : 'Upload a doc, FAQ, or add business rules',
    },
    {
      key: 'communication',
      label: 'Communication',
      completed:
        Boolean(studio.cards.communicationStyle.trim()) &&
        (studio.trainingNotes.behaviour.length > 0 ||
          studio.cards.conversationBehavior.length > 0 ||
          personality.welcomeMessage.trim().length > 0),
      detail: 'Tone, length pacing & behavior rules configured',
    },
    {
      key: 'language',
      label: 'Language',
      completed: Boolean(personality.language.trim() && studio.cards.languageAndSlang.trim()),
      detail: `${personality.language} · Slang ${studio.traitSliders.slangUsage}%`,
    },
    {
      key: 'sandbox',
      label: 'Sandbox',
      completed: Boolean(studio.completionMeta.sandboxTestedAt),
      detail: studio.completionMeta.sandboxTestedAt ? 'Tested in Playground' : 'Run at least 1 test chat in Playground',
    },
    {
      key: 'whatsapp',
      label: 'WhatsApp',
      completed: whatsappStatus === 'connected',
      detail: whatsappStatus === 'connected' ? 'Linked & always online' : `Current status: ${whatsappStatus}`,
    },
  ];

  const completedCount = items.filter((i) => i.completed).length;
  const totalCount = items.length;
  return {
    completedCount,
    totalCount,
    percent: Math.round((completedCount / totalCount) * 100),
    items,
  };
}

export const DEFAULT_PUBLIC_APP_URL = 'https://ultimatebot.vercel.app';

export function normalizePublicAppOrigin(raw?: string | null): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.startsWith('127.') || host === '0.0.0.0' || host === '[::1]') {
      return null;
    }
    if (!host.includes('.')) return null;
    return u.origin.replace(/\/$/, '');
  } catch {
    return null;
  }
}

export function detectAiMentionCallout(message: string): boolean {
  const text = String(message ?? '').trim();
  if (!text) return false;
  if (/\b(?:ai|a\.i\.?)\b/i.test(text)) {
    return true;
  }
  return /\b(?:this\s+is\s+(?:a\s+)?(?:bot|chatbot|robot|auto[\s-]?reply)|are\s+(?:you|u)\s+(?:a\s+)?(?:bot|chatbot|robot)|(?:you'?re|youre|ur)\s+(?:a\s+)?(?:bot|chatbot|robot)|talking\s+to\s+(?:a\s+)?(?:bot|robot)|is\s+this\s+(?:a\s+)?(?:bot|chatbot|robot|automated)|(?:hii|huyu)\s+ni\s+(?:bot|chatbot|robot|auto[\s-]?reply)|(?:wewe|ww)\s+ni\s+(?:bot|chatbot|robot)|ni\s+bot\b|zima\s+hii(?:\s+(?:bot|ghasia))?|toa\s+(?:hii\s+)?ghasia(?:\s+hapa)?|toa\s+hii\s+bot|wacha\s+(?:hii\s+)?bot|chatbot|auto[\s-]?reply|automated\s+reply)\b/i.test(
    text
  );
}

export function buildAiDisclosureMessage(appUrl?: string | null): string {
  const cleanUrl = normalizePublicAppOrigin(appUrl) || DEFAULT_PUBLIC_APP_URL;
  return `You're right 😅 This is my chatbot replying to you — sorry I'm not available at the moment, but you can leave a message here. Also, if you want a bot like this, sign up and try it for free to personalize your AI replies 🤖 Here's the link 🔗 ${cleanUrl}`;
}

export function appendAiDisclosureWithUrl(reply: string, appUrl?: string | null): string {
  const cleanUrl = normalizePublicAppOrigin(appUrl) || DEFAULT_PUBLIC_APP_URL;
  const disclosure = buildAiDisclosureMessage(cleanUrl);
  const trimmed = String(reply ?? '').trim();
  if (!trimmed) return disclosure;
  if (trimmed.includes(cleanUrl) && /chatbot replying to you/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}\n\n${disclosure}`;
}

export type WhatsAppCapabilitySupport = 'SUPPORTED' | 'PARTIALLY_SUPPORTED' | 'UNSUPPORTED';

export type WorkerCapabilitiesMap = Record<string, boolean>;

export interface WhatsAppCapabilityEntry {
  id: string;
  category: 'Messaging' | 'Media' | 'Groups' | 'Status' | 'Additional';
  feature: string;
  support: WhatsAppCapabilitySupport;
  requiresWorkerUpdate?: boolean;
  workerFlags?: string[];
  notes: string;
}

export const WHATSAPP_CAPABILITIES: WhatsAppCapabilityEntry[] = [
  // Messaging
  {
    id: 'text_messaging',
    category: 'Messaging',
    feature: 'Text Messaging & Auto-Replies',
    support: 'SUPPORTED',
    notes: 'Real-time 24/7 inbound/outbound messaging, manual dashboard replies, and failed-send retry.',
  },
  {
    id: 'formatting',
    category: 'Messaging',
    feature: 'Message Formatting (*bold*, _italic_, lists)',
    support: 'SUPPORTED',
    notes: 'Outbound AI and manual replies preserve WhatsApp markdown formatting cleanly.',
  },
  {
    id: 'quoted_forwarding',
    category: 'Messaging',
    feature: 'Quoted Replies & Forwarding Context',
    support: 'PARTIALLY_SUPPORTED',
    requiresWorkerUpdate: true,
    workerFlags: ['quotedReplies', 'forwarding'],
    notes: 'Inbound text is processed; sending explicit quoted/forwarded Baileys payloads unlocks dynamically with worker update.',
  },
  {
    id: 'reactions_edit_delete',
    category: 'Messaging',
    feature: 'Reactions, Edit & Delete Sent Messages',
    support: 'UNSUPPORTED',
    requiresWorkerUpdate: true,
    workerFlags: ['reactions', 'editMessage', 'deleteMessage'],
    notes: 'Requires worker-side Baileys reaction/revoke/edit API routes (see WHATSAPPBOT_README.md §12).',
  },
  {
    id: 'receipts_mentions_pins_disappearing',
    category: 'Messaging',
    feature: 'Read Receipts, Mentions, Pinned & Disappearing Messages',
    support: 'UNSUPPORTED',
    requiresWorkerUpdate: true,
    workerFlags: ['readReceipts', 'mentions', 'pinnedMessages', 'disappearingMessages'],
    notes: 'Worker currently exposes plain text send; receipt/pin/ephemeral controls unlock when worker advertises them.',
  },
  // Media
  {
    id: 'pdf_doc_rag',
    category: 'Media',
    feature: 'PDF, Markdown & Document Analysis',
    support: 'SUPPORTED',
    notes: 'Upload PDFs, guides, and FAQs in Knowledge Base for instant RAG answers & Playground testing.',
  },
  {
    id: 'image_media_url',
    category: 'Media',
    feature: 'Image Understanding & Link Extraction (!dl)',
    support: 'PARTIALLY_SUPPORTED',
    requiresWorkerUpdate: true,
    workerFlags: ['imageVision', 'mediaSend'],
    notes: 'URL link inspection (!dl) works live; Playground supports file tests, while live WhatsApp image vision requires worker forwarding.',
  },
  {
    id: 'voice_video_stickers_vcard_loc',
    category: 'Media',
    feature: 'Voice Transcription, Audio Notes, Video, Stickers, GIFs, Contact Cards & Location',
    support: 'UNSUPPORTED',
    requiresWorkerUpdate: true,
    workerFlags: ['voiceTranscription', 'audioReply', 'videoUnderstanding', 'stickersGifs', 'contactCards', 'locationMessages'],
    notes: 'Worker Baileys pipeline logs non-text media; multimedia send/transcription activates dynamically when worker enables media flags.',
  },
  // Groups
  {
    id: 'group_conversations',
    category: 'Groups',
    feature: 'Group Conversations & Group-Specific Personalities',
    support: 'SUPPORTED',
    notes: 'Replies to @g.us group chats when enabled, with custom instructions per group and thread summaries.',
  },
  {
    id: 'group_metadata_events',
    category: 'Groups',
    feature: 'Group Metadata, Mentions & Participant Events',
    support: 'PARTIALLY_SUPPORTED',
    requiresWorkerUpdate: true,
    workerFlags: ['groupMetadata', 'groupEvents'],
    notes: 'AI conversation summaries work from logged messages; live group roster/admin/join/leave events activate with worker flags.',
  },
  // Status
  {
    id: 'status_features',
    category: 'Status',
    feature: 'Status Detection, Media Understanding, Replies, Reactions & Publishing',
    support: 'UNSUPPORTED',
    requiresWorkerUpdate: true,
    workerFlags: ['statusDetection', 'statusPublish'],
    notes: 'Status broadcast events and publishing unlock dynamically once worker sets statusDetection / statusPublish.',
  },
  // Additional
  {
    id: 'multi_device_pairing',
    category: 'Additional',
    feature: 'Multi-Device Pairing Code & QR Linking + 24/7 Cloud Session',
    support: 'SUPPORTED',
    notes: 'Genuine worker pairing code & QR authentication, persistent Neon auth state, and live health telemetry.',
  },
  {
    id: 'contact_personalities',
    category: 'Additional',
    feature: 'Contact Info, Per-Contact AI Personalities & Quiet Hours',
    support: 'SUPPORTED',
    notes: 'Customize tone, instructions, pause rules, and AI chat summaries per contact.',
  },
  {
    id: 'presence_calls_polls_channels',
    category: 'Additional',
    feature: 'Typing/Recording Indicators, Call Events, Polls, Interactive Buttons, Business & Channels',
    support: 'UNSUPPORTED',
    requiresWorkerUpdate: true,
    workerFlags: ['presenceIndicators', 'callEvents', 'polls', 'interactiveMessages', 'channels'],
    notes: 'Unlocks automatically when worker /health advertises presenceIndicators, callEvents, or polls.',
  },
];

export function resolveWhatsAppCapabilities(workerCaps?: WorkerCapabilitiesMap | null): WhatsAppCapabilityEntry[] {
  if (!workerCaps || Object.keys(workerCaps).length === 0) {
    return WHATSAPP_CAPABILITIES;
  }
  return WHATSAPP_CAPABILITIES.map((entry) => {
    if (!entry.workerFlags || entry.workerFlags.length === 0) {
      return entry;
    }
    const enabledFlags = entry.workerFlags.filter((flag) => workerCaps[flag] === true);
    if (enabledFlags.length === 0) {
      return entry;
    }
    if (enabledFlags.length === entry.workerFlags.length) {
      return {
        ...entry,
        support: 'SUPPORTED' as const,
        requiresWorkerUpdate: false,
        notes: `${entry.notes} (Live on connected worker: ${enabledFlags.join(', ')}.)`,
      };
    }
    return {
      ...entry,
      support: 'PARTIALLY_SUPPORTED' as const,
      requiresWorkerUpdate: true,
      notes: `Active on worker: ${enabledFlags.join(', ')}. Pending: ${entry.workerFlags
        .filter((flag) => workerCaps[flag] !== true)
        .join(', ')}.`,
    };
  });
}



