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
import { precompressedAssets, staticCacheHeaders } from './web-assets';

/** Largest JSON body. Pasted notes can be up to 500,000 characters, which is about 2 MB in UTF-8. */
export const JSON_BODY_LIMIT = '4mb';

/** Largest image body: a little over the 512 KB logo limit, so the service gives the clear refusal. */
export const LOGO_BODY_LIMIT = '600kb';

/** Headers on every answer, page and API alike. */
export const SECURITY_HEADERS: ReadonlyArray<[string, string]> = [
  ['Content-Security-Policy', "default-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"],
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'no-referrer'],
  // Browsers ignore this over plain http (the local trial); behind HTTPS it stops a later visit being downgraded.
  ['Strict-Transport-Security', 'max-age=31536000'],
  // Kainow uses none of these browser features, so no page (or anything it is tricked into loading) may ask for them.
  ['Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), display-capture=(), browsing-topics=()'],
  // A window Kainow opens, or one that opens Kainow, gets no handle on the other. Sign-in with Microsoft and Google uses
  // full-page redirects, not pop-ups, so nothing relies on that handle.
  ['Cross-Origin-Opener-Policy', 'same-origin'],
];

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

  // Everything is same-origin: the page, its scripts, its fonts and the API. Nothing is loaded from elsewhere. Set before
  // the body parsers, so their own refusals (malformed JSON, a body over the limit) carry the same headers.
  app.use((_req: unknown, res: { setHeader(name: string, value: string): void }, next: () => void) => {
    for (const [name, value] of SECURITY_HEADERS) res.setHeader(name, value);
    next();
  });

  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  // Logo uploads arrive as the image file itself; the service checks its contents and the 512 KB limit.
  app.useBodyParser('raw', { type: ['image/png', 'image/jpeg'], limit: LOGO_BODY_LIMIT });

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
    // Hashed assets are kept by the browser for a year, compressed copies are sent when accepted, and index.html is
    // always checked again (web-assets.ts).
    app.use(precompressedAssets(webDir));
    app.useStaticAssets(webDir, { index: 'index.html', setHeaders: staticCacheHeaders });
  }
  return app;
}
