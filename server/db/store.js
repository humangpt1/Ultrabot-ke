import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { neon, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import { and, desc, eq, gt, ne, or, sql as dSql } from 'drizzle-orm';
import * as schema from './schema.js';
import { cleanEnv, decryptSecret, encryptSecret, getDatabaseUrl, setRuntimeAutoSecrets, } from '../lib/crypto.js';
import { fetchProviderModels, getEnvAiProviders } from '../lib/aiRouter.js';
import { DEFAULT_ADMIN_BOT_PROFILE, DEFAULT_CUSTOMER_BOT_PROFILE } from '../lib/botTools.js';
import { getEnvLipwaCredentials } from '../lib/lipwa.js';
function iso(v) {
    if (!v)
        return null;
    return v instanceof Date ? v.toISOString() : String(v);
}
export function normalizeLoginPhone(raw) {
    const digits = String(raw).replace(/\D/g, '');
    if (digits.startsWith('0') && digits.length === 10)
        return `254${digits.slice(1)}`;
    if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9)
        return `254${digits}`;
    return digits;
}
export function buildPhoneLookupCandidates(raw) {
    const trimmed = String(raw).trim();
    const digits = trimmed.replace(/\D/g, '');
    if (!digits)
        return trimmed ? [trimmed] : [];
    const norm = normalizeLoginPhone(digits);
    const candidates = new Set([trimmed, digits, norm]);
    if (norm.startsWith('254') && norm.length === 12) {
        candidates.add(`0${norm.slice(3)}`);
        candidates.add(`+${norm}`);
        candidates.add(norm.slice(3));
    }
    else if (digits.startsWith('0') && digits.length === 10) {
        candidates.add(`254${digits.slice(1)}`);
        candidates.add(`+254${digits.slice(1)}`);
    }
    return Array.from(candidates).filter(Boolean);
}
const DEFAULT_PLANS = [
    {
        slug: 'free-starter',
        name: 'Free Starter',
        description: 'Included automatically on signup · Always-online WhatsApp bot & 300 AI replies/month.',
        priceKes: 0,
        durationDays: 365,
        monthlyMessageLimit: 300,
        active: true,
    },
    {
        slug: 'starter-monthly',
        name: 'Starter Plan',
        description: '1 WhatsApp bot, 2,500 AI replies/month, standard AI models.',
        priceKes: 999,
        durationDays: 30,
        monthlyMessageLimit: 2500,
        active: true,
    },
    {
        slug: 'pro-monthly',
        name: 'Pro Automation',
        description: '1 WhatsApp bot, 15,000 AI replies/month, priority multi-AI routing.',
        priceKes: 2499,
        durationDays: 30,
        monthlyMessageLimit: 15000,
        active: true,
    },
    {
        slug: 'enterprise-monthly',
        name: 'Enterprise Scale',
        description: '100,000 AI replies/month, extended chat memory & priority support.',
        priceKes: 5999,
        durationDays: 30,
        monthlyMessageLimit: 100000,
        active: true,
    },
];
const NEON_RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const NEON_RETRY_DELAYS_MS = [250, 750];
function isTransientFetchError(err) {
    if (!(err instanceof Error))
        return false;
    const msg = `${err.name} ${err.message}`.toLowerCase();
    return (msg.includes('fetch failed') ||
        msg.includes('econnreset') ||
        msg.includes('etimedout') ||
        msg.includes('eai_again') ||
        msg.includes('socket hang up') ||
        msg.includes('connect timeout') ||
        msg.includes('network') ||
        msg.includes('und_err_'));
}
neonConfig.fetchFunction = async (input, init) => {
    const maxAttempts = NEON_RETRY_DELAYS_MS.length + 1;
    let lastError;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const callerSignal = init?.signal ?? undefined;
        const timeoutSignal = AbortSignal.timeout(20_000);
        const combinedSignal = callerSignal && typeof AbortSignal.any === 'function'
            ? AbortSignal.any([callerSignal, timeoutSignal])
            : callerSignal || timeoutSignal;
        try {
            const response = await globalThis.fetch(input, {
                ...init,
                signal: combinedSignal,
            });
            if (!NEON_RETRYABLE_STATUSES.has(response.status) || attempt === maxAttempts - 1) {
                return response;
            }
            await response.body?.cancel().catch(() => { });
        }
        catch (err) {
            lastError = err;
            if (callerSignal?.aborted || !isTransientFetchError(err) || attempt === maxAttempts - 1) {
                throw err;
            }
        }
        const delayMs = NEON_RETRY_DELAYS_MS[attempt] ?? 750;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    throw lastError instanceof Error ? lastError : new Error('Neon database request failed');
};
let neonDb = null;
let neonDbUrl = '';
let neonBootstrapped = false;
let neonBootstrapPromise = null;
function hasNeonUrl() {
    return Boolean(getDatabaseUrl());
}
function resetNeonConnection() {
    neonDb = null;
    neonDbUrl = '';
    neonBootstrapped = false;
    neonBootstrapPromise = null;
}
function getNeon() {
    const url = getDatabaseUrl();
    if (!url) {
        throw new Error('NEON_DATABASE_URL is not configured');
    }
    if (neonDb && neonDbUrl === url)
        return neonDb;
    const sql = neon(url);
    neonDb = drizzle(sql, { schema });
    neonDbUrl = url;
    return neonDb;
}
async function ensureNeonTablesAndSeed() {
    if (neonBootstrapped)
        return;
    if (neonBootstrapPromise)
        return neonBootstrapPromise;
    neonBootstrapPromise = (async () => {
        const url = getDatabaseUrl();
        if (!url) {
            throw new Error('NEON_DATABASE_URL is not configured');
        }
        const sql = neon(url);
        // Fast readiness probe for Vercel cold starts (~1 query vs ~40 sequential DDL statements)
        try {
            const readinessRows = await sql `
        SELECT (
          to_regclass('public.users') IS NOT NULL
          AND to_regclass('public.sessions') IS NOT NULL
          AND to_regclass('public.bot_connections') IS NOT NULL
          AND to_regclass('public.whatsapp_auth_keys') IS NOT NULL
          AND to_regclass('public.bot_knowledge_chunks') IS NOT NULL
          AND to_regclass('public.bot_failed_messages') IS NOT NULL
          AND to_regclass('public.system_settings') IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'bot_personalities' AND column_name = 'personality_studio'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'bot_knowledge_docs' AND column_name = 'file_blob_base64'
          )
          AND EXISTS (SELECT 1 FROM subscription_plans WHERE slug = 'free-starter')
        ) AS ready
      `;
            if (readinessRows[0]?.ready === true) {
                neonBootstrapped = true;
                return;
            }
        }
        catch {
            // Fall through to full auto-migration if the database is fresh
        }
        await sql `
    CREATE TABLE IF NOT EXISTS users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text UNIQUE,
      full_name text NOT NULL,
      phone text UNIQUE,
      password_hash text NOT NULL,
      role text NOT NULL DEFAULT 'customer',
      status text NOT NULL DEFAULT 'active',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        // Safe auto-migration if users table existed from earlier build
        await sql `ALTER TABLE users ALTER COLUMN email DROP NOT NULL;`;
        await sql `CREATE UNIQUE INDEX IF NOT EXISTS uq_users_phone ON users(phone) WHERE phone IS NOT NULL;`;
        await sql `
    CREATE TABLE IF NOT EXISTS sessions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash text NOT NULL UNIQUE,
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `
    CREATE TABLE IF NOT EXISTS bot_connections (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      session_id text NOT NULL UNIQUE,
      phone_number text,
      connection_method text DEFAULT 'pairing_code',
      status text NOT NULL DEFAULT 'disconnected',
      pairing_code text,
      pairing_code_expires_at timestamptz,
      qr_code text,
      qr_expires_at timestamptz,
      encrypted_creds text,
      last_error text,
      first_connected_at timestamptz,
      last_connected_at timestamptz,
      last_activity_at timestamptz,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `
    CREATE TABLE IF NOT EXISTS whatsapp_auth_keys (
      session_id text NOT NULL,
      key_type text NOT NULL,
      key_id text NOT NULL,
      encrypted_value text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (session_id, key_type, key_id)
    );
  `;
        await sql `
    CREATE TABLE IF NOT EXISTS ai_providers (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      provider_type text NOT NULL DEFAULT 'openrouter',
      base_url text NOT NULL,
      encrypted_api_key text NOT NULL,
      default_model text NOT NULL,
      priority integer NOT NULL DEFAULT 1,
      enabled boolean NOT NULL DEFAULT true,
      last_status text DEFAULT 'configured',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `
    CREATE TABLE IF NOT EXISTS ai_models (
      id text PRIMARY KEY,
      provider_id uuid REFERENCES ai_providers(id) ON DELETE CASCADE,
      name text NOT NULL,
      context_length integer NOT NULL DEFAULT 0,
      prompt_price_per_million numeric(12, 6) DEFAULT '0',
      completion_price_per_million numeric(12, 6) DEFAULT '0',
      enabled boolean NOT NULL DEFAULT true,
      is_default boolean NOT NULL DEFAULT false,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `ALTER TABLE ai_models ADD COLUMN IF NOT EXISTS provider_id uuid REFERENCES ai_providers(id) ON DELETE CASCADE;`;
        await sql `
    CREATE TABLE IF NOT EXISTS bot_personalities (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      bot_name text NOT NULL DEFAULT 'Ultimate Bot',
      persona_preset text NOT NULL DEFAULT 'smart_assistant',
      system_prompt text NOT NULL DEFAULT 'You are Ultimate Bot, a warm, intelligent, and reliable WhatsApp assistant. Answer questions quickly and clearly, help customers explore products or pricing in KES, summarize uploaded docs or code accurately, and keep every conversation friendly and natural.',
      tone text NOT NULL DEFAULT 'friendly',
      language text NOT NULL DEFAULT 'Auto-detect',
      response_length text NOT NULL DEFAULT 'balanced',
      welcome_message text NOT NULL DEFAULT '',
      signature text NOT NULL DEFAULT '',
      command_prefix text NOT NULL DEFAULT '!',
      enable_web_search boolean NOT NULL DEFAULT true,
      enable_url_download boolean NOT NULL DEFAULT true,
      enable_group_replies boolean NOT NULL DEFAULT false,
      auto_reply_enabled boolean NOT NULL DEFAULT true,
      emergency_stop boolean NOT NULL DEFAULT false,
      max_history_messages integer NOT NULL DEFAULT 12,
      model_id text,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `ALTER TABLE bot_personalities ADD COLUMN IF NOT EXISTS persona_preset text NOT NULL DEFAULT 'smart_assistant';`;
        await sql `ALTER TABLE bot_personalities ALTER COLUMN bot_name SET DEFAULT 'Ultimate Bot';`;
        await sql `ALTER TABLE bot_personalities ALTER COLUMN persona_preset SET DEFAULT 'smart_assistant';`;
        await sql `ALTER TABLE bot_personalities ALTER COLUMN tone SET DEFAULT 'friendly';`;
        await sql `ALTER TABLE bot_personalities ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'Auto-detect';`;
        await sql `ALTER TABLE bot_personalities ADD COLUMN IF NOT EXISTS response_length text NOT NULL DEFAULT 'balanced';`;
        await sql `ALTER TABLE bot_personalities ADD COLUMN IF NOT EXISTS welcome_message text NOT NULL DEFAULT '';`;
        await sql `ALTER TABLE bot_personalities ADD COLUMN IF NOT EXISTS signature text NOT NULL DEFAULT '';`;
        await sql `ALTER TABLE bot_personalities ADD COLUMN IF NOT EXISTS command_prefix text NOT NULL DEFAULT '!';`;
        await sql `ALTER TABLE bot_personalities ADD COLUMN IF NOT EXISTS enable_web_search boolean NOT NULL DEFAULT true;`;
        await sql `ALTER TABLE bot_personalities ADD COLUMN IF NOT EXISTS enable_url_download boolean NOT NULL DEFAULT true;`;
        await sql `ALTER TABLE bot_personalities ADD COLUMN IF NOT EXISTS enable_group_replies boolean NOT NULL DEFAULT false;`;
        await sql `ALTER TABLE bot_personalities ADD COLUMN IF NOT EXISTS personality_studio jsonb NOT NULL DEFAULT '{}'::jsonb;`;
        await sql `
    CREATE TABLE IF NOT EXISTS bot_knowledge_docs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title text NOT NULL,
      file_name text NOT NULL,
      doc_type text NOT NULL DEFAULT 'text',
      source_type text NOT NULL DEFAULT 'file',
      collection text NOT NULL DEFAULT 'General',
      status text NOT NULL DEFAULT 'ready',
      file_size_bytes integer NOT NULL DEFAULT 0,
      page_count integer NOT NULL DEFAULT 1,
      chunk_count integer NOT NULL DEFAULT 0,
      char_count integer NOT NULL DEFAULT 0,
      content_text text NOT NULL,
      file_blob_base64 text,
      error_message text,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `ALTER TABLE bot_knowledge_docs ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'file';`;
        await sql `ALTER TABLE bot_knowledge_docs ADD COLUMN IF NOT EXISTS collection text NOT NULL DEFAULT 'General';`;
        await sql `ALTER TABLE bot_knowledge_docs ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ready';`;
        await sql `ALTER TABLE bot_knowledge_docs ADD COLUMN IF NOT EXISTS file_size_bytes integer NOT NULL DEFAULT 0;`;
        await sql `ALTER TABLE bot_knowledge_docs ADD COLUMN IF NOT EXISTS page_count integer NOT NULL DEFAULT 1;`;
        await sql `ALTER TABLE bot_knowledge_docs ADD COLUMN IF NOT EXISTS chunk_count integer NOT NULL DEFAULT 0;`;
        await sql `ALTER TABLE bot_knowledge_docs ADD COLUMN IF NOT EXISTS file_blob_base64 text;`;
        await sql `ALTER TABLE bot_knowledge_docs ADD COLUMN IF NOT EXISTS error_message text;`;
        await sql `ALTER TABLE bot_knowledge_docs ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;`;
        await sql `ALTER TABLE bot_knowledge_docs ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();`;
        await sql `CREATE INDEX IF NOT EXISTS idx_bot_knowledge_user ON bot_knowledge_docs(user_id, created_at);`;
        await sql `
    CREATE TABLE IF NOT EXISTS bot_knowledge_chunks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      doc_id uuid NOT NULL REFERENCES bot_knowledge_docs(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chunk_index integer NOT NULL,
      page_number integer NOT NULL DEFAULT 1,
      collection text NOT NULL DEFAULT 'General',
      content text NOT NULL,
      keywords text NOT NULL DEFAULT '',
      token_estimate integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `CREATE INDEX IF NOT EXISTS idx_bot_chunks_doc ON bot_knowledge_chunks(doc_id, chunk_index);`;
        await sql `CREATE INDEX IF NOT EXISTS idx_bot_chunks_user ON bot_knowledge_chunks(user_id, collection);`;
        await sql `
    CREATE TABLE IF NOT EXISTS bot_training_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mode text NOT NULL DEFAULT 'training',
      role text NOT NULL,
      content text NOT NULL,
      proposed_patch jsonb,
      previous_snapshot jsonb,
      status text NOT NULL DEFAULT 'logged',
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `CREATE INDEX IF NOT EXISTS idx_bot_training_events_user ON bot_training_events(user_id, mode, created_at);`;
        await sql `
    CREATE TABLE IF NOT EXISTS bot_personality_versions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label text NOT NULL,
      snapshot jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `CREATE INDEX IF NOT EXISTS idx_bot_versions_user ON bot_personality_versions(user_id, created_at);`;
        await sql `
    CREATE TABLE IF NOT EXISTS bot_failed_messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_id text NOT NULL,
      remote_jid text NOT NULL,
      content text NOT NULL,
      error_message text NOT NULL,
      attempts integer NOT NULL DEFAULT 1,
      status text NOT NULL DEFAULT 'pending_retry',
      next_retry_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `CREATE INDEX IF NOT EXISTS idx_bot_failed_msgs_retry ON bot_failed_messages(status, next_retry_at);`;
        await sql `CREATE INDEX IF NOT EXISTS idx_bot_failed_msgs_user ON bot_failed_messages(user_id, created_at);`;
        await sql `
    CREATE TABLE IF NOT EXISTS bot_messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_id text NOT NULL,
      remote_jid text NOT NULL,
      wa_message_id text NOT NULL,
      direction text NOT NULL,
      content text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `CREATE UNIQUE INDEX IF NOT EXISTS uq_bot_msg_dedup ON bot_messages(session_id, wa_message_id, direction);`;
        await sql `
    CREATE TABLE IF NOT EXISTS subscription_plans (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      slug text NOT NULL UNIQUE,
      name text NOT NULL,
      description text NOT NULL,
      price_kes integer NOT NULL,
      duration_days integer NOT NULL,
      monthly_message_limit integer NOT NULL,
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `
    CREATE TABLE IF NOT EXISTS subscriptions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      plan_id uuid REFERENCES subscription_plans(id),
      status text NOT NULL DEFAULT 'pending_trial',
      trial_started_at timestamptz,
      trial_ends_at timestamptz,
      current_period_start timestamptz,
      current_period_end timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `
    CREATE TABLE IF NOT EXISTS payments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id uuid NOT NULL REFERENCES subscription_plans(id),
      phone text NOT NULL,
      amount_kes integer NOT NULL,
      provider text NOT NULL DEFAULT 'lipwa',
      push_id text,
      receipt_number text UNIQUE,
      status text NOT NULL DEFAULT 'PENDING',
      started_at_ms text NOT NULL,
      raw_response jsonb,
      confirmed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `
    CREATE TABLE IF NOT EXISTS ai_usage (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider_id uuid,
      model_id text NOT NULL,
      prompt_tokens integer NOT NULL DEFAULT 0,
      completion_tokens integer NOT NULL DEFAULT 0,
      total_tokens integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS provider_id uuid;`;
        await sql `
    CREATE TABLE IF NOT EXISTS worker_jobs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      type text NOT NULL,
      payload jsonb NOT NULL,
      status text NOT NULL DEFAULT 'pending',
      attempts integer NOT NULL DEFAULT 0,
      max_attempts integer NOT NULL DEFAULT 5,
      run_after timestamptz NOT NULL DEFAULT now(),
      locked_at timestamptz,
      last_error text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `
    CREATE TABLE IF NOT EXISTS audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
      action text NOT NULL,
      target_type text NOT NULL,
      target_id text,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        await sql `
    CREATE TABLE IF NOT EXISTS system_settings (
      key text PRIMARY KEY,
      value jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `;
        const db = getNeon();
        const plans = await db.select().from(schema.subscriptionPlans).limit(1);
        if (plans.length === 0) {
            await db.insert(schema.subscriptionPlans).values(DEFAULT_PLANS);
        }
        else {
            const [hasFree] = await db
                .select({ id: schema.subscriptionPlans.id })
                .from(schema.subscriptionPlans)
                .where(eq(schema.subscriptionPlans.slug, 'free-starter'))
                .limit(1);
            if (!hasFree) {
                await db.insert(schema.subscriptionPlans).values(DEFAULT_PLANS[0]).onConflictDoNothing();
            }
        }
        neonBootstrapped = true;
    })().catch((err) => {
        neonBootstrapPromise = null;
        throw err;
    });
    return neonBootstrapPromise;
}
function getLocalDbPath() {
    const dir = process.env.VERCEL ? '/tmp/.data' : path.resolve(process.cwd(), '.data');
    if (!fs.existsSync(dir))
        fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, 'ultimate-bot-db.json');
}
function readLocalDb() {
    const filePath = getLocalDbPath();
    let data = null;
    if (fs.existsSync(filePath)) {
        try {
            data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (!data.aiProviders)
                data.aiProviders = [];
            if (!data.botKnowledgeDocs)
                data.botKnowledgeDocs = [];
            if (!data.botKnowledgeChunks)
                data.botKnowledgeChunks = [];
            if (!data.botTrainingEvents)
                data.botTrainingEvents = [];
            if (!data.botPersonalityVersions)
                data.botPersonalityVersions = [];
            if (!data.botFailedMessages)
                data.botFailedMessages = [];
            if (!data.systemSettings)
                data.systemSettings = {};
            if (!data.whatsappAuthKeys)
                data.whatsappAuthKeys = {};
            for (const p of data.botPersonalities) {
                if (!p.personaPreset)
                    p.personaPreset = 'sales';
                if (!p.language)
                    p.language = 'Auto-detect';
                if (!p.responseLength)
                    p.responseLength = 'balanced';
                if (p.welcomeMessage === undefined)
                    p.welcomeMessage = '';
                if (p.signature === undefined)
                    p.signature = '';
                if (!p.commandPrefix)
                    p.commandPrefix = '!';
                if (p.enableWebSearch === undefined)
                    p.enableWebSearch = true;
                if (p.enableUrlDownload === undefined)
                    p.enableUrlDownload = true;
                if (p.enableGroupReplies === undefined)
                    p.enableGroupReplies = false;
                if (!p.personalityStudio)
                    p.personalityStudio = {};
            }
            for (const d of data.botKnowledgeDocs) {
                if (!d.sourceType)
                    d.sourceType = 'file';
                if (!d.collection)
                    d.collection = 'General';
                if (!d.status)
                    d.status = 'ready';
                if (d.fileSizeBytes === undefined)
                    d.fileSizeBytes = d.contentText?.length ?? 0;
                if (d.pageCount === undefined)
                    d.pageCount = 1;
                if (d.chunkCount === undefined)
                    d.chunkCount = 0;
                if (!d.metadata)
                    d.metadata = {};
            }
        }
        catch {
            data = null;
        }
    }
    if (!data) {
        const now = new Date().toISOString();
        data = {
            users: [],
            sessions: [],
            botConnections: [],
            botPersonalities: [],
            botKnowledgeDocs: [],
            botKnowledgeChunks: [],
            botTrainingEvents: [],
            botPersonalityVersions: [],
            botFailedMessages: [],
            botMessages: [],
            subscriptionPlans: DEFAULT_PLANS.map((p) => ({
                id: crypto.randomUUID(),
                ...p,
                createdAt: now,
            })),
            subscriptions: [],
            payments: [],
            aiProviders: [],
            aiModels: [],
            aiUsage: [],
            workerJobs: [],
            auditLogs: [],
            systemSettings: {},
            whatsappAuthKeys: {},
        };
        writeLocalDb(data);
    }
    else if (!data.subscriptionPlans.some((p) => p.priceKes === 0)) {
        data.subscriptionPlans.unshift({
            id: crypto.randomUUID(),
            ...DEFAULT_PLANS[0],
            createdAt: new Date().toISOString(),
        });
        writeLocalDb(data);
    }
    return data;
}
function writeLocalDb(data) {
    const filePath = getLocalDbPath();
    const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}
export const store = {
    mode() {
        return hasNeonUrl() ? 'neon' : 'local';
    },
    async init() {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
        }
        else {
            if (process.env.VERCEL === '1' || process.env.VERCEL === 'true') {
                console.warn('[Ultimate Bot] NEON_DATABASE_URL is missing in Vercel environment variables; falling back to ephemeral local store.');
            }
            readLocalDb();
        }
        await this.ensureAutoSecrets().catch((err) => console.error('[Ultimate Bot] Auto-secrets init warning:', err));
        await this.syncEnvAiProviders().catch((err) => console.error('[Ultimate Bot] .env AI sync warning:', err));
    },
    async ensureAutoSecrets() {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const [existing] = await db
                .select()
                .from(schema.systemSettings)
                .where(eq(schema.systemSettings.key, 'app_auto_secrets'))
                .limit(1);
            let val = existing?.value;
            if (!val?.masterSecret || !val?.workerSigningSecret) {
                // Preserve legacy DB-URL derived masterSecret if encrypted records already exist
                const [hasProviders, hasCreds, hasLipwa] = await Promise.all([
                    db.select({ id: schema.aiProviders.id }).from(schema.aiProviders).limit(1),
                    db
                        .select({ id: schema.botConnections.id })
                        .from(schema.botConnections)
                        .where(dSql `${schema.botConnections.encryptedCreds} IS NOT NULL`)
                        .limit(1),
                    db
                        .select({ key: schema.systemSettings.key })
                        .from(schema.systemSettings)
                        .where(eq(schema.systemSettings.key, 'lipwa_config'))
                        .limit(1),
                ]);
                const hasLegacyEncryptedData = hasProviders.length > 0 || hasCreds.length > 0 || hasLipwa.length > 0;
                const dbUrl = getDatabaseUrl();
                const masterSecret = val?.masterSecret ||
                    (hasLegacyEncryptedData && dbUrl
                        ? crypto.createHash('sha256').update(`ultimate-bot-master-v1:${dbUrl}`).digest('hex')
                        : crypto.randomBytes(32).toString('hex'));
                const workerSigningSecret = val?.workerSigningSecret || crypto.randomBytes(32).toString('hex');
                await db
                    .insert(schema.systemSettings)
                    .values({
                    key: 'app_auto_secrets',
                    value: { masterSecret, workerSigningSecret },
                    updatedAt: new Date(),
                })
                    .onConflictDoNothing({ target: schema.systemSettings.key });
                const [resolved] = await db
                    .select()
                    .from(schema.systemSettings)
                    .where(eq(schema.systemSettings.key, 'app_auto_secrets'))
                    .limit(1);
                val = resolved?.value ?? {
                    masterSecret,
                    workerSigningSecret,
                };
            }
            if (val?.masterSecret && val?.workerSigningSecret) {
                setRuntimeAutoSecrets({
                    masterSecret: val.masterSecret,
                    workerSigningSecret: val.workerSigningSecret,
                });
            }
            return;
        }
        const db = readLocalDb();
        const existing = db.systemSettings.app_auto_secrets;
        if (!existing?.masterSecret || !existing?.workerSigningSecret) {
            const generated = {
                masterSecret: existing?.masterSecret || crypto.randomBytes(32).toString('hex'),
                workerSigningSecret: existing?.workerSigningSecret || crypto.randomBytes(32).toString('hex'),
            };
            db.systemSettings.app_auto_secrets = generated;
            writeLocalDb(db);
            setRuntimeAutoSecrets(generated);
        }
        else {
            setRuntimeAutoSecrets({
                masterSecret: existing.masterSecret,
                workerSigningSecret: existing.workerSigningSecret,
            });
        }
    },
    async findUserByIdentifier(identifier) {
        const trimmed = identifier.trim();
        if (!trimmed)
            return null;
        const isEmail = trimmed.includes('@');
        const normEmail = trimmed.toLowerCase();
        const phoneCandidates = buildPhoneLookupCandidates(trimmed);
        const digitsCandidates = Array.from(new Set(phoneCandidates.map((p) => p.replace(/\D/g, '')).filter(Boolean)));
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select()
                .from(schema.users)
                .where(isEmail
                ? dSql `LOWER(TRIM(${schema.users.email})) = ${normEmail}`
                : phoneCandidates.length > 0
                    ? or(...phoneCandidates.map((c) => eq(schema.users.phone, c)), ...(digitsCandidates.length > 0
                        ? digitsCandidates.map((d) => dSql `regexp_replace(COALESCE(${schema.users.phone}, ''), '[^0-9]', '', 'g') = ${d}`)
                        : []))
                    : eq(schema.users.phone, trimmed))
                .limit(1);
            const u = rows[0];
            if (!u)
                return null;
            return { ...u, createdAt: u.createdAt.toISOString(), updatedAt: u.updatedAt.toISOString() };
        }
        const db = readLocalDb();
        return (db.users.find((u) => {
            if (isEmail) {
                return (u.email || '').trim().toLowerCase() === normEmail;
            }
            const storedPhone = (u.phone || '').trim();
            const storedDigits = storedPhone.replace(/\D/g, '');
            return (phoneCandidates.includes(storedPhone) ||
                (storedDigits.length > 0 && digitsCandidates.includes(storedDigits)));
        }) ?? null);
    },
    async findUserById(userId) {
        if (!userId)
            return null;
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select()
                .from(schema.users)
                .where(eq(schema.users.id, userId))
                .limit(1);
            const u = rows[0];
            if (!u)
                return null;
            return { ...u, createdAt: u.createdAt.toISOString(), updatedAt: u.updatedAt.toISOString() };
        }
        return readLocalDb().users.find((u) => u.id === userId) ?? null;
    },
    async hasAdminUser() {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select({ id: schema.users.id })
                .from(schema.users)
                .where(eq(schema.users.role, 'admin'))
                .limit(1);
            return rows.length > 0;
        }
        return readLocalDb().users.some((u) => u.role === 'admin');
    },
    async createUserWorkspace(input) {
        const normPhone = normalizeLoginPhone(input.phone);
        const normEmail = input.email ? input.email.toLowerCase().trim() : null;
        const displayName = input.fullName?.trim() || `+${normPhone}`;
        const sessionId = `wa_${crypto.randomBytes(6).toString('hex')}_${Date.now().toString(36)}`;
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const [created] = await db
                .insert(schema.users)
                .values({
                email: normEmail,
                fullName: displayName,
                phone: normPhone,
                passwordHash: input.passwordHash,
                role: input.role,
                status: 'active',
            })
                .returning();
            await db.insert(schema.botConnections).values({
                userId: created.id,
                sessionId,
                phoneNumber: normPhone,
                status: 'disconnected',
            });
            const defaultProfile = input.role === 'admin' ? DEFAULT_ADMIN_BOT_PROFILE : DEFAULT_CUSTOMER_BOT_PROFILE;
            await db.insert(schema.botPersonalities).values({
                userId: created.id,
                botName: defaultProfile.botName,
                personaPreset: defaultProfile.personaPreset,
                systemPrompt: defaultProfile.systemPrompt,
                tone: defaultProfile.tone,
                modelId: 'auto',
            });
            const [freePlan] = await db
                .select()
                .from(schema.subscriptionPlans)
                .where(and(eq(schema.subscriptionPlans.priceKes, 0), eq(schema.subscriptionPlans.active, true)))
                .limit(1);
            const subStart = new Date();
            const subEnd = new Date(subStart.getTime() + (freePlan?.durationDays || 365) * 24 * 3600 * 1000);
            await db.insert(schema.subscriptions).values({
                userId: created.id,
                planId: freePlan?.id ?? null,
                status: 'active',
                currentPeriodStart: subStart,
                currentPeriodEnd: subEnd,
            });
            return {
                ...created,
                createdAt: created.createdAt.toISOString(),
                updatedAt: created.updatedAt.toISOString(),
            };
        }
        const db = readLocalDb();
        const now = new Date().toISOString();
        const user = {
            id: crypto.randomUUID(),
            email: normEmail,
            fullName: displayName,
            phone: normPhone,
            passwordHash: input.passwordHash,
            role: input.role,
            status: 'active',
            createdAt: now,
            updatedAt: now,
        };
        db.users.push(user);
        db.botConnections.push({
            id: crypto.randomUUID(),
            userId: user.id,
            sessionId,
            phoneNumber: normPhone,
            connectionMethod: 'pairing_code',
            status: 'disconnected',
            pairingCode: null,
            pairingCodeExpiresAt: null,
            qrCode: null,
            qrExpiresAt: null,
            lastError: null,
            firstConnectedAt: null,
            lastConnectedAt: null,
            lastActivityAt: null,
            metadata: {},
            createdAt: now,
            updatedAt: now,
        });
        const defaultProfile = input.role === 'admin' ? DEFAULT_ADMIN_BOT_PROFILE : DEFAULT_CUSTOMER_BOT_PROFILE;
        db.botPersonalities.push({
            id: crypto.randomUUID(),
            userId: user.id,
            botName: defaultProfile.botName,
            personaPreset: defaultProfile.personaPreset,
            systemPrompt: defaultProfile.systemPrompt,
            tone: defaultProfile.tone,
            language: 'Auto-detect',
            responseLength: 'balanced',
            welcomeMessage: '',
            signature: '',
            commandPrefix: '!',
            enableWebSearch: true,
            enableUrlDownload: true,
            enableGroupReplies: false,
            autoReplyEnabled: true,
            emergencyStop: false,
            maxHistoryMessages: 12,
            modelId: 'auto',
            personalityStudio: {},
            updatedAt: now,
        });
        const freePlan = db.subscriptionPlans.find((p) => p.priceKes === 0 && p.active) ?? null;
        const subStart = new Date();
        const subEnd = new Date(subStart.getTime() + (freePlan?.durationDays || 365) * 24 * 3600 * 1000);
        db.subscriptions.push({
            id: crypto.randomUUID(),
            userId: user.id,
            planId: freePlan?.id ?? null,
            status: 'active',
            trialStartedAt: null,
            trialEndsAt: null,
            currentPeriodStart: subStart.toISOString(),
            currentPeriodEnd: subEnd.toISOString(),
            updatedAt: now,
        });
        writeLocalDb(db);
        return user;
    },
    async createSession(userId, tokenHash, expiresAt) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon().insert(schema.sessions).values({ userId, tokenHash, expiresAt });
            return;
        }
        const db = readLocalDb();
        db.sessions.push({
            id: crypto.randomUUID(),
            userId,
            tokenHash,
            expiresAt: expiresAt.toISOString(),
            createdAt: new Date().toISOString(),
        });
        writeLocalDb(db);
    },
    async deleteSessionByHash(tokenHash) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon().delete(schema.sessions).where(eq(schema.sessions.tokenHash, tokenHash));
            return;
        }
        const db = readLocalDb();
        db.sessions = db.sessions.filter((s) => s.tokenHash !== tokenHash);
        writeLocalDb(db);
    },
    async deleteUserSessions(userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon().delete(schema.sessions).where(eq(schema.sessions.userId, userId));
            return;
        }
        const db = readLocalDb();
        db.sessions = db.sessions.filter((s) => s.userId !== userId);
        writeLocalDb(db);
    },
    async findUserBySessionHash(tokenHash) {
        const now = new Date();
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select({ user: schema.users })
                .from(schema.sessions)
                .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
                .where(and(eq(schema.sessions.tokenHash, tokenHash), gt(schema.sessions.expiresAt, now)))
                .limit(1);
            const u = rows[0]?.user;
            if (!u || u.status !== 'active')
                return null;
            return { ...u, createdAt: u.createdAt.toISOString(), updatedAt: u.updatedAt.toISOString() };
        }
        const db = readLocalDb();
        const sess = db.sessions.find((s) => s.tokenHash === tokenHash && new Date(s.expiresAt) > now);
        if (!sess)
            return null;
        const u = db.users.find((x) => x.id === sess.userId);
        if (!u || u.status !== 'active')
            return null;
        return u;
    },
    async extendSessionExpiry(tokenHash, expiresAt) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .update(schema.sessions)
                .set({ expiresAt })
                .where(eq(schema.sessions.tokenHash, tokenHash));
            return;
        }
        const db = readLocalDb();
        const sess = db.sessions.find((s) => s.tokenHash === tokenHash);
        if (sess) {
            sess.expiresAt = expiresAt.toISOString();
            writeLocalDb(db);
        }
    },
    async updateUserPassword(userId, passwordHash) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .update(schema.users)
                .set({ passwordHash, updatedAt: new Date() })
                .where(eq(schema.users.id, userId));
            return;
        }
        const db = readLocalDb();
        const u = db.users.find((x) => x.id === userId);
        if (u) {
            u.passwordHash = passwordHash;
            u.updatedAt = new Date().toISOString();
            writeLocalDb(db);
        }
    },
    async getSystemSetting(key) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select()
                .from(schema.systemSettings)
                .where(eq(schema.systemSettings.key, key))
                .limit(1);
            return row?.value ?? null;
        }
        const db = readLocalDb();
        return (db.systemSettings[key] ?? null);
    },
    async setSystemSetting(key, value) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .insert(schema.systemSettings)
                .values({ key, value, updatedAt: new Date() })
                .onConflictDoUpdate({
                target: schema.systemSettings.key,
                set: { value, updatedAt: new Date() },
            });
            return;
        }
        const db = readLocalDb();
        db.systemSettings[key] = value;
        writeLocalDb(db);
    },
    async deleteSystemSetting(key) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon().delete(schema.systemSettings).where(eq(schema.systemSettings.key, key));
            return;
        }
        const db = readLocalDb();
        delete db.systemSettings[key];
        writeLocalDb(db);
    },
    async getOrCreateBotConnection(userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            let rows = await db
                .select()
                .from(schema.botConnections)
                .where(eq(schema.botConnections.userId, userId))
                .limit(1);
            if (rows.length === 0) {
                const sessionId = `wa_${crypto.randomBytes(6).toString('hex')}_${Date.now().toString(36)}`;
                rows = await db
                    .insert(schema.botConnections)
                    .values({ userId, sessionId, status: 'disconnected' })
                    .returning();
            }
            const c = rows[0];
            return {
                id: c.id,
                userId: c.userId,
                sessionId: c.sessionId,
                phoneNumber: c.phoneNumber,
                connectionMethod: c.connectionMethod,
                status: c.status,
                pairingCode: c.pairingCode,
                pairingCodeExpiresAt: iso(c.pairingCodeExpiresAt),
                qrCode: c.qrCode,
                qrExpiresAt: iso(c.qrExpiresAt),
                lastError: c.lastError,
                firstConnectedAt: iso(c.firstConnectedAt),
                lastConnectedAt: iso(c.lastConnectedAt),
                lastActivityAt: iso(c.lastActivityAt),
                metadata: c.metadata,
                createdAt: c.createdAt.toISOString(),
                updatedAt: c.updatedAt.toISOString(),
            };
        }
        const db = readLocalDb();
        let conn = db.botConnections.find((c) => c.userId === userId);
        if (!conn) {
            const now = new Date().toISOString();
            conn = {
                id: crypto.randomUUID(),
                userId,
                sessionId: `wa_${crypto.randomBytes(6).toString('hex')}_${Date.now().toString(36)}`,
                phoneNumber: null,
                connectionMethod: 'pairing_code',
                status: 'disconnected',
                pairingCode: null,
                pairingCodeExpiresAt: null,
                qrCode: null,
                qrExpiresAt: null,
                lastError: null,
                firstConnectedAt: null,
                lastConnectedAt: null,
                lastActivityAt: null,
                metadata: {},
                createdAt: now,
                updatedAt: now,
            };
            db.botConnections.push(conn);
            writeLocalDb(db);
        }
        return conn;
    },
    async updateBotConnection(userId, patch) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .update(schema.botConnections)
                .set({ ...patch, updatedAt: new Date() })
                .where(eq(schema.botConnections.userId, userId));
            return;
        }
        const db = readLocalDb();
        const conn = db.botConnections.find((c) => c.userId === userId);
        if (!conn)
            return;
        if (patch.status !== undefined)
            conn.status = patch.status;
        if (patch.connectionMethod !== undefined)
            conn.connectionMethod = patch.connectionMethod;
        if (patch.phoneNumber !== undefined)
            conn.phoneNumber = patch.phoneNumber;
        if (patch.pairingCode !== undefined)
            conn.pairingCode = patch.pairingCode;
        if (patch.pairingCodeExpiresAt !== undefined)
            conn.pairingCodeExpiresAt = iso(patch.pairingCodeExpiresAt);
        if (patch.qrCode !== undefined)
            conn.qrCode = patch.qrCode;
        if (patch.qrExpiresAt !== undefined)
            conn.qrExpiresAt = iso(patch.qrExpiresAt);
        if (patch.lastError !== undefined)
            conn.lastError = patch.lastError;
        if (patch.metadata !== undefined)
            conn.metadata = patch.metadata;
        conn.updatedAt = new Date().toISOString();
        writeLocalDb(db);
    },
    async getBotUserStatus(userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select({ role: schema.users.role, status: schema.users.status })
                .from(schema.users)
                .where(eq(schema.users.id, userId))
                .limit(1);
            return row ?? null;
        }
        const u = readLocalDb().users.find((x) => x.id === userId);
        return u ? { role: u.role, status: u.status } : null;
    },
    async listAiProviders() {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon().select().from(schema.aiProviders).orderBy(schema.aiProviders.priority);
            return rows.map((r) => ({
                id: r.id,
                name: r.name,
                providerType: r.providerType,
                baseUrl: r.baseUrl,
                encryptedApiKey: r.encryptedApiKey,
                defaultModel: r.defaultModel,
                priority: r.priority,
                enabled: r.enabled,
            }));
        }
        return [...readLocalDb().aiProviders].sort((a, b) => a.priority - b.priority);
    },
    async addAiProvider(input) {
        const encryptedApiKey = encryptSecret(input.apiKey);
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const [created] = await db
                .insert(schema.aiProviders)
                .values({
                name: input.name,
                providerType: input.providerType,
                baseUrl: input.baseUrl,
                encryptedApiKey,
                defaultModel: input.defaultModel,
                priority: input.priority,
                enabled: true,
                lastStatus: 'active',
            })
                .returning();
            for (const m of input.models) {
                await db
                    .insert(schema.aiModels)
                    .values({
                    id: m.id,
                    providerId: created.id,
                    name: m.name,
                    contextLength: m.contextLength,
                    promptPricePerMillion: m.promptPricePerMillion,
                    completionPricePerMillion: m.completionPricePerMillion,
                    enabled: true,
                })
                    .onConflictDoUpdate({
                    target: schema.aiModels.id,
                    set: {
                        providerId: created.id,
                        name: m.name,
                        contextLength: m.contextLength,
                        enabled: true,
                        updatedAt: new Date(),
                    },
                });
            }
            return {
                ...created,
                createdAt: created.createdAt.toISOString(),
                updatedAt: created.updatedAt.toISOString(),
            };
        }
        const db = readLocalDb();
        const now = new Date().toISOString();
        const provider = {
            id: crypto.randomUUID(),
            name: input.name,
            providerType: input.providerType,
            baseUrl: input.baseUrl,
            encryptedApiKey,
            defaultModel: input.defaultModel,
            priority: input.priority,
            enabled: true,
            lastStatus: 'active',
            createdAt: now,
            updatedAt: now,
        };
        db.aiProviders.push(provider);
        for (const m of input.models) {
            const existing = db.aiModels.find((x) => x.id === m.id);
            if (existing) {
                existing.providerId = provider.id;
                existing.name = m.name;
                existing.contextLength = m.contextLength;
                existing.enabled = true;
                existing.updatedAt = now;
            }
            else {
                db.aiModels.push({
                    ...m,
                    providerId: provider.id,
                    enabled: true,
                    isDefault: db.aiModels.length === 0,
                    updatedAt: now,
                });
            }
        }
        writeLocalDb(db);
        return provider;
    },
    async syncAiProviderModels(providerId, models) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            for (const m of models) {
                await db
                    .insert(schema.aiModels)
                    .values({
                    id: m.id,
                    providerId,
                    name: m.name,
                    contextLength: m.contextLength,
                    promptPricePerMillion: m.promptPricePerMillion,
                    completionPricePerMillion: m.completionPricePerMillion,
                    enabled: true,
                })
                    .onConflictDoUpdate({
                    target: schema.aiModels.id,
                    set: {
                        providerId,
                        name: m.name,
                        contextLength: m.contextLength,
                        enabled: true,
                        updatedAt: new Date(),
                    },
                });
            }
            return models.length;
        }
        const db = readLocalDb();
        const now = new Date().toISOString();
        for (const m of models) {
            const existing = db.aiModels.find((x) => x.id === m.id);
            if (existing) {
                existing.providerId = providerId;
                existing.name = m.name;
                existing.contextLength = m.contextLength;
                existing.enabled = true;
                existing.updatedAt = now;
            }
            else {
                db.aiModels.push({
                    ...m,
                    providerId,
                    enabled: true,
                    isDefault: db.aiModels.length === 0,
                    updatedAt: now,
                });
            }
        }
        writeLocalDb(db);
        return models.length;
    },
    async addCustomAiModel(input) {
        const cleanId = input.id.trim();
        const cleanName = input.name.trim() || cleanId;
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .insert(schema.aiModels)
                .values({
                id: cleanId,
                providerId: input.providerId,
                name: cleanName,
                contextLength: 128000,
                promptPricePerMillion: '0',
                completionPricePerMillion: '0',
                enabled: true,
            })
                .onConflictDoUpdate({
                target: schema.aiModels.id,
                set: {
                    providerId: input.providerId,
                    name: cleanName,
                    enabled: true,
                    updatedAt: new Date(),
                },
            });
            return;
        }
        const db = readLocalDb();
        const now = new Date().toISOString();
        const existing = db.aiModels.find((x) => x.id === cleanId);
        if (existing) {
            existing.providerId = input.providerId;
            existing.name = cleanName;
            existing.enabled = true;
            existing.updatedAt = now;
        }
        else {
            db.aiModels.push({
                id: cleanId,
                providerId: input.providerId,
                name: cleanName,
                contextLength: 128000,
                promptPricePerMillion: '0',
                completionPricePerMillion: '0',
                enabled: true,
                isDefault: db.aiModels.length === 0,
                updatedAt: now,
            });
        }
        writeLocalDb(db);
    },
    async toggleAiProvider(id, enabled) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .update(schema.aiProviders)
                .set({ enabled, updatedAt: new Date() })
                .where(eq(schema.aiProviders.id, id));
            return;
        }
        const db = readLocalDb();
        const p = db.aiProviders.find((x) => x.id === id);
        if (p) {
            p.enabled = enabled;
            p.updatedAt = new Date().toISOString();
            writeLocalDb(db);
        }
    },
    async deleteAiProvider(id) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon().delete(schema.aiProviders).where(eq(schema.aiProviders.id, id));
            return;
        }
        const db = readLocalDb();
        db.aiProviders = db.aiProviders.filter((x) => x.id !== id);
        db.aiModels = db.aiModels.filter((m) => m.providerId !== id);
        writeLocalDb(db);
    },
    async getModelProviderId(modelId) {
        if (!modelId || modelId === 'auto')
            return null;
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [m] = await getNeon()
                .select({ providerId: schema.aiModels.providerId })
                .from(schema.aiModels)
                .where(eq(schema.aiModels.id, modelId))
                .limit(1);
            return m?.providerId ?? null;
        }
        const m = readLocalDb().aiModels.find((x) => x.id === modelId);
        return m?.providerId ?? null;
    },
    async getLipwaCredentials() {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select()
                .from(schema.systemSettings)
                .where(eq(schema.systemSettings.key, 'lipwa_config'))
                .limit(1);
            if (row?.value?.email && row?.value?.encryptedPassword && row?.value?.channelId) {
                try {
                    return {
                        email: String(row.value.email),
                        password: decryptSecret(String(row.value.encryptedPassword)),
                        channelId: String(row.value.channelId),
                    };
                }
                catch {
                    // fall back to env
                }
            }
            return getEnvLipwaCredentials();
        }
        const db = readLocalDb();
        const cfg = db.systemSettings.lipwa_config;
        if (cfg?.email && cfg?.encryptedPassword && cfg?.channelId) {
            try {
                return {
                    email: String(cfg.email),
                    password: decryptSecret(String(cfg.encryptedPassword)),
                    channelId: String(cfg.channelId),
                };
            }
            catch {
                // fall back to env
            }
        }
        return getEnvLipwaCredentials();
    },
    async saveLipwaCredentials(creds) {
        const value = {
            email: creds.email.trim(),
            encryptedPassword: encryptSecret(creds.password),
            channelId: creds.channelId.trim(),
        };
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .insert(schema.systemSettings)
                .values({ key: 'lipwa_config', value, updatedAt: new Date() })
                .onConflictDoUpdate({
                target: schema.systemSettings.key,
                set: { value, updatedAt: new Date() },
            });
            return;
        }
        const db = readLocalDb();
        db.systemSettings.lipwa_config = value;
        writeLocalDb(db);
    },
    async getBotDashboard(userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            let [personality] = await db
                .select()
                .from(schema.botPersonalities)
                .where(eq(schema.botPersonalities.userId, userId))
                .limit(1);
            if (!personality) {
                const [uRow] = await db
                    .select({ role: schema.users.role })
                    .from(schema.users)
                    .where(eq(schema.users.id, userId))
                    .limit(1);
                const def = uRow?.role === 'admin' ? DEFAULT_ADMIN_BOT_PROFILE : DEFAULT_CUSTOMER_BOT_PROFILE;
                [personality] = await db
                    .insert(schema.botPersonalities)
                    .values({
                    userId,
                    botName: def.botName,
                    personaPreset: def.personaPreset,
                    systemPrompt: def.systemPrompt,
                    tone: def.tone,
                    modelId: 'auto',
                })
                    .returning();
            }
            let [sub] = await db
                .select()
                .from(schema.subscriptions)
                .where(eq(schema.subscriptions.userId, userId))
                .limit(1);
            if (!sub || sub.status === 'pending_trial') {
                const [freePlan] = await db
                    .select()
                    .from(schema.subscriptionPlans)
                    .where(and(eq(schema.subscriptionPlans.priceKes, 0), eq(schema.subscriptionPlans.active, true)))
                    .limit(1);
                const now = new Date();
                const periodEnd = new Date(now.getTime() + (freePlan?.durationDays || 365) * 24 * 3600 * 1000);
                if (!sub) {
                    [sub] = await db
                        .insert(schema.subscriptions)
                        .values({
                        userId,
                        planId: freePlan?.id ?? null,
                        status: 'active',
                        currentPeriodStart: now,
                        currentPeriodEnd: periodEnd,
                    })
                        .returning();
                }
                else {
                    [sub] = await db
                        .update(schema.subscriptions)
                        .set({
                        planId: freePlan?.id ?? null,
                        status: 'active',
                        currentPeriodStart: now,
                        currentPeriodEnd: periodEnd,
                        updatedAt: now,
                    })
                        .where(eq(schema.subscriptions.userId, userId))
                        .returning();
                }
            }
            const [models, activeProviders, messages] = await Promise.all([
                db.select().from(schema.aiModels).where(eq(schema.aiModels.enabled, true)),
                db
                    .select({ id: schema.aiProviders.id, name: schema.aiProviders.name, defaultModel: schema.aiProviders.defaultModel })
                    .from(schema.aiProviders)
                    .where(eq(schema.aiProviders.enabled, true)),
                db
                    .select()
                    .from(schema.botMessages)
                    .where(eq(schema.botMessages.userId, userId))
                    .orderBy(desc(schema.botMessages.createdAt))
                    .limit(100),
            ]);
            return {
                personality: { ...personality, updatedAt: personality.updatedAt.toISOString() },
                subscription: {
                    ...sub,
                    trialStartedAt: iso(sub.trialStartedAt),
                    trialEndsAt: iso(sub.trialEndsAt),
                    currentPeriodStart: iso(sub.currentPeriodStart),
                    currentPeriodEnd: iso(sub.currentPeriodEnd),
                    updatedAt: sub.updatedAt.toISOString(),
                },
                models: models.map((m) => ({ ...m, updatedAt: m.updatedAt.toISOString() })),
                activeProviderCount: activeProviders.length,
                recentMessages: messages.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
            };
        }
        const db = readLocalDb();
        let personality = db.botPersonalities.find((p) => p.userId === userId);
        if (!personality) {
            const uRow = db.users.find((u) => u.id === userId);
            const def = uRow?.role === 'admin' ? DEFAULT_ADMIN_BOT_PROFILE : DEFAULT_CUSTOMER_BOT_PROFILE;
            personality = {
                id: crypto.randomUUID(),
                userId,
                botName: def.botName,
                personaPreset: def.personaPreset,
                systemPrompt: def.systemPrompt,
                tone: def.tone,
                language: 'Auto-detect',
                responseLength: 'balanced',
                welcomeMessage: '',
                signature: '',
                commandPrefix: '!',
                enableWebSearch: true,
                enableUrlDownload: true,
                enableGroupReplies: false,
                autoReplyEnabled: true,
                emergencyStop: false,
                maxHistoryMessages: 12,
                modelId: 'auto',
                personalityStudio: {},
                updatedAt: new Date().toISOString(),
            };
            db.botPersonalities.push(personality);
            writeLocalDb(db);
        }
        let sub = db.subscriptions.find((s) => s.userId === userId);
        if (!sub || sub.status === 'pending_trial') {
            const freePlan = db.subscriptionPlans.find((p) => p.priceKes === 0 && p.active) ?? null;
            const nowDate = new Date();
            const periodEnd = new Date(nowDate.getTime() + (freePlan?.durationDays || 365) * 24 * 3600 * 1000).toISOString();
            if (!sub) {
                sub = {
                    id: crypto.randomUUID(),
                    userId,
                    planId: freePlan?.id ?? null,
                    status: 'active',
                    trialStartedAt: null,
                    trialEndsAt: null,
                    currentPeriodStart: nowDate.toISOString(),
                    currentPeriodEnd: periodEnd,
                    updatedAt: nowDate.toISOString(),
                };
                db.subscriptions.push(sub);
            }
            else {
                sub.planId = freePlan?.id ?? null;
                sub.status = 'active';
                sub.currentPeriodStart = nowDate.toISOString();
                sub.currentPeriodEnd = periodEnd;
                sub.updatedAt = nowDate.toISOString();
            }
            writeLocalDb(db);
        }
        return {
            personality,
            subscription: sub,
            models: db.aiModels.filter((m) => m.enabled),
            activeProviderCount: db.aiProviders.filter((p) => p.enabled).length,
            recentMessages: db.botMessages
                .filter((m) => m.userId === userId)
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .slice(0, 100),
        };
    },
    async listBotMessages(userId, opts) {
        const cap = Math.min(250, Math.max(10, opts?.limit ?? 120));
        const contact = opts?.contact?.trim();
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const whereClause = contact
                ? and(eq(schema.botMessages.userId, userId), eq(schema.botMessages.remoteJid, contact))
                : eq(schema.botMessages.userId, userId);
            const rows = await getNeon()
                .select()
                .from(schema.botMessages)
                .where(whereClause)
                .orderBy(desc(schema.botMessages.createdAt))
                .limit(cap);
            return rows.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() }));
        }
        return readLocalDb()
            .botMessages.filter((m) => m.userId === userId && (!contact || m.remoteJid === contact))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, cap);
    },
    async updateBotPersonality(userId, patch) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            if (patch.modelId && patch.modelId !== 'auto') {
                const [m] = await db
                    .select({ id: schema.aiModels.id })
                    .from(schema.aiModels)
                    .where(and(eq(schema.aiModels.id, patch.modelId), eq(schema.aiModels.enabled, true)))
                    .limit(1);
                if (!m)
                    throw new Error('Selected AI model is not enabled');
            }
            const [updated] = await db
                .update(schema.botPersonalities)
                .set({ ...patch, updatedAt: new Date() })
                .where(eq(schema.botPersonalities.userId, userId))
                .returning();
            return { ...updated, updatedAt: updated.updatedAt.toISOString() };
        }
        const db = readLocalDb();
        if (patch.modelId &&
            patch.modelId !== 'auto' &&
            !db.aiModels.some((m) => m.id === patch.modelId && m.enabled)) {
            throw new Error('Selected AI model is not enabled');
        }
        const p = db.botPersonalities.find((x) => x.userId === userId);
        if (!p)
            throw new Error('Personality profile not found');
        Object.assign(p, patch, { updatedAt: new Date().toISOString() });
        writeLocalDb(db);
        return p;
    },
    async recordAiUsage(input) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon().insert(schema.aiUsage).values(input);
            return;
        }
        const db = readLocalDb();
        db.aiUsage.push({
            id: crypto.randomUUID(),
            ...input,
            createdAt: new Date().toISOString(),
        });
        writeLocalDb(db);
    },
    async getBillingData(userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const plans = await db
                .select()
                .from(schema.subscriptionPlans)
                .where(eq(schema.subscriptionPlans.active, true))
                .orderBy(schema.subscriptionPlans.priceKes);
            const [sub] = await db
                .select()
                .from(schema.subscriptions)
                .where(eq(schema.subscriptions.userId, userId))
                .limit(1);
            const payHistory = await db
                .select()
                .from(schema.payments)
                .where(eq(schema.payments.userId, userId))
                .orderBy(desc(schema.payments.createdAt))
                .limit(20);
            return {
                plans: plans.map((p) => ({ ...p, createdAt: p.createdAt.toISOString() })),
                subscription: sub
                    ? {
                        ...sub,
                        trialStartedAt: iso(sub.trialStartedAt),
                        trialEndsAt: iso(sub.trialEndsAt),
                        currentPeriodStart: iso(sub.currentPeriodStart),
                        currentPeriodEnd: iso(sub.currentPeriodEnd),
                        updatedAt: sub.updatedAt.toISOString(),
                    }
                    : null,
                payments: payHistory.map((p) => ({
                    ...p,
                    confirmedAt: iso(p.confirmedAt),
                    createdAt: p.createdAt.toISOString(),
                })),
            };
        }
        const db = readLocalDb();
        return {
            plans: db.subscriptionPlans.filter((p) => p.active).sort((a, b) => a.priceKes - b.priceKes),
            subscription: db.subscriptions.find((s) => s.userId === userId) ?? null,
            payments: db.payments
                .filter((p) => p.userId === userId)
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .slice(0, 20),
        };
    },
    async getPlanById(planId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [p] = await getNeon()
                .select()
                .from(schema.subscriptionPlans)
                .where(eq(schema.subscriptionPlans.id, planId))
                .limit(1);
            return p ? { ...p, createdAt: p.createdAt.toISOString() } : null;
        }
        return readLocalDb().subscriptionPlans.find((p) => p.id === planId) ?? null;
    },
    async activateFreePlanForUser(userId, planId, durationDays) {
        const now = new Date();
        const ends = new Date(now.getTime() + Math.max(1, durationDays || 365) * 24 * 3600 * 1000);
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const [existing] = await db
                .select({ id: schema.subscriptions.id })
                .from(schema.subscriptions)
                .where(eq(schema.subscriptions.userId, userId))
                .limit(1);
            if (existing) {
                await db
                    .update(schema.subscriptions)
                    .set({
                    planId,
                    status: 'active',
                    currentPeriodStart: now,
                    currentPeriodEnd: ends,
                    updatedAt: now,
                })
                    .where(eq(schema.subscriptions.userId, userId));
            }
            else {
                await db.insert(schema.subscriptions).values({
                    userId,
                    planId,
                    status: 'active',
                    currentPeriodStart: now,
                    currentPeriodEnd: ends,
                });
            }
            return;
        }
        const db = readLocalDb();
        const sub = db.subscriptions.find((s) => s.userId === userId);
        if (sub) {
            sub.planId = planId;
            sub.status = 'active';
            sub.currentPeriodStart = now.toISOString();
            sub.currentPeriodEnd = ends.toISOString();
            sub.updatedAt = now.toISOString();
        }
        else {
            db.subscriptions.push({
                id: crypto.randomUUID(),
                userId,
                planId,
                status: 'active',
                trialStartedAt: null,
                trialEndsAt: null,
                currentPeriodStart: now.toISOString(),
                currentPeriodEnd: ends.toISOString(),
                updatedAt: now.toISOString(),
            });
        }
        writeLocalDb(db);
    },
    async createPlan(input) {
        const slug = `${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [p] = await getNeon()
                .insert(schema.subscriptionPlans)
                .values({ ...input, slug, active: true })
                .returning();
            return { ...p, createdAt: p.createdAt.toISOString() };
        }
        const db = readLocalDb();
        const plan = {
            id: crypto.randomUUID(),
            slug,
            ...input,
            active: true,
            createdAt: new Date().toISOString(),
        };
        db.subscriptionPlans.push(plan);
        writeLocalDb(db);
        return plan;
    },
    async createPendingPaymentAndJob(input) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const [payment] = await db
                .insert(schema.payments)
                .values({
                userId: input.userId,
                planId: input.planId,
                phone: input.phone,
                amountKes: input.amountKes,
                provider: 'lipwa',
                pushId: input.pushId,
                status: 'PENDING',
                startedAtMs: input.startedAtMs,
            })
                .returning();
            await db.insert(schema.workerJobs).values({
                type: 'LIPWA_POLL',
                payload: {
                    paymentId: payment.id,
                    userId: input.userId,
                    planId: input.planId,
                    durationDays: input.durationDays,
                    phone: input.phone,
                    amountKes: input.amountKes,
                    pushId: input.pushId,
                    startedAtMs: input.startedAtMs,
                },
                status: 'pending',
            });
            return {
                ...payment,
                confirmedAt: iso(payment.confirmedAt),
                createdAt: payment.createdAt.toISOString(),
            };
        }
        const db = readLocalDb();
        const now = new Date().toISOString();
        const payment = {
            id: crypto.randomUUID(),
            userId: input.userId,
            planId: input.planId,
            phone: input.phone,
            amountKes: input.amountKes,
            provider: 'lipwa',
            pushId: input.pushId,
            receiptNumber: null,
            status: 'PENDING',
            startedAtMs: input.startedAtMs,
            rawResponse: null,
            confirmedAt: null,
            createdAt: now,
        };
        db.payments.push(payment);
        db.workerJobs.push({
            id: crypto.randomUUID(),
            type: 'LIPWA_POLL',
            payload: { ...input, paymentId: payment.id },
            status: 'pending',
            attempts: 0,
            maxAttempts: 5,
            runAfter: now,
            lockedAt: null,
            lastError: null,
            createdAt: now,
        });
        writeLocalDb(db);
        return payment;
    },
    async findPaymentForUser(paymentId, userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [p] = await getNeon()
                .select()
                .from(schema.payments)
                .where(and(eq(schema.payments.id, paymentId), eq(schema.payments.userId, userId)))
                .limit(1);
            return p
                ? { ...p, confirmedAt: iso(p.confirmedAt), createdAt: p.createdAt.toISOString() }
                : null;
        }
        return readLocalDb().payments.find((p) => p.id === paymentId && p.userId === userId) ?? null;
    },
    async confirmPaymentAndActivateSub(input) {
        const now = new Date();
        const periodEnd = new Date(now.getTime() + Math.max(1, input.durationDays || 30) * 86400 * 1000);
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const existingReceipt = await db
                .select({ id: schema.payments.id })
                .from(schema.payments)
                .where(eq(schema.payments.receiptNumber, input.receiptNumber))
                .limit(1);
            if (existingReceipt.length > 0)
                return false;
            const updatedPay = await db
                .update(schema.payments)
                .set({
                status: 'CONFIRMED',
                receiptNumber: input.receiptNumber,
                rawResponse: input.rawResponse,
                confirmedAt: now,
            })
                .where(and(eq(schema.payments.id, input.paymentId), ne(schema.payments.status, 'CONFIRMED')))
                .returning({ id: schema.payments.id });
            if (updatedPay.length === 0)
                return false;
            await db
                .insert(schema.subscriptions)
                .values({
                userId: input.userId,
                planId: input.planId,
                status: 'active',
                currentPeriodStart: now,
                currentPeriodEnd: periodEnd,
                updatedAt: now,
            })
                .onConflictDoUpdate({
                target: schema.subscriptions.userId,
                set: {
                    planId: input.planId,
                    status: 'active',
                    currentPeriodStart: now,
                    currentPeriodEnd: periodEnd,
                    updatedAt: now,
                },
            });
            return true;
        }
        const db = readLocalDb();
        if (db.payments.some((p) => p.receiptNumber === input.receiptNumber))
            return false;
        const pay = db.payments.find((p) => p.id === input.paymentId && p.status !== 'CONFIRMED');
        if (!pay)
            return false;
        pay.status = 'CONFIRMED';
        pay.receiptNumber = input.receiptNumber;
        pay.rawResponse = input.rawResponse;
        pay.confirmedAt = now.toISOString();
        const sub = db.subscriptions.find((s) => s.userId === input.userId);
        if (sub) {
            sub.planId = input.planId;
            sub.status = 'active';
            sub.currentPeriodStart = now.toISOString();
            sub.currentPeriodEnd = periodEnd.toISOString();
            sub.updatedAt = now.toISOString();
        }
        else {
            db.subscriptions.push({
                id: crypto.randomUUID(),
                userId: input.userId,
                planId: input.planId,
                status: 'active',
                trialStartedAt: null,
                trialEndsAt: null,
                currentPeriodStart: now.toISOString(),
                currentPeriodEnd: periodEnd.toISOString(),
                updatedAt: now.toISOString(),
            });
        }
        writeLocalDb(db);
        return true;
    },
    async markPaymentTimedOut(paymentId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .update(schema.payments)
                .set({ status: 'TIMEOUT' })
                .where(and(eq(schema.payments.id, paymentId), eq(schema.payments.status, 'PENDING')));
            return;
        }
        const db = readLocalDb();
        const p = db.payments.find((x) => x.id === paymentId && x.status === 'PENDING');
        if (p) {
            p.status = 'TIMEOUT';
            writeLocalDb(db);
        }
    },
    async logAudit(input) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon().insert(schema.auditLogs).values({
                actorUserId: input.actorUserId,
                action: input.action,
                targetType: input.targetType,
                targetId: input.targetId ?? null,
                metadata: input.metadata ?? {},
            });
            return;
        }
        const db = readLocalDb();
        db.auditLogs.push({
            id: crypto.randomUUID(),
            actorUserId: input.actorUserId,
            action: input.action,
            targetType: input.targetType,
            targetId: input.targetId ?? null,
            metadata: input.metadata ?? {},
            createdAt: new Date().toISOString(),
        });
        writeLocalDb(db);
    },
    async getAdminOverview() {
        const [lipwaCreds, workerUrl, workerHeartbeat] = await Promise.all([
            this.getLipwaCredentials(),
            this.getWorkerUrl(),
            this.getWorkerHeartbeat(),
        ]);
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const [customers, providers, models, plans, recentPayments, logs, usageRows, msgCountRes, recentMsgs, failedRows, confirmedPayRows,] = await Promise.all([
                db
                    .select({
                    id: schema.users.id,
                    email: schema.users.email,
                    fullName: schema.users.fullName,
                    phone: schema.users.phone,
                    role: schema.users.role,
                    status: schema.users.status,
                    createdAt: schema.users.createdAt,
                    botStatus: schema.botConnections.status,
                    botPhone: schema.botConnections.phoneNumber,
                    botMethod: schema.botConnections.connectionMethod,
                    botLastError: schema.botConnections.lastError,
                    lastActivityAt: schema.botConnections.lastActivityAt,
                    subStatus: schema.subscriptions.status,
                    subPlanId: schema.subscriptions.planId,
                    trialEndsAt: schema.subscriptions.trialEndsAt,
                    currentPeriodEnd: schema.subscriptions.currentPeriodEnd,
                })
                    .from(schema.users)
                    .leftJoin(schema.botConnections, eq(schema.users.id, schema.botConnections.userId))
                    .leftJoin(schema.subscriptions, eq(schema.users.id, schema.subscriptions.userId))
                    .orderBy(desc(schema.users.createdAt)),
                db.select().from(schema.aiProviders).orderBy(schema.aiProviders.priority),
                db.select().from(schema.aiModels).orderBy(schema.aiModels.id),
                db.select().from(schema.subscriptionPlans).orderBy(schema.subscriptionPlans.priceKes),
                db.select().from(schema.payments).orderBy(desc(schema.payments.createdAt)).limit(40),
                db.select().from(schema.auditLogs).orderBy(desc(schema.auditLogs.createdAt)).limit(50),
                db.select().from(schema.aiUsage).orderBy(desc(schema.aiUsage.createdAt)).limit(500),
                db.select({ count: dSql `count(*)::int` }).from(schema.botMessages),
                db
                    .select({
                    id: schema.botMessages.id,
                    userId: schema.botMessages.userId,
                    remoteJid: schema.botMessages.remoteJid,
                    direction: schema.botMessages.direction,
                    content: schema.botMessages.content,
                    createdAt: schema.botMessages.createdAt,
                })
                    .from(schema.botMessages)
                    .orderBy(desc(schema.botMessages.createdAt))
                    .limit(40),
                db
                    .select({
                    id: schema.botFailedMessages.id,
                    userId: schema.botFailedMessages.userId,
                    remoteJid: schema.botFailedMessages.remoteJid,
                    status: schema.botFailedMessages.status,
                    attempts: schema.botFailedMessages.attempts,
                    errorMessage: schema.botFailedMessages.errorMessage,
                    createdAt: schema.botFailedMessages.createdAt,
                })
                    .from(schema.botFailedMessages)
                    .orderBy(desc(schema.botFailedMessages.createdAt))
                    .limit(25),
                db
                    .select({
                    totalKes: dSql `coalesce(sum(${schema.payments.amountKes}), 0)::int`,
                    count: dSql `count(*)::int`,
                })
                    .from(schema.payments)
                    .where(eq(schema.payments.status, 'CONFIRMED')),
            ]);
            const totalTokens = usageRows.reduce((sum, u) => sum + u.totalTokens, 0);
            const userMap = new Map(customers.map((c) => [c.id, c.phone ? `+${c.phone}` : c.fullName]));
            const deviceSummary = {
                total: customers.length,
                connected: customers.filter((c) => c.botStatus === 'connected').length,
                disconnected: customers.filter((c) => !c.botStatus || c.botStatus === 'disconnected').length,
                initializing: customers.filter((c) => c.botStatus === 'initializing' ||
                    c.botStatus === 'connecting' ||
                    c.botStatus === 'waiting_qr' ||
                    c.botStatus === 'waiting_pairing_code' ||
                    c.botStatus === 'reconnecting').length,
                error: customers.filter((c) => c.botStatus === 'error').length,
            };
            const paymentSummary = {
                totalConfirmedKes: confirmedPayRows[0]?.totalKes ?? 0,
                confirmedCount: confirmedPayRows[0]?.count ?? 0,
                pendingCount: recentPayments.filter((p) => p.status === 'PENDING').length,
                timeoutCount: recentPayments.filter((p) => p.status === 'TIMEOUT').length,
            };
            return {
                customers: customers.map((c) => ({
                    ...c,
                    botLastError: c.botLastError ? String(c.botLastError).slice(0, 180) : null,
                    createdAt: c.createdAt.toISOString(),
                    lastActivityAt: iso(c.lastActivityAt),
                    trialEndsAt: iso(c.trialEndsAt),
                    currentPeriodEnd: iso(c.currentPeriodEnd),
                })),
                providers: providers.map((p) => ({
                    id: p.id,
                    name: p.name,
                    providerType: p.providerType,
                    baseUrl: p.baseUrl,
                    defaultModel: p.defaultModel,
                    priority: p.priority,
                    enabled: p.enabled,
                    lastStatus: p.lastStatus,
                    hasKey: true,
                })),
                models: models.map((m) => ({ ...m, updatedAt: m.updatedAt.toISOString() })),
                plans: plans.map((p) => ({ ...p, createdAt: p.createdAt.toISOString() })),
                recentPayments: recentPayments.map((p) => ({
                    ...p,
                    confirmedAt: iso(p.confirmedAt),
                    createdAt: p.createdAt.toISOString(),
                })),
                logs: logs.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() })),
                failedMessages: failedRows.map((f) => ({
                    id: f.id,
                    userId: f.userId,
                    remoteJid: f.remoteJid,
                    status: f.status,
                    retryCount: f.attempts,
                    lastError: f.errorMessage ? String(f.errorMessage).slice(0, 240) : null,
                    ownerLabel: userMap.get(f.userId) || 'User',
                    createdAt: f.createdAt.toISOString(),
                })),
                deviceSummary,
                paymentSummary,
                recentMessages: recentMsgs.map((m) => ({
                    ...m,
                    ownerLabel: userMap.get(m.userId) || 'User',
                    createdAt: m.createdAt.toISOString(),
                })),
                lipwa: {
                    configured: Boolean(lipwaCreds),
                    email: lipwaCreds?.email ?? '',
                    channelId: lipwaCreds?.channelId ?? '',
                },
                workerUrl,
                workerHeartbeat,
                aiUsageSummary: {
                    totalTokens,
                    totalRequests: usageRows.length,
                    totalMessages: msgCountRes[0]?.count ?? 0,
                },
            };
        }
        const db = readLocalDb();
        const customers = [...db.users]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .map((u) => {
            const bot = db.botConnections.find((b) => b.userId === u.id);
            const sub = db.subscriptions.find((s) => s.userId === u.id);
            return {
                id: u.id,
                email: u.email,
                fullName: u.fullName,
                phone: u.phone,
                role: u.role,
                status: u.status,
                createdAt: u.createdAt,
                botStatus: bot?.status ?? null,
                botPhone: bot?.phoneNumber ?? null,
                botMethod: bot?.connectionMethod ?? null,
                botLastError: bot?.lastError ? String(bot.lastError).slice(0, 180) : null,
                lastActivityAt: bot?.lastActivityAt ?? null,
                subStatus: sub?.status ?? null,
                subPlanId: sub?.planId ?? null,
                trialEndsAt: sub?.trialEndsAt ?? null,
                currentPeriodEnd: sub?.currentPeriodEnd ?? null,
            };
        });
        const userMap = new Map(customers.map((c) => [c.id, c.phone ? `+${c.phone}` : c.fullName]));
        const deviceSummary = {
            total: customers.length,
            connected: customers.filter((c) => c.botStatus === 'connected').length,
            disconnected: customers.filter((c) => !c.botStatus || c.botStatus === 'disconnected').length,
            initializing: customers.filter((c) => c.botStatus === 'initializing' ||
                c.botStatus === 'connecting' ||
                c.botStatus === 'waiting_qr' ||
                c.botStatus === 'waiting_pairing_code' ||
                c.botStatus === 'reconnecting').length,
            error: customers.filter((c) => c.botStatus === 'error').length,
        };
        return {
            customers,
            providers: db.aiProviders.map((p) => ({
                id: p.id,
                name: p.name,
                providerType: p.providerType,
                baseUrl: p.baseUrl,
                defaultModel: p.defaultModel,
                priority: p.priority,
                enabled: p.enabled,
                lastStatus: p.lastStatus,
                hasKey: true,
            })),
            models: [...db.aiModels].sort((a, b) => a.id.localeCompare(b.id)),
            plans: [...db.subscriptionPlans].sort((a, b) => a.priceKes - b.priceKes),
            recentPayments: [...db.payments].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 40),
            logs: [...db.auditLogs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50),
            failedMessages: [...db.botFailedMessages]
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .slice(0, 25)
                .map((f) => ({
                id: f.id,
                userId: f.userId,
                remoteJid: f.remoteJid,
                status: f.status,
                retryCount: f.attempts,
                lastError: f.errorMessage ? String(f.errorMessage).slice(0, 240) : null,
                ownerLabel: userMap.get(f.userId) || 'User',
                createdAt: f.createdAt,
            })),
            deviceSummary,
            paymentSummary: {
                totalConfirmedKes: db.payments
                    .filter((p) => p.status === 'CONFIRMED')
                    .reduce((sum, p) => sum + p.amountKes, 0),
                confirmedCount: db.payments.filter((p) => p.status === 'CONFIRMED').length,
                pendingCount: db.payments.filter((p) => p.status === 'PENDING').length,
                timeoutCount: db.payments.filter((p) => p.status === 'TIMEOUT').length,
            },
            recentMessages: [...db.botMessages]
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .slice(0, 40)
                .map((m) => ({
                id: m.id,
                userId: m.userId,
                remoteJid: m.remoteJid,
                direction: m.direction,
                content: m.content,
                ownerLabel: userMap.get(m.userId) || 'User',
                createdAt: m.createdAt,
            })),
            lipwa: {
                configured: Boolean(lipwaCreds),
                email: lipwaCreds?.email ?? '',
                channelId: lipwaCreds?.channelId ?? '',
            },
            workerUrl,
            workerHeartbeat,
            aiUsageSummary: {
                totalTokens: db.aiUsage.reduce((sum, u) => sum + u.totalTokens, 0),
                totalRequests: db.aiUsage.length,
                totalMessages: db.botMessages.length,
            },
        };
    },
    async runAdminAction(act) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            if (act.type === 'toggle_model') {
                await db.update(schema.aiModels).set({ enabled: act.enabled }).where(eq(schema.aiModels.id, act.modelId));
            }
            else if (act.type === 'set_default_model') {
                await db.update(schema.aiModels).set({ isDefault: false });
                await db
                    .update(schema.aiModels)
                    .set({ isDefault: true, enabled: true })
                    .where(eq(schema.aiModels.id, act.modelId));
            }
            else if (act.type === 'set_user_status') {
                await db
                    .update(schema.users)
                    .set({ status: act.status, updatedAt: new Date() })
                    .where(eq(schema.users.id, act.userId));
            }
            else if (act.type === 'extend_subscription') {
                const now = new Date();
                const end = new Date(now.getTime() + act.days * 86400 * 1000);
                await db
                    .update(schema.subscriptions)
                    .set({ status: 'active', currentPeriodStart: now, currentPeriodEnd: end, updatedAt: now })
                    .where(eq(schema.subscriptions.userId, act.userId));
            }
            else if (act.type === 'assign_plan') {
                const plan = await this.getPlanById(act.planId);
                if (!plan)
                    throw new Error('Plan not found');
                const now = new Date();
                const end = new Date(now.getTime() + plan.durationDays * 86400 * 1000);
                await db
                    .update(schema.subscriptions)
                    .set({
                    planId: plan.id,
                    status: 'active',
                    currentPeriodStart: now,
                    currentPeriodEnd: end,
                    updatedAt: now,
                })
                    .where(eq(schema.subscriptions.userId, act.userId));
            }
            else if (act.type === 'revoke_subscription') {
                await db
                    .update(schema.subscriptions)
                    .set({ status: 'expired', currentPeriodEnd: new Date(), updatedAt: new Date() })
                    .where(eq(schema.subscriptions.userId, act.userId));
            }
            else if (act.type === 'toggle_plan') {
                await db
                    .update(schema.subscriptionPlans)
                    .set({ active: act.active })
                    .where(eq(schema.subscriptionPlans.id, act.planId));
            }
            return;
        }
        const db = readLocalDb();
        if (act.type === 'toggle_model') {
            const m = db.aiModels.find((x) => x.id === act.modelId);
            if (m)
                m.enabled = act.enabled;
        }
        else if (act.type === 'set_default_model') {
            for (const m of db.aiModels)
                m.isDefault = m.id === act.modelId;
            const t = db.aiModels.find((x) => x.id === act.modelId);
            if (t)
                t.enabled = true;
        }
        else if (act.type === 'set_user_status') {
            const u = db.users.find((x) => x.id === act.userId);
            if (u) {
                u.status = act.status;
                u.updatedAt = new Date().toISOString();
            }
        }
        else if (act.type === 'extend_subscription') {
            const s = db.subscriptions.find((x) => x.userId === act.userId);
            if (s) {
                const now = new Date();
                s.status = 'active';
                s.currentPeriodStart = now.toISOString();
                s.currentPeriodEnd = new Date(now.getTime() + act.days * 86400 * 1000).toISOString();
                s.updatedAt = now.toISOString();
            }
        }
        else if (act.type === 'assign_plan') {
            const plan = db.subscriptionPlans.find((p) => p.id === act.planId);
            if (!plan)
                throw new Error('Plan not found');
            const s = db.subscriptions.find((x) => x.userId === act.userId);
            if (s) {
                const now = new Date();
                s.planId = plan.id;
                s.status = 'active';
                s.currentPeriodStart = now.toISOString();
                s.currentPeriodEnd = new Date(now.getTime() + plan.durationDays * 86400 * 1000).toISOString();
                s.updatedAt = now.toISOString();
            }
        }
        else if (act.type === 'revoke_subscription') {
            const s = db.subscriptions.find((x) => x.userId === act.userId);
            if (s) {
                s.status = 'expired';
                s.currentPeriodEnd = new Date().toISOString();
                s.updatedAt = new Date().toISOString();
            }
        }
        else if (act.type === 'toggle_plan') {
            const pl = db.subscriptionPlans.find((x) => x.id === act.planId);
            if (pl)
                pl.active = act.active;
        }
        writeLocalDb(db);
    },
    async promoteUserToAdmin(userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [u] = await getNeon()
                .update(schema.users)
                .set({ role: 'admin', status: 'active', updatedAt: new Date() })
                .where(eq(schema.users.id, userId))
                .returning();
            return u ? { ...u, createdAt: u.createdAt.toISOString(), updatedAt: u.updatedAt.toISOString() } : null;
        }
        const db = readLocalDb();
        const u = db.users.find((x) => x.id === userId);
        if (!u)
            return null;
        u.role = 'admin';
        u.status = 'active';
        u.updatedAt = new Date().toISOString();
        writeLocalDb(db);
        return u;
    },
    async deleteUser(userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon().delete(schema.users).where(eq(schema.users.id, userId));
            return;
        }
        const db = readLocalDb();
        db.users = db.users.filter((u) => u.id !== userId);
        db.sessions = db.sessions.filter((s) => s.userId !== userId);
        db.botConnections = db.botConnections.filter((b) => b.userId !== userId);
        db.botPersonalities = db.botPersonalities.filter((p) => p.userId !== userId);
        db.botMessages = db.botMessages.filter((m) => m.userId !== userId);
        db.botKnowledgeDocs = db.botKnowledgeDocs.filter((d) => d.userId !== userId);
        db.botKnowledgeChunks = db.botKnowledgeChunks.filter((c) => c.userId !== userId);
        db.botTrainingEvents = db.botTrainingEvents.filter((e) => e.userId !== userId);
        db.botPersonalityVersions = db.botPersonalityVersions.filter((v) => v.userId !== userId);
        db.botFailedMessages = db.botFailedMessages.filter((f) => f.userId !== userId);
        db.subscriptions = db.subscriptions.filter((s) => s.userId !== userId);
        writeLocalDb(db);
    },
    async getWorkerUrl() {
        const envWorker = cleanEnv('WHATSAPP_WORKER_URL').replace(/\/$/, '');
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select()
                .from(schema.systemSettings)
                .where(eq(schema.systemSettings.key, 'worker_config'))
                .limit(1);
            const val = row?.value;
            if (val && val.autoRegistered === false) {
                return val.url ? String(val.url).trim().replace(/\/$/, '') : '';
            }
            if (val?.url) {
                return String(val.url).trim().replace(/\/$/, '');
            }
            return envWorker;
        }
        const cfg = readLocalDb().systemSettings.worker_config;
        if (cfg && cfg.autoRegistered === false) {
            return cfg.url ? String(cfg.url).trim().replace(/\/$/, '') : '';
        }
        if (cfg?.url) {
            return String(cfg.url).trim().replace(/\/$/, '');
        }
        return envWorker;
    },
    async saveWorkerUrl(url) {
        const clean = url.trim().replace(/\/$/, '');
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .insert(schema.systemSettings)
                .values({ key: 'worker_config', value: { url: clean, autoRegistered: false }, updatedAt: new Date() })
                .onConflictDoUpdate({
                target: schema.systemSettings.key,
                set: { value: { url: clean, autoRegistered: false }, updatedAt: new Date() },
            });
            return;
        }
        const db = readLocalDb();
        db.systemSettings.worker_config = { url: clean, autoRegistered: false };
        writeLocalDb(db);
    },
    async getPublicAppUrl(preferredOrigin) {
        const normalizePublic = (raw) => {
            const trimmed = String(raw ?? '').trim();
            if (!trimmed)
                return null;
            const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
            try {
                const u = new URL(candidate);
                if (u.protocol !== 'http:' && u.protocol !== 'https:')
                    return null;
                const host = u.hostname.toLowerCase();
                if (!host || host === 'localhost' || host.startsWith('127.') || host === '0.0.0.0' || host === '[::1]') {
                    return null;
                }
                if (!host.includes('.'))
                    return null;
                return u.origin.replace(/\/$/, '');
            }
            catch {
                return null;
            }
        };
        const directPreferred = normalizePublic(preferredOrigin);
        if (directPreferred)
            return directPreferred;
        const envUrl = normalizePublic(cleanEnv('APP_URL')) ||
            normalizePublic(cleanEnv('VERCEL_PROJECT_PRODUCTION_URL')) ||
            normalizePublic(cleanEnv('VERCEL_URL')) ||
            normalizePublic(cleanEnv('RENDER_EXTERNAL_URL')) ||
            normalizePublic(cleanEnv('RAILWAY_PUBLIC_DOMAIN'));
        if (envUrl)
            return envUrl;
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select()
                .from(schema.systemSettings)
                .where(eq(schema.systemSettings.key, 'public_app_url'))
                .limit(1);
            const saved = normalizePublic(row?.value?.url ? String(row.value.url) : null);
            if (saved)
                return saved;
        }
        else {
            const cfg = readLocalDb().systemSettings.public_app_url;
            const saved = normalizePublic(cfg?.url ? String(cfg.url) : null);
            if (saved)
                return saved;
        }
        return 'https://ultimatebot.vercel.app';
    },
    async savePublicAppUrl(rawUrl) {
        const trimmed = String(rawUrl ?? '').trim();
        if (!trimmed)
            return;
        const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
        let origin = '';
        try {
            const u = new URL(candidate);
            if (u.protocol !== 'http:' && u.protocol !== 'https:')
                return;
            const host = u.hostname.toLowerCase();
            if (!host || host === 'localhost' || host.startsWith('127.') || host === '0.0.0.0' || host === '[::1]') {
                return;
            }
            if (!host.includes('.'))
                return;
            origin = u.origin.replace(/\/$/, '');
        }
        catch {
            return;
        }
        const nowIso = new Date().toISOString();
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .insert(schema.systemSettings)
                .values({ key: 'public_app_url', value: { url: origin, updatedAt: nowIso }, updatedAt: new Date() })
                .onConflictDoUpdate({
                target: schema.systemSettings.key,
                set: { value: { url: origin, updatedAt: nowIso }, updatedAt: new Date() },
            });
            return;
        }
        const db = readLocalDb();
        db.systemSettings.public_app_url = { url: origin, updatedAt: nowIso };
        writeLocalDb(db);
    },
    async getWorkerHeartbeat() {
        const now = Date.now();
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select()
                .from(schema.systemSettings)
                .where(eq(schema.systemSettings.key, 'worker_heartbeat'))
                .limit(1);
            const val = row?.value;
            const seenMs = val?.lastSeenAt ? Date.parse(val.lastSeenAt) : 0;
            const alive = Boolean(seenMs && now - seenMs < 90_000);
            return {
                alive,
                activeSessions: alive ? Number(val?.activeSessions ?? 0) : 0,
                lastSeenAt: val?.lastSeenAt ?? null,
            };
        }
        const val = readLocalDb().systemSettings.worker_heartbeat;
        const seenMs = val?.lastSeenAt ? Date.parse(val.lastSeenAt) : 0;
        const alive = Boolean(seenMs && now - seenMs < 90_000);
        return {
            alive,
            activeSessions: alive ? Number(val?.activeSessions ?? 0) : 0,
            lastSeenAt: val?.lastSeenAt ?? null,
        };
    },
    async enqueueWorkerJob(type, payload) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .insert(schema.workerJobs)
                .values({ type, payload, status: 'pending', runAfter: new Date() })
                .returning({ id: schema.workerJobs.id });
            return row.id;
        }
        const db = readLocalDb();
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        db.workerJobs.push({
            id,
            type,
            payload,
            status: 'pending',
            attempts: 0,
            maxAttempts: 5,
            runAfter: now,
            lockedAt: null,
            lastError: null,
            createdAt: now,
        });
        writeLocalDb(db);
        return id;
    },
    async getWorkerJobStatus(jobId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select({ status: schema.workerJobs.status, lastError: schema.workerJobs.lastError })
                .from(schema.workerJobs)
                .where(eq(schema.workerJobs.id, jobId))
                .limit(1);
            return row ?? null;
        }
        const job = readLocalDb().workerJobs.find((j) => j.id === jobId);
        return job ? { status: job.status, lastError: job.lastError } : null;
    },
    async updatePlan(planId, patch) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon().update(schema.subscriptionPlans).set(patch).where(eq(schema.subscriptionPlans.id, planId));
            return;
        }
        const db = readLocalDb();
        const pl = db.subscriptionPlans.find((p) => p.id === planId);
        if (pl) {
            Object.assign(pl, patch);
            writeLocalDb(db);
        }
    },
    async deletePlan(planId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon().delete(schema.subscriptionPlans).where(eq(schema.subscriptionPlans.id, planId));
            return;
        }
        const db = readLocalDb();
        db.subscriptionPlans = db.subscriptionPlans.filter((p) => p.id !== planId);
        writeLocalDb(db);
    },
    async confirmPaymentManually(paymentId, receiptNumber) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [pay] = await getNeon()
                .select()
                .from(schema.payments)
                .where(eq(schema.payments.id, paymentId))
                .limit(1);
            if (!pay || pay.status === 'CONFIRMED')
                return false;
            const plan = await this.getPlanById(pay.planId);
            return this.confirmPaymentAndActivateSub({
                paymentId: pay.id,
                userId: pay.userId,
                planId: pay.planId,
                durationDays: plan?.durationDays ?? 30,
                receiptNumber,
                rawResponse: { source: 'admin_manual_confirm', receiptNumber },
            });
        }
        const db = readLocalDb();
        const pay = db.payments.find((p) => p.id === paymentId);
        if (!pay || pay.status === 'CONFIRMED')
            return false;
        const plan = await this.getPlanById(pay.planId);
        return this.confirmPaymentAndActivateSub({
            paymentId: pay.id,
            userId: pay.userId,
            planId: pay.planId,
            durationDays: plan?.durationDays ?? 30,
            receiptNumber,
            rawResponse: { source: 'admin_manual_confirm', receiptNumber },
        });
    },
    // === Baileys Persistent Auth & Messaging Storage ===
    async getWaCreds(sessionId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select({ encryptedCreds: schema.botConnections.encryptedCreds })
                .from(schema.botConnections)
                .where(eq(schema.botConnections.sessionId, sessionId))
                .limit(1);
            return row?.encryptedCreds ?? null;
        }
        return readLocalDb().botConnections.find((c) => c.sessionId === sessionId)?.encryptedCreds ?? null;
    },
    async saveWaCreds(sessionId, encryptedCreds) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .update(schema.botConnections)
                .set({ encryptedCreds, updatedAt: new Date() })
                .where(eq(schema.botConnections.sessionId, sessionId));
            return;
        }
        const db = readLocalDb();
        const conn = db.botConnections.find((c) => c.sessionId === sessionId);
        if (conn) {
            conn.encryptedCreds = encryptedCreds;
            conn.updatedAt = new Date().toISOString();
            writeLocalDb(db);
        }
    },
    async clearWaAuthState(sessionId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            await db.delete(schema.whatsappAuthKeys).where(eq(schema.whatsappAuthKeys.sessionId, sessionId));
            await db
                .update(schema.botConnections)
                .set({
                encryptedCreds: null,
                pairingCode: null,
                pairingCodeExpiresAt: null,
                qrCode: null,
                qrExpiresAt: null,
                status: 'disconnected',
                updatedAt: new Date(),
            })
                .where(eq(schema.botConnections.sessionId, sessionId));
            return;
        }
        const db = readLocalDb();
        const prefix = `${sessionId}::`;
        for (const k of Object.keys(db.whatsappAuthKeys)) {
            if (k.startsWith(prefix))
                delete db.whatsappAuthKeys[k];
        }
        const conn = db.botConnections.find((c) => c.sessionId === sessionId);
        if (conn) {
            conn.encryptedCreds = null;
            conn.pairingCode = null;
            conn.pairingCodeExpiresAt = null;
            conn.qrCode = null;
            conn.qrExpiresAt = null;
            conn.status = 'disconnected';
            conn.updatedAt = new Date().toISOString();
        }
        writeLocalDb(db);
    },
    async getWaAuthKeys(sessionId, keyType, ids) {
        if (ids.length === 0)
            return {};
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select({ keyId: schema.whatsappAuthKeys.keyId, encryptedValue: schema.whatsappAuthKeys.encryptedValue })
                .from(schema.whatsappAuthKeys)
                .where(and(eq(schema.whatsappAuthKeys.sessionId, sessionId), eq(schema.whatsappAuthKeys.keyType, keyType), dSql `${schema.whatsappAuthKeys.keyId} = ANY(${ids})`));
            const out = {};
            for (const r of rows)
                out[r.keyId] = r.encryptedValue;
            return out;
        }
        const db = readLocalDb();
        const out = {};
        for (const id of ids) {
            const val = db.whatsappAuthKeys[`${sessionId}::${keyType}::${id}`];
            if (val)
                out[id] = val;
        }
        return out;
    },
    async setWaAuthKeys(sessionId, entries) {
        if (entries.length === 0)
            return;
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            for (const e of entries) {
                if (e.encryptedValue) {
                    await db
                        .insert(schema.whatsappAuthKeys)
                        .values({
                        sessionId,
                        keyType: e.keyType,
                        keyId: e.keyId,
                        encryptedValue: e.encryptedValue,
                        updatedAt: new Date(),
                    })
                        .onConflictDoUpdate({
                        target: [schema.whatsappAuthKeys.sessionId, schema.whatsappAuthKeys.keyType, schema.whatsappAuthKeys.keyId],
                        set: { encryptedValue: e.encryptedValue, updatedAt: new Date() },
                    });
                }
                else {
                    await db
                        .delete(schema.whatsappAuthKeys)
                        .where(and(eq(schema.whatsappAuthKeys.sessionId, sessionId), eq(schema.whatsappAuthKeys.keyType, e.keyType), eq(schema.whatsappAuthKeys.keyId, e.keyId)));
                }
            }
            return;
        }
        const db = readLocalDb();
        for (const e of entries) {
            const key = `${sessionId}::${e.keyType}::${e.keyId}`;
            if (e.encryptedValue)
                db.whatsappAuthKeys[key] = e.encryptedValue;
            else
                delete db.whatsappAuthKeys[key];
        }
        writeLocalDb(db);
    },
    async listActiveBotSessions() {
        const isRecoverableError = (err) => {
            const msg = (err || '').toLowerCase();
            return (!msg.includes('logged out') &&
                !msg.includes('invalid') &&
                !msg.includes('replaced') &&
                !msg.includes('rejected') &&
                !msg.includes('suspended'));
        };
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select({
                userId: schema.botConnections.userId,
                sessionId: schema.botConnections.sessionId,
                connectionMethod: schema.botConnections.connectionMethod,
                phoneNumber: schema.botConnections.phoneNumber,
                encryptedCreds: schema.botConnections.encryptedCreds,
                status: schema.botConnections.status,
                lastError: schema.botConnections.lastError,
            })
                .from(schema.botConnections)
                .innerJoin(schema.users, eq(schema.botConnections.userId, schema.users.id))
                .where(eq(schema.users.status, 'active'));
            return rows
                .filter((r) => Boolean(r.encryptedCreds) &&
                (r.status === 'connected' ||
                    r.status === 'reconnecting' ||
                    (r.status === 'error' && isRecoverableError(r.lastError))))
                .map(({ userId, sessionId, connectionMethod, phoneNumber }) => ({
                userId,
                sessionId,
                connectionMethod,
                phoneNumber,
            }));
        }
        const db = readLocalDb();
        const activeUserIds = new Set(db.users.filter((u) => u.status === 'active').map((u) => u.id));
        return db.botConnections
            .filter((c) => activeUserIds.has(c.userId) &&
            Boolean(c.encryptedCreds) &&
            (c.status === 'connected' ||
                c.status === 'reconnecting' ||
                (c.status === 'error' && isRecoverableError(c.lastError))))
            .map((c) => ({
            userId: c.userId,
            sessionId: c.sessionId,
            connectionMethod: c.connectionMethod,
            phoneNumber: c.phoneNumber,
        }));
    },
    async markBotConnected(sessionId, linkedPhone, accountInfo) {
        const now = new Date();
        const metaPatch = accountInfo && (accountInfo.accountName || accountInfo.accountJid)
            ? {
                accountName: accountInfo.accountName ?? null,
                accountJid: accountInfo.accountJid ?? null,
            }
            : undefined;
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const [existing] = await db
                .select({ firstConnectedAt: schema.botConnections.firstConnectedAt, metadata: schema.botConnections.metadata })
                .from(schema.botConnections)
                .where(eq(schema.botConnections.sessionId, sessionId))
                .limit(1);
            await db
                .update(schema.botConnections)
                .set({
                status: 'connected',
                phoneNumber: linkedPhone ? linkedPhone : undefined,
                pairingCode: null,
                pairingCodeExpiresAt: null,
                qrCode: null,
                qrExpiresAt: null,
                lastError: null,
                firstConnectedAt: existing?.firstConnectedAt ?? now,
                lastConnectedAt: now,
                lastActivityAt: now,
                metadata: metaPatch ? { ...(existing?.metadata ?? {}), ...metaPatch } : undefined,
                updatedAt: now,
            })
                .where(eq(schema.botConnections.sessionId, sessionId));
            return;
        }
        const db = readLocalDb();
        const conn = db.botConnections.find((c) => c.sessionId === sessionId);
        if (conn) {
            conn.status = 'connected';
            if (linkedPhone)
                conn.phoneNumber = linkedPhone;
            conn.pairingCode = null;
            conn.pairingCodeExpiresAt = null;
            conn.qrCode = null;
            conn.qrExpiresAt = null;
            conn.lastError = null;
            if (!conn.firstConnectedAt)
                conn.firstConnectedAt = now.toISOString();
            conn.lastConnectedAt = now.toISOString();
            conn.lastActivityAt = now.toISOString();
            if (metaPatch)
                conn.metadata = { ...(conn.metadata ?? {}), ...metaPatch };
            conn.updatedAt = now.toISOString();
            writeLocalDb(db);
        }
    },
    async activateTrialIfPending(userId) {
        const now = new Date();
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const [sub] = await db
                .select()
                .from(schema.subscriptions)
                .where(eq(schema.subscriptions.userId, userId))
                .limit(1);
            if (sub && sub.status === 'pending_trial') {
                const [freePlan] = await db
                    .select()
                    .from(schema.subscriptionPlans)
                    .where(and(eq(schema.subscriptionPlans.priceKes, 0), eq(schema.subscriptionPlans.active, true)))
                    .limit(1);
                const ends = new Date(now.getTime() + (freePlan?.durationDays || 365) * 24 * 3600 * 1000);
                await db
                    .update(schema.subscriptions)
                    .set({
                    planId: freePlan?.id ?? null,
                    status: 'active',
                    currentPeriodStart: now,
                    currentPeriodEnd: ends,
                    updatedAt: now,
                })
                    .where(eq(schema.subscriptions.userId, userId));
            }
            return;
        }
        const db = readLocalDb();
        const sub = db.subscriptions.find((s) => s.userId === userId);
        if (sub && sub.status === 'pending_trial') {
            const freePlan = db.subscriptionPlans.find((p) => p.priceKes === 0 && p.active) ?? null;
            const ends = new Date(now.getTime() + (freePlan?.durationDays || 365) * 24 * 3600 * 1000);
            sub.planId = freePlan?.id ?? null;
            sub.status = 'active';
            sub.currentPeriodStart = now.toISOString();
            sub.currentPeriodEnd = ends.toISOString();
            sub.updatedAt = now.toISOString();
            writeLocalDb(db);
        }
    },
    async touchBotActivity(sessionId) {
        const now = new Date();
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .update(schema.botConnections)
                .set({ lastActivityAt: now, updatedAt: now })
                .where(eq(schema.botConnections.sessionId, sessionId));
            return;
        }
        const db = readLocalDb();
        const conn = db.botConnections.find((c) => c.sessionId === sessionId);
        if (conn) {
            conn.lastActivityAt = now.toISOString();
            conn.updatedAt = now.toISOString();
            writeLocalDb(db);
        }
    },
    async saveBotMessageIfNew(input) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const res = await getNeon()
                .insert(schema.botMessages)
                .values(input)
                .onConflictDoNothing()
                .returning({ id: schema.botMessages.id });
            return res.length > 0;
        }
        const db = readLocalDb();
        if (db.botMessages.some((m) => m.sessionId === input.sessionId && m.waMessageId === input.waMessageId && m.direction === input.direction)) {
            return false;
        }
        db.botMessages.push({
            id: crypto.randomUUID(),
            ...input,
            createdAt: new Date().toISOString(),
        });
        writeLocalDb(db);
        return true;
    },
    async getBotConversationHistory(userId, remoteJid, limit, excludeWaMessageId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select({
                direction: schema.botMessages.direction,
                content: schema.botMessages.content,
                waMessageId: schema.botMessages.waMessageId,
            })
                .from(schema.botMessages)
                .where(and(eq(schema.botMessages.userId, userId), eq(schema.botMessages.remoteJid, remoteJid)))
                .orderBy(desc(schema.botMessages.createdAt))
                .limit(limit + 2);
            return rows
                .filter((r) => !excludeWaMessageId || r.waMessageId !== excludeWaMessageId)
                .slice(0, limit)
                .reverse()
                .map((r) => ({
                role: r.direction === 'inbound' ? 'user' : 'assistant',
                content: r.content,
            }));
        }
        const db = readLocalDb();
        return db.botMessages
            .filter((m) => m.userId === userId &&
            m.remoteJid === remoteJid &&
            (!excludeWaMessageId || m.waMessageId !== excludeWaMessageId))
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            .slice(-limit)
            .map((r) => ({
            role: r.direction === 'inbound' ? 'user' : 'assistant',
            content: r.content,
        }));
    },
    async listKnowledgeDocs(userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select({
                id: schema.botKnowledgeDocs.id,
                userId: schema.botKnowledgeDocs.userId,
                title: schema.botKnowledgeDocs.title,
                fileName: schema.botKnowledgeDocs.fileName,
                docType: schema.botKnowledgeDocs.docType,
                sourceType: schema.botKnowledgeDocs.sourceType,
                collection: schema.botKnowledgeDocs.collection,
                status: schema.botKnowledgeDocs.status,
                fileSizeBytes: schema.botKnowledgeDocs.fileSizeBytes,
                pageCount: schema.botKnowledgeDocs.pageCount,
                chunkCount: schema.botKnowledgeDocs.chunkCount,
                charCount: schema.botKnowledgeDocs.charCount,
                contentText: schema.botKnowledgeDocs.contentText,
                errorMessage: schema.botKnowledgeDocs.errorMessage,
                metadata: schema.botKnowledgeDocs.metadata,
                createdAt: schema.botKnowledgeDocs.createdAt,
                updatedAt: schema.botKnowledgeDocs.updatedAt,
            })
                .from(schema.botKnowledgeDocs)
                .where(eq(schema.botKnowledgeDocs.userId, userId))
                .orderBy(desc(schema.botKnowledgeDocs.createdAt));
            return rows.map((r) => ({
                ...r,
                createdAt: r.createdAt.toISOString(),
                updatedAt: r.updatedAt.toISOString(),
            }));
        }
        return readLocalDb()
            .botKnowledgeDocs.filter((d) => d.userId === userId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getKnowledgeDocById(docId, userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select()
                .from(schema.botKnowledgeDocs)
                .where(and(eq(schema.botKnowledgeDocs.id, docId), eq(schema.botKnowledgeDocs.userId, userId)))
                .limit(1);
            return row
                ? { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() }
                : null;
        }
        return (readLocalDb().botKnowledgeDocs.find((d) => d.id === docId && d.userId === userId) ?? null);
    },
    async createKnowledgeDocEntry(input) {
        const now = new Date();
        const values = {
            userId: input.userId,
            title: input.title,
            fileName: input.fileName,
            docType: input.docType,
            sourceType: input.sourceType || 'file',
            collection: input.collection || 'General',
            status: input.status || 'uploading',
            fileSizeBytes: input.fileSizeBytes ?? 0,
            pageCount: input.pageCount ?? 1,
            chunkCount: input.chunkCount ?? 0,
            charCount: input.charCount ?? 0,
            contentText: input.contentText ?? '',
            fileBlobBase64: input.fileBlobBase64 ?? null,
            errorMessage: input.errorMessage ?? null,
            metadata: input.metadata ?? {},
            updatedAt: now,
        };
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [created] = await getNeon().insert(schema.botKnowledgeDocs).values(values).returning();
            return {
                ...created,
                createdAt: created.createdAt.toISOString(),
                updatedAt: created.updatedAt.toISOString(),
            };
        }
        const db = readLocalDb();
        const doc = {
            id: crypto.randomUUID(),
            ...values,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
        };
        db.botKnowledgeDocs.push(doc);
        writeLocalDb(db);
        return doc;
    },
    async updateKnowledgeDocState(docId, userId, patch) {
        const now = new Date();
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [updated] = await getNeon()
                .update(schema.botKnowledgeDocs)
                .set({ ...patch, updatedAt: now })
                .where(and(eq(schema.botKnowledgeDocs.id, docId), eq(schema.botKnowledgeDocs.userId, userId)))
                .returning();
            return updated
                ? { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() }
                : null;
        }
        const db = readLocalDb();
        const doc = db.botKnowledgeDocs.find((d) => d.id === docId && d.userId === userId);
        if (!doc)
            return null;
        Object.assign(doc, patch, { updatedAt: now.toISOString() });
        writeLocalDb(db);
        return doc;
    },
    async replaceKnowledgeDocChunks(docId, userId, collection, chunks) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            await db
                .delete(schema.botKnowledgeChunks)
                .where(and(eq(schema.botKnowledgeChunks.docId, docId), eq(schema.botKnowledgeChunks.userId, userId)));
            if (chunks.length === 0)
                return [];
            const rows = await db
                .insert(schema.botKnowledgeChunks)
                .values(chunks.map((c) => ({
                docId,
                userId,
                chunkIndex: c.chunkIndex,
                pageNumber: c.pageNumber,
                collection,
                content: c.content,
                keywords: c.keywords,
                tokenEstimate: c.tokenEstimate,
            })))
                .returning();
            return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
        }
        const db = readLocalDb();
        db.botKnowledgeChunks = db.botKnowledgeChunks.filter((c) => !(c.docId === docId && c.userId === userId));
        const now = new Date().toISOString();
        const created = chunks.map((c) => ({
            id: crypto.randomUUID(),
            docId,
            userId,
            chunkIndex: c.chunkIndex,
            pageNumber: c.pageNumber,
            collection,
            content: c.content,
            keywords: c.keywords,
            tokenEstimate: c.tokenEstimate,
            createdAt: now,
        }));
        db.botKnowledgeChunks.push(...created);
        writeLocalDb(db);
        return created;
    },
    async listKnowledgeChunks(userId, docId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const whereClause = docId
                ? and(eq(schema.botKnowledgeChunks.userId, userId), eq(schema.botKnowledgeChunks.docId, docId))
                : eq(schema.botKnowledgeChunks.userId, userId);
            const rows = await getNeon()
                .select()
                .from(schema.botKnowledgeChunks)
                .where(whereClause)
                .orderBy(schema.botKnowledgeChunks.chunkIndex);
            return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
        }
        return readLocalDb()
            .botKnowledgeChunks.filter((c) => c.userId === userId && (!docId || c.docId === docId))
            .sort((a, b) => a.chunkIndex - b.chunkIndex);
    },
    async addKnowledgeDoc(input) {
        return this.createKnowledgeDocEntry({
            ...input,
            status: input.status || 'ready',
        });
    },
    async deleteKnowledgeDoc(docId, userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const deleted = await getNeon()
                .delete(schema.botKnowledgeDocs)
                .where(and(eq(schema.botKnowledgeDocs.id, docId), eq(schema.botKnowledgeDocs.userId, userId)))
                .returning({ id: schema.botKnowledgeDocs.id });
            return deleted.length > 0;
        }
        const db = readLocalDb();
        const before = db.botKnowledgeDocs.length;
        db.botKnowledgeDocs = db.botKnowledgeDocs.filter((d) => !(d.id === docId && d.userId === userId));
        db.botKnowledgeChunks = db.botKnowledgeChunks.filter((c) => !(c.docId === docId && c.userId === userId));
        if (db.botKnowledgeDocs.length === before)
            return false;
        writeLocalDb(db);
        return true;
    },
    async listTrainingEvents(userId, mode) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const whereClause = mode
                ? and(eq(schema.botTrainingEvents.userId, userId), eq(schema.botTrainingEvents.mode, mode))
                : eq(schema.botTrainingEvents.userId, userId);
            const rows = await getNeon()
                .select()
                .from(schema.botTrainingEvents)
                .where(whereClause)
                .orderBy(schema.botTrainingEvents.createdAt)
                .limit(120);
            return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
        }
        return readLocalDb()
            .botTrainingEvents.filter((e) => e.userId === userId && (!mode || e.mode === mode))
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            .slice(-120);
    },
    async addTrainingEvent(input) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .insert(schema.botTrainingEvents)
                .values({
                userId: input.userId,
                mode: input.mode,
                role: input.role,
                content: input.content,
                proposedPatch: input.proposedPatch ?? null,
                previousSnapshot: input.previousSnapshot ?? null,
                status: input.status || 'logged',
            })
                .returning();
            return { ...row, createdAt: row.createdAt.toISOString() };
        }
        const db = readLocalDb();
        const rec = {
            id: crypto.randomUUID(),
            userId: input.userId,
            mode: input.mode,
            role: input.role,
            content: input.content,
            proposedPatch: input.proposedPatch ?? null,
            previousSnapshot: input.previousSnapshot ?? null,
            status: input.status || 'logged',
            createdAt: new Date().toISOString(),
        };
        db.botTrainingEvents.push(rec);
        writeLocalDb(db);
        return rec;
    },
    async getTrainingEventById(eventId, userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select()
                .from(schema.botTrainingEvents)
                .where(and(eq(schema.botTrainingEvents.id, eventId), eq(schema.botTrainingEvents.userId, userId)))
                .limit(1);
            return row ? { ...row, createdAt: row.createdAt.toISOString() } : null;
        }
        return readLocalDb().botTrainingEvents.find((e) => e.id === eventId && e.userId === userId) ?? null;
    },
    async updateTrainingEvent(eventId, userId, patch) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .update(schema.botTrainingEvents)
                .set(patch)
                .where(and(eq(schema.botTrainingEvents.id, eventId), eq(schema.botTrainingEvents.userId, userId)))
                .returning();
            return row ? { ...row, createdAt: row.createdAt.toISOString() } : null;
        }
        const db = readLocalDb();
        const rec = db.botTrainingEvents.find((e) => e.id === eventId && e.userId === userId);
        if (!rec)
            return null;
        Object.assign(rec, patch);
        writeLocalDb(db);
        return rec;
    },
    async clearTrainingEvents(userId, mode) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .delete(schema.botTrainingEvents)
                .where(and(eq(schema.botTrainingEvents.userId, userId), eq(schema.botTrainingEvents.mode, mode)));
            return;
        }
        const db = readLocalDb();
        db.botTrainingEvents = db.botTrainingEvents.filter((e) => !(e.userId === userId && e.mode === mode));
        writeLocalDb(db);
    },
    async listPersonalityVersions(userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select()
                .from(schema.botPersonalityVersions)
                .where(eq(schema.botPersonalityVersions.userId, userId))
                .orderBy(desc(schema.botPersonalityVersions.createdAt))
                .limit(12);
            return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
        }
        return readLocalDb()
            .botPersonalityVersions.filter((v) => v.userId === userId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, 12);
    },
    async savePersonalityVersion(input) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon().insert(schema.botPersonalityVersions).values(input).returning();
            return { ...row, createdAt: row.createdAt.toISOString() };
        }
        const db = readLocalDb();
        const rec = {
            id: crypto.randomUUID(),
            ...input,
            createdAt: new Date().toISOString(),
        };
        db.botPersonalityVersions.push(rec);
        writeLocalDb(db);
        return rec;
    },
    async listFailedMessages(userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select()
                .from(schema.botFailedMessages)
                .where(eq(schema.botFailedMessages.userId, userId))
                .orderBy(desc(schema.botFailedMessages.createdAt))
                .limit(30);
            return rows.map((r) => ({
                ...r,
                nextRetryAt: r.nextRetryAt.toISOString(),
                createdAt: r.createdAt.toISOString(),
            }));
        }
        return readLocalDb()
            .botFailedMessages.filter((m) => m.userId === userId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, 30);
    },
    async recordFailedMessage(input) {
        const nextRetryAt = new Date(Date.now() + 20_000);
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .insert(schema.botFailedMessages)
                .values({
                userId: input.userId,
                sessionId: input.sessionId,
                remoteJid: input.remoteJid,
                content: input.content,
                errorMessage: input.errorMessage.slice(0, 500),
                attempts: 1,
                status: 'pending_retry',
                nextRetryAt,
            })
                .returning();
            return {
                ...row,
                nextRetryAt: row.nextRetryAt.toISOString(),
                createdAt: row.createdAt.toISOString(),
            };
        }
        const db = readLocalDb();
        const rec = {
            id: crypto.randomUUID(),
            userId: input.userId,
            sessionId: input.sessionId,
            remoteJid: input.remoteJid,
            content: input.content,
            errorMessage: input.errorMessage.slice(0, 500),
            attempts: 1,
            status: 'pending_retry',
            nextRetryAt: nextRetryAt.toISOString(),
            createdAt: new Date().toISOString(),
        };
        db.botFailedMessages.push(rec);
        writeLocalDb(db);
        return rec;
    },
    async getFailedMessageById(id, userId) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const [row] = await getNeon()
                .select()
                .from(schema.botFailedMessages)
                .where(and(eq(schema.botFailedMessages.id, id), eq(schema.botFailedMessages.userId, userId)))
                .limit(1);
            return row
                ? { ...row, nextRetryAt: row.nextRetryAt.toISOString(), createdAt: row.createdAt.toISOString() }
                : null;
        }
        return readLocalDb().botFailedMessages.find((m) => m.id === id && m.userId === userId) ?? null;
    },
    async getDueFailedMessages(sessionId) {
        const now = new Date();
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select()
                .from(schema.botFailedMessages)
                .where(and(eq(schema.botFailedMessages.sessionId, sessionId), eq(schema.botFailedMessages.status, 'pending_retry'), dSql `${schema.botFailedMessages.attempts} < 4`, dSql `${schema.botFailedMessages.nextRetryAt} <= ${now}`))
                .limit(5);
            return rows.map((r) => ({
                ...r,
                nextRetryAt: r.nextRetryAt.toISOString(),
                createdAt: r.createdAt.toISOString(),
            }));
        }
        const nowMs = now.getTime();
        return readLocalDb()
            .botFailedMessages.filter((m) => m.sessionId === sessionId &&
            m.status === 'pending_retry' &&
            m.attempts < 4 &&
            Date.parse(m.nextRetryAt) <= nowMs)
            .slice(0, 5);
    },
    async updateFailedMessageStatus(id, patch) {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            await getNeon()
                .update(schema.botFailedMessages)
                .set(patch)
                .where(eq(schema.botFailedMessages.id, id));
            return;
        }
        const db = readLocalDb();
        const rec = db.botFailedMessages.find((m) => m.id === id);
        if (!rec)
            return;
        rec.status = patch.status;
        if (patch.attempts !== undefined)
            rec.attempts = patch.attempts;
        if (patch.errorMessage !== undefined)
            rec.errorMessage = patch.errorMessage;
        if (patch.nextRetryAt)
            rec.nextRetryAt = patch.nextRetryAt.toISOString();
        writeLocalDb(db);
    },
    async syncEnvAiProviders() {
        const envSeeds = getEnvAiProviders();
        if (envSeeds.length === 0)
            return 0;
        let syncedCount = 0;
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const db = getNeon();
            const existing = await db.select().from(schema.aiProviders);
            for (const seed of envSeeds) {
                const match = existing.find((p) => p.name === seed.name);
                const encKey = encryptSecret(seed.apiKey);
                if (match) {
                    await db
                        .update(schema.aiProviders)
                        .set({
                        encryptedApiKey: encKey,
                        baseUrl: seed.baseUrl,
                        defaultModel: seed.defaultModel,
                        updatedAt: new Date(),
                    })
                        .where(eq(schema.aiProviders.id, match.id));
                    syncedCount += 1;
                }
                else {
                    const models = await fetchProviderModels({
                        baseUrl: seed.baseUrl,
                        apiKey: seed.apiKey,
                        fallbackModel: seed.defaultModel,
                    });
                    await this.addAiProvider({
                        name: seed.name,
                        providerType: seed.providerType,
                        baseUrl: seed.baseUrl,
                        apiKey: seed.apiKey,
                        defaultModel: seed.defaultModel,
                        priority: seed.priority,
                        models,
                    });
                    syncedCount += 1;
                }
            }
            return syncedCount;
        }
        const existingLocal = await this.listAiProviders();
        for (const seed of envSeeds) {
            const match = existingLocal.find((p) => p.name === seed.name);
            if (match) {
                const db = readLocalDb();
                const target = db.aiProviders.find((p) => p.id === match.id);
                if (target) {
                    target.encryptedApiKey = encryptSecret(seed.apiKey);
                    target.baseUrl = seed.baseUrl;
                    target.defaultModel = seed.defaultModel;
                    target.updatedAt = new Date().toISOString();
                    writeLocalDb(db);
                }
                syncedCount += 1;
            }
            else {
                const models = await fetchProviderModels({
                    baseUrl: seed.baseUrl,
                    apiKey: seed.apiKey,
                    fallbackModel: seed.defaultModel,
                });
                await this.addAiProvider({
                    name: seed.name,
                    providerType: seed.providerType,
                    baseUrl: seed.baseUrl,
                    apiKey: seed.apiKey,
                    defaultModel: seed.defaultModel,
                    priority: seed.priority,
                    models,
                });
                syncedCount += 1;
            }
        }
        return syncedCount;
    },
    async listPublicPlans() {
        if (hasNeonUrl()) {
            await ensureNeonTablesAndSeed();
            const rows = await getNeon()
                .select()
                .from(schema.subscriptionPlans)
                .where(eq(schema.subscriptionPlans.active, true))
                .orderBy(schema.subscriptionPlans.priceKes);
            return rows.map((p) => ({ ...p, createdAt: p.createdAt.toISOString() }));
        }
        return readLocalDb().subscriptionPlans.filter((p) => p.active).sort((a, b) => a.priceKes - b.priceKes);
    },
    async healthPing() {
        if (hasNeonUrl()) {
            try {
                await ensureNeonTablesAndSeed();
                await getNeon().execute(dSql `SELECT 1`);
                return true;
            }
            catch (err) {
                resetNeonConnection();
                throw err;
            }
        }
        readLocalDb();
        return true;
    },
};
