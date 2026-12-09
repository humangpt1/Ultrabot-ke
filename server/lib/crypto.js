import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
let ephemeralSecret = null;
let runtimeAutoMasterSecret = null;
let runtimeAutoWorkerSecret = null;
export function setRuntimeAutoSecrets(secrets) {
    if (secrets.masterSecret)
        runtimeAutoMasterSecret = secrets.masterSecret;
    if (secrets.workerSigningSecret)
        runtimeAutoWorkerSecret = secrets.workerSigningSecret;
}
export function cleanEnv(name) {
    const raw = process.env[name];
    if (!raw)
        return '';
    return raw
        .replace(/\\r|\\n/g, '')
        .trim()
        .replace(/^(['"`])([\s\S]*)\1$/, '$2')
        .trim();
}
export function getDatabaseUrl() {
    const raw = cleanEnv('NEON_DATABASE_URL') ||
        cleanEnv('DATABASE_URL') ||
        cleanEnv('POSTGRES_URL') ||
        '';
    if (!raw)
        return '';
    return raw.startsWith('postgres://') ? `postgresql://${raw.slice('postgres://'.length)}` : raw;
}
export function getMasterSecret() {
    const configured = cleanEnv('APP_SECRET') ||
        cleanEnv('SESSION_SECRET') ||
        cleanEnv('WHATSAPP_WORKER_SECRET');
    if (configured)
        return configured;
    if (runtimeAutoMasterSecret)
        return runtimeAutoMasterSecret;
    const dbUrl = getDatabaseUrl();
    if (dbUrl) {
        return crypto
            .createHash('sha256')
            .update(`ultimate-bot-master-v1:${dbUrl}`)
            .digest('hex');
    }
    if (!ephemeralSecret) {
        // Persist an auto-generated local dev key so encrypted provider keys survive dev restarts
        if (!process.env.VERCEL) {
            try {
                const dir = path.resolve(process.cwd(), '.data');
                if (!fs.existsSync(dir))
                    fs.mkdirSync(dir, { recursive: true });
                const keyFile = path.join(dir, '.local-app-secret');
                if (fs.existsSync(keyFile)) {
                    ephemeralSecret = fs.readFileSync(keyFile, 'utf8').trim();
                }
                else {
                    ephemeralSecret = crypto.randomBytes(32).toString('hex');
                    fs.writeFileSync(keyFile, ephemeralSecret, { mode: 0o600 });
                }
                return ephemeralSecret;
            }
            catch {
                // fall through to in-memory
            }
        }
        ephemeralSecret = crypto.randomBytes(32).toString('hex');
    }
    return ephemeralSecret;
}
function deriveAesKey() {
    return crypto.createHash('sha256').update(getMasterSecret()).digest();
}
export function encryptSecret(plaintext) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', deriveAesKey(), iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${enc.toString('base64')}`;
}
export function decryptSecret(payload) {
    const [ivB64, tagB64, dataB64] = payload.split('.');
    if (!ivB64 || !tagB64 || !dataB64) {
        throw new Error('Invalid encrypted secret payload');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveAesKey(), Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([
        decipher.update(Buffer.from(dataB64, 'base64')),
        decipher.final(),
    ]).toString('utf8');
}
export function safeDecryptSecret(payload) {
    try {
        return decryptSecret(payload);
    }
    catch {
        return null;
    }
}
export function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
}
export function verifyPassword(password, stored) {
    try {
        if (!password || !stored)
            return false;
        const parts = stored.trim().split(':');
        const isPrefixed = parts.length === 3 && parts[0] === 'scrypt';
        const salt = isPrefixed ? parts[1] : parts.length === 2 ? parts[0] : '';
        const hashHex = isPrefixed ? parts[2] : parts.length === 2 ? parts[1] : '';
        if (!salt || !hashHex || !/^[a-f0-9]+$/i.test(hashHex))
            return false;
        const expected = Buffer.from(hashHex, 'hex');
        if (expected.length === 0)
            return false;
        const derived = crypto.scryptSync(password, salt, expected.length);
        if (derived.length !== expected.length)
            return false;
        return crypto.timingSafeEqual(derived, expected);
    }
    catch {
        return false;
    }
}
export function sha256Hex(input) {
    return crypto.createHash('sha256').update(input).digest('hex');
}
export function getWorkerSigningSecret() {
    return (cleanEnv('WORKER_SIGNING_SECRET') ||
        cleanEnv('WHATSAPP_WORKER_SECRET') ||
        runtimeAutoWorkerSecret ||
        getMasterSecret());
}
export function signWorkerPayload(rawBody) {
    const secret = getWorkerSigningSecret();
    const timestamp = String(Date.now());
    const signature = crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}.${rawBody}`)
        .digest('hex');
    return { timestamp, signature };
}
export function signWorkerWsToken(userId, sessionId) {
    const secret = getWorkerSigningSecret();
    const ts = String(Date.now());
    const canonical = sessionId ? `${ts}.WS:${userId}:${sessionId}` : `${ts}.WS:${userId}`;
    const sig = crypto.createHmac('sha256', secret).update(canonical).digest('hex');
    return { ts, sig };
}
