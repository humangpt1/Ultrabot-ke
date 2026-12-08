import type { Request, Response } from 'express';
import { createApp } from '../server/app.js';

let cachedAppPromise: ReturnType<typeof createApp> | null = null;

function sanitizeStartupError(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Server initialization failed';
  return raw.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[database-url]');
}

export default async function handler(req: Request, res: Response) {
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
