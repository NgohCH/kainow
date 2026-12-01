import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, HttpStatus, Inject, Logger, Param, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config';
import { AllowedWhenProtective, BeforeSetup, Public } from '../access';
import type { HttpRequest } from '../auth.guard';
import { AuthService } from '../auth.service';
import { clearedCookie, readCookie, sessionCookie } from '../cookies';
import { TOO_MANY_REQUESTS, WindowLimiter, clientAddress } from '../request-limit';
import { CLOCK, SESSION_COOKIE, type Clock } from '../tokens';
import { SignInSettingsService, googleReady, microsoftReady } from '../sign-in-settings.service';
import { BROWSER_COOKIE, LINK_COOKIE, OidcService, REQUEST_MINUTES, parseProvider, parsePurpose } from './oidc.service';

interface HttpResponse {
  setHeader(name: string, value: string | string[]): void;
  redirect(status: number, url: string): void;
}

/**
 * The short-lived cookies of a provider sign-in, shaped like the session cookie (HttpOnly, SameSite=Lax), for ten
 * minutes: the browser binding set at start, and the link waiting for its emailed proof.
 */
function shortCookie(name: string, value: string, secure: boolean): string {
  return sessionCookie(name, value, REQUEST_MINUTES * 60, secure);
}

/**
 * Sign-in with Microsoft or Google (spec 6.3). Public, open before setup and in protective read-only mode like the
 * emailed-code routes, and limited per client address and overall in the same way (review G03).
 */
@BeforeSetup()
@Controller('auth/oidc')
export class OidcController {
  private readonly startLimit: WindowLimiter;
  private readonly callbackLimit: WindowLimiter;
  private readonly codeLimit: WindowLimiter;
  private readonly log = new Logger('SignInLimits');
  private lastOverallWarning = -1;

