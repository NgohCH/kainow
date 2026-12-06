import { Body, Controller, HttpCode, NotFoundException, Param, Patch, Post, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { isUuid } from './admin.service';
import { ContractsService, NOT_FOUND } from './contracts.service';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException(NOT_FOUND);
  return user;
};
/** A malformed id is treated as absent, so literal routes such as /contracts/me never reach these handlers. */
const id = (v: string): string => {
  if (!isUuid(v)) throw new NotFoundException(NOT_FOUND);
  return v;
};

/**
 * Contract writes (D167). Any signed-in person reaches them; the service decides: register Off, external partners and
 * people who can't see the contract get 404, people who see it but don't handle its category get 403.
 */
@Controller('contracts')
export class ContractsController {
  constructor(private readonly contracts: ContractsService) {}

  @Post()
  @AnySignedInUser()
  create(@Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.create(who(req), body(b));
  }

  @Patch(':id')
  @AnySignedInUser()
  update(@Param('id') cid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.update(who(req), id(cid), body(b));
  }

  @Post(':id/sign')
  @HttpCode(200)
  @AnySignedInUser()
  sign(@Param('id') cid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.sign(who(req), id(cid), body(b));
  }

  @Post(':id/renew')
  @HttpCode(200)
  @AnySignedInUser()
  renew(@Param('id') cid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.renew(who(req), id(cid), body(b));
  }

  @Post(':id/terminate')
  @HttpCode(200)
  @AnySignedInUser()
  terminate(@Param('id') cid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.terminate(who(req), id(cid), body(b));
  }

  @Post(':id/close')
  @HttpCode(200)
  @AnySignedInUser()
  close(@Param('id') cid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.close(who(req), id(cid), body(b));
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @AnySignedInUser()
  withdraw(@Param('id') cid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.withdraw(who(req), id(cid), body(b));
  }

  @Post(':id/obligations')
  @AnySignedInUser()
  addObligation(@Param('id') cid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.addObligation(who(req), id(cid), body(b));
  }

  @Patch(':id/obligations/:oid')
  @AnySignedInUser()
  updateObligation(@Param('id') cid: string, @Param('oid') oid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.updateObligation(who(req), id(cid), id(oid), body(b));
  }

  @Post(':id/obligations/:oid/cancel')
  @HttpCode(200)
  @AnySignedInUser()
  cancelObligation(@Param('id') cid: string, @Param('oid') oid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.cancelObligation(who(req), id(cid), id(oid), body(b));
  }

  @Post(':id/obligations/:oid/done')
  @HttpCode(200)
  @AnySignedInUser()
  markDone(@Param('id') cid: string, @Param('oid') oid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.markDone(who(req), id(cid), id(oid), body(b));
  }

  @Post(':id/obligations/:oid/waive')
  @HttpCode(200)
  @AnySignedInUser()
  waiveObligation(@Param('id') cid: string, @Param('oid') oid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.contracts.waiveObligation(who(req), id(cid), id(oid), body(b));
  }
}
