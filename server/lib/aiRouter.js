import { cleanEnv, safeDecryptSecret } from './crypto.js';
export const OPENROUTER_RECOMMENDED_MODELS = [
    'openrouter/auto',
    'openai/gpt-4o-mini',
    'anthropic/claude-3.5-sonnet',
    'google/gemini-2.5-flash',
    'deepseek/deepseek-chat-v3-0324',
    'meta-llama/llama-3.3-70b-instruct:free',
];
export const PROVIDER_PRESETS = {
    openrouter: {
        label: 'OpenRouter (Recommended)',
        baseUrl: 'https://openrouter.ai/api/v1',
        defaultModel: 'openai/gpt-4o-mini',
    },
    openai: {
        label: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        defaultModel: 'gpt-4o-mini',
    },
    groq: {
        label: 'Groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        defaultModel: 'llama-3.3-70b-versatile',
    },
    deepseek: {
        label: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        defaultModel: 'deepseek-chat',
    },
    gemini: {
        label: 'Google Gemini (OpenAI Compat)',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        defaultModel: 'gemini-2.5-flash',
    },
    together: {
        label: 'Together AI',
        baseUrl: 'https://api.together.xyz/v1',
        defaultModel: 'meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo',
    },
    custom: {
        label: 'Custom OpenAI-Compatible',
        baseUrl: '',
        defaultModel: '',
    },
};
export function getEnvAiProviders() {
    const list = [];
    const orKey = cleanEnv('OPENROUTER_API_KEY');
    if (orKey) {
        list.push({
            envVar: 'OPENROUTER_API_KEY',
            name: 'OpenRouter (.env)',
            providerType: 'openrouter',
            baseUrl: PROVIDER_PRESETS.openrouter.baseUrl,
            defaultModel: cleanEnv('OPENROUTER_DEFAULT_MODEL') || PROVIDER_PRESETS.openrouter.defaultModel,
            priority: 1,
            apiKey: orKey,
        });
    }
    const oaiKey = cleanEnv('OPENAI_API_KEY');
    if (oaiKey) {
        list.push({
            envVar: 'OPENAI_API_KEY',
            name: 'OpenAI (.env)',
            providerType: 'openai',
            baseUrl: PROVIDER_PRESETS.openai.baseUrl,
            defaultModel: PROVIDER_PRESETS.openai.defaultModel,
            priority: 2,
            apiKey: oaiKey,
        });
    }
    const groqKey = cleanEnv('GROQ_API_KEY');
    if (groqKey) {
        list.push({
            envVar: 'GROQ_API_KEY',
            name: 'Groq (.env)',
            providerType: 'groq',
            baseUrl: PROVIDER_PRESETS.groq.baseUrl,
            defaultModel: PROVIDER_PRESETS.groq.defaultModel,
            priority: 3,
            apiKey: groqKey,
        });
    }
    const dsKey = cleanEnv('DEEPSEEK_API_KEY');
    if (dsKey) {
        list.push({
            envVar: 'DEEPSEEK_API_KEY',
            name: 'DeepSeek (.env)',
            providerType: 'deepseek',
            baseUrl: PROVIDER_PRESETS.deepseek.baseUrl,
            defaultModel: PROVIDER_PRESETS.deepseek.defaultModel,
            priority: 4,
            apiKey: dsKey,
        });
    }
    return list;
}
function resolveProviderApiKey(provider) {
    const decrypted = safeDecryptSecret(provider.encryptedApiKey);
    if (decrypted)
        return decrypted;
    // Fallback gracefully to matching .env variable if APP_SECRET changed across deploys
    if (provider.providerType === 'openrouter')
        return cleanEnv('OPENROUTER_API_KEY') || null;
    if (provider.providerType === 'openai')
        return cleanEnv('OPENAI_API_KEY') || null;
    if (provider.providerType === 'groq')
        return cleanEnv('GROQ_API_KEY') || null;
    if (provider.providerType === 'deepseek')
        return cleanEnv('DEEPSEEK_API_KEY') || null;
    return null;
}
let roundRobinCursor = 0;
export async function fetchProviderModels(params) {
    const cleanUrl = params.baseUrl.replace(/\/$/, '');
    const isOpenRouter = cleanUrl.includes('openrouter.ai');
    const defaultEntry = {
        id: params.fallbackModel,
        name: params.fallbackModel,
        contextLength: 128000,
        promptPricePerMillion: '0',
        completionPricePerMillion: '0',
    };
    try {
        const res = await fetch(`${cleanUrl}/models`, {
            headers: {
                Authorization: `Bearer ${params.apiKey.trim()}`,
                'HTTP-Referer': cleanEnv('APP_URL') || 'https://ultimatebot.app',
                'X-Title': 'Ultimate Bot',
            },
            signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
            return isOpenRouter
                ? [
                    defaultEntry,
                    ...OPENROUTER_RECOMMENDED_MODELS.filter((m) => m !== params.fallbackModel).map((m) => ({
                        id: m,
                        name: m,
                        contextLength: 128000,
                        promptPricePerMillion: '0',
                        completionPricePerMillion: '0',
                    })),
                ]
                : [defaultEntry];
        }
        const json = (await res.json());
        const raw = json.data ?? [];
        // Prioritize recommended OpenRouter slugs & free models first, then remaining models
        const ranked = isOpenRouter
            ? [...raw].sort((a, b) => {
                const aPri = OPENROUTER_RECOMMENDED_MODELS.includes(a.id) ? 0 : a.id.endsWith(':free') ? 1 : 2;
                const bPri = OPENROUTER_RECOMMENDED_MODELS.includes(b.id) ? 0 : b.id.endsWith(':free') ? 1 : 2;
                return aPri - bPri;
            })
            : raw;
        const list = ranked.slice(0, 120).map((m) => ({
            id: m.id,
            name: m.name || m.id,
            contextLength: m.context_length ?? 128000,
            promptPricePerMillion: m.pricing?.prompt ? String(Number(m.pricing.prompt) * 1_000_000) : '0',
            completionPricePerMillion: m.pricing?.completion
                ? String(Number(m.pricing.completion) * 1_000_000)
                : '0',
        }));
        if (isOpenRouter && !list.some((m) => m.id === 'openrouter/auto')) {
            list.unshift({
                id: 'openrouter/auto',
                name: 'OpenRouter Auto Router',
                contextLength: 200000,
                promptPricePerMillion: '0',
                completionPricePerMillion: '0',
            });
        }
        if (list.length === 0)
            return [defaultEntry];
        if (!list.some((m) => m.id === params.fallbackModel)) {
            list.unshift(defaultEntry);
        }
        return list;
    }
    catch {
        return isOpenRouter
            ? [
                defaultEntry,
                ...OPENROUTER_RECOMMENDED_MODELS.filter((m) => m !== params.fallbackModel).map((m) => ({
                    id: m,
                    name: m,
                    contextLength: 128000,
                    promptPricePerMillion: '0',
                    completionPricePerMillion: '0',
                })),
            ]
            : [defaultEntry];
    }
}
export async function runSimultaneousAiCompletion(params) {
    const active = params.providers.filter((p) => p.enabled);
    if (active.length === 0) {
        throw new Error('No AI providers are active yet. An admin can add OpenRouter or another AI key in the Admin Console.');
    }
    // Rotate starting provider for simultaneous multi-AI distribution, prioritizing preferred provider / OpenRouter slug match
    const ordered = [...active].sort((a, b) => a.priority - b.priority);
    const startIdx = roundRobinCursor % ordered.length;
    roundRobinCursor = (roundRobinCursor + 1) % 100_000;
    let candidates = [...ordered.slice(startIdx), ...ordered.slice(0, startIdx)];
    let targetProviderId = params.preferredProviderId || null;
    if (!targetProviderId && params.preferredModel && params.preferredModel.includes('/')) {
        const orMatch = candidates.find((p) => p.providerType === 'openrouter');
        if (orMatch)
            targetProviderId = orMatch.id;
    }
    if (targetProviderId) {
        const match = candidates.find((p) => p.id === targetProviderId);
        if (match) {
            candidates = [match, ...candidates.filter((p) => p.id !== match.id)];
        }
    }
    const errors = [];
    for (const provider of candidates) {
        try {
            const apiKey = resolveProviderApiKey(provider);
            if (!apiKey) {
                errors.push(`${provider.name}: API key needs re-saving or setting in .env`);
                continue;
            }
            const cleanUrl = provider.baseUrl.replace(/\/$/, '');
            const usePreferredModel = Boolean(params.preferredModel) &&
                (targetProviderId === provider.id ||
                    (provider.providerType === 'openrouter' && Boolean(params.preferredModel?.includes('/'))));
            const modelToUse = usePreferredModel && params.preferredModel ? params.preferredModel : provider.defaultModel;
            const res = await fetch(`${cleanUrl}/chat/completions`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${apiKey}`,
                    'HTTP-Referer': cleanEnv('APP_URL') || 'https://ultimatebot.app',
                    'X-Title': 'Ultimate Bot',
                },
                body: JSON.stringify({
                    model: modelToUse,
                    messages: params.messages,
                }),
                signal: AbortSignal.timeout(25_000),
            });
            const json = (await res.json().catch(() => ({})));
            if (!res.ok) {
                errors.push(`${provider.name}: ${json.error?.message || `HTTP ${res.status}`}`);
                continue;
            }
            const reply = json.choices?.[0]?.message?.content?.trim();
            if (!reply) {
                errors.push(`${provider.name}: empty completion`);
                continue;
            }
            return {
                reply,
                providerId: provider.id,
                providerName: provider.name,
                model: modelToUse,
                promptTokens: json.usage?.prompt_tokens ?? 0,
                completionTokens: json.usage?.completion_tokens ?? 0,
                totalTokens: json.usage?.total_tokens ?? 0,
            };
        }
        catch (err) {
            errors.push(`${provider.name}: ${err instanceof Error ? err.message : 'Request failed'}`);
        }
    }
    throw new Error(`All active AI providers failed (${errors.join('; ')})`);
}
