import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { LoggerService, LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { aboutInfo, aboutMiddleware, defaultNoticesDir, sourceUrlFor } from './about/about';
import { AppModule, type AppOptions } from './app.module';
import { runningVersion } from './common/version';
import type { AppConfig } from './config';

/** Largest JSON body. Pasted notes can be up to 500,000 characters, which is about 2 MB in UTF-8. */
export const JSON_BODY_LIMIT = '4mb';

/** Largest image body: a little over the 512 KB logo limit, so the service gives the clear refusal. */
export const LOGO_BODY_LIMIT = '600kb';

/** One place builds the application, so the real server and the tests share the same limits. */
export async function createApp(
  config: AppConfig,
  options: AppOptions & { logger?: false | LoggerService | LogLevel[]; webDir?: string; noticesDir?: string } = {},
): Promise<NestExpressApplication> {
  const { logger, webDir: webDirOverride, noticesDir: noticesDirOverride, ...appOptions } = options;
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config, appOptions), {
    logger: logger ?? ['error', 'warn', 'log'],
    bodyParser: false,
  });
  app.disable('x-powered-by');
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  // Logo uploads arrive as the image file itself; the service checks its contents and the 512 KB limit.
  app.useBodyParser('raw', { type: ['image/png', 'image/jpeg'], limit: LOGO_BODY_LIMIT });

  // Everything is same-origin: the page, its scripts, its fonts and the API. Nothing is loaded from elsewhere.
  app.use((_req: unknown, res: { setHeader(name: string, value: string): void }, next: () => void) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // Browsers ignore this over plain http (the local trial); behind HTTPS it stops a later visit being downgraded.
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  // The sign-in addresses Kainow gives Microsoft and Google, and its sign-in buttons, are under /api/auth/oidc (spec 6.3),
  // as the web app's other calls are under /api in development. Served directly (the Compose installation has no proxy in
  // front that removes /api), they answer there as well as at /auth/oidc.
  app.use((req: { url: string }, _res: unknown, next: () => void) => {
    if (req.url.startsWith('/api/auth/oidc/')) req.url = req.url.slice('/api'.length);
    next();
  });

  // The version, the licence and the source code's address (AGPL-3.0 section 13) at GET /about, and the licence, NOTICE and
  // third-party notices the image carries at /LICENSE.txt, /NOTICE.txt and /THIRD-PARTY-NOTICES.txt: public, like the page.
  const noticesDir = noticesDirOverride ?? defaultNoticesDir();
  const version = runningVersion();
  app.use(aboutMiddleware(aboutInfo(version, sourceUrlFor(process.env, config.release, version), noticesDir), noticesDir));

  // The review screen, built by `npm run build:web`. Served before the API routes, so it needs no sign-in;
  // it contains no data, and every API route still checks who is asking.
  const webDir = webDirOverride ?? process.env.WEB_DIR ?? resolve(__dirname, '../web/dist');
  if (existsSync(join(webDir, 'index.html'))) {
    app.useStaticAssets(webDir, { index: 'index.html', maxAge: 0 });
  }
  return app;
}
