import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GOOGLE_HOST, MICROSOFT_HOST, loopbackIssuers, type OidcIssuers } from '../auth/oidc/providers';

// A small OpenID provider on a real local HTTP server, standing in for both Microsoft (Entra ID v2.0, including the
// multi-tenant `common` endpoint whose issuer is the `{tenantid}` template) and Google. It keeps the providers' real
// issuer names: `issuers()` gives a fetch that carries requests for login.microsoftonline.com and accounts.google.com
// here, so openid-client runs exactly as it does against the real providers. /authorize approves at once the identity
// named by `login_hint`: `<sub>|<email>|<tid>|<amr csv>|<email_verified>` (empty parts are left out of the token); a
// browser that sends none gets a one-field form asking for it. `tests/fake-oidc-serve.mjs` runs it on a fixed port for
// the accessibility audit and the browser smoke run (KAINOW_DEV_OIDC_ISSUER).

export interface FakeOidc {
  /** http://127.0.0.1:<port>: the value for KAINOW_DEV_OIDC_ISSUER. */
  base: string;
  /** Microsoft's issuer for a tenant (`common` included), or Google's issuer when no tenant is given. */
  issuer(tenant?: string): string;
  /** The issuers to inject as OIDC_ISSUERS: the real names, routed to this server. */
  issuers(): OidcIssuers;
  /** Changes the claims of the next ID token issued (for wrong-nonce and wrong-issuer tests). */
  tamperNext(claims: Record<string, unknown>): void;
  /** The next token request fails: the provider refuses the client, or the connection drops (unreachable). */
  failNextToken(kind: 'invalid_client' | 'drop'): void;
  /** Every ID token's claims, in order. */
  issued: Array<Record<string, unknown>>;
  /** Every authorization request's parameters, in order. */
  authorizations: URLSearchParams[];
  stop(): Promise<void>;
}

interface Grant {
  clientId: string;
  redirectUri: string;
  challenge: string;
  claims: Record<string, unknown>;
}

const b64url = (b: Buffer | string): string => Buffer.from(b).toString('base64url');

function sign(key: KeyObject, kid: string, claims: Record<string, unknown>): string {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const body = b64url(JSON.stringify(claims));
  const signer = createSign('RSA-SHA256');
  signer.update(`${head}.${body}`);
  return `${head}.${body}.${signer.sign(key).toString('base64url')}`;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const chunk of req) parts.push(chunk as Buffer);
  return Buffer.concat(parts).toString('utf8');
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

