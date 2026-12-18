import { existsSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';

/**
 * How the web app's files are sent (docs/performance/2026-12-review.md, finding 6).
 *
 * - Files under /assets/ carry a content hash in their name (Vite), so a browser keeps them for a year and does not ask
 *   again: a new release has new names. index.html has no hash, so it is always checked again (`no-cache`), and it is
 *   what names the new files.
 * - The build writes a brotli (.br) and a gzip (.gz) copy of each script and style sheet (web/vite.config.ts). When the
 *   browser accepts one, that copy is sent as it is: about a quarter of the size, with no compressing at each request.
 */

/** A year, the longest a browser is asked to keep a file. */
export const IMMUTABLE = 'public, max-age=31536000, immutable';
export const REVALIDATE = 'no-cache';

/** One file name directly under /assets/: no folder, no "..", only what Vite writes. */
const ASSET_PATH = /^\/assets\/([A-Za-z0-9][A-Za-z0-9._-]*)$/;

/** The content types of the files that have compressed copies; anything else is sent by the static handler. */
const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

type Encoding = 'br' | 'gzip';

/** The encodings the browser accepts, from Accept-Encoding; one listed with q=0 is refused. */
export function acceptedEncodings(header: string | undefined): Set<Encoding> {
  const accepted = new Set<Encoding>();
  for (const part of (header ?? '').split(',')) {
    const [token, ...params] = part.trim().toLowerCase().split(';');
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    if (q !== undefined && Number(q.slice(2)) === 0) continue;
    if (token === 'br' || token === 'gzip') accepted.add(token);
  }
  return accepted;
}

interface Req {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
}
interface Res {
  setHeader(name: string, value: string): void;
  sendFile(path: string, options: { lastModified?: boolean; cacheControl?: boolean }, done: (err?: unknown) => void): void;
}

/**
 * Sends the brotli or gzip copy of a file under /assets/ when there is one and the browser accepts it; otherwise passes
 * the request on to the static handler. Which copies exist is read once, from the folder the build wrote.
 */
export function precompressedAssets(webDir: string): (req: Req, res: Res, next: (err?: unknown) => void) => void {
  const dir = join(webDir, 'assets');
  const copies = new Set(existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.br') || f.endsWith('.gz')) : []);
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const name = ASSET_PATH.exec(req.path)?.[1];
    const type = name ? TYPES[extname(name)] : undefined;
    if (!name || !type) return next();
    const header = req.headers['accept-encoding'];
    const accepted = acceptedEncodings(Array.isArray(header) ? header.join(',') : header);
    const encoding: Encoding | undefined =
      accepted.has('br') && copies.has(`${name}.br`) ? 'br' : accepted.has('gzip') && copies.has(`${name}.gz`) ? 'gzip' : undefined;
    res.setHeader('Vary', 'Accept-Encoding');
    if (!encoding) return next();
    // Set before sending: the file sender keeps a Content-Type it finds, so the copy is not typed by its .br/.gz name.
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Cache-Control', IMMUTABLE);
    res.sendFile(join(dir, `${name}.${encoding === 'br' ? 'br' : 'gz'}`), { lastModified: true, cacheControl: false }, (err) => {
      if (err) next(err);
    });
  };
}

/** The static handler's headers: a year for hashed assets, always checked again for everything else (index.html). */
export function staticCacheHeaders(res: { setHeader(name: string, value: string): void }, path: string): void {
  const asset = /[\\/]assets[\\/][^\\/]+$/.test(path);
  res.setHeader('Cache-Control', asset ? IMMUTABLE : REVALIDATE);
  if (asset) res.setHeader('Vary', 'Accept-Encoding');
}
