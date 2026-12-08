import type { Request, Response } from 'express';
import { createApp } from '../server/app.js';

let cachedAppPromise: ReturnType<typeof createApp> | null = null;

export default async function handler(req: Request, res: Response) {
  if (!cachedAppPromise) {
    cachedAppPromise = createApp().catch((err) => {
      cachedAppPromise = null;
      throw err;
    });
  }
  const app = await cachedAppPromise;
  return app(req, res);
}
