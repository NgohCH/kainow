import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Put, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { NOT_FOUND } from './contracts.service';
import { ProjectContractService } from './projects.service';

const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException(NOT_FOUND);
  return user;
};

/**
 * A project's contract (D169, design §12): its setting, its Contract section, link requests and unlinking. Any signed-in
 * person reaches them; the service answers 404 while the register is Off, to external partners and to non-participants.
 */
@Controller('projects')
export class ProjectContractController {
  constructor(private readonly contracts: ProjectContractService) {}

  @Get(':id/contract')
  @AnySignedInUser()
  get(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.contracts.get(who(req), id);
  }

  @Put(':id/contract/settings')
  @AnySignedInUser()
  setSetting(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.setSetting(who(req), id, b);
  }

  /** Always 202 `{ status: 'requested' }`, whether or not the reference matched (design §22.5). */
  @Post(':id/contract/requests')
  @HttpCode(202)
  @AnySignedInUser()
  request(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.request(who(req), id, b);
  }

  @Post(':id/contract/requests/:rid/withdraw')
  @HttpCode(200)
  @AnySignedInUser()
  withdraw(@Param('id') id: string, @Param('rid') rid: string, @Req() req: HttpRequest) {
    return this.contracts.withdraw(who(req), id, rid);
  }

  @Post(':id/contract/unlink')
  @HttpCode(200)
  @AnySignedInUser()
  unlink(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.unlink(who(req), id, b);
  }
}

/**
 * The register's side of project links, and the lookups for the contract form. Registered before the report and contract
 * controllers, so these literal routes (/contracts/lookups, /contracts/link-targets, /contracts/handled,
 * /contracts/link-requests/...) are never read as a contract id.
 */
@Controller('contracts')
export class ContractLinksController {
  constructor(private readonly contracts: ProjectContractService) {}

  @Get('lookups')
  @AnySignedInUser()
  lookups(@Req() req: HttpRequest) {
    return this.contracts.lookups(who(req));
  }

  @Get('link-targets')
  @AnySignedInUser()
  linkTargets(@Req() req: HttpRequest) {
    return this.contracts.linkTargets(who(req));
  }

  @Get('handled')
  @AnySignedInUser()
  handled(@Req() req: HttpRequest) {
    return this.contracts.handled(who(req));
  }

  @Post('link-requests/:rid/confirm')
  @HttpCode(200)
  @AnySignedInUser()
  confirm(@Param('rid') rid: string, @Req() req: HttpRequest) {
    return this.contracts.confirm(who(req), rid);
  }

  @Post('link-requests/:rid/decline')
  @HttpCode(200)
  @AnySignedInUser()
  decline(@Param('rid') rid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.decline(who(req), rid, b);
  }

  @Post(':id/links')
  @AnySignedInUser()
  link(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.link(who(req), id, b);
  }
}
