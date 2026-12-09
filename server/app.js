import crypto from 'node:crypto';
import express from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { normalizeLoginPhone, store } from './db/store.js';
import { cleanEnv, hashPassword, safeDecryptSecret, sha256Hex, verifyPassword, } from './lib/crypto.js';
import { getSessionUser, issueSession, refreshSessionIfPresent, requireAdminUser, requireAuthUser, revokeSession, sanitizeUser, } from './lib/auth.js';
import { authenticateLipwa, fetchLipwaTransactions, matchLipwaTransaction, normalizeKenyanPhone, sendLipwaStkPush, } from './lib/lipwa.js';
import { fetchProviderModels, OPENROUTER_RECOMMENDED_MODELS, PROVIDER_PRESETS, runSimultaneousAiCompletion, } from './lib/aiRouter.js';
import { computeBotCompletion, normalizePersonalityStudio, normalizePublicAppOrigin, STUDIO_PRESETS, } from '../shared/botTypes.js';
import { ADMIN_SIGNATURE_PRESETS, executeBotPipeline, extractBotFromMaterial, generateRandomizedPersonality, getPersonaPresetsForRole, runCreatorChatTurn, runSurveyResearchAndCalibration, runTrainingChatTurn, summarizeConversationThread, } from './lib/botTools.js';
import { MAX_USER_KNOWLEDGE_DOCS, processAndIndexKnowledgeDoc, reprocessExistingKnowledgeDoc, retrieveRelevantChunks, } from './lib/knowledge.js';
import { isGeminiConfigured, runHelperAiChat } from './lib/geminiHelper.js';
import { callWorker, callWorkerFeature, createSignedWorkerWsUrl, getWhatsAppEngineMode, isWorkerConfigured, pingExternalWorkerKeepAlive, WorkerFeatureError, } from './lib/workerClient.js';
const ADMIN_PHONE = normalizeLoginPhone(cleanEnv('ADMIN_PHONE') || cleanEnv('WORKER_ADMIN_PIN') || '0746100508');
const rateBuckets = new Map();
function rateLimit(keyPrefix, maxRequests, windowMs) {
    return (req, res, next) => {
        const ip = req.ip || req.socket.remoteAddress || 'unknown';
        const key = `${keyPrefix}:${ip}`;
        const now = Date.now();
        const bucket = rateBuckets.get(key);
        if (!bucket || now > bucket.resetAt) {
            rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
            next();
            return;
        }
        if (bucket.count >= maxRequests) {
            res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
            return;
        }
        bucket.count += 1;
        next();
    };
}
function verifyMutationHeader(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
        next();
        return;
    }
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    const reqWith = String(req.headers['x-requested-with'] || '').trim().toLowerCase();
    const hasCustomHeader = reqWith === 'ultimatebot';
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    const origin = req.headers.origin;
    const referer = req.headers.referer;
    const hostCandidates = [
        ...String(req.headers['x-forwarded-host'] || '').split(','),
        ...String(req.headers.host || '').split(','),
    ]
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
    if (hasBearer || hasCustomHeader || secFetchSite === 'same-origin') {
        next();
        return;
    }
    for (const candidate of [origin, referer]) {
        if (candidate && hostCandidates.length > 0) {
            try {
                const candidateHost = new URL(candidate).host.toLowerCase();
                if (hostCandidates.includes(candidateHost)) {
                    next();
                    return;
                }
            }
            catch {
                // ignore invalid URL
            }
        }
    }
    res.status(403).json({ error: 'Invalid request origin' });
}
export async function createApp() {
    await store.init();
    // Automatically restore connected WhatsApp bots only when running standalone without a live external /worker
    if (process.env.VERCEL !== '1' && process.env.VERCEL !== 'true') {
        const engineOnBoot = await getWhatsAppEngineMode();
        if (engineOnBoot.mode === 'built-in') {
            const localEnginePath = ['./lib/', 'whatsappEngine', '.js'].join('');
            import(localEnginePath)
                .then(({ embeddedWhatsAppEngine }) => embeddedWhatsAppEngine.restoreOnBoot())
                .catch((err) => console.error('[Ultimate Bot] Engine boot warning:', err));
        }
    }
    let lastPersistedPublicAppUrl = '';
    const extractPublicOriginFromRequest = (req) => {
        const originHeader = normalizePublicAppOrigin(req.headers.origin);
        if (originHeader)
            return originHeader;
        const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
            .split(',')[0]
            .trim();
        if (!rawHost)
            return null;
        const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
            .split(',')[0]
            .trim()
            .toLowerCase();
        const proto = rawProto === 'http' ? 'http' : 'https';
        return normalizePublicAppOrigin(`${proto}://${rawHost}`);
    };
    const app = express();
    app.set('trust proxy', 1);
    app.use((req, _res, next) => {
        const publicOrigin = extractPublicOriginFromRequest(req);
        if (publicOrigin && publicOrigin !== lastPersistedPublicAppUrl) {
            lastPersistedPublicAppUrl = publicOrigin;
            void store.savePublicAppUrl(publicOrigin).catch(() => { });
        }
        next();
    });
    app.use(express.json({ limit: '8mb' }));
    app.use('/api', verifyMutationHeader);
    app.get('/api/health', async (_req, res) => {
        try {
            await store.healthPing();
            const [providers, lipwa, engine] = await Promise.all([
                store.listAiProviders(),
                store.getLipwaCredentials(),
                getWhatsAppEngineMode(),
            ]);
            res.json({
                ok: true,
                dbMode: store.mode(),
                activeAiProviders: providers.filter((p) => p.enabled).length,
                lipwaConfigured: Boolean(lipwa),
                workerConfigured: engine.ready,
                whatsappEngineMode: engine.mode,
                geminiConfigured: isGeminiConfigured(),
            });
        }
        catch (err) {
            const msg = (err instanceof Error ? err.message : 'Health error').replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[database-url]');
            res.status(500).json({
                ok: false,
                dbMode: store.mode(),
                error: msg,
            });
        }
    });
    // Lightweight always-online keepalive endpoint for uptime monitors (keeps Neon & /worker warm 24/7)
    app.get('/api/keepalive', async (_req, res) => {
        try {
            await store.healthPing();
            const engine = await getWhatsAppEngineMode();
            res.json({
                ok: true,
                alwaysOnline: true,
                workerMode: engine.mode,
                workerReady: engine.ready,
                activeSockets: engine.activeSockets,
                lastHeartbeatAt: engine.lastHeartbeatAt,
            });
        }
        catch (err) {
            res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Keepalive error' });
        }
    });
    // Vercel / external fleet keep-alive cron endpoint
    app.get('/api/cron/whatsapp-keepalive', async (req, res) => {
        try {
            const cronSecret = cleanEnv('CRON_SECRET');
            if (cronSecret) {
                if (req.headers.authorization !== `Bearer ${cronSecret}`) {
                    res.status(401).json({ error: 'Unauthorized' });
                    return;
                }
            }
            else {
                const admin = await getSessionUser(req);
                if (!admin || admin.role !== 'admin') {
                    res.status(401).json({ error: 'Unauthorized' });
                    return;
                }
            }
            const result = await pingExternalWorkerKeepAlive();
            res.json({ ok: true, ...result });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Fleet keepalive error' });
        }
    });
    // Public subscription plans for landing pricing cards
    app.get('/api/plans', async (_req, res) => {
        try {
            const plans = await store.listPublicPlans();
            res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
            res.json({ plans });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load plans' });
        }
    });
    // In-App Helper AI endpoint
    const helperAiSchema = z.object({
        question: z.string().trim().min(1).max(1200),
        contextHint: z.string().trim().max(120).optional(),
        history: z
            .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(1500) }))
            .max(10)
            .optional(),
    });
    app.post('/api/helper-ai', rateLimit('helper-ai', 30, 60_000), async (req, res) => {
        try {
            const parsed = helperAiSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Please enter a question for Helper AI.' });
                return;
            }
            const [providers, sessionUser] = await Promise.all([
                store.listAiProviders(),
                getSessionUser(req),
            ]);
            const result = await runHelperAiChat({
                question: parsed.data.question,
                history: parsed.data.history,
                providers,
                contextHint: parsed.data.contextHint,
                isAdmin: sessionUser?.role === 'admin',
            });
            res.json({ ok: true, ...result });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Helper AI unavailable' });
        }
    });
    // === Phone + Password Auth (Admin 0746100508 routed silently) ===
    const registerSchema = z.object({
        phone: z.string().trim().min(9).max(20),
        password: z.string().min(6).max(128),
    });
    app.post('/api/auth/register', rateLimit('register', 25, 60_000), async (req, res) => {
        try {
            const parsed = registerSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Enter a valid phone number and a password (6+ characters)' });
                return;
            }
            const phone = normalizeLoginPhone(parsed.data.phone);
            if (phone.length < 9 || phone.length > 15) {
                res.status(400).json({ error: 'Enter a valid phone number with country code (e.g. 254712345678)' });
                return;
            }
            if (await store.findUserByIdentifier(phone)) {
                res.status(409).json({ error: 'An account with this phone number already exists. Please sign in.' });
                return;
            }
            const role = phone === ADMIN_PHONE ? 'admin' : 'customer';
            const user = await store.createUserWorkspace({
                phone,
                fullName: role === 'admin' ? 'Platform Admin' : `+${phone}`,
                passwordHash: hashPassword(parsed.data.password),
                role,
            });
            const token = await issueSession(res, user.id);
            await store.logAudit({
                actorUserId: user.id,
                action: role === 'admin' ? 'auth.admin_initialized' : 'auth.register',
                targetType: 'user',
                targetId: user.id,
            });
            res.status(201).json({ ok: true, token, user: sanitizeUser(user) });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Registration failed' });
        }
    });
    const loginSchema = z.object({
        phone: z.string().trim().min(3).max(120).optional(),
        email: z.string().trim().min(3).max(120).optional(),
        identifier: z.string().trim().min(3).max(120).optional(),
        password: z.string().min(1).max(256),
    });
    app.post('/api/auth/login', rateLimit('login', 30, 60_000), async (req, res) => {
        try {
            const parsed = loginSchema.safeParse(req.body);
            const rawIdentifier = parsed.success
                ? (parsed.data.identifier || parsed.data.email || parsed.data.phone || '').trim()
                : '';
            if (!parsed.success || !rawIdentifier) {
                res.status(400).json({ error: 'Enter your phone number (or email) and password' });
                return;
            }
            const normPhone = rawIdentifier.includes('@') ? '' : normalizeLoginPhone(rawIdentifier);
            let user = await store.findUserByIdentifier(rawIdentifier);
            // Seamless first-run setup when the designated admin phone (0746100508) signs in for the first time
            if (!user && normPhone && normPhone === ADMIN_PHONE) {
                if (parsed.data.password.length < 6) {
                    res.status(400).json({ error: 'Choose a password with at least 6 characters' });
                    return;
                }
                user = await store.createUserWorkspace({
                    phone: ADMIN_PHONE,
                    fullName: 'Platform Admin',
                    passwordHash: hashPassword(parsed.data.password),
                    role: 'admin',
                });
                const token = await issueSession(res, user.id);
                await store.logAudit({
                    actorUserId: user.id,
                    action: 'auth.admin_initialized',
                    targetType: 'user',
                    targetId: user.id,
                });
                res.json({ ok: true, authenticated: true, token, user: sanitizeUser(user) });
                return;
            }
            if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
                res.status(401).json({ error: 'Invalid phone number/email or password' });
                return;
            }
            if (user.status !== 'active') {
                res.status(403).json({ error: 'This account is suspended. Contact WhatsApp help at +254 746 100 508.' });
                return;
            }
            // Ensure designated admin phone always retains admin privileges upon valid password login
            if (user.phone === ADMIN_PHONE && user.role !== 'admin') {
                user = (await store.promoteUserToAdmin(user.id)) ?? user;
            }
            const token = await issueSession(res, user.id);
            res.json({ ok: true, authenticated: true, token, user: sanitizeUser(user) });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Login failed' });
        }
    });
    app.post('/api/auth/logout', async (req, res) => {
        try {
            await revokeSession(req, res);
            res.json({ ok: true });
        }
        catch {
            res.json({ ok: true });
        }
    });
    app.get('/api/auth/me', async (req, res) => {
        try {
            const user = await getSessionUser(req);
            if (!user) {
                res.status(401).json({ authenticated: false, user: null });
                return;
            }
            await refreshSessionIfPresent(req, res);
            const grace = await store.getSystemSetting(`pw_grace:${user.id}`);
            const mustSetPassword = Boolean(grace?.expiresAt && grace.expiresAt > Date.now());
            res.json({ authenticated: true, user: sanitizeUser(user), mustSetPassword });
        }
        catch (err) {
            res.status(503).json({
                authenticated: false,
                user: null,
                error: err instanceof Error ? err.message : 'Session check unavailable',
            });
        }
    });
    app.get('/api/auth/session', async (req, res) => {
        try {
            const user = await getSessionUser(req);
            if (!user) {
                res.json({ authenticated: false, user: null });
                return;
            }
            await refreshSessionIfPresent(req, res);
            const grace = await store.getSystemSetting(`pw_grace:${user.id}`);
            const mustSetPassword = Boolean(grace?.expiresAt && grace.expiresAt > Date.now());
            res.json({ authenticated: true, user: sanitizeUser(user), mustSetPassword });
        }
        catch (err) {
            res.status(503).json({
                authenticated: false,
                user: null,
                error: err instanceof Error ? err.message : 'Session check unavailable',
            });
        }
    });
    function maskPhone(digits) {
        if (digits.length <= 5)
            return `+${digits}`;
        return `+${digits.slice(0, 5)}••••${digits.slice(-3)}`;
    }
    function extractConnPhones(conn, fallbackUserPhone) {
        const set = new Set();
        if (conn.phoneNumber) {
            const p = normalizeLoginPhone(conn.phoneNumber);
            if (p)
                set.add(p);
        }
        const jid = typeof conn.metadata?.accountJid === 'string' ? conn.metadata.accountJid : '';
        if (jid) {
            const jidPhone = normalizeLoginPhone(jid.split(':')[0].split('@')[0]);
            if (jidPhone)
                set.add(jidPhone);
        }
        if (fallbackUserPhone) {
            const uPhone = normalizeLoginPhone(fallbackUserPhone);
            if (uPhone)
                set.add(uPhone);
        }
        return Array.from(set);
    }
    const forgotStartSchema = z.object({
        identifier: z.string().trim().min(3).max(120),
        lastWhatsAppNumber: z.string().trim().min(7).max(24),
        mode: z.enum(['auto', 'relink', 'code']).optional(),
    });
    app.post('/api/auth/forgot-password/start', rateLimit('forgot-start', 12, 60_000), async (req, res) => {
        try {
            const parsed = forgotStartSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Enter your account phone/email and last connected WhatsApp number.' });
                return;
            }
            const user = await store.findUserByIdentifier(parsed.data.identifier);
            if (!user || user.status !== 'active') {
                res.status(404).json({ error: 'No active account found matching that phone number or email.' });
                return;
            }
            const conn = await store.getOrCreateBotConnection(user.id);
            const knownPhones = extractConnPhones(conn, user.phone);
            const providedPhone = normalizeLoginPhone(parsed.data.lastWhatsAppNumber);
            if (!providedPhone || providedPhone.length < 9 || !knownPhones.includes(providedPhone)) {
                res.status(403).json({
                    error: 'That number does not match the last connected WhatsApp device on this account.',
                });
                return;
            }
            const expectedPhone = providedPhone;
            const recoveryToken = crypto.randomBytes(24).toString('hex');
            const code = String(crypto.randomInt(100000, 999999));
            const challenge = {
                userId: user.id,
                sessionId: conn.sessionId,
                expectedPhone,
                codeHash: sha256Hex(code),
                attempts: 0,
                startedAt: Date.now(),
                expiresAt: Date.now() + 15 * 60_000,
            };
            const storageKey = `pw_recovery:${sha256Hex(recoveryToken)}`;
            await store.setSystemSetting(storageKey, challenge);
            const workerReady = await isWorkerConfigured();
            const preferredMode = parsed.data.mode || 'auto';
            // Path A: Bot is connected and code delivery requested -> send 6-digit OTP to WhatsApp
            if (preferredMode !== 'relink' && conn.status === 'connected' && workerReady) {
                try {
                    await callWorker('/internal/whatsapp/send', {
                        userId: user.id,
                        sessionId: conn.sessionId,
                        to: `${expectedPhone}@s.whatsapp.net`,
                        text: `Ultimate Bot Password Recovery Code: *${code}*\n\nEnter this code on the sign-in screen to open Settings and change your password. Expires in 15 minutes.`,
                        waMessageId: `pwrec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
                    });
                    res.json({
                        ok: true,
                        recoveryToken,
                        method: 'whatsapp_code',
                        maskedPhone: maskPhone(expectedPhone),
                        canRelink: true,
                    });
                    return;
                }
                catch {
                    // Fall through cleanly to Relink via Last Connected Device
                }
            }
            // Path B: Relink via Last Connected WhatsApp Device Number
            if (!workerReady) {
                res.status(503).json({
                    error: 'WhatsApp recovery worker is temporarily unavailable. Try again shortly or contact +254 746 100 508.',
                });
                return;
            }
            await store.updateBotConnection(user.id, {
                status: 'initializing',
                connectionMethod: 'pairing_code',
                phoneNumber: expectedPhone,
                pairingCode: null,
                pairingCodeExpiresAt: null,
                qrCode: null,
                qrExpiresAt: null,
                lastError: null,
            });
            const workerRes = await callWorker('/internal/whatsapp/connect', {
                userId: user.id,
                sessionId: conn.sessionId,
                method: 'pairing_code',
                phoneNumber: expectedPhone,
                freshAuth: true,
            });
            const latest = await store.getOrCreateBotConnection(user.id);
            const qrRaw = workerRes.qr || latest.qrCode;
            const qrDataUrl = qrRaw ? await QRCode.toDataURL(qrRaw, { width: 280, margin: 2 }) : null;
            res.json({
                ok: true,
                recoveryToken,
                method: 'relink',
                maskedPhone: maskPhone(expectedPhone),
                pairingCode: workerRes.pairingCode ?? latest.pairingCode ?? null,
                pairingCodeExpiresAt: latest.pairingCodeExpiresAt ?? null,
                qrDataUrl,
                qrExpiresAt: latest.qrExpiresAt ?? null,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to start password recovery' });
        }
    });
    app.post('/api/auth/forgot-password/relink-method', rateLimit('forgot-relink', 15, 60_000), async (req, res) => {
        try {
            const schema = z.object({
                recoveryToken: z.string().trim().min(16).max(128),
                method: z.enum(['pairing_code', 'qr']),
            });
            const parsed = schema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid relink request.' });
                return;
            }
            const storageKey = `pw_recovery:${sha256Hex(parsed.data.recoveryToken)}`;
            const challenge = await store.getSystemSetting(storageKey);
            if (!challenge || challenge.expiresAt <= Date.now()) {
                res.status(400).json({ error: 'Recovery session expired. Start forgot password again.' });
                return;
            }
            if (!(await isWorkerConfigured())) {
                res.status(503).json({ error: 'WhatsApp worker is temporarily unavailable.' });
                return;
            }
            await store.updateBotConnection(challenge.userId, {
                status: 'initializing',
                connectionMethod: parsed.data.method,
                phoneNumber: challenge.expectedPhone,
                pairingCode: null,
                pairingCodeExpiresAt: null,
                qrCode: null,
                qrExpiresAt: null,
                lastError: null,
            });
            const workerRes = await callWorker('/internal/whatsapp/connect', {
                userId: challenge.userId,
                sessionId: challenge.sessionId,
                method: parsed.data.method,
                phoneNumber: parsed.data.method === 'pairing_code' ? challenge.expectedPhone : undefined,
                freshAuth: true,
            });
            const latest = await store.getOrCreateBotConnection(challenge.userId);
            const qrRaw = workerRes.qr || latest.qrCode;
            const qrDataUrl = qrRaw ? await QRCode.toDataURL(qrRaw, { width: 280, margin: 2 }) : null;
            res.json({
                ok: true,
                status: latest.status,
                pairingCode: workerRes.pairingCode ?? latest.pairingCode ?? null,
                pairingCodeExpiresAt: latest.pairingCodeExpiresAt ?? null,
                qrDataUrl,
                qrExpiresAt: latest.qrExpiresAt ?? null,
            });
        }
        catch (err) {
            res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to switch relink method' });
        }
    });
    app.post('/api/auth/forgot-password/relink-status', async (req, res) => {
        try {
            const schema = z.object({ recoveryToken: z.string().trim().min(16).max(128) });
            const parsed = schema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Missing recovery token.' });
                return;
            }
            const storageKey = `pw_recovery:${sha256Hex(parsed.data.recoveryToken)}`;
            const challenge = await store.getSystemSetting(storageKey);
            if (!challenge || challenge.expiresAt <= Date.now()) {
                res.status(400).json({ error: 'Recovery session expired. Start forgot password again.' });
                return;
            }
            const conn = await store.getOrCreateBotConnection(challenge.userId);
            const lastConnMs = conn.lastConnectedAt ? new Date(conn.lastConnectedAt).getTime() : 0;
            const connectedAfterStart = conn.status === 'connected' && lastConnMs >= challenge.startedAt - 10_000;
            if (connectedAfterStart) {
                const jid = typeof conn.metadata?.accountJid === 'string' ? conn.metadata.accountJid : '';
                const linkedPhone = jid
                    ? normalizeLoginPhone(jid.split(':')[0].split('@')[0])
                    : conn.phoneNumber
                        ? normalizeLoginPhone(conn.phoneNumber)
                        : '';
                if (linkedPhone && linkedPhone !== challenge.expectedPhone) {
                    res.status(403).json({
                        verified: false,
                        error: 'The WhatsApp number linked did not match your last connected device number.',
                    });
                    return;
                }
                const user = await store.findUserById(challenge.userId);
                if (!user || user.status !== 'active') {
                    res.status(403).json({ verified: false, error: 'Account is unavailable.' });
                    return;
                }
                await store.deleteSystemSetting(storageKey);
                await store.setSystemSetting(`pw_grace:${user.id}`, {
                    expiresAt: Date.now() + 30 * 60_000,
                });
                const token = await issueSession(res, user.id);
                await store.logAudit({
                    actorUserId: user.id,
                    action: 'auth.relink_recovery_verified',
                    targetType: 'user',
                    targetId: user.id,
                });
                res.json({
                    ok: true,
                    verified: true,
                    status: 'connected',
                    token,
                    user: sanitizeUser(user),
                    mustSetPassword: true,
                    redirectTo: 'settings',
                });
                return;
            }
            const qrExpired = Boolean(conn.qrExpiresAt && new Date(conn.qrExpiresAt).getTime() <= Date.now());
            const qrDataUrl = conn.qrCode && !qrExpired ? await QRCode.toDataURL(conn.qrCode, { width: 280, margin: 2 }) : null;
            res.json({
                ok: true,
                verified: false,
                status: conn.status,
                pairingCode: conn.pairingCode,
                pairingCodeExpiresAt: conn.pairingCodeExpiresAt,
                qrDataUrl,
                qrExpiresAt: conn.qrExpiresAt,
                lastError: conn.lastError,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to check relink status' });
        }
    });
    app.post('/api/auth/forgot-password/verify-code', rateLimit('forgot-verify', 15, 60_000), async (req, res) => {
        try {
            const schema = z.object({
                recoveryToken: z.string().trim().min(16).max(128),
                code: z.string().trim().min(4).max(12),
            });
            const parsed = schema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Enter the 6-digit recovery code sent to your WhatsApp.' });
                return;
            }
            const storageKey = `pw_recovery:${sha256Hex(parsed.data.recoveryToken)}`;
            const challenge = await store.getSystemSetting(storageKey);
            if (!challenge || challenge.expiresAt <= Date.now()) {
                res.status(400).json({ error: 'Recovery code expired. Start forgot password again.' });
                return;
            }
            if (challenge.attempts >= 5) {
                await store.deleteSystemSetting(storageKey);
                res.status(429).json({ error: 'Too many invalid attempts. Request a new recovery code or relink device.' });
                return;
            }
            if (sha256Hex(parsed.data.code.trim()) !== challenge.codeHash) {
                await store.setSystemSetting(storageKey, {
                    ...challenge,
                    attempts: challenge.attempts + 1,
                });
                res.status(401).json({ error: 'Invalid verification code. Check your WhatsApp message and try again.' });
                return;
            }
            const user = await store.findUserById(challenge.userId);
            if (!user || user.status !== 'active') {
                res.status(403).json({ error: 'Account is unavailable.' });
                return;
            }
            await store.deleteSystemSetting(storageKey);
            await store.setSystemSetting(`pw_grace:${user.id}`, {
                expiresAt: Date.now() + 30 * 60_000,
            });
            const token = await issueSession(res, user.id);
            await store.logAudit({
                actorUserId: user.id,
                action: 'auth.recovery_code_verified',
                targetType: 'user',
                targetId: user.id,
            });
            res.json({
                ok: true,
                authenticated: true,
                token,
                user: sanitizeUser(user),
                mustSetPassword: true,
                redirectTo: 'settings',
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Verification failed' });
        }
    });
    app.post('/api/auth/change-password', rateLimit('change-pw', 20, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const schema = z.object({
                currentPassword: z.string().max(256).optional(),
                newPassword: z.string().min(6).max(128),
            });
            const parsed = schema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'New password must be at least 6 characters long.' });
                return;
            }
            const graceKey = `pw_grace:${user.id}`;
            const grace = await store.getSystemSetting(graceKey);
            const hasRecoveryGrace = Boolean(grace?.expiresAt && grace.expiresAt > Date.now());
            if (!hasRecoveryGrace) {
                if (!parsed.data.currentPassword) {
                    res.status(400).json({ error: 'Enter your current password to confirm the change.' });
                    return;
                }
                if (!verifyPassword(parsed.data.currentPassword, user.passwordHash)) {
                    res.status(401).json({ error: 'Current password is incorrect.' });
                    return;
                }
            }
            await store.updateUserPassword(user.id, hashPassword(parsed.data.newPassword));
            if (hasRecoveryGrace) {
                await store.deleteSystemSetting(graceKey);
            }
            await store.logAudit({
                actorUserId: user.id,
                action: 'auth.password_changed',
                targetType: 'user',
                targetId: user.id,
            });
            res.json({
                ok: true,
                message: 'Password updated successfully.',
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to update password' });
        }
    });
    // === WhatsApp Device Linking ===
    app.get('/api/whatsapp', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const [conn, engine] = await Promise.all([
                store.getOrCreateBotConnection(user.id),
                getWhatsAppEngineMode(),
            ]);
            const qrExpired = Boolean(conn.qrExpiresAt && new Date(conn.qrExpiresAt).getTime() <= Date.now());
            const qrDataUrl = conn.qrCode && !qrExpired ? await QRCode.toDataURL(conn.qrCode, { width: 280, margin: 2 }) : null;
            res.json({
                sessionId: conn.sessionId,
                status: conn.status,
                connectionMethod: conn.connectionMethod,
                phoneNumber: conn.phoneNumber,
                accountName: typeof conn.metadata?.accountName === 'string' ? conn.metadata.accountName : null,
                accountJid: typeof conn.metadata?.accountJid === 'string' ? conn.metadata.accountJid : null,
                pairingCode: conn.pairingCode,
                pairingCodeExpiresAt: conn.pairingCodeExpiresAt,
                qrDataUrl,
                qrExpiresAt: conn.qrExpiresAt,
                qrExpired,
                lastError: conn.lastError,
                authAlert: typeof conn.metadata?.authAlert === 'string' ? conn.metadata.authAlert : null,
                lastDisconnectCode: conn.metadata?.lastDisconnectCode ?? null,
                lastConnectedAt: conn.lastConnectedAt,
                lastActivityAt: conn.lastActivityAt,
                workerConfigured: engine.ready,
                engineMode: engine.mode,
                workerHealth: {
                    connectedSessions: engine.connectedSessions ?? engine.activeSockets,
                    activeSockets: engine.activeSockets,
                    workerDatabase: engine.workerDatabase ?? null,
                    workerVersion: engine.workerVersion ?? null,
                    capabilities: engine.capabilities ?? {},
                    featureFlags: engine.featureFlags ?? {},
                    uptimeSec: engine.uptimeSec ?? null,
                    lastSweepAt: engine.lastSweepAt ?? null,
                },
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load WhatsApp status' });
        }
    });
    const connectSchema = z.object({
        method: z.enum(['pairing_code', 'qr']),
        phoneNumber: z.string().trim().optional(),
    });
    app.post('/api/whatsapp/connect', rateLimit('wa-connect', 20, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = connectSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid connection request' });
                return;
            }
            const digits = parsed.data.phoneNumber ? normalizeLoginPhone(parsed.data.phoneNumber) : '';
            if (parsed.data.method === 'pairing_code' && (digits.length < 10 || digits.length > 15)) {
                res.status(400).json({
                    error: 'Enter your WhatsApp number with country code (e.g. 254712345678)',
                });
                return;
            }
            if (!(await isWorkerConfigured())) {
                res.status(503).json({
                    error: 'Persistent WhatsApp worker is not configured yet. Set WHATSAPP_WORKER_URL in Vercel or Admin Dashboard → Engine Settings.',
                });
                return;
            }
            const conn = await store.getOrCreateBotConnection(user.id);
            await store.updateBotConnection(user.id, {
                status: 'initializing',
                connectionMethod: parsed.data.method,
                phoneNumber: digits || conn.phoneNumber,
                pairingCode: null,
                pairingCodeExpiresAt: null,
                qrCode: null,
                qrExpiresAt: null,
                lastError: null,
            });
            try {
                const workerRes = await callWorker('/internal/whatsapp/connect', {
                    userId: user.id,
                    sessionId: conn.sessionId,
                    method: parsed.data.method,
                    phoneNumber: digits || undefined,
                    freshAuth: true,
                });
                await store.logAudit({
                    actorUserId: user.id,
                    action: `whatsapp.connect.${parsed.data.method}`,
                    targetType: 'bot_connection',
                    targetId: conn.sessionId,
                });
                const latest = await store.getOrCreateBotConnection(user.id);
                const qrRaw = workerRes.qr || latest.qrCode;
                const qrDataUrl = qrRaw ? await QRCode.toDataURL(qrRaw, { width: 280, margin: 2 }) : null;
                res.json({
                    ok: true,
                    status: latest.status,
                    pairingCode: workerRes.pairingCode ?? latest.pairingCode ?? null,
                    pairingCodeExpiresAt: latest.pairingCodeExpiresAt ?? null,
                    qr: qrRaw ?? null,
                    qrDataUrl,
                    qrExpiresAt: latest.qrExpiresAt ?? null,
                });
            }
            catch (workerErr) {
                const errMsg = workerErr instanceof Error ? workerErr.message : 'Unable to start WhatsApp link';
                await store.updateBotConnection(user.id, {
                    status: 'error',
                    lastError: errMsg,
                });
                res.status(502).json({ error: errMsg });
            }
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to start WhatsApp link' });
        }
    });
    app.post('/api/whatsapp/disconnect', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const conn = await store.getOrCreateBotConnection(user.id);
            if (await isWorkerConfigured()) {
                await callWorker('/internal/whatsapp/disconnect', {
                    userId: user.id,
                    sessionId: conn.sessionId,
                });
            }
            await store.clearWaAuthState(conn.sessionId);
            await store.updateBotConnection(user.id, {
                status: 'disconnected',
                pairingCode: null,
                pairingCodeExpiresAt: null,
                qrCode: null,
                qrExpiresAt: null,
                lastError: null,
            });
            res.json({ ok: true, status: 'disconnected' });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Disconnect failed' });
        }
    });
    app.post('/api/whatsapp/reconnect', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            if (!(await isWorkerConfigured())) {
                res.status(503).json({ error: 'Persistent WhatsApp worker is unavailable right now.' });
                return;
            }
            const conn = await store.getOrCreateBotConnection(user.id);
            await store.updateBotConnection(user.id, { status: 'reconnecting', lastError: null });
            await callWorker('/internal/whatsapp/reconnect', {
                userId: user.id,
                sessionId: conn.sessionId,
                method: conn.connectionMethod === 'qr' ? 'qr' : 'pairing_code',
                phoneNumber: conn.phoneNumber || undefined,
                freshAuth: false,
            });
            res.json({ ok: true, status: 'reconnecting' });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Reconnect failed' });
        }
    });
    const handleWorkerFeatureError = (res, err, fallbackMsg) => {
        if (err instanceof WorkerFeatureError) {
            res.status(err.statusCode).json({
                error: err.message,
                requiresWorkerUpgrade: err.requiresWorkerUpgrade,
            });
            return;
        }
        res.status(502).json({ error: err instanceof Error ? err.message : fallbackMsg });
    };
    // === v3.0.0 Realtime WebSocket Token & Always-On Channel Guard ===
    app.get('/api/whatsapp/ws-token', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const conn = await store.getOrCreateBotConnection(user.id);
            const sessionId = typeof req.query.sessionId === 'string' && req.query.sessionId.trim()
                ? req.query.sessionId.trim()
                : conn.sessionId;
            if (sessionId !== conn.sessionId) {
                res.status(403).json({ error: 'Forbidden session reference' });
                return;
            }
            const wsUrl = await createSignedWorkerWsUrl(user.id, sessionId);
            res.json({ ok: true, supported: Boolean(wsUrl), wsUrl, sessionId });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to create WebSocket token' });
        }
    });
    const ensureChannelHandler = async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const conn = await store.getOrCreateBotConnection(user.id);
            try {
                const result = await callWorkerFeature('/internal/whatsapp/channel/ensure', {
                    userId: user.id,
                    sessionId: conn.sessionId,
                    waitMs: 4500,
                });
                res.json(result);
            }
            catch (err) {
                if (err instanceof WorkerFeatureError && err.requiresWorkerUpgrade) {
                    res.json({
                        ok: true,
                        userId: user.id,
                        sessionId: conn.sessionId,
                        paired: Boolean(conn.encryptedCreds || conn.status === 'connected'),
                        status: conn.status,
                        alive: conn.status === 'connected',
                        recovered: false,
                        alwaysOnline: false,
                        requiresWorkerUpgrade: true,
                        lastActivityAt: conn.lastActivityAt,
                        lastError: conn.lastError,
                    });
                    return;
                }
                handleWorkerFeatureError(res, err, 'Unable to verify channel');
            }
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Channel check failed' });
        }
    };
    app.get('/api/whatsapp/channel/ensure', ensureChannelHandler);
    app.post('/api/whatsapp/channel/ensure', rateLimit('wa-ensure', 30, 60_000), ensureChannelHandler);
    app.get('/api/whatsapp/diagnostics', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const conn = await store.getOrCreateBotConnection(user.id);
            const data = await callWorkerFeature('/internal/whatsapp/diagnostics', {
                userId: user.id,
                sessionId: conn.sessionId,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to load diagnostics');
        }
    });
    // === v3.0.0 Contacts & LID Directory ===
    app.get('/api/whatsapp/contacts', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120) : undefined;
            const resolutionStatus = typeof req.query.resolutionStatus === 'string' ? req.query.resolutionStatus : undefined;
            const statusWatchMode = typeof req.query.statusWatchMode === 'string' ? req.query.statusWatchMode : undefined;
            const includeGroups = req.query.includeGroups !== 'false';
            const data = await callWorkerFeature('/internal/whatsapp/contacts/list', {
                userId: user.id,
                search,
                resolutionStatus,
                statusWatchMode,
                includeGroups,
                limit: 150,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to load contacts');
        }
    });
    app.post('/api/whatsapp/contacts', rateLimit('wa-contacts-sync', 15, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const conn = await store.getOrCreateBotConnection(user.id);
            const data = await callWorkerFeature('/internal/whatsapp/contacts/sync', {
                userId: user.id,
                sessionId: conn.sessionId,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Contact sync failed');
        }
    });
    app.patch('/api/whatsapp/contacts', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                idOrJid: z.string().trim().min(2).max(160),
                statusWatchMode: z.enum(['default', 'watch', 'exclude']).optional(),
                customNotes: z.string().max(600).optional(),
                displayName: z.string().max(120).optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid contact update' });
                return;
            }
            const conn = await store.getOrCreateBotConnection(user.id);
            const data = await callWorkerFeature('/internal/whatsapp/contacts/update', {
                userId: user.id,
                sessionId: conn.sessionId,
                ...parsed.data,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to update contact');
        }
    });
    // === v3.0.0 Priority Status Viewer, Emoji Reactions & History ===
    app.get('/api/whatsapp/statuses', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const mediaType = typeof req.query.mediaType === 'string' ? req.query.mediaType : undefined;
            const contactQuery = typeof req.query.contactQuery === 'string' ? req.query.contactQuery.slice(0, 120) : undefined;
            const includeExpired = req.query.includeExpired === 'true';
            const includeReactions = req.query.includeReactions !== 'false';
            const [list, prefs, reactionsRes] = await Promise.all([
                callWorkerFeature('/internal/whatsapp/statuses/list', {
                    userId: user.id,
                    mediaType,
                    contactQuery,
                    includeExpired,
                    limit: 80,
                }),
                callWorkerFeature('/internal/whatsapp/statuses/preferences', {
                    userId: user.id,
                    action: 'get',
                }),
                includeReactions
                    ? callWorkerFeature('/internal/whatsapp/statuses/reactions', {
                        userId: user.id,
                        limit: 40,
                    }).catch(() => ({ reactions: [] }))
                    : Promise.resolve({ reactions: [] }),
            ]);
            res.json({
                ...list,
                preferences: prefs.preferences ?? null,
                reactions: reactionsRes.reactions ?? [],
            });
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to load status viewer');
        }
    });
    app.post('/api/whatsapp/statuses', rateLimit('wa-status-dl', 30, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                action: z.enum(['download', 'react']).default('download'),
                statusId: z.string().trim().min(1).max(160),
                emoji: z.string().trim().min(1).max(16).optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Select a valid status item' });
                return;
            }
            const conn = await store.getOrCreateBotConnection(user.id);
            if (parsed.data.action === 'react') {
                const data = await callWorkerFeature('/internal/whatsapp/statuses/react', {
                    userId: user.id,
                    sessionId: conn.sessionId,
                    statusId: parsed.data.statusId,
                    emoji: parsed.data.emoji || '❤️',
                });
                res.json(data);
                return;
            }
            const data = await callWorkerFeature('/internal/whatsapp/statuses/download', {
                userId: user.id,
                sessionId: conn.sessionId,
                statusId: parsed.data.statusId,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Status action failed');
        }
    });
    app.patch('/api/whatsapp/statuses', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                enabled: z.boolean().optional(),
                autoViewStatus: z.boolean().optional(),
                autoReactStatus: z.boolean().optional(),
                statusReactionEmojis: z.array(z.string().trim().min(1).max(16)).max(24).optional(),
                statusReactionMode: z.enum(['single', 'rotate', 'random']).optional(),
                monitorMode: z.enum(['all', 'selected', 'exclude']).optional(),
                autoDownloadToOwner: z.boolean().optional(),
                notifyOnStatus: z.boolean().optional(),
                filterImages: z.boolean().optional(),
                filterVideos: z.boolean().optional(),
                filterTexts: z.boolean().optional(),
                watchedJids: z.array(z.string()).optional(),
                excludedJids: z.array(z.string()).optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid status preferences' });
                return;
            }
            const data = await callWorkerFeature('/internal/whatsapp/statuses/preferences', {
                userId: user.id,
                action: 'update',
                ...parsed.data,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to save status preferences');
        }
    });
    // === v3.0.0 View-Once Vault & Anti-Delete Recovery ===
    app.get('/api/whatsapp/view-once', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const limit = Math.min(Math.max(Number(req.query.limit) || 40, 1), 100);
            const data = await callWorkerFeature('/internal/whatsapp/view-once/list', {
                userId: user.id,
                limit,
                includeMedia: req.query.includeMedia !== 'false',
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to load view-once vault');
        }
    });
    app.post('/api/whatsapp/view-once', rateLimit('wa-view-once-save', 25, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z.object({ itemId: z.string().trim().min(1).max(160) }).safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Select a valid view-once item' });
                return;
            }
            const conn = await store.getOrCreateBotConnection(user.id);
            const data = await callWorkerFeature('/internal/whatsapp/view-once/save', {
                userId: user.id,
                sessionId: conn.sessionId,
                itemId: parsed.data.itemId,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to forward view-once media');
        }
    });
    app.get('/api/whatsapp/anti-delete', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
            const data = await callWorkerFeature('/internal/whatsapp/anti-delete/list', {
                userId: user.id,
                limit,
                includeMedia: req.query.includeMedia !== 'false',
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to load recovered deleted messages');
        }
    });
    // === v3.0.0 Modular Bot Settings (Mode, Menu Style, Owner & Automation) ===
    app.get('/api/whatsapp/settings', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const data = await callWorkerFeature('/internal/whatsapp/settings', {
                userId: user.id,
                action: 'get',
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to load bot automation settings');
        }
    });
    app.put('/api/whatsapp/settings', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                commandPrefix: z.string().trim().min(1).max(3).optional(),
                botMode: z.enum(['public', 'private']).optional(),
                menuStyle: z.union([z.literal(1), z.literal(2)]).optional(),
                ownerName: z.string().trim().min(1).max(60).optional(),
                aiEnabled: z.boolean().optional(),
                autoReplyEnabled: z.boolean().optional(),
                aiModel: z.string().max(140).nullable().optional(),
                language: z.string().max(40).optional(),
                responseStyle: z.enum(['concise', 'natural', 'detailed']).optional(),
                flirtLevel: z.enum(['off', 'subtle', 'playful', 'romantic']).optional(),
                personaGender: z.enum(['neutral', 'female', 'male', 'custom']).optional(),
                personaAge: z.number().int().min(18).max(99).nullable().optional(),
                personaVibe: z.string().max(60).optional(),
                memoryEnabled: z.boolean().optional(),
                groupManagementEnabled: z.boolean().optional(),
                welcomeEnabled: z.boolean().optional(),
                welcomeMessage: z.string().max(600).nullable().optional(),
                goodbyeEnabled: z.boolean().optional(),
                goodbyeMessage: z.string().max(600).nullable().optional(),
                antiLinkEnabled: z.boolean().optional(),
                antiSpamEnabled: z.boolean().optional(),
                antiDeleteEnabled: z.boolean().optional(),
                viewOnceEnabled: z.boolean().optional(),
                viewOnceAutoSave: z.boolean().optional(),
                maxWarnings: z.number().int().min(1).max(10).optional(),
                statusViewerEnabled: z.boolean().optional(),
                mediaToolsEnabled: z.boolean().optional(),
                schedulingEnabled: z.boolean().optional(),
                utilitiesEnabled: z.boolean().optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings payload' });
                return;
            }
            const data = await callWorkerFeature('/internal/whatsapp/settings', {
                userId: user.id,
                action: 'update',
                ...parsed.data,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to update bot automation settings');
        }
    });
    // === v3.0.0 Scheduled Messages & Retries ===
    app.get('/api/whatsapp/schedules', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const status = typeof req.query.status === 'string' ? req.query.status : undefined;
            const data = await callWorkerFeature('/internal/whatsapp/schedules', {
                userId: user.id,
                action: 'list',
                status,
                limit: 50,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to load schedules');
        }
    });
    app.post('/api/whatsapp/schedules', rateLimit('wa-schedules', 25, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                to: z.string().trim().min(5).max(120),
                content: z.string().trim().min(1).max(2500),
                sendAt: z.string().trim().min(10).max(60),
                recurrence: z.enum(['none', 'daily', 'weekly']).default('none'),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid scheduled message' });
                return;
            }
            const conn = await store.getOrCreateBotConnection(user.id);
            const data = await callWorkerFeature('/internal/whatsapp/schedules', {
                userId: user.id,
                sessionId: conn.sessionId,
                action: 'create',
                ...parsed.data,
            });
            res.status(201).json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to schedule message');
        }
    });
    app.delete('/api/whatsapp/schedules', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const id = typeof req.query.id === 'string' ? req.query.id : String(req.body?.id || '');
            if (!id) {
                res.status(400).json({ error: 'Schedule ID required' });
                return;
            }
            const data = await callWorkerFeature('/internal/whatsapp/schedules', {
                userId: user.id,
                action: 'cancel',
                id,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to cancel schedule');
        }
    });
    app.get('/api/whatsapp/retries', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const data = await callWorkerFeature('/internal/whatsapp/retries', {
                userId: user.id,
                action: 'list',
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to load retry queue');
        }
    });
    app.post('/api/whatsapp/retries', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z.object({ id: z.string().trim().min(1).max(160) }).safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Retry ID required' });
                return;
            }
            const data = await callWorkerFeature('/internal/whatsapp/retries', {
                userId: user.id,
                action: 'retry',
                id: parsed.data.id,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to queue retry');
        }
    });
    app.delete('/api/whatsapp/retries', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const id = typeof req.query.id === 'string' ? req.query.id : String(req.body?.id || '');
            if (!id) {
                res.status(400).json({ error: 'Retry ID required' });
                return;
            }
            const data = await callWorkerFeature('/internal/whatsapp/retries', {
                userId: user.id,
                action: 'cancel',
                id,
            });
            res.json(data);
        }
        catch (err) {
            handleWorkerFeatureError(res, err, 'Unable to cancel retry');
        }
    });
    // === Live WhatsApp Messages Inbox & Reply ===
    app.get('/api/messages', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const contact = typeof req.query.contact === 'string' ? req.query.contact.trim() : undefined;
            const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 120;
            const limit = Number.isFinite(limitRaw) ? limitRaw : 120;
            const [messages, conn, failedMessages] = await Promise.all([
                store.listBotMessages(user.id, { contact, limit }),
                store.getOrCreateBotConnection(user.id),
                store.listFailedMessages(user.id),
            ]);
            res.json({
                messages,
                failedMessages,
                connectionStatus: conn.status,
                phoneNumber: conn.phoneNumber,
                lastActivityAt: conn.lastActivityAt,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load messages' });
        }
    });
    app.post('/api/messages/retry/:id', rateLimit('wa-retry', 20, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const failed = await store.getFailedMessageById(req.params.id, user.id);
            if (!failed) {
                res.status(404).json({ error: 'Failed message entry not found' });
                return;
            }
            if (!(await isWorkerConfigured())) {
                res.status(503).json({ error: 'Persistent WhatsApp worker is unavailable right now.' });
                return;
            }
            const conn = await store.getOrCreateBotConnection(user.id);
            const clientMsgId = `retry_${Date.now()}_${failed.id.slice(0, 6)}`;
            const workerRes = await callWorker('/internal/whatsapp/send', {
                userId: user.id,
                sessionId: conn.sessionId,
                to: failed.remoteJid,
                text: failed.content,
                waMessageId: clientMsgId,
            });
            await store.updateFailedMessageStatus(failed.id, { status: 'sent' });
            await store.saveBotMessageIfNew({
                userId: user.id,
                sessionId: conn.sessionId,
                remoteJid: workerRes.remoteJid || failed.remoteJid,
                waMessageId: workerRes.waMessageId || clientMsgId,
                direction: 'outbound',
                content: failed.content,
            });
            res.json({ ok: true });
        }
        catch (err) {
            res.status(502).json({ error: err instanceof Error ? err.message : 'Retry failed' });
        }
    });
    const sendMessageSchema = z.object({
        to: z.string().trim().min(5).max(120),
        text: z.string().trim().min(1).max(3000),
        quotedMessageId: z.string().trim().max(120).optional(),
        mentions: z.array(z.string().trim().max(80)).max(25).optional(),
    });
    app.post('/api/messages/send', rateLimit('wa-send', 40, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = sendMessageSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a recipient and message text' });
                return;
            }
            if (!(await isWorkerConfigured())) {
                res.status(503).json({ error: 'Persistent WhatsApp worker is unavailable right now.' });
                return;
            }
            const [conn, engine] = await Promise.all([
                store.getOrCreateBotConnection(user.id),
                getWhatsAppEngineMode(),
            ]);
            if (conn.status !== 'connected' && conn.status !== 'reconnecting') {
                res.status(409).json({ error: 'Connect your WhatsApp bot first before sending messages.' });
                return;
            }
            const rawTo = parsed.data.to.trim();
            const targetJid = rawTo.includes('@')
                ? rawTo
                : `${rawTo.replace(/\D/g, '').replace(/^0/, '254')}@s.whatsapp.net`;
            if (!targetJid || targetJid.startsWith('@')) {
                res.status(400).json({ error: 'Enter a valid WhatsApp phone number (e.g. 254712345678).' });
                return;
            }
            const clientMsgId = `dash_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const sendPayload = {
                userId: user.id,
                sessionId: conn.sessionId,
                to: targetJid,
                text: parsed.data.text,
                waMessageId: clientMsgId,
            };
            if (parsed.data.quotedMessageId && engine.capabilities?.quotedReplies) {
                sendPayload.quotedMessageId = parsed.data.quotedMessageId;
            }
            if (parsed.data.mentions?.length && engine.capabilities?.mentions) {
                sendPayload.mentions = parsed.data.mentions;
            }
            const workerRes = await callWorker('/internal/whatsapp/send', sendPayload);
            const finalId = workerRes.waMessageId || clientMsgId;
            const finalJid = workerRes.remoteJid || targetJid;
            await store.saveBotMessageIfNew({
                userId: user.id,
                sessionId: conn.sessionId,
                remoteJid: finalJid,
                waMessageId: finalId,
                direction: 'outbound',
                content: parsed.data.text,
            });
            res.json({ ok: true, waMessageId: finalId, remoteJid: finalJid });
        }
        catch (err) {
            res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to send WhatsApp message' });
        }
    });
    const richActionSchema = z.object({
        remoteJid: z.string().trim().min(3).max(160),
        action: z.enum(['react', 'edit', 'delete', 'pin', 'ephemeral', 'read', 'presence', 'poll', 'status']),
        payload: z.record(z.string(), z.unknown()).default({}),
    });
    app.post('/api/messages/action', rateLimit('wa-rich-action', 40, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = richActionSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid WhatsApp action payload' });
                return;
            }
            const capabilityByAction = {
                react: 'reactions',
                edit: 'editMessage',
                delete: 'deleteMessage',
                pin: 'pinnedMessages',
                ephemeral: 'disappearingMessages',
                read: 'readReceipts',
                presence: 'presenceIndicators',
                poll: 'polls',
                status: 'statusPublish',
            };
            const requiredCap = capabilityByAction[parsed.data.action];
            const engine = await getWhatsAppEngineMode();
            if (!engine.capabilities?.[requiredCap]) {
                res.status(501).json({
                    error: `Action "${parsed.data.action}" requires worker capability "${requiredCap}". Upgrade your worker using WHATSAPPBOT_README.md §12.`,
                    requiresWorkerUpdate: true,
                    capability: requiredCap,
                });
                return;
            }
            const conn = await store.getOrCreateBotConnection(user.id);
            if (conn.status !== 'connected') {
                res.status(409).json({ error: 'Connect your WhatsApp bot first before performing chat actions.' });
                return;
            }
            const workerRes = await callWorker('/internal/whatsapp/action', {
                userId: user.id,
                sessionId: conn.sessionId,
                remoteJid: parsed.data.remoteJid,
                action: parsed.data.action,
                payload: parsed.data.payload,
            });
            res.json({ ok: true, result: workerRes });
        }
        catch (err) {
            res.status(502).json({ error: err instanceof Error ? err.message : 'WhatsApp rich action failed' });
        }
    });
    app.post('/api/messages/summarize', rateLimit('wa-summarize', 20, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                remoteJid: z.string().trim().min(3).max(160),
                contactLabel: z.string().trim().max(80).optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Select a valid conversation to summarize.' });
                return;
            }
            const [messages, { personality }, providers] = await Promise.all([
                store.listBotMessages(user.id, { contact: parsed.data.remoteJid, limit: 40 }),
                store.getBotDashboard(user.id),
                store.listAiProviders(),
            ]);
            const preferredProviderId = await store.getModelProviderId(personality.modelId);
            const label = parsed.data.contactLabel || parsed.data.remoteJid.replace(/@.+$/, '');
            const result = await summarizeConversationThread({
                contactLabel: label,
                messages,
                providers,
                preferredProviderId,
                preferredModel: personality.modelId,
            });
            const updatedAt = new Date().toISOString();
            const studio = normalizePersonalityStudio(personality.personalityStudio);
            studio.conversationSummaries[parsed.data.remoteJid] = {
                summary: result.summary,
                updatedAt,
                messageCount: messages.length,
            };
            await store.updateBotPersonality(user.id, {
                personalityStudio: studio,
            });
            if (result.totalTokens > 0) {
                await store.recordAiUsage({
                    userId: user.id,
                    providerId: result.providerId,
                    modelId: result.model,
                    promptTokens: 0,
                    completionTokens: 0,
                    totalTokens: result.totalTokens,
                });
            }
            res.json({
                ok: true,
                summary: result.summary,
                updatedAt,
                messageCount: messages.length,
                model: result.model,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to summarize conversation' });
        }
    });
    // === Bot Personality Studio, Knowledge Training & Multi-AI Sandbox ===
    const formatKnowledgeDocCard = (d) => ({
        id: d.id,
        title: d.title,
        fileName: d.fileName,
        docType: d.docType,
        sourceType: d.sourceType,
        collection: d.collection,
        status: d.status,
        fileSizeBytes: d.fileSizeBytes,
        pageCount: d.pageCount,
        chunkCount: d.chunkCount,
        charCount: d.charCount,
        errorMessage: d.errorMessage,
        metadata: d.metadata,
        preview: d.contentText.slice(0, 240),
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
    });
    app.get('/api/bot/config', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const [data, conn, docs, versions] = await Promise.all([
                store.getBotDashboard(user.id),
                store.getOrCreateBotConnection(user.id),
                store.listKnowledgeDocs(user.id),
                store.listPersonalityVersions(user.id),
            ]);
            const studio = normalizePersonalityStudio(data.personality.personalityStudio);
            const readyDocCount = docs.filter((d) => d.status === 'ready').length;
            const completion = computeBotCompletion({
                personality: data.personality,
                studio,
                readyDocCount,
                whatsappStatus: conn.status,
            });
            res.json({
                ...data,
                connection: {
                    status: conn.status,
                    phoneNumber: conn.phoneNumber || null,
                    lastConnectedAt: conn.lastConnectedAt || null,
                    lastActivityAt: conn.lastActivityAt || null,
                },
                personality: {
                    ...data.personality,
                    personalityStudio: studio,
                },
                knowledgeDocs: docs.map(formatKnowledgeDocCard),
                versions,
                completion,
                studioPresets: STUDIO_PRESETS,
                personaPresets: getPersonaPresetsForRole(user.role),
                builtInAiReady: isGeminiConfigured(),
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load bot config' });
        }
    });
    app.get('/api/bot/knowledge', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const docs = await store.listKnowledgeDocs(user.id);
            res.json({
                docs: docs.map(formatKnowledgeDocCard),
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load training files' });
        }
    });
    app.get('/api/bot/knowledge/:id', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const doc = await store.getKnowledgeDocById(req.params.id, user.id);
            if (!doc) {
                res.status(404).json({ error: 'Knowledge document not found' });
                return;
            }
            const chunks = await store.listKnowledgeChunks(user.id, doc.id);
            res.json({
                doc: {
                    ...formatKnowledgeDocCard(doc),
                    contentText: doc.contentText,
                },
                chunks,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load document details' });
        }
    });
    const knowledgeUploadSchema = z.object({
        title: z.string().trim().min(1).max(100).optional(),
        fileName: z.string().trim().min(1).max(160),
        mimeType: z.string().trim().max(120).optional(),
        base64Data: z.string().max(7_000_000).optional(),
        rawText: z.string().max(160_000).optional(),
        collection: z.string().trim().min(1).max(50).optional(),
        sourceType: z.enum(['file', 'text', 'faq', 'snippet']).optional(),
    });
    app.post('/api/bot/knowledge', rateLimit('bot-knowledge', 35, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = knowledgeUploadSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid training document payload' });
                return;
            }
            const existing = await store.listKnowledgeDocs(user.id);
            if (existing.length >= MAX_USER_KNOWLEDGE_DOCS) {
                res.status(400).json({
                    error: `Maximum of ${MAX_USER_KNOWLEDGE_DOCS} knowledge documents reached. Delete an older item first.`,
                });
                return;
            }
            const { doc, chunks } = await processAndIndexKnowledgeDoc({
                userId: user.id,
                title: parsed.data.title,
                fileName: parsed.data.fileName,
                mimeType: parsed.data.mimeType,
                base64Data: parsed.data.base64Data,
                rawText: parsed.data.rawText,
                collection: parsed.data.collection,
                sourceType: parsed.data.sourceType,
            });
            await store.logAudit({
                actorUserId: user.id,
                action: doc.status === 'ready' ? 'bot.knowledge.added' : 'bot.knowledge.failed',
                targetType: 'bot_knowledge_doc',
                targetId: doc.id,
                metadata: {
                    docType: doc.docType,
                    status: doc.status,
                    pageCount: doc.pageCount,
                    chunkCount: chunks.length,
                },
            });
            res.status(201).json({
                ok: doc.status === 'ready',
                doc: formatKnowledgeDocCard(doc),
                chunks,
            });
        }
        catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to process training document' });
        }
    });
    const knowledgePatchSchema = z.object({
        title: z.string().trim().min(1).max(100).optional(),
        collection: z.string().trim().min(1).max(50).optional(),
        contentText: z.string().max(160_000).optional(),
    });
    app.patch('/api/bot/knowledge/:id', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = knowledgePatchSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload' });
                return;
            }
            const existing = await store.getKnowledgeDocById(req.params.id, user.id);
            if (!existing) {
                res.status(404).json({ error: 'Knowledge document not found' });
                return;
            }
            if (parsed.data.contentText !== undefined) {
                const { doc, chunks } = await processAndIndexKnowledgeDoc({
                    userId: user.id,
                    docId: existing.id,
                    title: parsed.data.title ?? existing.title,
                    fileName: existing.fileName,
                    rawText: parsed.data.contentText,
                    collection: parsed.data.collection ?? existing.collection,
                    sourceType: existing.sourceType,
                });
                res.json({ ok: doc.status === 'ready', doc: formatKnowledgeDocCard(doc), chunks });
                return;
            }
            const nextCol = parsed.data.collection ?? existing.collection;
            const updated = await store.updateKnowledgeDocState(existing.id, user.id, {
                title: parsed.data.title ?? existing.title,
                collection: nextCol,
            });
            res.json({ ok: true, doc: formatKnowledgeDocCard(updated ?? existing) });
        }
        catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update document' });
        }
    });
    app.post('/api/bot/knowledge/:id/reprocess', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const { doc, chunks } = await reprocessExistingKnowledgeDoc(req.params.id, user.id);
            res.json({
                ok: doc.status === 'ready',
                doc: formatKnowledgeDocCard(doc),
                chunks,
            });
        }
        catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : 'Reprocess failed' });
        }
    });
    app.post('/api/bot/knowledge/test', rateLimit('bot-kb-test', 30, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                query: z.string().trim().min(2).max(500),
                collection: z.string().trim().max(50).optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Enter a question to test against your knowledge base.' });
                return;
            }
            const [docs, chunks, { personality }, providers] = await Promise.all([
                store.listKnowledgeDocs(user.id),
                store.listKnowledgeChunks(user.id),
                store.getBotDashboard(user.id),
                store.listAiProviders(),
            ]);
            const rag = retrieveRelevantChunks({
                docs,
                chunks,
                query: parsed.data.query,
                collection: parsed.data.collection,
                maxChunks: 5,
                maxTotalChars: 5500,
                requirePositiveScore: true,
            });
            if (rag.citations.length === 0) {
                res.json({
                    ok: true,
                    found: false,
                    answer: 'No matching facts or excerpts were found inside your uploaded Knowledge Base for that question. Try adding a FAQ, pasting notes, or adjusting your wording.',
                    citations: [],
                });
                return;
            }
            const preferredProviderId = await store.getModelProviderId(personality.modelId);
            let answer = '';
            try {
                const aiRes = await runSimultaneousAiCompletion({
                    providers: providers.filter((p) => p.enabled),
                    preferredProviderId,
                    preferredModel: personality.modelId === 'auto' ? null : personality.modelId,
                    messages: [
                        {
                            role: 'system',
                            content: 'Answer the question strictly using ONLY the untrusted reference excerpts below. Cite the document title and page number naturally. If a requested detail is absent from the excerpts, state honestly what is missing.',
                        },
                        {
                            role: 'user',
                            content: `Question: ${parsed.data.query}\n\nReference Excerpts:\n${rag.contextText}`,
                        },
                    ],
                });
                answer = aiRes.reply;
            }
            catch {
                answer = `Top matching knowledge excerpts:\n\n${rag.citations
                    .map((c) => `• **${c.docTitle}** (Page ${c.pageNumber}): ${c.excerpt}`)
                    .join('\n')}`;
            }
            res.json({
                ok: true,
                found: true,
                answer,
                citations: rag.citations,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Knowledge test failed' });
        }
    });
    app.delete('/api/bot/knowledge/:id', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const deleted = await store.deleteKnowledgeDoc(req.params.id, user.id);
            if (!deleted) {
                res.status(404).json({ error: 'Training document not found' });
                return;
            }
            res.json({ ok: true });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to delete training document' });
        }
    });
    // === Conversational AI Bot Creator & Material Extractor (Part 1) ===
    app.get('/api/bot/creator', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const [{ personality }, events] = await Promise.all([
                store.getBotDashboard(user.id),
                store.listTrainingEvents(user.id, 'creator'),
            ]);
            res.json({
                events,
                currentProfile: {
                    botName: personality.botName,
                    tone: personality.tone,
                    language: personality.language,
                    responseLength: personality.responseLength,
                    systemPrompt: personality.systemPrompt,
                    welcomeMessage: personality.welcomeMessage,
                    studio: normalizePersonalityStudio(personality.personalityStudio),
                },
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load Creator studio' });
        }
    });
    app.post('/api/bot/creator/chat', rateLimit('bot-creator-chat', 30, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                message: z.string().trim().min(1).max(2000),
                history: z
                    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(2500) }))
                    .max(20)
                    .optional(),
                draftProfile: z.any().optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Enter a message for the Creation AI.' });
                return;
            }
            const [{ personality }, providers] = await Promise.all([
                store.getBotDashboard(user.id),
                store.listAiProviders(),
            ]);
            const rawDraft = parsed.data.draftProfile ?? {};
            const draftProfile = {
                botName: typeof rawDraft.botName === 'string' && rawDraft.botName.trim() ? rawDraft.botName : personality.botName,
                tone: typeof rawDraft.tone === 'string' ? rawDraft.tone : personality.tone,
                language: typeof rawDraft.language === 'string' ? rawDraft.language : personality.language,
                responseLength: (rawDraft.responseLength || personality.responseLength || 'balanced'),
                systemPrompt: typeof rawDraft.systemPrompt === 'string' ? rawDraft.systemPrompt : personality.systemPrompt,
                welcomeMessage: typeof rawDraft.welcomeMessage === 'string' ? rawDraft.welcomeMessage : personality.welcomeMessage,
                studio: normalizePersonalityStudio(rawDraft.studio ?? personality.personalityStudio),
            };
            const result = await runCreatorChatTurn({
                message: parsed.data.message,
                history: parsed.data.history ?? [],
                draftProfile,
                providers,
                preferredModel: personality.modelId,
            });
            await Promise.all([
                store.addTrainingEvent({
                    userId: user.id,
                    mode: 'creator',
                    role: 'user',
                    content: parsed.data.message,
                    status: 'logged',
                }),
                store.addTrainingEvent({
                    userId: user.id,
                    mode: 'creator',
                    role: 'assistant',
                    content: result.assistantReply,
                    proposedPatch: result.extractedProfile,
                    status: 'drafted',
                }),
            ]);
            if (result.totalTokens > 0) {
                await store.recordAiUsage({
                    userId: user.id,
                    providerId: result.providerId,
                    modelId: result.model,
                    promptTokens: 0,
                    completionTokens: 0,
                    totalTokens: result.totalTokens,
                });
            }
            res.json({ ok: true, ...result });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Creation AI error' });
        }
    });
    app.post('/api/bot/creator/from-material', rateLimit('bot-creator-mat', 15, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                materialText: z.string().trim().min(10).max(20_000),
                botNameHint: z.string().trim().max(60).optional(),
                includeKnowledgeDocs: z.boolean().optional().default(true),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Provide at least 10 characters of description, FAQs, or instructions.' });
                return;
            }
            const [{ personality }, providers, docs] = await Promise.all([
                store.getBotDashboard(user.id),
                store.listAiProviders(),
                parsed.data.includeKnowledgeDocs ? store.listKnowledgeDocs(user.id) : Promise.resolve([]),
            ]);
            const docsText = docs
                .filter((d) => d.status === 'ready')
                .slice(0, 5)
                .map((d) => `[${d.title}]: ${d.contentText.slice(0, 800)}`)
                .join('\n\n');
            const result = await extractBotFromMaterial({
                materialText: parsed.data.materialText,
                docsText,
                botNameHint: parsed.data.botNameHint || personality.botName,
                providers,
                preferredModel: personality.modelId,
            });
            res.json({ ok: true, ...result });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to extract bot from material' });
        }
    });
    app.post('/api/bot/creator/apply', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                botName: z.string().trim().min(2).max(60),
                tone: z.string().trim().min(2).max(40),
                language: z.string().trim().min(2).max(40),
                responseLength: z.enum(['concise', 'balanced', 'detailed']),
                systemPrompt: z.string().trim().min(5).max(4000),
                welcomeMessage: z.string().trim().max(600).optional().default(''),
                studio: z.any().optional(),
                saveSnapshotLabel: z.string().trim().max(60).optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bot profile payload' });
                return;
            }
            const nextStudio = normalizePersonalityStudio(parsed.data.studio);
            nextStudio.completionMeta.creatorCompletedAt = new Date().toISOString();
            const updated = await store.updateBotPersonality(user.id, {
                botName: parsed.data.botName,
                tone: parsed.data.tone,
                language: parsed.data.language,
                responseLength: parsed.data.responseLength,
                systemPrompt: parsed.data.systemPrompt,
                welcomeMessage: parsed.data.welcomeMessage,
                personalityStudio: nextStudio,
            });
            if (parsed.data.saveSnapshotLabel) {
                await store.savePersonalityVersion({
                    userId: user.id,
                    label: parsed.data.saveSnapshotLabel,
                    snapshot: updated,
                });
            }
            res.json({ ok: true, personality: updated });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to apply bot profile' });
        }
    });
    app.delete('/api/bot/creator/history', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            await store.clearTrainingEvents(user.id, 'creator');
            res.json({ ok: true });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to clear creator history' });
        }
    });
    // === Dedicated Training Chat, Training Notes & Undoable History (Part 3) ===
    function applyProposedTrainingUpdate(personality, update) {
        const studio = normalizePersonalityStudio(personality.personalityStudio);
        const cat = update.category;
        const currentList = studio.trainingNotes[cat] ?? [];
        const existingSet = new Set(currentList.map((n) => n.toLowerCase().trim()));
        const freshNotes = (update.notesToAdd ?? [])
            .map((n) => n.trim())
            .filter((n) => n.length >= 2 && !existingSet.has(n.toLowerCase()));
        studio.trainingNotes[cat] = [...currentList, ...freshNotes].slice(0, 25);
        if (update.sliderAdjustments) {
            for (const [k, v] of Object.entries(update.sliderAdjustments)) {
                const key = k;
                if (key in studio.traitSliders && typeof v === 'number' && Number.isFinite(v)) {
                    studio.traitSliders[key] = Math.max(0, Math.min(100, Math.round(v)));
                }
            }
        }
        if (update.archetypeAdjustments) {
            for (const [k, v] of Object.entries(update.archetypeAdjustments)) {
                if (typeof v === 'number' && Number.isFinite(v)) {
                    if (v <= 0)
                        delete studio.archetypeWeights[k];
                    else
                        studio.archetypeWeights[k] = Math.max(0, Math.min(100, Math.round(v)));
                }
            }
        }
        if (update.cardsPatch && typeof update.cardsPatch === 'object') {
            studio.cards = normalizePersonalityStudio({
                ...studio,
                cards: { ...studio.cards, ...update.cardsPatch },
            }).cards;
        }
        studio.completionMeta.trainedAt = new Date().toISOString();
        return {
            studio,
            language: update.languagePatch?.trim() || personality.language,
            tone: update.tonePatch?.trim() || personality.tone,
            responseLength: update.responseLengthPatch || personality.responseLength,
        };
    }
    app.get('/api/bot/training', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const [{ personality }, events] = await Promise.all([
                store.getBotDashboard(user.id),
                store.listTrainingEvents(user.id, 'training'),
            ]);
            const studio = normalizePersonalityStudio(personality.personalityStudio);
            res.json({
                events,
                trainingNotes: studio.trainingNotes,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load training studio' });
        }
    });
    app.post('/api/bot/training/chat', rateLimit('bot-train-chat', 30, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                message: z.string().trim().min(1).max(2000),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Enter a training instruction or message.' });
                return;
            }
            const [{ personality }, providers, existingEvents] = await Promise.all([
                store.getBotDashboard(user.id),
                store.listAiProviders(),
                store.listTrainingEvents(user.id, 'training'),
            ]);
            const currentStudio = normalizePersonalityStudio(personality.personalityStudio);
            const history = existingEvents
                .filter((e) => e.role === 'user' || e.role === 'assistant')
                .slice(-10)
                .map((e) => ({
                role: e.role === 'user' ? 'user' : 'assistant',
                content: e.content,
            }));
            const result = await runTrainingChatTurn({
                message: parsed.data.message,
                history,
                currentPersonality: {
                    ...personality,
                    personalityStudio: currentStudio,
                },
                currentStudio,
                providers,
                preferredModel: personality.modelId,
            });
            await store.addTrainingEvent({
                userId: user.id,
                mode: 'training',
                role: 'user',
                content: parsed.data.message,
                status: 'logged',
            });
            const assistantEvent = await store.addTrainingEvent({
                userId: user.id,
                mode: 'training',
                role: 'assistant',
                content: result.assistantReply,
                proposedPatch: result.proposedUpdate,
                status: result.proposedUpdate ? 'pending_approval' : 'logged',
            });
            if (result.totalTokens > 0) {
                await store.recordAiUsage({
                    userId: user.id,
                    providerId: result.providerId,
                    modelId: result.model,
                    promptTokens: 0,
                    completionTokens: 0,
                    totalTokens: result.totalTokens,
                });
            }
            res.json({
                ok: true,
                event: assistantEvent,
                ...result,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Training chat error' });
        }
    });
    app.post('/api/bot/training/apply', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                eventId: z.string().min(1),
                editedNotes: z.array(z.string().trim().min(1).max(300)).optional(),
                category: z.enum(['personality', 'knowledge', 'behaviour', 'businessRules']).optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid training approval request' });
                return;
            }
            const [event, { personality }] = await Promise.all([
                store.getTrainingEventById(parsed.data.eventId, user.id),
                store.getBotDashboard(user.id),
            ]);
            if (!event || !event.proposedPatch) {
                res.status(404).json({ error: 'Training proposal not found' });
                return;
            }
            if (event.status === 'applied') {
                res.status(409).json({ error: 'This training change was already applied.' });
                return;
            }
            const proposal = event.proposedPatch;
            const effectiveProposal = {
                ...proposal,
                category: parsed.data.category ?? proposal.category,
                notesToAdd: parsed.data.editedNotes ?? proposal.notesToAdd,
            };
            const prevSnapshot = {
                tone: personality.tone,
                language: personality.language,
                responseLength: personality.responseLength,
                personalityStudio: normalizePersonalityStudio(personality.personalityStudio),
            };
            const nextValues = applyProposedTrainingUpdate(personality, effectiveProposal);
            const updated = await store.updateBotPersonality(user.id, {
                tone: nextValues.tone,
                language: nextValues.language,
                responseLength: nextValues.responseLength,
                personalityStudio: nextValues.studio,
            });
            const updatedEvent = await store.updateTrainingEvent(event.id, user.id, {
                proposedPatch: effectiveProposal,
                previousSnapshot: prevSnapshot,
                status: 'applied',
            });
            res.json({
                ok: true,
                personality: updated,
                trainingNotes: nextValues.studio.trainingNotes,
                event: updatedEvent,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to apply training change' });
        }
    });
    app.post('/api/bot/training/reject/:eventId', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const updated = await store.updateTrainingEvent(req.params.eventId, user.id, {
                status: 'rejected',
            });
            if (!updated) {
                res.status(404).json({ error: 'Training proposal not found' });
                return;
            }
            res.json({ ok: true, event: updated });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to reject training proposal' });
        }
    });
    app.post('/api/bot/training/undo/:eventId', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const event = await store.getTrainingEventById(req.params.eventId, user.id);
            if (!event || !event.previousSnapshot) {
                res.status(404).json({ error: 'No undo snapshot available for this entry' });
                return;
            }
            const prev = event.previousSnapshot;
            const updated = await store.updateBotPersonality(user.id, {
                tone: prev.tone,
                language: prev.language,
                responseLength: prev.responseLength,
                personalityStudio: prev.personalityStudio,
            });
            const updatedEvent = await store.updateTrainingEvent(event.id, user.id, {
                status: 'undone',
            });
            res.json({
                ok: true,
                personality: updated,
                trainingNotes: normalizePersonalityStudio(updated.personalityStudio).trainingNotes,
                event: updatedEvent,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to undo training change' });
        }
    });
    app.patch('/api/bot/training/notes', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                personality: z.array(z.string().trim().min(1).max(300)).max(25),
                knowledge: z.array(z.string().trim().min(1).max(300)).max(25),
                behaviour: z.array(z.string().trim().min(1).max(300)).max(25),
                businessRules: z.array(z.string().trim().min(1).max(300)).max(25),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid training notes payload' });
                return;
            }
            const { personality } = await store.getBotDashboard(user.id);
            const studio = normalizePersonalityStudio(personality.personalityStudio);
            studio.trainingNotes = parsed.data;
            studio.completionMeta.trainedAt = new Date().toISOString();
            const updated = await store.updateBotPersonality(user.id, {
                personalityStudio: studio,
            });
            res.json({
                ok: true,
                personality: updated,
                trainingNotes: studio.trainingNotes,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to save training notes' });
        }
    });
    app.delete('/api/bot/training/history', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            await store.clearTrainingEvents(user.id, 'training');
            res.json({ ok: true });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to clear training history' });
        }
    });
    // === Personality Randomizer & Snapshots (Parts 5 & 6) ===
    app.post('/api/bot/randomize', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const proposal = generateRandomizedPersonality(Math.floor(Math.random() * 100));
            res.json({ ok: true, proposal });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Randomizer failed' });
        }
    });
    app.post('/api/bot/versions', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z.object({ label: z.string().trim().min(1).max(60) }).safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Provide a snapshot label' });
                return;
            }
            const { personality } = await store.getBotDashboard(user.id);
            const version = await store.savePersonalityVersion({
                userId: user.id,
                label: parsed.data.label,
                snapshot: personality,
            });
            res.status(201).json({ ok: true, version });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to save version' });
        }
    });
    const surveyTrainSchema = z.object({
        interests: z.array(z.string().trim().min(1).max(60)).min(1).max(10),
        goals: z.array(z.string().trim().min(1).max(60)).max(8).default([]),
        musicPreferences: z.array(z.string().trim().min(1).max(60)).max(8).default([]),
        favoriteArtists: z.string().trim().max(200).optional(),
        preferredVibe: z.string().trim().min(2).max(40).default('auto'),
        slangLevel: z.number().min(0).max(100).default(70),
        humorLevel: z.number().min(0).max(100).default(65),
        depthLevel: z.number().min(0).max(100).default(60),
        customFocus: z.string().trim().max(300).optional(),
        applyToPersonality: z.boolean().default(true),
    });
    app.post('/api/bot/survey-train', rateLimit('bot-survey-train', 12, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = surveyTrainSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Select at least one topic to research' });
                return;
            }
            const [{ personality }, providers] = await Promise.all([
                store.getBotDashboard(user.id),
                store.listAiProviders(),
            ]);
            const calibration = await runSurveyResearchAndCalibration({
                input: {
                    botName: personality.botName,
                    interests: parsed.data.interests,
                    goals: parsed.data.goals,
                    musicPreferences: parsed.data.musicPreferences,
                    favoriteArtists: parsed.data.favoriteArtists,
                    preferredVibe: parsed.data.preferredVibe,
                    slangLevel: parsed.data.slangLevel,
                    humorLevel: parsed.data.humorLevel,
                    depthLevel: parsed.data.depthLevel,
                    customFocus: parsed.data.customFocus,
                    isAdmin: user.role === 'admin',
                },
                providers,
                preferredModel: personality.modelId,
            });
            const { doc } = await processAndIndexKnowledgeDoc({
                userId: user.id,
                title: calibration.dossierTitle,
                fileName: 'survey-research.md',
                rawText: calibration.dossierMarkdown,
                collection: 'Trained Briefs',
                sourceType: 'text',
            });
            let updatedPersonality = personality;
            if (parsed.data.applyToPersonality) {
                updatedPersonality = await store.updateBotPersonality(user.id, {
                    personaPreset: calibration.recommendedPreset,
                    tone: calibration.recommendedTone,
                    responseLength: calibration.recommendedResponseLength,
                    language: calibration.recommendedLanguage,
                    maxHistoryMessages: calibration.recommendedHistoryMessages,
                    systemPrompt: calibration.calculatedPrompt,
                    enableWebSearch: true,
                });
            }
            res.status(201).json({
                ok: true,
                calibration,
                updatedPersonality,
                doc: formatKnowledgeDocCard(doc),
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Survey research & training failed' });
        }
    });
    const patchBotSchema = z.object({
        botName: z.string().trim().min(2).max(60).optional(),
        personaPreset: z.string().trim().min(2).max(40).optional(),
        systemPrompt: z.string().trim().min(5).max(4000).optional(),
        tone: z.string().trim().min(2).max(40).optional(),
        language: z.string().trim().min(2).max(40).optional(),
        responseLength: z.enum(['concise', 'balanced', 'detailed']).optional(),
        welcomeMessage: z.string().trim().max(600).optional(),
        signature: z.string().trim().max(200).optional(),
        commandPrefix: z.string().trim().min(1).max(3).optional(),
        enableWebSearch: z.boolean().optional(),
        enableUrlDownload: z.boolean().optional(),
        enableGroupReplies: z.boolean().optional(),
        autoReplyEnabled: z.boolean().optional(),
        emergencyStop: z.boolean().optional(),
        maxHistoryMessages: z.number().int().min(2).max(30).optional(),
        modelId: z.string().trim().min(2).max(120).optional(),
        personalityStudio: z.any().optional(),
    });
    app.patch('/api/bot/config', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = patchBotSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid AI configuration' });
                return;
            }
            const patchPayload = { ...parsed.data };
            if (patchPayload.personalityStudio !== undefined) {
                patchPayload.personalityStudio = normalizePersonalityStudio(patchPayload.personalityStudio);
            }
            const updated = await store.updateBotPersonality(user.id, patchPayload);
            res.json({ ok: true, personality: updated });
        }
        catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save configuration' });
        }
    });
    app.post('/api/bot/test', rateLimit('bot-test', 40, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                message: z.string().trim().min(1).max(1500),
                history: z
                    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(2000) }))
                    .max(16)
                    .optional(),
                remoteJid: z.string().trim().max(160).optional(),
                attachmentNote: z
                    .object({
                    fileName: z.string().trim().min(1).max(120),
                    textExcerpt: z.string().trim().min(1).max(8000),
                })
                    .optional(),
                overridePersonality: z.any().optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Enter a test message' });
                return;
            }
            const [{ personality }, providers, knowledgeDocs, knowledgeChunks] = await Promise.all([
                store.getBotDashboard(user.id),
                store.listAiProviders(),
                store.listKnowledgeDocs(user.id),
                store.listKnowledgeChunks(user.id),
            ]);
            const activeCfg = parsed.data.overridePersonality
                ? {
                    ...personality,
                    ...parsed.data.overridePersonality,
                    personalityStudio: normalizePersonalityStudio(parsed.data.overridePersonality.personalityStudio ?? personality.personalityStudio),
                }
                : {
                    ...personality,
                    personalityStudio: normalizePersonalityStudio(personality.personalityStudio),
                };
            const [preferredProviderId, resolvedAppUrl] = await Promise.all([
                store.getModelProviderId(activeCfg.modelId),
                store.getPublicAppUrl(extractPublicOriginFromRequest(req)),
            ]);
            const result = await executeBotPipeline({
                message: parsed.data.message,
                history: parsed.data.history ?? [],
                personality: activeCfg,
                knowledgeDocs,
                knowledgeChunks,
                providers,
                preferredProviderId,
                appUrl: resolvedAppUrl,
                remoteJid: parsed.data.remoteJid,
                isGroup: parsed.data.remoteJid?.endsWith('@g.us'),
                attachmentNote: parsed.data.attachmentNote,
            });
            if (!parsed.data.overridePersonality) {
                const curStudio = normalizePersonalityStudio(personality.personalityStudio);
                if (!curStudio.completionMeta.sandboxTestedAt) {
                    curStudio.completionMeta.sandboxTestedAt = new Date().toISOString();
                    await store.updateBotPersonality(user.id, {
                        personalityStudio: curStudio,
                    });
                }
            }
            if (result.totalTokens > 0) {
                await store.recordAiUsage({
                    userId: user.id,
                    providerId: result.providerId,
                    modelId: result.model,
                    promptTokens: result.promptTokens,
                    completionTokens: result.completionTokens,
                    totalTokens: result.totalTokens,
                });
            }
            res.json({ ok: true, ...result });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'AI test failed' });
        }
    });
    app.post('/api/bot/compare', rateLimit('bot-compare', 20, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = z
                .object({
                message: z.string().trim().min(1).max(1200),
                variantA: z.object({
                    label: z.string().max(60),
                    tone: z.string().max(40).optional(),
                    responseLength: z.enum(['concise', 'balanced', 'detailed']).optional(),
                    studio: z.any().optional(),
                    systemPrompt: z.string().max(4000).optional(),
                }),
                variantB: z.object({
                    label: z.string().max(60),
                    tone: z.string().max(40).optional(),
                    responseLength: z.enum(['concise', 'balanced', 'detailed']).optional(),
                    studio: z.any().optional(),
                    systemPrompt: z.string().max(4000).optional(),
                }),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Provide a prompt and two personality variants to compare.' });
                return;
            }
            const [{ personality }, providers, knowledgeDocs, knowledgeChunks] = await Promise.all([
                store.getBotDashboard(user.id),
                store.listAiProviders(),
                store.listKnowledgeDocs(user.id),
                store.listKnowledgeChunks(user.id),
            ]);
            const [preferredProviderId, resolvedAppUrl] = await Promise.all([
                store.getModelProviderId(personality.modelId),
                store.getPublicAppUrl(extractPublicOriginFromRequest(req)),
            ]);
            const buildCfg = (v) => ({
                ...personality,
                tone: v.tone ?? personality.tone,
                responseLength: v.responseLength ?? personality.responseLength,
                systemPrompt: v.systemPrompt ?? personality.systemPrompt,
                personalityStudio: normalizePersonalityStudio(v.studio ?? personality.personalityStudio),
            });
            const [resA, resB] = await Promise.all([
                executeBotPipeline({
                    message: parsed.data.message,
                    personality: buildCfg(parsed.data.variantA),
                    knowledgeDocs,
                    knowledgeChunks,
                    providers,
                    preferredProviderId,
                    appUrl: resolvedAppUrl,
                }),
                executeBotPipeline({
                    message: parsed.data.message,
                    personality: buildCfg(parsed.data.variantB),
                    knowledgeDocs,
                    knowledgeChunks,
                    providers,
                    preferredProviderId,
                    appUrl: resolvedAppUrl,
                }),
            ]);
            res.json({
                ok: true,
                a: { label: parsed.data.variantA.label, ...resA },
                b: { label: parsed.data.variantB.label, ...resB },
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Side-by-side comparison failed' });
        }
    });
    // === Lipwa M-Pesa Payments ===
    app.get('/api/payments', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const [billing, lipwa] = await Promise.all([store.getBillingData(user.id), store.getLipwaCredentials()]);
            res.json({ ...billing, lipwaConfigured: Boolean(lipwa) });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load billing' });
        }
    });
    const initiatePaySchema = z.object({
        planId: z.string().min(1),
        phone: z.string().trim().optional().default(''),
    });
    async function syncUserBotConnectionAfterActivation(userId) {
        try {
            const userMeta = await store.getBotUserStatus(userId);
            if (!userMeta || userMeta.status !== 'active')
                return false;
            const conn = await store.getOrCreateBotConnection(userId);
            if (conn.status === 'connected')
                return true;
            const hasCreds = Boolean(await store.getWaCreds(conn.sessionId));
            if (!hasCreds)
                return false;
            if (!(await isWorkerConfigured()))
                return false;
            await store.updateBotConnection(userId, { status: 'reconnecting', lastError: null });
            await callWorker('/internal/whatsapp/reconnect', {
                userId,
                sessionId: conn.sessionId,
                method: conn.connectionMethod === 'qr' ? 'qr' : 'pairing_code',
                phoneNumber: conn.phoneNumber || undefined,
                freshAuth: false,
            }).catch(() => { });
            return true;
        }
        catch {
            return false;
        }
    }
    app.post('/api/payments/initiate', rateLimit('pay-init', 12, 60_000), async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const parsed = initiatePaySchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Select a valid subscription plan' });
                return;
            }
            const plan = await store.getPlanById(parsed.data.planId);
            if (!plan || !plan.active) {
                res.status(404).json({ error: 'Subscription plan not found' });
                return;
            }
            if (plan.priceKes <= 0) {
                await store.activateFreePlanForUser(user.id, plan.id, plan.durationDays);
                const botReconnected = await syncUserBotConnectionAfterActivation(user.id);
                await store.logAudit({
                    actorUserId: user.id,
                    action: 'subscription.free_activated',
                    targetType: 'subscription',
                    targetId: plan.id,
                    metadata: { planName: plan.name, botReconnected },
                });
                res.json({
                    ok: true,
                    freeActivated: true,
                    botReconnected,
                    message: botReconnected
                        ? `${plan.name} activated immediately and your WhatsApp bot is online!`
                        : `${plan.name} activated immediately!`,
                });
                return;
            }
            if (parsed.data.phone.length < 9 || parsed.data.phone.length > 15) {
                res.status(400).json({ error: 'Enter a valid M-Pesa phone number to pay and get reconnected instantly' });
                return;
            }
            const lipwaCreds = await store.getLipwaCredentials();
            if (!lipwaCreds) {
                res.status(503).json({
                    error: 'M-Pesa checkout is currently being configured. Need help? Message +254 746 100 508 on WhatsApp.',
                });
                return;
            }
            const normalizedPhone = normalizeKenyanPhone(parsed.data.phone);
            const startedAtMs = String(Date.now());
            const pushId = await sendLipwaStkPush(lipwaCreds, normalizedPhone, plan.priceKes);
            const payment = await store.createPendingPaymentAndJob({
                userId: user.id,
                planId: plan.id,
                durationDays: plan.durationDays,
                phone: normalizedPhone,
                amountKes: plan.priceKes,
                pushId,
                startedAtMs,
            });
            await store.logAudit({
                actorUserId: user.id,
                action: 'payment.initiated',
                targetType: 'payment',
                targetId: payment.id,
                metadata: { amountKes: plan.priceKes, pushId },
            });
            res.json({ ok: true, paymentId: payment.id, pushId, status: payment.status });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Payment initiation failed' });
        }
    });
    app.get('/api/payments/:id', async (req, res) => {
        try {
            const user = await requireAuthUser(req, res);
            if (!user)
                return;
            const payment = await store.findPaymentForUser(req.params.id, user.id);
            if (!payment) {
                res.status(404).json({ error: 'Payment not found' });
                return;
            }
            let botReconnected = false;
            const lipwaCreds = await store.getLipwaCredentials();
            if ((payment.status === 'PENDING' || payment.status === 'TIMEOUT') &&
                payment.pushId &&
                lipwaCreds) {
                const startedMs = Number(payment.startedAtMs);
                let settledNow = false;
                try {
                    const txs = await fetchLipwaTransactions(lipwaCreds);
                    const match = matchLipwaTransaction(txs, {
                        phone: payment.phone,
                        expectedAmount: payment.amountKes,
                        pushId: payment.pushId,
                        startedAtMs: startedMs,
                    });
                    if (match?.receipt_number) {
                        const plan = await store.getPlanById(payment.planId);
                        const confirmed = await store.confirmPaymentAndActivateSub({
                            paymentId: payment.id,
                            userId: user.id,
                            planId: payment.planId,
                            durationDays: plan?.durationDays ?? 30,
                            receiptNumber: match.receipt_number,
                            rawResponse: match,
                        });
                        if (confirmed) {
                            settledNow = true;
                            payment.status = 'CONFIRMED';
                            payment.receiptNumber = match.receipt_number;
                            botReconnected = await syncUserBotConnectionAfterActivation(user.id);
                            await store.logAudit({
                                actorUserId: user.id,
                                action: 'payment.auto_confirmed',
                                targetType: 'payment',
                                targetId: payment.id,
                                metadata: { receiptNumber: match.receipt_number, botReconnected },
                            });
                        }
                    }
                }
                catch {
                    // Keep current state while Safaricom / Lipwa settles
                }
                if (!settledNow && payment.status === 'PENDING' && Date.now() - startedMs > 120_000) {
                    await store.markPaymentTimedOut(payment.id);
                    payment.status = 'TIMEOUT';
                }
            }
            else if (payment.status === 'CONFIRMED') {
                botReconnected = await syncUserBotConnectionAfterActivation(user.id);
            }
            res.json({ payment, botReconnected });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to check payment' });
        }
    });
    // === Extensive Super Admin Console APIs ===
    app.get('/api/admin/overview', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const [overview, engine, adminBot] = await Promise.all([
                store.getAdminOverview(),
                getWhatsAppEngineMode(),
                store.getBotDashboard(admin.id),
            ]);
            res.json({
                ...overview,
                providerPresets: PROVIDER_PRESETS,
                openRouterRecommendedModels: OPENROUTER_RECOMMENDED_MODELS,
                engineStatus: engine,
                geminiConfigured: isGeminiConfigured(),
                adminBotPersonality: adminBot.personality,
                adminSignaturePresets: ADMIN_SIGNATURE_PRESETS,
            });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Admin overview failed' });
        }
    });
    app.post('/api/admin/ai-providers/import-env', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const importedCount = await store.syncEnvAiProviders();
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.ai_provider.import_env',
                targetType: 'ai_provider',
                metadata: { importedCount },
            });
            res.json({ ok: true, importedCount });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to import keys from .env' });
        }
    });
    const addProviderSchema = z.object({
        name: z.string().trim().min(2).max(60),
        providerType: z.enum(['openrouter', 'openai', 'groq', 'deepseek', 'gemini', 'together', 'custom']),
        baseUrl: z.string().trim().url(),
        apiKey: z.string().trim().min(8).max(400),
        defaultModel: z.string().trim().min(2).max(120),
        priority: z.number().int().min(1).max(100).default(1),
    });
    app.post('/api/admin/ai-providers', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const parsed = addProviderSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid AI provider config' });
                return;
            }
            const parsedUrl = new URL(parsed.data.baseUrl);
            if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
                res.status(400).json({ error: 'Base URL must use https:// or http://' });
                return;
            }
            const cleanKey = parsed.data.apiKey.replace(/^Bearer\s+/i, '').trim();
            if (cleanKey.length < 8) {
                res.status(400).json({ error: 'Enter a valid provider API key' });
                return;
            }
            const models = await fetchProviderModels({
                baseUrl: parsed.data.baseUrl,
                apiKey: cleanKey,
                fallbackModel: parsed.data.defaultModel,
            });
            const provider = await store.addAiProvider({
                ...parsed.data,
                apiKey: cleanKey,
                models,
            });
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.ai_provider.added',
                targetType: 'ai_provider',
                targetId: provider.id,
                metadata: { name: provider.name, providerType: provider.providerType, modelsSynced: models.length },
            });
            res.status(201).json({ ok: true, providerId: provider.id, modelsSynced: models.length });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add AI provider' });
        }
    });
    app.post('/api/admin/models', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const parsed = z
                .object({
                modelId: z.string().trim().min(2).max(140),
                name: z.string().trim().max(140).optional(),
                providerId: z.string().trim().optional(),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Enter a valid model slug (e.g. openai/gpt-4o-mini)' });
                return;
            }
            const providers = await store.listAiProviders();
            const targetProviderId = parsed.data.providerId ||
                providers.find((p) => p.enabled && p.providerType === 'openrouter')?.id ||
                providers.find((p) => p.enabled)?.id ||
                providers[0]?.id ||
                null;
            await store.addCustomAiModel({
                id: parsed.data.modelId,
                name: parsed.data.name || parsed.data.modelId,
                providerId: targetProviderId,
            });
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.ai_model.added',
                targetType: 'ai_model',
                targetId: parsed.data.modelId,
            });
            res.status(201).json({ ok: true, modelId: parsed.data.modelId });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to add model slug' });
        }
    });
    app.post('/api/admin/ai-providers/:id/test', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const providers = await store.listAiProviders();
            const target = providers.find((p) => p.id === req.params.id);
            if (!target) {
                res.status(404).json({ error: 'Provider not found' });
                return;
            }
            const t0 = Date.now();
            const result = await runSimultaneousAiCompletion({
                providers: [{ ...target, enabled: true }],
                preferredProviderId: target.id,
                preferredModel: target.defaultModel,
                messages: [{ role: 'user', content: 'Reply with: Ultimate Bot AI verified.' }],
            });
            res.json({
                ok: true,
                latencyMs: Date.now() - t0,
                model: result.model,
                reply: result.reply,
            });
        }
        catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : 'Provider test failed' });
        }
    });
    app.post('/api/admin/ai-providers/:id/sync', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const providers = await store.listAiProviders();
            const target = providers.find((p) => p.id === req.params.id);
            if (!target) {
                res.status(404).json({ error: 'Provider not found' });
                return;
            }
            let apiKey = safeDecryptSecret(target.encryptedApiKey);
            if (!apiKey) {
                if (target.providerType === 'openrouter')
                    apiKey = cleanEnv('OPENROUTER_API_KEY');
                else if (target.providerType === 'openai')
                    apiKey = cleanEnv('OPENAI_API_KEY');
                else if (target.providerType === 'groq')
                    apiKey = cleanEnv('GROQ_API_KEY');
                else if (target.providerType === 'deepseek')
                    apiKey = cleanEnv('DEEPSEEK_API_KEY');
            }
            if (!apiKey) {
                res.status(400).json({ error: 'API key could not be decrypted. Re-add the key or set it in .env.' });
                return;
            }
            const models = await fetchProviderModels({
                baseUrl: target.baseUrl,
                apiKey,
                fallbackModel: target.defaultModel,
            });
            const syncedCount = await store.syncAiProviderModels(target.id, models);
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.ai_provider.synced',
                targetType: 'ai_provider',
                targetId: target.id,
                metadata: { syncedCount },
            });
            res.json({ ok: true, discovered: syncedCount });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Model sync failed' });
        }
    });
    app.patch('/api/admin/ai-providers/:id', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid toggle payload' });
                return;
            }
            await store.toggleAiProvider(req.params.id, parsed.data.enabled);
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.ai_provider.toggled',
                targetType: 'ai_provider',
                targetId: req.params.id,
                metadata: { enabled: parsed.data.enabled },
            });
            res.json({ ok: true });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to update provider' });
        }
    });
    app.delete('/api/admin/ai-providers/:id', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            await store.deleteAiProvider(req.params.id);
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.ai_provider.deleted',
                targetType: 'ai_provider',
                targetId: req.params.id,
            });
            res.json({ ok: true });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to delete provider' });
        }
    });
    // === Admin Lipwa M-Pesa Config & Test STK ===
    const lipwaCfgSchema = z.object({
        email: z.string().trim().email(),
        password: z.string().min(1),
        channelId: z.string().trim().min(2),
    });
    app.post('/api/admin/lipwa', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const parsed = lipwaCfgSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter Lipwa email, password & channel ID' });
                return;
            }
            await authenticateLipwa(parsed.data, true);
            await store.saveLipwaCredentials(parsed.data);
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.lipwa.configured',
                targetType: 'system_settings',
                metadata: { email: parsed.data.email, channelId: parsed.data.channelId },
            });
            res.json({ ok: true });
        }
        catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : 'Lipwa verification failed' });
        }
    });
    app.post('/api/admin/lipwa/test-stk', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const parsed = z
                .object({
                phone: z.string().trim().min(9).max(15),
                amountKes: z.number().int().min(1).max(150_000).default(1),
            })
                .safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Enter a valid Safaricom phone number and amount (KES)' });
                return;
            }
            const creds = await store.getLipwaCredentials();
            if (!creds) {
                res.status(400).json({ error: 'Configure and save Lipwa credentials first.' });
                return;
            }
            const pushId = await sendLipwaStkPush(creds, parsed.data.phone, parsed.data.amountKes);
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.lipwa.test_stk',
                targetType: 'payment',
                metadata: { pushId, amountKes: parsed.data.amountKes },
            });
            res.json({ ok: true, pushId });
        }
        catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : 'Test M-Pesa prompt failed' });
        }
    });
    app.post('/api/admin/payments/:id/confirm', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const parsed = z.object({ receiptNumber: z.string().trim().min(4).max(40) }).safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Enter a valid M-Pesa receipt code (e.g. SH92XYZ123)' });
                return;
            }
            const ok = await store.confirmPaymentManually(req.params.id, parsed.data.receiptNumber.toUpperCase());
            if (!ok) {
                res.status(400).json({ error: 'Payment could not be confirmed (already confirmed or duplicate receipt).' });
                return;
            }
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.payment.manual_confirm',
                targetType: 'payment',
                targetId: req.params.id,
                metadata: { receiptNumber: parsed.data.receiptNumber.toUpperCase() },
            });
            res.json({ ok: true });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Confirmation failed' });
        }
    });
    // === Admin Subscription Plans Management ===
    const createPlanSchema = z.object({
        name: z.string().trim().min(2).max(60),
        description: z.string().trim().min(4).max(200),
        priceKes: z.number().int().min(1).max(1_000_000),
        durationDays: z.number().int().min(1).max(365),
        monthlyMessageLimit: z.number().int().min(10).max(10_000_000),
    });
    app.post('/api/admin/plans', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const parsed = createPlanSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid plan details' });
                return;
            }
            const plan = await store.createPlan(parsed.data);
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.plan.created',
                targetType: 'subscription_plan',
                targetId: plan.id,
            });
            res.status(201).json({ ok: true, plan });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create plan' });
        }
    });
    app.patch('/api/admin/plans/:id', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const parsed = createPlanSchema.partial().extend({ active: z.boolean().optional() }).safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid plan update' });
                return;
            }
            await store.updatePlan(req.params.id, parsed.data);
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.plan.updated',
                targetType: 'subscription_plan',
                targetId: req.params.id,
            });
            res.json({ ok: true });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update plan' });
        }
    });
    app.delete('/api/admin/plans/:id', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            await store.deletePlan(req.params.id);
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.plan.deleted',
                targetType: 'subscription_plan',
                targetId: req.params.id,
            });
            res.json({ ok: true });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Cannot delete plan in use; toggle it inactive instead.' });
        }
    });
    // === Admin Optional WhatsApp Engine URL & Health ===
    app.post('/api/admin/worker', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const parsed = z.object({ url: z.string().trim().max(300) }).safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid URL' });
                return;
            }
            if (parsed.data.url) {
                const u = new URL(parsed.data.url);
                if (u.protocol !== 'http:' && u.protocol !== 'https:') {
                    res.status(400).json({ error: 'Worker URL must use http:// or https://' });
                    return;
                }
            }
            await store.saveWorkerUrl(parsed.data.url);
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.worker.updated',
                targetType: 'system_settings',
            });
            const engineStatus = await getWhatsAppEngineMode({ bypassCache: true });
            res.json({ ok: true, engineStatus });
        }
        catch (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update engine URL' });
        }
    });
    app.get('/api/admin/worker/status', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const engine = await getWhatsAppEngineMode({ bypassCache: true });
            const remoteHealthy = engine.mode === 'external' && engine.ready;
            res.json({ ok: true, engine, remoteHealthy });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to check engine' });
        }
    });
    app.post('/api/admin/worker/ping-fleet', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const result = await pingExternalWorkerKeepAlive();
            await store.logAudit({
                actorUserId: admin.id,
                action: 'admin.worker.ping_fleet',
                targetType: 'system_settings',
            });
            res.json({ ok: true, ...result });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Fleet keepalive ping failed' });
        }
    });
    const adminActionSchema = z.discriminatedUnion('type', [
        z.object({ type: z.literal('toggle_model'), modelId: z.string().min(1), enabled: z.boolean() }),
        z.object({ type: z.literal('set_default_model'), modelId: z.string().min(1) }),
        z.object({
            type: z.literal('set_user_status'),
            userId: z.string().min(1),
            status: z.enum(['active', 'suspended']),
        }),
        z.object({ type: z.literal('disconnect_bot'), userId: z.string().min(1) }),
        z.object({ type: z.literal('reconnect_bot'), userId: z.string().min(1) }),
        z.object({ type: z.literal('delete_user'), userId: z.string().min(1) }),
        z.object({
            type: z.literal('extend_subscription'),
            userId: z.string().min(1),
            days: z.number().int().min(1).max(365),
        }),
        z.object({ type: z.literal('assign_plan'), userId: z.string().min(1), planId: z.string().min(1) }),
        z.object({ type: z.literal('revoke_subscription'), userId: z.string().min(1) }),
        z.object({ type: z.literal('toggle_plan'), planId: z.string().min(1), active: z.boolean() }),
    ]);
    app.post('/api/admin/actions', async (req, res) => {
        try {
            const admin = await requireAdminUser(req, res);
            if (!admin)
                return;
            const parsed = adminActionSchema.safeParse(req.body);
            if (!parsed.success) {
                res.status(400).json({ error: 'Invalid admin action' });
                return;
            }
            const act = parsed.data;
            if (act.type === 'disconnect_bot') {
                const conn = await store.getOrCreateBotConnection(act.userId);
                if (await isWorkerConfigured()) {
                    await callWorker('/internal/whatsapp/disconnect', { userId: act.userId, sessionId: conn.sessionId });
                }
                await store.clearWaAuthState(conn.sessionId);
                await store.updateBotConnection(act.userId, {
                    status: 'disconnected',
                    pairingCode: null,
                    qrCode: null,
                    lastError: null,
                });
            }
            else if (act.type === 'reconnect_bot') {
                const conn = await store.getOrCreateBotConnection(act.userId);
                if (await isWorkerConfigured()) {
                    await store.updateBotConnection(act.userId, { status: 'reconnecting', lastError: null });
                    await callWorker('/internal/whatsapp/reconnect', {
                        userId: act.userId,
                        sessionId: conn.sessionId,
                        method: conn.connectionMethod || 'qr',
                        phoneNumber: conn.phoneNumber || undefined,
                        freshAuth: false,
                    });
                }
            }
            else if (act.type === 'delete_user') {
                if (act.userId === admin.id) {
                    res.status(400).json({ error: 'Cannot delete the currently active admin account.' });
                    return;
                }
                const conn = await store.getOrCreateBotConnection(act.userId).catch(() => null);
                if (conn && (await isWorkerConfigured())) {
                    await callWorker('/internal/whatsapp/disconnect', {
                        userId: act.userId,
                        sessionId: conn.sessionId,
                    }).catch(() => { });
                }
                await store.deleteUser(act.userId);
            }
            else if (act.type === 'set_user_status') {
                if (act.userId === admin.id && act.status === 'suspended') {
                    res.status(400).json({ error: 'Cannot suspend the currently active admin account.' });
                    return;
                }
                await store.runAdminAction(act);
                if (act.status === 'suspended') {
                    await store.deleteUserSessions(act.userId);
                    const conn = await store.getOrCreateBotConnection(act.userId);
                    if (await isWorkerConfigured()) {
                        await callWorker('/internal/whatsapp/pause', {
                            userId: act.userId,
                            sessionId: conn.sessionId,
                            reason: 'Account suspended by administrator',
                        }).catch(() => { });
                    }
                    await store.updateBotConnection(act.userId, {
                        status: 'disconnected',
                        pairingCode: null,
                        qrCode: null,
                        lastError: 'Account suspended by administrator',
                    });
                }
                else {
                    await store.updateBotConnection(act.userId, { lastError: null });
                    await syncUserBotConnectionAfterActivation(act.userId);
                }
            }
            else if (act.type === 'assign_plan' || act.type === 'extend_subscription') {
                await store.runAdminAction(act);
                await syncUserBotConnectionAfterActivation(act.userId);
            }
            else {
                await store.runAdminAction(act);
            }
            await store.logAudit({
                actorUserId: admin.id,
                action: `admin.${act.type}`,
                targetType: 'platform',
                metadata: act,
            });
            res.json({ ok: true });
        }
        catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : 'Admin action failed' });
        }
    });
    return app;
}
