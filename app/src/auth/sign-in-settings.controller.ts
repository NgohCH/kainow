import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Put, Req } from '@nestjs/common';
import { RequireAction } from './access';
import type { HttpRequest } from './auth.guard';
import {
  SignInSettingsService, parseEmailCodesBody, parseGoogleBody, parseMicrosoftBody, parseOutsideBody, parseReasonBody, parseSecretBody,
} from './sign-in-settings.service';

const who = (req: HttpRequest) => {
  const auth = req.auth;
  if (!auth) throw new NotFoundException();
  return auth;
};

/** Enterprise Administrator only (spec 6.4, 6.6, 5.1). A secret body is parsed here and never logged, echoed or put in an error text. */
@Controller('admin')
export class SignInSettingsController {
  constructor(private readonly settings: SignInSettingsService) {}

  @Get('sign-in')
  @RequireAction('organisation.manage')
  view(@Req() req: HttpRequest) {
    return this.settings.viewFor(who(req).sessionId);
  }

  @Put('sign-in/microsoft')
  @RequireAction('organisation.manage')
  @HttpCode(200)
  saveMicrosoft(@Body() body: unknown, @Req() req: HttpRequest) {
    const { reason, ...input } = parseMicrosoftBody(body);
    return this.settings.saveMicrosoft(input, reason, who(req).user);
  }

  @Put('sign-in/microsoft/secret')
  @RequireAction('organisation.manage')
  @HttpCode(200)
  microsoftSecret(@Body() body: unknown, @Req() req: HttpRequest) {
    const { reason, clientSecret } = parseSecretBody(body);
    return this.settings.saveSecret('microsoft', clientSecret, reason, who(req).user);
  }

  @Delete('sign-in/microsoft')
  @RequireAction('organisation.manage')
  @HttpCode(200)
  removeMicrosoft(@Body() body: unknown, @Req() req: HttpRequest) {
    return this.settings.remove('microsoft', parseReasonBody(body).reason, who(req).user);
  }

  @Put('sign-in/google')
  @RequireAction('organisation.manage')
  @HttpCode(200)
  saveGoogle(@Body() body: unknown, @Req() req: HttpRequest) {
    const { reason, clientId } = parseGoogleBody(body);
    return this.settings.saveGoogle({ clientId }, reason, who(req).user);
  }

  @Put('sign-in/google/secret')
  @RequireAction('organisation.manage')
  @HttpCode(200)
  googleSecret(@Body() body: unknown, @Req() req: HttpRequest) {
    const { reason, clientSecret } = parseSecretBody(body);
    return this.settings.saveSecret('google', clientSecret, reason, who(req).user);
  }

  @Delete('sign-in/google')
  @RequireAction('organisation.manage')
  @HttpCode(200)
  removeGoogle(@Body() body: unknown, @Req() req: HttpRequest) {
    return this.settings.remove('google', parseReasonBody(body).reason, who(req).user);
  }

  @Put('sign-in/email-codes')
  @RequireAction('organisation.manage')
  @HttpCode(200)
  emailCodes(@Body() body: unknown, @Req() req: HttpRequest) {
    const { reason, everyday } = parseEmailCodesBody(body);
    const auth = who(req);
    return this.settings.setEmailCodes(everyday, reason, auth.user, auth.sessionId);
  }

  @Get('outside-members/preview')
  @RequireAction('organisation.manage')
  preview() {
    return this.settings.preview();
  }

  @Put('outside-members')
  @RequireAction('organisation.manage')
  @HttpCode(200)
  outsideMembers(@Body() body: unknown, @Req() req: HttpRequest) {
    const { reason, allowed } = parseOutsideBody(body);
    return this.settings.setOutsideMembers(allowed, reason, who(req).user);
  }
}
