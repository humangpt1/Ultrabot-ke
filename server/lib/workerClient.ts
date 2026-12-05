import { signWorkerPayload } from './crypto.js';
import { store } from '../db/store.js';

export type WhatsAppEngineMode = 'built-in' | 'external' | 'worker_queue' | 'worker_required';

function isRunningOnVercel(): boolean {
  return process.env.VERCEL === '1' || process.env.VERCEL === 'true';
}

export async function isExternalWorkerReachable(remoteUrl?: string): Promise<boolean> {
  const url = (remoteUrl ?? (await store.getWorkerUrl())).trim();
  if (!url) return false;
  try {
    const health = await fetch(`${url.replace(/\/$/, '')}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    return health.ok;
  } catch {
    return false;
  }
}

export async function isWorkerConfigured(): Promise<boolean> {
  if (!isRunningOnVercel()) return true;
  const [remoteUrl, heartbeat] = await Promise.all([store.getWorkerUrl(), store.getWorkerHeartbeat()]);
  if (heartbeat.alive) return true;
  return isExternalWorkerReachable(remoteUrl);
}

type EngineStatusResult = {
  ready: boolean;
  mode: WhatsAppEngineMode;
  remoteUrl: string;
  activeSockets: number;
  connectedSessions?: number;
  workerDatabase?: string;
  workerVersion?: string | null;
  capabilities?: Record<string, boolean>;
  uptimeSec?: number;
  lastSweepAt?: string | null;
  lastHeartbeatAt: string | null;
};

let cachedEngineStatus: { at: number; url: string; data: EngineStatusResult } | null = null;
const ENGINE_STATUS_CACHE_MS = 4000;

export async function getWhatsAppEngineMode(options?: { bypassCache?: boolean }): Promise<EngineStatusResult> {
  const [remoteUrl, heartbeat] = await Promise.all([store.getWorkerUrl(), store.getWorkerHeartbeat()]);

  if (
    !options?.bypassCache &&
    cachedEngineStatus &&
    cachedEngineStatus.url === remoteUrl &&
    Date.now() - cachedEngineStatus.at < ENGINE_STATUS_CACHE_MS
  ) {
    return cachedEngineStatus.data;
  }

  if (remoteUrl) {
    try {
      const health = await fetch(`${remoteUrl.replace(/\/$/, '')}/health`, {
        signal: AbortSignal.timeout(3500),
      });
      if (health.ok) {
        const json = (await health.json().catch(() => ({}))) as {
          version?: string;
          capabilities?: Record<string, unknown>;
          activeSessions?: number;
          connectedSessions?: number;
          database?: string;
          uptimeSec?: number;
          keepAlive?: { lastSweep?: { checkedAt?: string } };
        };
        const normalizedCaps: Record<string, boolean> = {};
        if (json.capabilities && typeof json.capabilities === 'object') {
          for (const [k, v] of Object.entries(json.capabilities)) {
            if (typeof v === 'boolean') normalizedCaps[k] = v;
          }
        }
        const activeSockets =
          typeof json.activeSessions === 'number' ? json.activeSessions : heartbeat.activeSessions;
        const result: EngineStatusResult = {
          ready: true,
          mode: 'external',
          remoteUrl,
          activeSockets,
          connectedSessions: typeof json.connectedSessions === 'number' ? json.connectedSessions : activeSockets,
          workerDatabase: typeof json.database === 'string' ? json.database : undefined,
          workerVersion: typeof json.version === 'string' ? json.version : null,
          capabilities: normalizedCaps,
          uptimeSec: typeof json.uptimeSec === 'number' ? json.uptimeSec : undefined,
          lastSweepAt: json.keepAlive?.lastSweep?.checkedAt ?? null,
          lastHeartbeatAt: heartbeat.lastSeenAt,
        };
        cachedEngineStatus = { at: Date.now(), url: remoteUrl, data: result };
        return result;
      }
    } catch {
      // remote HTTP health check failed; check DB heartbeat below
    }
    if (heartbeat.alive) {
      return {
        ready: true,
        mode: 'worker_queue',
        remoteUrl,
        activeSockets: heartbeat.activeSessions,
        lastHeartbeatAt: heartbeat.lastSeenAt,
      };
    }
    if (isRunningOnVercel()) {
      return {
        ready: false,
        mode: 'worker_required',
        remoteUrl,
        activeSockets: 0,
        lastHeartbeatAt: heartbeat.lastSeenAt,
      };
    }
  }

  if (heartbeat.alive) {
    return {
      ready: true,
      mode: 'worker_queue',
      remoteUrl: '',
      activeSockets: heartbeat.activeSessions,
      lastHeartbeatAt: heartbeat.lastSeenAt,
    };
  }

  if (isRunningOnVercel()) {
    return {
      ready: false,
      mode: 'worker_required',
      remoteUrl: '',
      activeSockets: 0,
      lastHeartbeatAt: heartbeat.lastSeenAt,
    };
  }

  const { embeddedWhatsAppEngine } = await import('./whatsappEngine.js');
  return {
    ready: true,
    mode: 'built-in',
    remoteUrl: '',
    activeSockets: embeddedWhatsAppEngine.activeSocketCount(),
    lastHeartbeatAt: null,
  };
}

async function dispatchViaWorkerQueue<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  const jobType =
    path === '/internal/whatsapp/connect'
      ? 'WA_CONNECT'
      : path === '/internal/whatsapp/reconnect'
        ? 'WA_RECONNECT'
        : path === '/internal/whatsapp/disconnect'
          ? 'WA_DISCONNECT'
          : path === '/internal/whatsapp/pause'
            ? 'WA_PAUSE'
            : path === '/internal/whatsapp/send'
              ? 'WA_SEND_MESSAGE'
              : path === '/internal/whatsapp/action'
                ? 'WA_ACTION'
                : null;
  if (!jobType) throw new Error('Unknown WhatsApp operation');

  const jobId = await store.enqueueWorkerJob(jobType, payload);

  if (jobType === 'WA_CONNECT' && payload.userId) {
    const deadline = Date.now() + 7_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 600));
      const latest = await store.getOrCreateBotConnection(String(payload.userId));
      if (latest.qrCode || latest.pairingCode || latest.status === 'connected' || latest.status === 'error') {
        return {
          ok: true,
          qr: latest.qrCode ?? undefined,
          pairingCode: latest.pairingCode ?? undefined,
        } as T;
      }
    }
  }

  if (jobType === 'WA_SEND_MESSAGE') {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 400));
      const job = await store.getWorkerJobStatus(jobId);
      if (job?.status === 'completed') {
        return { ok: true, waMessageId: payload.waMessageId } as T;
      }
      if (job?.status === 'failed') {
        throw new Error(job.lastError || 'WhatsApp worker failed to deliver message');
      }
    }
  }

  return { ok: true } as T;
}

export async function callWorker<T = Record<string, unknown>>(
  path: string,
  payload: Record<string, unknown>
): Promise<T> {
  const [baseUrl, heartbeat] = await Promise.all([store.getWorkerUrl(), store.getWorkerHeartbeat()]);

  if (baseUrl) {
    let parsedUrl: URL | null = null;
    try {
      parsedUrl = new URL(baseUrl);
    } catch {
      parsedUrl = null;
    }

    const validProto = parsedUrl && (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:');
    const isLocalhost =
      parsedUrl &&
      (parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1' || parsedUrl.hostname === '0.0.0.0');

    if (validProto && !(isRunningOnVercel() && isLocalhost)) {
      const rawBody = JSON.stringify(payload);
      const { timestamp, signature } = signWorkerPayload(rawBody);

      try {
        const res = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-worker-timestamp': timestamp,
            'x-worker-signature': signature,
          },
          body: rawBody,
          signal: AbortSignal.timeout(20_000),
        });

        const data = (await res.json().catch(() => ({}))) as T & { error?: string };
        if (res.ok) {
          return data;
        }
        // Only fall back to worker_queue if the worker lacks this endpoint (404) or hit a gateway error (5xx)
        if (res.status !== 404 && res.status < 500) {
          throw new Error(data.error || `WhatsApp worker returned HTTP ${res.status}`);
        }
        if (heartbeat.alive) {
          return dispatchViaWorkerQueue<T>(path, payload);
        }
        if (isRunningOnVercel()) {
          throw new Error(data.error || `WhatsApp worker returned HTTP ${res.status}`);
        }
      } catch (err) {
        if (heartbeat.alive) {
          return dispatchViaWorkerQueue<T>(path, payload);
        }
        if (isRunningOnVercel()) {
          throw err;
        }
      }
    } else if (heartbeat.alive) {
      return dispatchViaWorkerQueue<T>(path, payload);
    }
  }

  if (heartbeat.alive) {
    return dispatchViaWorkerQueue<T>(path, payload);
  }

  if (isRunningOnVercel()) {
    throw new Error(
      'Start the persistent /worker process with your DATABASE_URL so WhatsApp can stay connected 24/7.'
    );
  }

  const { embeddedWhatsAppEngine } = await import('./whatsappEngine.js');
  if (path === '/internal/whatsapp/connect' || path === '/internal/whatsapp/reconnect') {
    const codeResult = await embeddedWhatsAppEngine.startSession({
      userId: String(payload.userId),
      sessionId: String(payload.sessionId),
      method: payload.method === 'qr' ? 'qr' : 'pairing_code',
      phoneNumber: payload.phoneNumber ? String(payload.phoneNumber) : undefined,
      freshAuth: Boolean(payload.freshAuth),
      waitForCodeMs: 8_000,
    });
    return { ok: true, ...codeResult } as T;
  }
  if (path === '/internal/whatsapp/send') {
    const sent = await embeddedWhatsAppEngine.sendTextMessage({
      userId: String(payload.userId),
      sessionId: String(payload.sessionId),
      to: String(payload.to),
      text: String(payload.text),
      waMessageId: payload.waMessageId ? String(payload.waMessageId) : undefined,
    });
    return { ok: true, ...sent } as T;
  }
  if (path === '/internal/whatsapp/disconnect') {
    await embeddedWhatsAppEngine.disconnectSession(String(payload.sessionId), {
      userId: payload.userId ? String(payload.userId) : undefined,
    });
    return { ok: true } as T;
  }
  if (path === '/internal/whatsapp/pause') {
    await embeddedWhatsAppEngine.pauseSession(
      String(payload.sessionId),
      payload.reason ? String(payload.reason) : 'Account suspended by administrator',
      payload.userId ? String(payload.userId) : undefined
    );
    return { ok: true } as T;
  }
  throw new Error('Unknown WhatsApp operation');
}
