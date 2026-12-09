import makeWASocket, { Browsers, BufferJSON, DisconnectReason, fetchLatestBaileysVersion, initAuthCreds, makeCacheableSignalKeyStore, proto, } from '@whiskeysockets/baileys';
import pino from 'pino';
import { store } from '../db/store.js';
import { cleanEnv, decryptSecret, encryptSecret } from './crypto.js';
import { executeBotPipeline, shouldPauseBotReply } from './botTools.js';
import { normalizePersonalityStudio } from '../../shared/botTypes.js';
const VALID_PINO_LEVELS = new Set(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);
function resolvePinoLevel(raw) {
    const normalized = raw.trim().toLowerCase();
    if (!normalized)
        return 'silent';
    if (VALID_PINO_LEVELS.has(normalized))
        return normalized;
    const num = Number(normalized);
    if (Number.isFinite(num)) {
        if (num >= 60)
            return 'fatal';
        if (num >= 50)
            return 'error';
        if (num >= 40)
            return 'warn';
        if (num >= 30)
            return 'info';
        if (num >= 20)
            return 'debug';
        if (num >= 10)
            return 'trace';
        return 'silent';
    }
    return 'silent';
}
const resolvedLogLevel = resolvePinoLevel(cleanEnv('LOG_LEVEL') || 'silent');
const logger = pino({ level: resolvedLogLevel });
const FAST_RECONNECT_ATTEMPTS = 5;
const WATCHDOG_INTERVAL_MS = 30_000;
const PRESENCE_KEEPALIVE_MS = 120_000;
const STUCK_HANDSHAKE_MS = 75_000;
function encryptBaileysJson(val) {
    return encryptSecret(JSON.stringify(val, BufferJSON.replacer));
}
function decryptBaileysJson(payload) {
    return JSON.parse(decryptSecret(payload), BufferJSON.reviver);
}
function normalizeBareJid(jid) {
    if (!jid)
        return '';
    return jid.split(':')[0].split('@')[0];
}
export function extractIncomingMessage(rawMessage) {
    if (!rawMessage)
        return { kind: 'ignore' };
    let msg = rawMessage;
    for (let i = 0; i < 4 && msg; i++) {
        if (msg.ephemeralMessage?.message)
            msg = msg.ephemeralMessage.message;
        else if (msg.viewOnceMessage?.message)
            msg = msg.viewOnceMessage.message;
        else if (msg.viewOnceMessageV2?.message)
            msg = msg.viewOnceMessageV2.message;
        else if (msg.documentWithCaptionMessage?.message)
            msg = msg.documentWithCaptionMessage.message;
        else if (msg.editedMessage?.message)
            msg = msg.editedMessage.message;
        else
            break;
    }
    if (!msg)
        return { kind: 'ignore' };
    if (msg.protocolMessage || msg.reactionMessage || msg.senderKeyDistributionMessage) {
        return { kind: 'ignore' };
    }
    const text = msg.conversation ||
        msg.extendedTextMessage?.text ||
        msg.imageMessage?.caption ||
        msg.videoMessage?.caption ||
        msg.documentMessage?.caption ||
        msg.buttonsResponseMessage?.selectedDisplayText ||
        msg.listResponseMessage?.title ||
        '';
    if (text.trim()) {
        return { kind: 'text', text: text.trim() };
    }
    if (msg.audioMessage)
        return { kind: 'unsupported_media', mediaLabel: 'voice note or audio' };
    if (msg.stickerMessage)
        return { kind: 'unsupported_media', mediaLabel: 'sticker' };
    if (msg.imageMessage)
        return { kind: 'unsupported_media', mediaLabel: 'image without text' };
    if (msg.videoMessage)
        return { kind: 'unsupported_media', mediaLabel: 'video without text' };
    if (msg.documentMessage)
        return { kind: 'unsupported_media', mediaLabel: 'document without text' };
    if (msg.locationMessage || msg.liveLocationMessage)
        return { kind: 'unsupported_media', mediaLabel: 'location pin' };
    if (msg.contactMessage || msg.contactsArrayMessage)
        return { kind: 'unsupported_media', mediaLabel: 'contact card' };
    return { kind: 'ignore' };
}
async function useStoreAuthState(sessionId) {
    const existing = await store.getWaCreds(sessionId);
    let creds;
    if (existing) {
        try {
            creds = decryptBaileysJson(existing);
        }
        catch {
            await store.clearWaAuthState(sessionId);
            creds = initAuthCreds();
        }
    }
    else {
        creds = initAuthCreds();
    }
    const saveCreds = async () => {
        await store.saveWaCreds(sessionId, encryptBaileysJson(creds));
    };
    const clearAll = async () => {
        await store.clearWaAuthState(sessionId);
    };
    const state = {
        creds,
        keys: {
            get: async (type, ids) => {
                const encryptedMap = await store.getWaAuthKeys(sessionId, type, ids);
                const out = {};
                for (const [id, encVal] of Object.entries(encryptedMap)) {
                    try {
                        let parsed = decryptBaileysJson(encVal);
                        if (type === 'app-state-sync-key' && parsed) {
                            parsed = proto.Message.AppStateSyncKeyData.fromObject(parsed);
                        }
                        out[id] = parsed;
                    }
                    catch {
                        // skip unreadable key
                    }
                }
                return out;
            },
            set: async (data) => {
                const entries = [];
                for (const category of Object.keys(data)) {
                    const group = data[category];
                    if (!group)
                        continue;
                    for (const [id, value] of Object.entries(group)) {
                        entries.push({
                            keyType: category,
                            keyId: id,
                            encryptedValue: value ? encryptBaileysJson(value) : null,
                        });
                    }
                }
                await store.setWaAuthKeys(sessionId, entries);
            },
        },
    };
    return { state, saveCreds, clearAll };
}
class EmbeddedWhatsAppEngine {
    constructor() {
        this.sockets = new Map();
        this.timers = new Map();
        this.manualDisconnects = new Set();
        this.reconnectAttempts = new Map();
        this.chatQueues = new Map();
        this.lastPresencePing = new Map();
        this.sessionStartedAt = new Map();
        this.startingSessions = new Set();
        this.watchdogTimer = null;
        this.booted = false;
    }
    async isExternalWorkerAlive() {
        const [workerUrl, heartbeat] = await Promise.all([store.getWorkerUrl(), store.getWorkerHeartbeat()]);
        if (heartbeat.alive)
            return true;
        if (!workerUrl)
            return false;
        try {
            const ping = await fetch(`${workerUrl.replace(/\/$/, '')}/health`, {
                signal: AbortSignal.timeout(2500),
            });
            return ping.ok;
        }
        catch {
            return false;
        }
    }
    async startSession(params) {
        const conn = await store.getOrCreateBotConnection(params.userId);
        if (conn.sessionId !== params.sessionId) {
            throw new Error('Session ownership verification failed');
        }
        const userMeta = await store.getBotUserStatus(params.userId);
        if (!userMeta || userMeta.status !== 'active') {
            throw new Error('Account suspended by administrator.');
        }
        if (await this.isExternalWorkerAlive()) {
            throw new Error('External WhatsApp worker is active; request should route through the worker.');
        }
        this.manualDisconnects.delete(params.sessionId);
        this.startingSessions.add(params.sessionId);
        this.stopLocal(params.sessionId);
        if (params.freshAuth) {
            await store.clearWaAuthState(params.sessionId);
            this.reconnectAttempts.delete(params.sessionId);
        }
        await store.updateBotConnection(params.userId, {
            status: 'initializing',
            connectionMethod: params.method,
            phoneNumber: params.phoneNumber ? params.phoneNumber.replace(/\D/g, '') : undefined,
            pairingCode: null,
            pairingCodeExpiresAt: null,
            qrCode: null,
            qrExpiresAt: null,
            lastError: null,
        });
        let sock;
        let state;
        let saveCreds;
        let clearAll;
        try {
            const auth = await useStoreAuthState(params.sessionId);
            state = auth.state;
            saveCreds = auth.saveCreds;
            clearAll = auth.clearAll;
            const { version } = await fetchLatestBaileysVersion();
            sock = makeWASocket({
                version,
                logger: logger.child({ sessionId: params.sessionId }),
                browser: Browsers.ubuntu('Chrome'),
                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(state.keys, logger),
                },
                keepAliveIntervalMs: 25_000,
                connectTimeoutMs: 60_000,
                defaultQueryTimeoutMs: 60_000,
                retryRequestDelayMs: 500,
                markOnlineOnConnect: true,
                syncFullHistory: false,
            });
            this.sockets.set(params.sessionId, sock);
            this.sessionStartedAt.set(params.sessionId, Date.now());
        }
        finally {
            this.startingSessions.delete(params.sessionId);
        }
        let pairingRequested = false;
        let resolveWait = null;
        let waitTimer = null;
        const finishWait = (result) => {
            if (waitTimer) {
                clearTimeout(waitTimer);
                waitTimer = null;
            }
            if (resolveWait) {
                const fn = resolveWait;
                resolveWait = null;
                fn(result);
            }
        };
        const codePromise = new Promise((resolve) => {
            resolveWait = resolve;
            if (params.waitForCodeMs && params.waitForCodeMs > 0) {
                waitTimer = setTimeout(() => {
                    waitTimer = null;
                    resolveWait = null;
                    resolve({});
                }, params.waitForCodeMs);
            }
            else {
                resolveWait = null;
                resolve({});
            }
        });
        sock.ev.on('creds.update', () => {
            if (this.sockets.get(params.sessionId) !== sock || this.manualDisconnects.has(params.sessionId))
                return;
            void saveCreds();
        });
        sock.ev.on('connection.update', async (update) => {
            if (this.sockets.get(params.sessionId) !== sock || this.manualDisconnects.has(params.sessionId)) {
                return;
            }
            const { connection, lastDisconnect, qr } = update;
            if (params.method === 'pairing_code' &&
                params.phoneNumber &&
                !state.creds.registered &&
                qr &&
                !pairingRequested) {
                pairingRequested = true;
                try {
                    const digits = params.phoneNumber.replace(/\D/g, '');
                    const code = await sock.requestPairingCode(digits);
                    await store.updateBotConnection(params.userId, {
                        status: 'waiting_pairing_code',
                        connectionMethod: 'pairing_code',
                        phoneNumber: digits,
                        pairingCode: code,
                        pairingCodeExpiresAt: new Date(Date.now() + 180_000),
                        qrCode: null,
                        qrExpiresAt: null,
                        lastError: null,
                    });
                    finishWait({ pairingCode: code });
                }
                catch (err) {
                    await store.updateBotConnection(params.userId, {
                        status: 'error',
                        lastError: err instanceof Error ? err.message : 'Could not generate pairing code',
                    });
                    finishWait({});
                }
            }
            else if (params.method === 'qr' && qr) {
                await store.updateBotConnection(params.userId, {
                    status: 'waiting_qr',
                    connectionMethod: 'qr',
                    qrCode: qr,
                    qrExpiresAt: new Date(Date.now() + 45_000),
                    pairingCode: null,
                    pairingCodeExpiresAt: null,
                    lastError: null,
                });
                finishWait({ qr });
            }
            if (connection === 'open') {
                this.reconnectAttempts.delete(params.sessionId);
                this.lastPresencePing.set(params.sessionId, Date.now());
                void sock.sendPresenceUpdate('available').catch(() => { });
                const linkedPhone = normalizeBareJid(sock.user?.id) || params.phoneNumber || null;
                await store.markBotConnected(params.sessionId, linkedPhone, {
                    accountName: sock.user?.name || null,
                    accountJid: sock.user?.id || null,
                });
                await store.activateTrialIfPending(params.userId);
                finishWait({});
            }
            if (connection === 'close') {
                const boom = lastDisconnect?.error;
                const statusCode = boom?.output?.statusCode;
                const errMsg = boom?.message || '';
                if (statusCode === DisconnectReason.loggedOut) {
                    await clearAll();
                    await store.updateBotConnection(params.userId, {
                        status: 'disconnected',
                        lastError: 'WhatsApp device was logged out. Click Connect WhatsApp to link again.',
                    });
                    this.sockets.delete(params.sessionId);
                    finishWait({});
                    return;
                }
                if (statusCode === DisconnectReason.badSession || statusCode === DisconnectReason.multideviceMismatch) {
                    await clearAll();
                    await store.updateBotConnection(params.userId, {
                        status: 'error',
                        lastError: 'WhatsApp session became invalid. Click Connect WhatsApp to pair a fresh device.',
                    });
                    this.sockets.delete(params.sessionId);
                    finishWait({});
                    return;
                }
                if (statusCode === DisconnectReason.connectionReplaced) {
                    this.stopLocal(params.sessionId);
                    await store.updateBotConnection(params.userId, {
                        status: 'error',
                        lastError: 'Session replaced by another WhatsApp connection. Click Reconnect or Refresh QR code.',
                    });
                    finishWait({});
                    return;
                }
                if (statusCode === DisconnectReason.forbidden) {
                    this.stopLocal(params.sessionId);
                    await store.updateBotConnection(params.userId, {
                        status: 'error',
                        lastError: 'WhatsApp rejected this session (403 Forbidden). Click Connect WhatsApp to link again.',
                    });
                    finishWait({});
                    return;
                }
                if (!state.creds.registered && (statusCode === DisconnectReason.timedOut || /qr refs/i.test(errMsg))) {
                    this.stopLocal(params.sessionId);
                    await store.updateBotConnection(params.userId, {
                        status: 'error',
                        qrCode: null,
                        qrExpiresAt: null,
                        pairingCode: null,
                        pairingCodeExpiresAt: null,
                        lastError: 'QR code expired before scanning. Click Refresh QR code to generate a new one.',
                    });
                    finishWait({});
                    return;
                }
                const attempt = this.reconnectAttempts.get(params.sessionId) ?? 0;
                if (statusCode !== DisconnectReason.restartRequired) {
                    this.reconnectAttempts.set(params.sessionId, attempt + 1);
                }
                await store.updateBotConnection(params.userId, { status: 'reconnecting', lastError: null });
                const baseDelayMs = statusCode === DisconnectReason.restartRequired
                    ? 500
                    : attempt < FAST_RECONNECT_ATTEMPTS
                        ? Math.min(30_000, 3000 * 2 ** attempt)
                        : 60_000;
                const delayMs = baseDelayMs + Math.floor(Math.random() * 1500);
                this.stopLocal(params.sessionId);
                const timer = setTimeout(() => {
                    this.timers.delete(params.sessionId);
                    if (this.manualDisconnects.has(params.sessionId))
                        return;
                    void this.startSession({
                        ...params,
                        freshAuth: false,
                        waitForCodeMs: 0,
                    }).catch(async (err) => {
                        await store.updateBotConnection(params.userId, {
                            status: 'reconnecting',
                            lastError: err instanceof Error ? err.message : 'Reconnection retrying',
                        });
                    });
                }, delayMs);
                this.timers.set(params.sessionId, timer);
            }
        });
        sock.ev.on('messages.upsert', (event) => {
            if (this.sockets.get(params.sessionId) !== sock || this.manualDisconnects.has(params.sessionId))
                return;
            if (event.type !== 'notify')
                return;
            const ownBareJid = normalizeBareJid(sock.user?.id);
            const ownBareLid = normalizeBareJid(sock.user?.lid);
            for (const m of event.messages) {
                const messageId = m.key.id;
                const rawRemoteJid = m.key.remoteJid;
                const altRemoteJid = m.key?.remoteJidAlt;
                if (!messageId || m.key.fromMe || !rawRemoteJid)
                    continue;
                if (rawRemoteJid === 'status@broadcast' ||
                    rawRemoteJid.endsWith('@broadcast') ||
                    rawRemoteJid.endsWith('@newsletter')) {
                    continue;
                }
                const remoteBare = normalizeBareJid(rawRemoteJid);
                if ((ownBareJid && remoteBare === ownBareJid) || (ownBareLid && remoteBare === ownBareLid))
                    continue;
                const remoteJid = rawRemoteJid.endsWith('@lid') && altRemoteJid && altRemoteJid.endsWith('@s.whatsapp.net')
                    ? altRemoteJid
                    : rawRemoteJid;
                const extracted = extractIncomingMessage(m.message);
                if (extracted.kind === 'ignore')
                    continue;
                this.enqueueChatWork(params.sessionId, remoteJid, async () => {
                    if (this.sockets.get(params.sessionId) !== sock || this.manualDisconnects.has(params.sessionId))
                        return;
                    await this.handleIncomingMessage({
                        sock,
                        userId: params.userId,
                        sessionId: params.sessionId,
                        remoteJid,
                        messageId,
                        extracted,
                    });
                });
            }
        });
        return codePromise;
    }
    enqueueChatWork(sessionId, remoteJid, fn) {
        const queueKey = `${sessionId}::${remoteJid}`;
        const prev = this.chatQueues.get(queueKey) ?? Promise.resolve();
        const next = prev
            .then(fn)
            .catch((err) => console.error('[Ultimate Bot WhatsApp] Async chat error:', err))
            .finally(() => {
            if (this.chatQueues.get(queueKey) === next) {
                this.chatQueues.delete(queueKey);
            }
        });
        this.chatQueues.set(queueKey, next);
    }
    async handleIncomingMessage(params) {
        const isGroup = params.remoteJid.endsWith('@g.us');
        const [{ personality, subscription }, providers, knowledgeDocs, knowledgeChunks, userMeta] = await Promise.all([
            store.getBotDashboard(params.userId),
            store.listAiProviders(),
            store.listKnowledgeDocs(params.userId),
            store.listKnowledgeChunks(params.userId),
            store.getBotUserStatus(params.userId),
        ]);
        if (!userMeta || userMeta.status !== 'active')
            return;
        if (params.extracted.kind === 'unsupported_media') {
            if (isGroup)
                return;
            const isNew = await store.saveBotMessageIfNew({
                userId: params.userId,
                sessionId: params.sessionId,
                remoteJid: params.remoteJid,
                waMessageId: params.messageId,
                direction: 'inbound',
                content: `[Unsupported ${params.extracted.mediaLabel}]`,
            });
            if (!isNew)
                return;
            await store.touchBotActivity(params.sessionId);
            if (!personality.autoReplyEnabled || personality.emergencyStop)
                return;
            const now = Date.now();
            const isAdmin = userMeta.role === 'admin';
            const trialOk = subscription.status === 'trialing' &&
                subscription.trialEndsAt &&
                new Date(subscription.trialEndsAt).getTime() > now;
            const activeOk = subscription.status === 'active' &&
                (!subscription.currentPeriodEnd || new Date(subscription.currentPeriodEnd).getTime() > now);
            const freeFallback = subscription.status === 'free' || subscription.status === 'pending_trial';
            if (!isAdmin && !trialOk && !activeOk && !freeFallback)
                return;
            const note = `Thanks for sending that ${params.extracted.mediaLabel}. I currently understand text messages best—please type what you need and I will assist right away.`;
            const sent = await params.sock.sendMessage(params.remoteJid, { text: note });
            const outId = sent?.key?.id || `out_${Date.now()}`;
            await store.saveBotMessageIfNew({
                userId: params.userId,
                sessionId: params.sessionId,
                remoteJid: params.remoteJid,
                waMessageId: outId,
                direction: 'outbound',
                content: note,
            });
            return;
        }
        const inboundText = params.extracted.text;
        const isNew = await store.saveBotMessageIfNew({
            userId: params.userId,
            sessionId: params.sessionId,
            remoteJid: params.remoteJid,
            waMessageId: params.messageId,
            direction: 'inbound',
            content: inboundText,
        });
        if (!isNew)
            return;
        await store.touchBotActivity(params.sessionId);
        if (!personality.autoReplyEnabled || personality.emergencyStop)
            return;
        if (isGroup && !personality.enableGroupReplies)
            return;
        const studioNormalized = normalizePersonalityStudio(personality.personalityStudio);
        if (shouldPauseBotReply(studioNormalized, params.remoteJid, isGroup, inboundText, personality.botName)) {
            return;
        }
        const now = Date.now();
        const isAdmin = userMeta.role === 'admin';
        const trialOk = subscription.status === 'trialing' &&
            subscription.trialEndsAt &&
            new Date(subscription.trialEndsAt).getTime() > now;
        const activeOk = subscription.status === 'active' &&
            (!subscription.currentPeriodEnd || new Date(subscription.currentPeriodEnd).getTime() > now);
        const freeFallback = subscription.status === 'free' || subscription.status === 'pending_trial';
        if (!isAdmin && !trialOk && !activeOk && !freeFallback)
            return;
        const history = await store.getBotConversationHistory(params.userId, params.remoteJid, personality.maxHistoryMessages || 12, params.messageId);
        const [preferredProviderId, publicAppUrl] = await Promise.all([
            store.getModelProviderId(personality.modelId),
            store.getPublicAppUrl(),
        ]);
        const result = await executeBotPipeline({
            message: inboundText,
            history,
            personality: {
                ...personality,
                personalityStudio: studioNormalized,
            },
            knowledgeDocs,
            knowledgeChunks,
            providers,
            preferredProviderId,
            appUrl: publicAppUrl,
            remoteJid: params.remoteJid,
            isGroup,
        });
        const finalReply = result.reply?.trim();
        if (!finalReply)
            return;
        try {
            const sent = await params.sock.sendMessage(params.remoteJid, { text: finalReply });
            const outId = sent?.key?.id || `out_${Date.now()}`;
            await store.saveBotMessageIfNew({
                userId: params.userId,
                sessionId: params.sessionId,
                remoteJid: params.remoteJid,
                waMessageId: outId,
                direction: 'outbound',
                content: finalReply,
            });
        }
        catch (sendErr) {
            await store.recordFailedMessage({
                userId: params.userId,
                sessionId: params.sessionId,
                remoteJid: params.remoteJid,
                content: finalReply,
                errorMessage: sendErr instanceof Error ? sendErr.message : 'WhatsApp send error',
            });
        }
        if (result.totalTokens > 0) {
            await store.recordAiUsage({
                userId: params.userId,
                providerId: result.providerId,
                modelId: result.model,
                promptTokens: result.promptTokens,
                completionTokens: result.completionTokens,
                totalTokens: result.totalTokens,
            });
        }
    }
    async sendTextMessage(params) {
        const conn = await store.getOrCreateBotConnection(params.userId);
        if (conn.sessionId !== params.sessionId) {
            throw new Error('Session ownership verification failed');
        }
        let sock = this.sockets.get(params.sessionId);
        if (!sock || !sock.user) {
            const savedCreds = await store.getWaCreds(params.sessionId);
            if (savedCreds && conn.status !== 'disconnected') {
                if (!sock && !this.timers.has(params.sessionId) && !this.startingSessions.has(params.sessionId)) {
                    void this.startSession({
                        userId: params.userId,
                        sessionId: params.sessionId,
                        method: conn.connectionMethod === 'qr' ? 'qr' : 'pairing_code',
                        phoneNumber: conn.phoneNumber ?? undefined,
                        freshAuth: false,
                        waitForCodeMs: 0,
                    }).catch(() => { });
                }
                const deadline = Date.now() + 10_000;
                while (Date.now() < deadline) {
                    await new Promise((r) => setTimeout(r, 350));
                    const candidate = this.sockets.get(params.sessionId);
                    if (candidate?.user) {
                        sock = candidate;
                        break;
                    }
                }
            }
        }
        if (!sock || !sock.user) {
            throw new Error('WhatsApp session is not currently connected. Connect or Reconnect first.');
        }
        const rawTo = params.to.trim();
        const targetJid = rawTo.includes('@')
            ? rawTo
            : `${rawTo.replace(/\D/g, '').replace(/^0/, '254')}@s.whatsapp.net`;
        if (!targetJid || targetJid.startsWith('@')) {
            throw new Error('Enter a valid recipient phone number or WhatsApp JID.');
        }
        const sent = await sock.sendMessage(targetJid, { text: params.text.trim() });
        const outId = sent?.key?.id || params.waMessageId || `manual_${Date.now()}`;
        await store.touchBotActivity(params.sessionId);
        await store.saveBotMessageIfNew({
            userId: params.userId,
            sessionId: params.sessionId,
            remoteJid: targetJid,
            waMessageId: outId,
            direction: 'outbound',
            content: params.text.trim(),
        });
        return { waMessageId: outId, remoteJid: targetJid };
    }
    async disconnectSession(sessionId, opts) {
        if (opts?.userId) {
            const conn = await store.getOrCreateBotConnection(opts.userId);
            if (conn.sessionId !== sessionId) {
                throw new Error('Session ownership verification failed');
            }
        }
        this.manualDisconnects.add(sessionId);
        this.reconnectAttempts.delete(sessionId);
        const sock = this.sockets.get(sessionId);
        this.stopLocal(sessionId);
        if (sock) {
            try {
                await Promise.race([sock.logout(), new Promise((resolve) => setTimeout(resolve, 4000))]);
            }
            catch {
                // ignore logout failure on stale/closed socket
            }
        }
        await store.clearWaAuthState(sessionId);
    }
    async pauseSession(sessionId, reason, userId) {
        if (userId) {
            const conn = await store.getOrCreateBotConnection(userId);
            if (conn.sessionId !== sessionId) {
                throw new Error('Session ownership verification failed');
            }
        }
        this.manualDisconnects.add(sessionId);
        this.reconnectAttempts.delete(sessionId);
        this.stopLocal(sessionId);
        if (userId) {
            await store.updateBotConnection(userId, {
                status: 'disconnected',
                pairingCode: null,
                qrCode: null,
                lastError: reason,
            });
        }
    }
    async restoreOnBoot() {
        if (this.booted)
            return;
        this.booted = true;
        if (await this.isExternalWorkerAlive())
            return;
        const sessions = await store.listActiveBotSessions();
        for (const s of sessions) {
            void this.startSession({
                userId: s.userId,
                sessionId: s.sessionId,
                method: s.connectionMethod === 'qr' ? 'qr' : 'pairing_code',
                phoneNumber: s.phoneNumber ?? undefined,
            }).catch((err) => console.error('Failed to restore WhatsApp session:', err));
        }
        if (!this.watchdogTimer) {
            this.watchdogTimer = setInterval(() => {
                void this.runWatchdogTick().catch(() => { });
            }, WATCHDOG_INTERVAL_MS);
        }
    }
    async runWatchdogTick() {
        if (await this.isExternalWorkerAlive())
            return;
        const sessions = await store.listActiveBotSessions();
        const now = Date.now();
        for (const s of sessions) {
            if (this.manualDisconnects.has(s.sessionId))
                continue;
            const sock = this.sockets.get(s.sessionId);
            if (!sock) {
                if (!this.timers.has(s.sessionId) && !this.startingSessions.has(s.sessionId)) {
                    void this.startSession({
                        userId: s.userId,
                        sessionId: s.sessionId,
                        method: s.connectionMethod === 'qr' ? 'qr' : 'pairing_code',
                        phoneNumber: s.phoneNumber ?? undefined,
                    }).catch(() => { });
                }
                continue;
            }
            const startedAt = this.sessionStartedAt.get(s.sessionId) ?? now;
            if (!sock.user && now - startedAt > STUCK_HANDSHAKE_MS && !this.startingSessions.has(s.sessionId)) {
                this.stopLocal(s.sessionId);
                void this.startSession({
                    userId: s.userId,
                    sessionId: s.sessionId,
                    method: s.connectionMethod === 'qr' ? 'qr' : 'pairing_code',
                    phoneNumber: s.phoneNumber ?? undefined,
                }).catch(() => { });
                continue;
            }
            if (sock.user) {
                const lastPing = this.lastPresencePing.get(s.sessionId) ?? 0;
                if (now - lastPing >= PRESENCE_KEEPALIVE_MS) {
                    try {
                        await Promise.race([
                            sock.sendPresenceUpdate('available'),
                            new Promise((_, reject) => setTimeout(() => reject(new Error('Presence ping timeout')), 8000)),
                        ]);
                        this.lastPresencePing.set(s.sessionId, now);
                    }
                    catch {
                        this.stopLocal(s.sessionId);
                        void this.startSession({
                            userId: s.userId,
                            sessionId: s.sessionId,
                            method: s.connectionMethod === 'qr' ? 'qr' : 'pairing_code',
                            phoneNumber: s.phoneNumber ?? undefined,
                        }).catch(() => { });
                        continue;
                    }
                }
                const dueFailed = await store.getDueFailedMessages(s.sessionId).catch(() => []);
                for (const failed of dueFailed) {
                    try {
                        const sent = await sock.sendMessage(failed.remoteJid, { text: failed.content });
                        const outId = sent?.key?.id || `retry_${Date.now()}_${failed.id.slice(0, 6)}`;
                        await store.updateFailedMessageStatus(failed.id, { status: 'sent' });
                        await store.saveBotMessageIfNew({
                            userId: s.userId,
                            sessionId: s.sessionId,
                            remoteJid: failed.remoteJid,
                            waMessageId: outId,
                            direction: 'outbound',
                            content: failed.content,
                        });
                    }
                    catch (retryErr) {
                        const nextAttempts = failed.attempts + 1;
                        await store.updateFailedMessageStatus(failed.id, {
                            attempts: nextAttempts,
                            status: nextAttempts >= 4 ? 'failed_permanent' : 'pending_retry',
                            errorMessage: (retryErr instanceof Error ? retryErr.message : 'Retry failed').slice(0, 500),
                            nextRetryAt: new Date(Date.now() + 30_000 * 2 ** nextAttempts),
                        });
                    }
                }
            }
        }
    }
    activeSocketCount() {
        return this.sockets.size;
    }
    stopLocal(sessionId) {
        const timer = this.timers.get(sessionId);
        if (timer) {
            clearTimeout(timer);
            this.timers.delete(sessionId);
        }
        const existing = this.sockets.get(sessionId);
        if (existing) {
            this.sockets.delete(sessionId);
            try {
                existing.end(undefined);
            }
            catch {
                // ignore
            }
        }
    }
}
export const embeddedWhatsAppEngine = new EmbeddedWhatsAppEngine();
