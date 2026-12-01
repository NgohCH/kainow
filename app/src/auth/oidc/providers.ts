import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Configuration } from 'openid-client';
import type { SignInProvider } from '../sign-in-secret';

/**
 * Where each provider lives. Production uses Microsoft's and Google's own issuers. Tests (and the loopback-only
 * KAINOW_DEV_OIDC_ISSUER) keep those same issuer names but give `fetch`, which carries the requests to a local fake
 * provider; only then are plain-http endpoints allowed, and only because that fake is on this computer.
 */
export interface OidcIssuers {
  microsoft: (tenant: string) => string;
  google: string;
  /** Tests and loopback development only: sends the providers' hosts to a local fake. Never set in production. */
  fetch?: typeof fetch;
}

export const OIDC_ISSUERS = Symbol('OIDC_ISSUERS');

export const MICROSOFT_HOST = 'https://login.microsoftonline.com';
export const GOOGLE_HOST = 'https://accounts.google.com';

export const PRODUCTION_ISSUERS: OidcIssuers = {
  microsoft: (tenant) => `${MICROSOFT_HOST}/${tenant}/v2.0`,
  google: GOOGLE_HOST,
};

/**
 * The providers' own issuers, with every request to their hosts carried to a fake provider at `base` (a loopback
 * address). Microsoft's paths go under `<base>/ms`, Google's under `<base>/google`; anything else is fetched as usual.
 */
export function loopbackIssuers(base: string): OidcIssuers {
  const root = base.replace(/\/+$/, '');
  const route = (url: string): string => {
    if (url.startsWith(`${MICROSOFT_HOST}/`)) return `${root}/ms/${url.slice(MICROSOFT_HOST.length + 1)}`;
    if (url.startsWith(`${GOOGLE_HOST}/`)) return `${root}/google/${url.slice(GOOGLE_HOST.length + 1)}`;
    return url;
  };
  return {
    ...PRODUCTION_ISSUERS,
    fetch: ((input: string | URL | Request, init?: RequestInit) =>
      fetch(route(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url), init)) as typeof fetch,
  };
}

/** openid-client is an ES module; Node 22.12+ loads it from CommonJS, and only when sign-in through a provider is used. */
type OpenIdClient = typeof import('openid-client');
let loaded: Promise<OpenIdClient> | undefined;
export const openIdClient = (): Promise<OpenIdClient> => (loaded ??= import('openid-client'));

/** How long a discovered provider configuration (and its cached signing keys) is reused. */
const CACHE_MS = 60 * 60_000;

/**
 * Discovery and the client `Configuration` for one provider, cached for an hour per issuer, client ID and secret (a
 * changed secret or ID makes a new one). The secret is kept only inside openid-client's configuration, never logged.
 */
@Injectable()
export class OidcProviders {
  private readonly cache = new Map<string, { at: number; config: Promise<Configuration> }>();

  constructor(@Inject(OIDC_ISSUERS) readonly issuers: OidcIssuers) {}

  /** The issuer Kainow discovers: Microsoft's tenant endpoint, or `common` when it accepts other organisations. */
  issuerFor(provider: SignInProvider, microsoftTenant: string): string {
    return provider === 'microsoft' ? this.issuers.microsoft(microsoftTenant) : this.issuers.google;
  }

  async configuration(issuer: string, clientId: string, clientSecret: string): Promise<Configuration> {
    const key = createHash('sha256').update(`${issuer}\n${clientId}\n${clientSecret}`).digest('hex');
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && now - hit.at < CACHE_MS) return hit.config;
    const config = this.discover(issuer, clientId, clientSecret);
    this.cache.set(key, { at: now, config });
    // A failed discovery is not kept, so the next sign-in tries again.
    config.catch(() => this.cache.get(key)?.config === config && this.cache.delete(key));
    return config;
  }

  private async discover(issuer: string, clientId: string, clientSecret: string): Promise<Configuration> {
    const client = await openIdClient();
    const fake = this.issuers.fetch;
    return client.discovery(new URL(issuer), clientId, undefined, client.ClientSecretPost(clientSecret), {
      timeout: 15,
      ...(fake ? { [client.customFetch]: fake as never, execute: [client.allowInsecureRequests] } : {}),
    });
  }
}
