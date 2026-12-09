import type { Request, Response } from 'express';
import { createApp } from '../server/app.js';

let cachedAppPromise: ReturnType<typeof createApp> | null = null;

function sanitizeStartupError(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Server initialization failed';
  return raw.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[database-url]');
}

function restoreOriginalApiPath(req: Request) {
  if (!req.url || req.url === '/api/index' || req.url.startsWith('/api/index?')) {
    const rawHeader =
      (req.headers['x-vercel-original-url'] as string | undefined) ||
      (req.headers['x-invoke-path'] as string | undefined) ||
      (req.headers['x-rewrite-url'] as string | undefined) ||
      (req.headers['x-forwarded-uri'] as string | undefined);
    if (!rawHeader) return;

    let resolvedPath = rawHeader;
    if (/^https?:\/\//i.test(rawHeader)) {
      try {
        const parsed = new URL(rawHeader);
        resolvedPath = `${parsed.pathname}${parsed.search}`;
      } catch {
        return;
      }
    }

    if (resolvedPath.startsWith('/api/') && !resolvedPath.startsWith('/api/index')) {
      const qIdx = req.url?.indexOf('?') ?? -1;
      if (qIdx !== -1 && !resolvedPath.includes('?')) {
        resolvedPath += req.url!.slice(qIdx);
      }
      req.url = resolvedPath;
    }
  }
}

export default async function handler(req: Request, res: Response) {
  restoreOriginalApiPath(req);

  let app: Awaited<ReturnType<typeof createApp>>;
  try {
    if (!cachedAppPromise) {
      cachedAppPromise = createApp().catch((err) => {
        cachedAppPromise = null;
        throw err;
      });
    }
    app = await cachedAppPromise;
  } catch (err) {
    cachedAppPromise = null;
    const msg = sanitizeStartupError(err);
    console.error('[Ultimate Bot] Serverless init error:', msg);
    if (!res.headersSent) {
      res.status(503).json({
        ok: false,
        error: msg,
      });
    }
    return;
  }

  await new Promise<void>((resolve) => {
    if (res.writableEnded) {
      resolve();
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      res.off('finish', done);
      res.off('close', done);
      resolve();
    };
    res.once('finish', done);
    res.once('close', done);
    app(req, res);
  });
}