  constructor(
    private readonly oidc: OidcService,
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {
    const l = config.signInLimits;
    this.startLimit = new WindowLimiter({ perAddress: l.providerStartPerAddress, overall: l.providerStartOverall }, clock);
    // The callback needs a live one-time request and the browser's binding cookie, so its per-address limit is generous:
    // a whole office behind one address may come back at once (review I2). It stays below the overall ceiling, so one
    // address cannot fill that ceiling and make everyone else's sign-in "busy".
    this.callbackLimit = new WindowLimiter({ perAddress: l.providerCallbackPerAddress, overall: l.providerCallbackOverall }, clock);
    this.codeLimit = new WindowLimiter({ perAddress: l.verifyPerAddress, overall: l.verifyOverall }, clock);
  }

  /** As AuthController: 429 once the address, or everyone together, is over the minute's limit. */
  private limit(limiter: WindowLimiter, step: string, req: HttpRequest): void {
    if (this.refused(limiter, step, req)) throw new HttpException(TOO_MANY_REQUESTS, HttpStatus.TOO_MANY_REQUESTS);
  }

  /** True when this request is over the minute's limit (the overall one is logged once a minute). */
  private refused(limiter: WindowLimiter, step: string, req: HttpRequest): boolean {
    const refused = limiter.take(clientAddress(req.socket?.remoteAddress, req.headers['x-forwarded-for'], this.config.trustProxyHops));
    if (!refused) return false;
    if (refused === 'overall') {
      const minute = Math.floor(this.clock().getTime() / 60_000);
      if (minute !== this.lastOverallWarning) {
        this.lastOverallWarning = minute;
        this.log.warn(`overall request limit reached on ${step}; further requests this minute are refused`);
      }
    }
    return true;
  }

  /**
   * A browser sent here by a link or by the provider is told on the sign-in page, not with a bare 429; an Administrator's
   * Test is told on the Sign-in settings page.
   */
  private busy(res: HttpResponse, test = false): void {
    const base = this.config.appUrl.replace(/\/+$/, '');
    res.redirect(302, test ? `${base}/#/settings/sign-in?test=failed&reason=busy` : `${base}/#/sign-in?failed=busy`);
  }

  @Get(':provider/start')
  @AllowedWhenProtective()
  @Public()
  async start(
    @Param('provider') rawProvider: string,
    @Query('purpose') rawPurpose: unknown,
    @Query('returnTo') returnTo: unknown,
    @Req() req: HttpRequest,
    @Res() res: HttpResponse,
  ): Promise<void> {
    if (this.refused(this.startLimit, 'oidc-start', req)) return this.busy(res, rawPurpose === 'test');
    const provider = parseProvider(rawProvider);
    const purpose = parsePurpose(rawPurpose);
    // A test is for the signed-in Administrator; this route is public, so the session is read here.
    const token = purpose === 'test' ? readCookie(req.headers.cookie, SESSION_COOKIE) : undefined;
    const auth = token ? await this.auth.resolveSession(token) : null;
    const { url, browser } = await this.oidc.start(provider, purpose, returnTo, auth);
    res.setHeader('Set-Cookie', shortCookie(BROWSER_COOKIE, browser, this.config.cookieSecure));
    res.redirect(302, url);
  }

  @Get(':provider/callback')
  @AllowedWhenProtective()
  @Public()
  async callback(@Param('provider') rawProvider: string, @Req() req: HttpRequest & { url?: string }, @Res() res: HttpResponse): Promise<void> {
    if (this.refused(this.callbackLimit, 'oidc-callback', req)) return this.busy(res);
    const provider = parseProvider(rawProvider);
    const search = new URL(req.url ?? '/', 'http://kainow.invalid').search;
    const out = await this.oidc.callback(provider, search, {
      session: readCookie(req.headers.cookie, SESSION_COOKIE),
      browser: readCookie(req.headers.cookie, BROWSER_COOKIE),
    });
    // The browser binding is cleared once its own request has been answered; a stray callback leaves it alone.
    const cookies: string[] = out.clearBrowser ? [clearedCookie(BROWSER_COOKIE, this.config.cookieSecure)] : [];
    if (out.session) cookies.push(sessionCookie(SESSION_COOKIE, out.session.token, this.config.auth.sessionHours * 3600, this.config.cookieSecure));
    if (out.link) cookies.push(shortCookie(LINK_COOKIE, out.link, this.config.cookieSecure));
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    res.redirect(302, out.location);
  }

  /** The one-time address proof at first link (spec 7). Answers like /auth/verify. */
  @Post('link-code')
  @AllowedWhenProtective()
  @Public()
  @HttpCode(200)
  async linkCode(@Body() body: unknown, @Req() req: HttpRequest, @Res({ passthrough: true }) res: HttpResponse) {
    this.limit(this.codeLimit, 'oidc-link-code', req);
    const code = body && typeof body === 'object' ? (body as Record<string, unknown>).code : undefined;
    if (typeof code !== 'string') throw new BadRequestException('code is required');
    const result = await this.oidc.linkCode(readCookie(req.headers.cookie, LINK_COOKIE), code, readCookie(req.headers.cookie, SESSION_COOKIE));
    if (!result) throw new UnauthorizedException('Invalid or expired code');
    res.setHeader('Set-Cookie', [
      sessionCookie(SESSION_COOKIE, result.token, this.config.auth.sessionHours * 3600, this.config.cookieSecure),
      clearedCookie(LINK_COOKIE, this.config.cookieSecure),
    ]);
    const session = await this.auth.resolveSession(result.token);
    return { user: result.user, csrfToken: session ? this.auth.csrfToken(session.sessionId) : null, returnTo: result.returnTo };
  }
}

/**
 * Which sign-in buttons the sign-in page shows (spec 6.2). Public and open before setup and in protective read-only mode,
 * like the other sign-in routes; it says only what is set up, never any detail of it.
 */
@BeforeSetup()
@Controller('auth')
export class SignInOptionsController {
  constructor(private readonly settings: SignInSettingsService) {}

  @Get('sign-in-options')
  @AllowedWhenProtective()
  @Public()
  async options(): Promise<{ microsoft: boolean; google: boolean; emailCodes: boolean }> {
    const s = await this.settings.current();
    return { microsoft: microsoftReady(s), google: googleReady(s), emailCodes: s.emailCodesEveryday };
  }
}
