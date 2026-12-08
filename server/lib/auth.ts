import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { store, UserRecord } from '../db/store.js';
import { sha256Hex } from './crypto.js';

const COOKIE_NAME = 'ub_session';
const SESSION_DAYS = 25;

function parseCookieHeader(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function extractToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  return cookies[COOKIE_NAME] || null;
}

function getCookieSecurityContext(req: Request | undefined): { isHttps: boolean; isCrossSite: boolean } {
  const forwardedProto = String(req?.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = Boolean(
    req?.secure ||
      forwardedProto.includes('https') ||
      process.env.VERCEL === '1' ||
      process.env.VERCEL === 'true'
  );
  const fetchSite = String(req?.headers['sec-fetch-site'] || '').toLowerCase();
  const fetchDest = String(req?.headers['sec-fetch-dest'] || '').toLowerCase();
  const isCrossSite = fetchSite === 'cross-site' || fetchDest === 'iframe';
  return { isHttps, isCrossSite };
}

export async function issueSession(res: Response, userId: string): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400 * 1000);
  await store.createSession(userId, tokenHash, expiresAt);

  const { isHttps, isCrossSite } = getCookieSecurityContext(res.req);
  const sameSiteDirective =
    isHttps && isCrossSite
      ? 'SameSite=None; Secure; Partitioned'
      : isHttps
        ? 'SameSite=Lax; Secure'
        : 'SameSite=Lax';

  const cookieFlags = [
    `${COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_DAYS * 86400}`,
    sameSiteDirective,
  ].join('; ');
  res.setHeader('Set-Cookie', cookieFlags);
  return rawToken;
}

export async function revokeSession(req: Request, res: Response): Promise<void> {
  const token = extractToken(req);
  if (token) {
    await store.deleteSessionByHash(sha256Hex(token));
  }
  const { isHttps, isCrossSite } = getCookieSecurityContext(req);
  const sameSiteDirective =
    isHttps && isCrossSite
      ? 'SameSite=None; Secure; Partitioned'
      : isHttps
        ? 'SameSite=Lax; Secure'
        : 'SameSite=Lax';
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0; ${sameSiteDirective}`);
}

export async function refreshSessionIfPresent(req: Request, res: Response): Promise<void> {
  const token = extractToken(req);
  if (!token) return;
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400 * 1000);
  await store.extendSessionExpiry(sha256Hex(token), expiresAt).catch(() => {});
  const { isHttps, isCrossSite } = getCookieSecurityContext(req);
  const sameSiteDirective =
    isHttps && isCrossSite
      ? 'SameSite=None; Secure; Partitioned'
      : isHttps
        ? 'SameSite=Lax; Secure'
        : 'SameSite=Lax';
  const cookieFlags = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_DAYS * 86400}`,
    sameSiteDirective,
  ].join('; ');
  res.setHeader('Set-Cookie', cookieFlags);
}

export async function getSessionUser(req: Request): Promise<UserRecord | null> {
  const token = extractToken(req);
  if (!token) return null;
  return store.findUserBySessionHash(sha256Hex(token));
}

export async function requireAuthUser(req: Request, res: Response): Promise<UserRecord | null> {
  const user = await getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  if (user.status !== 'active') {
    res.status(403).json({ error: 'This account is suspended. Contact administrator.' });
    return null;
  }
  return user;
}

export async function requireAdminUser(req: Request, res: Response): Promise<UserRecord | null> {
  const user = await requireAuthUser(req, res);
  if (!user) return null;
  if (user.role !== 'admin') {
    res.status(403).json({ error: 'Admin access required' });
    return null;
  }
  return user;
}

export function sanitizeUser(user: UserRecord) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
  };
}
