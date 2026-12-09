import { cleanEnv } from './crypto.js';
const BASE = 'https://pay.lipwa.app';
const ORIGIN = 'https://account.lipwa.app';
const tokenCache = new Map();
export function getEnvLipwaCredentials() {
    const email = cleanEnv('LIPWA_EMAIL');
    const password = cleanEnv('LIPWA_PASSWORD');
    const channelId = cleanEnv('LIPWA_CHANNEL');
    if (!email || !password || !channelId)
        return null;
    return { email, password, channelId };
}
export function normalizeKenyanPhone(phone) {
    const digits = String(phone).replace(/\D/g, '');
    if (digits.startsWith('0') && digits.length === 10)
        return `254${digits.slice(1)}`;
    if (digits.startsWith('254') && digits.length === 12)
        return digits;
    if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) {
        return `254${digits}`;
    }
    throw new Error('Enter a valid Kenyan phone number (e.g. 0712345678 or 254712345678)');
}
export async function authenticateLipwa(creds, force = false) {
    const cacheKey = `${creds.email}:${creds.channelId}`;
    const cached = tokenCache.get(cacheKey);
    if (!force && cached && Date.now() < cached.expiresAt) {
        return cached.token;
    }
    const res = await fetch(`${BASE}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Referer: `${ORIGIN}/` },
        body: JSON.stringify({ email: creds.email, password: creds.password }),
        signal: AbortSignal.timeout(12_000),
    });
    const body = (await res.json().catch(() => ({})));
    const tok = body.token || body.access_token;
    if (!res.ok || !tok) {
        throw new Error(`Lipwa login failed (${res.status}): ${body.message || 'Check email & password'}`);
    }
    tokenCache.set(cacheKey, { token: tok, expiresAt: Date.now() + 24 * 60 * 1000 });
    return tok;
}
export async function sendLipwaStkPush(creds, phone, amountKes) {
    const normalizedPhone = normalizeKenyanPhone(phone);
    const attempt = async (token) => fetch(`${BASE}/stkpush/customer`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            Origin: ORIGIN,
            Referer: `${ORIGIN}/`,
        },
        body: JSON.stringify({
            channel_id: creds.channelId,
            phone: normalizedPhone,
            amount: Number(amountKes),
        }),
        signal: AbortSignal.timeout(15_000),
    });
    let res = await attempt(await authenticateLipwa(creds));
    if (res.status === 401)
        res = await attempt(await authenticateLipwa(creds, true));
    const body = (await res.json().catch(() => ({})));
    const pushId = body.id || body.CheckoutRequestID || body.data?.id || body.data?.CheckoutRequestID;
    if (!res.ok || !pushId) {
        throw new Error(`Lipwa M-Pesa checkout rejected (${res.status}): ${body.message || 'Check channel & phone'}`);
    }
    return pushId;
}
export async function fetchLipwaTransactions(creds) {
    let res = await fetch(`${BASE}/transactions`, {
        headers: {
            Authorization: `Bearer ${await authenticateLipwa(creds)}`,
            Origin: ORIGIN,
            Referer: `${ORIGIN}/`,
        },
        signal: AbortSignal.timeout(12_000),
    });
    if (res.status === 401) {
        res = await fetch(`${BASE}/transactions`, {
            headers: {
                Authorization: `Bearer ${await authenticateLipwa(creds, true)}`,
                Origin: ORIGIN,
                Referer: `${ORIGIN}/`,
            },
            signal: AbortSignal.timeout(12_000),
        });
    }
    if (!res.ok)
        throw new Error(`Lipwa /transactions HTTP ${res.status}`);
    const data = (await res.json());
    return data.transactions ?? [];
}
export function matchLipwaTransaction(txs, params) {
    const wantPhone = normalizeKenyanPhone(params.phone);
    const idNeedle = params.pushId.replace(/^ws_CO_/, '');
    for (const t of txs) {
        const when = Date.parse(t.payment_date);
        if (!Number.isFinite(when) || when < params.startedAtMs - 15_000)
            continue;
        try {
            if (normalizeKenyanPhone(t.phone) !== wantPhone)
                continue;
        }
        catch {
            continue;
        }
        if (Number(t.amount) !== Number(params.expectedAmount))
            continue;
        if (t.transaction_type && t.transaction_type !== 'Credit')
            continue;
        const ref = String(t.reference || '');
        if (idNeedle && ref && !ref.includes(idNeedle))
            continue;
        if (!t.receipt_number)
            continue;
        return t;
    }
    return null;
}