export async function start(opts: { port?: number } = {}): Promise<FakeOidc> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = randomBytes(8).toString('hex');
  const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] };
  const grants = new Map<string, Grant>();
  const issued: Array<Record<string, unknown>> = [];
  const authorizations: URLSearchParams[] = [];
  let tamper: Record<string, unknown> | null = null;
  let tokenFault: 'invalid_client' | 'drop' | null = null;
  let base = '';

  // `kind` is 'ms/<tenant>' or 'google'.
  const metadata = (kind: string) => {
    const tenant = kind.startsWith('ms/') ? kind.slice(3) : null;
    const issuer = tenant === null ? GOOGLE_HOST : `${MICROSOFT_HOST}/${tenant === 'common' ? '{tenantid}' : tenant}/v2.0`;
    const at = tenant === null ? `${base}/google` : `${base}/ms/${tenant}/oauth2/v2.0`;
    return {
      issuer,
      authorization_endpoint: `${at}/authorize`,
      token_endpoint: `${at}/token`,
      jwks_uri: tenant === null ? `${base}/google/keys` : `${base}/ms/keys`,
      response_types_supported: ['code'],
      subject_types_supported: ['public', 'pairwise'],
      id_token_signing_alg_values_supported: ['RS256'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
      scopes_supported: ['openid', 'email', 'profile'],
    };
  };

  /**
   * A browser that arrives without `login_hint` (a person pressed "Sign in with Microsoft" on the real page) gets a small
   * form standing in for the provider's own sign-in page: it asks for the hint and sends the same request back with it.
   */
  function chooser(q: URLSearchParams, res: ServerResponse): void {
    const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const hidden = [...q.entries()].map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fake sign-in provider</title></head><body><main>` +
        `<h1>Fake sign-in provider</h1><form method="get">${hidden}` +
        `<label>Account (sub|email|tid|amr|email_verified) <input name="login_hint" id="login_hint" required size="80"></label> ` +
        `<button type="submit" id="approve">Sign in</button></form></main></body></html>`,
    );
  }

  function authorize(kind: string, q: URLSearchParams, res: ServerResponse): void {
    if (!q.has('login_hint')) return chooser(q, res);
    authorizations.push(q);
    const [sub = '', email = '', tid = '', amr = '', verified = ''] = (q.get('login_hint') ?? '').split('|');
    const redirectUri = q.get('redirect_uri');
    const clientId = q.get('client_id');
    const challenge = q.get('code_challenge');
    if (!sub || !redirectUri || !clientId || !challenge || q.get('code_challenge_method') !== 'S256' || q.get('response_type') !== 'code') {
      return json(res, 400, { error: 'invalid_request' });
    }
    const google = kind === 'google';
    const claims: Record<string, unknown> = {
      iss: google ? GOOGLE_HOST : `${MICROSOFT_HOST}/${tid}/v2.0`,
      sub: google ? sub : `pairwise-${sub}`,
      aud: clientId,
      ...(q.get('nonce') ? { nonce: q.get('nonce') } : {}),
      ...(email ? { email } : {}),
      ...(google && verified ? { email_verified: verified === 'true' } : {}),
      ...(!google ? { tid, oid: sub, ...(email ? { preferred_username: email } : {}) } : {}),
      ...(amr ? { amr: amr.split(',') } : {}),
      name: sub,
    };
    const code = randomBytes(16).toString('base64url');
    grants.set(code, { clientId, redirectUri, challenge, claims });
    const back = new URL(redirectUri);
    back.searchParams.set('code', code);
    if (q.get('state')) back.searchParams.set('state', q.get('state') as string);
    res.writeHead(302, { Location: back.href });
    res.end();
  }

  function token(form: URLSearchParams, res: ServerResponse): void {
    const code = form.get('code') ?? '';
    const grant = grants.get(code);
    grants.delete(code); // a code is used once
    if (!grant || form.get('grant_type') !== 'authorization_code') return json(res, 400, { error: 'invalid_grant' });
    if (form.get('redirect_uri') !== grant.redirectUri || form.get('client_id') !== grant.clientId || !form.get('client_secret')) {
      return json(res, 400, { error: 'invalid_client' });
    }
    const verifier = form.get('code_verifier') ?? '';
    if (createHash('sha256').update(verifier).digest('base64url') !== grant.challenge) return json(res, 400, { error: 'invalid_grant' });
    const now = Math.floor(Date.now() / 1000);
    const claims = { ...grant.claims, iat: now, exp: now + 3600, ...(tamper ?? {}) };
    tamper = null;
    issued.push(claims);
    json(res, 200, { access_token: randomBytes(16).toString('base64url'), token_type: 'Bearer', expires_in: 3600, id_token: sign(privateKey, kid, claims) });
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://fake');
      const path = url.pathname;
      const ms = /^\/ms\/([^/]+)\/(?:v2\.0\/\.well-known\/openid-configuration|oauth2\/v2\.0\/(authorize|token))$/.exec(path);
      const gg = /^\/google\/(?:\.well-known\/openid-configuration|(authorize|token))$/.exec(path);
      if (path === '/ms/keys' || path === '/google/keys') return json(res, 200, jwks);
      // A browser on the sign-in form asks for an icon: nothing, rather than a 404 that would count as a fault.
      if (path === '/favicon.ico') return void res.writeHead(204).end();
      const match = ms ?? gg;
      if (!match) return json(res, 404, { error: 'not_found' });
      const kind = ms ? `ms/${ms[1]}` : 'google';
      const step = ms ? ms[2] : gg?.[1];
      if (!step) return json(res, 200, metadata(kind));
      if (step === 'authorize' && req.method === 'GET') return authorize(kind, url.searchParams, res);
      if (step === 'token' && req.method === 'POST') {
        const body = await readBody(req);
        const fault = tokenFault;
        tokenFault = null;
        if (fault === 'drop') return void req.socket.destroy();
        if (fault === 'invalid_client') return json(res, 401, { error: 'invalid_client', error_description: 'client authentication failed' });
        return token(new URLSearchParams(body), res);
      }
      json(res, 405, { error: 'method_not_allowed' });
    })().catch(() => json(res, 500, { error: 'server_error' }));
  });
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    base,
    issuer: (tenant?: string) => (tenant ? `${MICROSOFT_HOST}/${tenant}/v2.0` : GOOGLE_HOST),
    issuers: () => loopbackIssuers(base),
    tamperNext: (claims) => {
      tamper = claims;
    },
    failNextToken: (kind) => {
      tokenFault = kind;
    },
    issued,
    authorizations,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

export const fakeOidc = { start };
