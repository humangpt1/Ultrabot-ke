import { GoogleGenAI } from '@google/genai';
import { runSimultaneousAiCompletion } from './aiRouter.js';
import { cleanEnv } from './crypto.js';
let cachedGemini = null;
let cachedKey = '';
export function getGeminiClient() {
    const apiKey = cleanEnv('GEMINI_API_KEY');
    if (!apiKey)
        return null;
    if (!cachedGemini || cachedKey !== apiKey) {
        cachedKey = apiKey;
        cachedGemini = new GoogleGenAI({
            apiKey,
            httpOptions: {
                headers: {
                    'User-Agent': 'aistudio-build',
                },
            },
        });
    }
    return cachedGemini;
}
export function isGeminiConfigured() {
    return Boolean(cleanEnv('GEMINI_API_KEY'));
}
export async function runHelperAiChat(params) {
    const systemPrompt = [
        params.isAdmin
            ? 'You are the Ultimate Bot Admin Helper AI — carry effortless Kraff street wit, Juice WRLD 999 positivity, XXXTentacion honesty, and Carti/Uzi nocturnal energy while remaining ultra-clear and formatted in Markdown.'
            : 'You are the Ultimate Bot Personal Helper AI — warm, playful, crystal-clear, and formatted cleanly in Markdown.',
        'Help users accomplish tasks inside Ultimate Bot quickly:',
        '1. Signing up or signing in with their phone number and password (e.g. 0712345678 or 254712345678).',
        '2. Linking their WhatsApp number using the 8-character pairing code or QR fallback (WhatsApp -> Linked Devices -> Link with phone number instead).',
        '3. Training their bot in **Train AI** using the Interest & Music Survey Trainer or uploading PDFs, Markdown docs, or source code files.',
        '4. Picking a Persona Preset (or letting music preferences auto-shape their bot personality) and choosing OpenRouter / AI models.',
        '5. Using built-in WhatsApp commands like `!search <topic>`, `!dl <url>`, `!persona`, and `!help`.',
        '6. Pay via M-Pesa to upgrade or get reconnected instantly (free plan included automatically on signup).',
        '7. If an admin asks about OpenRouter or Lipwa setup, explain the Admin Console AI Integrations and Lipwa & Plans tabs clearly.',
        'Format answers with clean Markdown (bold highlights, numbered steps, short code tags) and never expose internal file paths or private system internals.',
        params.contextHint ? `Current page context: ${params.contextHint}` : '',
    ]
        .filter(Boolean)
        .join('\n');
    const gemini = getGeminiClient();
    if (gemini) {
        try {
            const historyText = (params.history ?? [])
                .slice(-6)
                .map((m) => `${m.role === 'user' ? 'User' : 'Helper'}: ${m.content}`)
                .join('\n');
            const prompt = historyText
                ? `${historyText}\nUser: ${params.question}`
                : params.question;
            const response = await gemini.models.generateContent({
                model: 'gemini-4-hydrogen',
                contents: prompt,
                config: {
                    systemInstruction: systemPrompt,
                },
            });
            const text = response.text?.trim();
            if (text) {
                return { reply: text, engine: 'Personal Helper AI' };
            }
        }
        catch {
            // Fall through to active OpenRouter / multi-AI pool if configured
        }
    }
    const activeProviders = params.providers.filter((p) => p.enabled);
    if (activeProviders.length > 0) {
        const completion = await runSimultaneousAiCompletion({
            providers: activeProviders,
            messages: [
                { role: 'system', content: systemPrompt },
                ...(params.history ?? []).slice(-6),
                { role: 'user', content: params.question },
            ],
        });
        return {
            reply: completion.reply,
            engine: `${completion.providerName} (${completion.model})`,
        };
    }
    return {
        reply: '### How to Get Started with Ultimate Bot\n' +
            '1. **Sign in** with your phone number and password.\n' +
            '2. Open **WhatsApp Link** and tap **Get Pairing Code** (or **Scan QR Code**).\n' +
            '3. Open **Personality** to pick a fun vibe, and visit **Train AI** to upload **PDFs, Markdown, or code files**.\n' +
            '4. Your Free Plan is active from signup — pay via M-Pesa anytime in **Billing** to upgrade and get reconnected instantly.',
        engine: 'Ultimate Bot Guide',
    };
}
