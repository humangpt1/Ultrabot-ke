const TAB_TOKEN_KEY = 'ub_tab_token';
const PERSISTENT_TOKEN_KEY = 'ub_auth_token';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function readInitialToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const tabToken = window.sessionStorage.getItem(TAB_TOKEN_KEY);
    if (tabToken) return tabToken;
  } catch {
    // ignore storage errors
  }
  try {
    const persistent = window.localStorage.getItem(PERSISTENT_TOKEN_KEY);
    if (persistent) {
      try {
        window.sessionStorage.setItem(TAB_TOKEN_KEY, persistent);
      } catch {
        // ignore storage errors
      }
      return persistent;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

let memoryToken: string | null = readInitialToken();

export function setAuthToken(token: string | null) {
  memoryToken = token;
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.sessionStorage.setItem(TAB_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(TAB_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
  try {
    if (token) {
      window.localStorage.setItem(PERSISTENT_TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(PERSISTENT_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function getAuthToken(): string | null {
  if (!memoryToken) {
    memoryToken = readInitialToken();
  }
  return memoryToken;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'UltimateBot');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const controller = new AbortController();
  const externalSignal = options.signal;
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }
  }
  const timer = typeof window !== 'undefined'
    ? window.setTimeout(() => controller.abort(), 20_000)
    : null;

  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      headers,
      credentials: 'include',
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted && !externalSignal?.aborted) {
      throw new ApiError('Request timed out. Please try again.', 504);
    }
    throw err;
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }

  const rawText = await res.text();
  let parsed: (T & { error?: string }) | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as T & { error?: string };
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    throw new ApiError(
      parsed?.error || `Request failed (${res.status})`,
      res.status
    );
  }

  if (rawText && parsed === null) {
    throw new ApiError(
      'Server returned an unexpected response. Please refresh and try again.',
      res.status || 502
    );
  }

  return (parsed ?? {}) as T;
}
