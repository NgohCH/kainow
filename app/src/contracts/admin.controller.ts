import { Body, Controller, Get, NotFoundException, Param, Patch, Post, Put, Req, HttpCode } from '@nestjs/common';
import { RequireAction } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { ContractAdminService } from './admin.service';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A malformed id is treated as absent. */
const id = (v: string): string => {
  if (!UUID.test(v)) throw new NotFoundException();
  return v;
};

@Controller('admin/contracts')
export class ContractAdminController {
  constructor(private readonly admin: ContractAdminService) {}

  @Get('settings')
  @RequireAction('contracts.manage')
  settings() {
    return this.admin.getSettings();
  }

  /** { settings: { enabled?, obligationDays?, noticeDays?, expiringDays?, overdueHandlerDays? }, reason } */
  @Put('settings')
  @RequireAction('contracts.manage')
  async updateSettings(@Body() b: unknown, @Req() req: HttpRequest) {
    const { settings, reason } = body(b);
    await this.admin.updateSettings(who(req), settings, reason);
    return this.admin.getSettings();
  }

  @Get()
  @RequireAction('contracts.manage')
  overview() {
    return this.admin.overview();
  }

  @Post('categories')
  @RequireAction('contracts.manage')
  createCategory(@Body() b: unknown, @Req() req: HttpRequest) {
    return this.admin.createCategory(who(req), body(b));
  }

  @Patch('categories/:id')
  @RequireAction('contracts.manage')
  updateCategory(@Param('id') cid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.admin.updateCategory(who(req), id(cid), body(b));
  }

  @Post('groups')
  @RequireAction('contracts.manage')
  createGroup(@Body() b: unknown, @Req() req: HttpRequest) {
    return this.admin.createGroup(who(req), body(b));
  }

  @Patch('groups/:id')
  @RequireAction('contracts.manage')
  renameGroup(@Param('id') gid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.admin.renameGroup(who(req), id(gid), body(b));
  }

  @Post('groups/:id/members')
  @RequireAction('contracts.manage')
  addMember(@Param('id') gid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.admin.addMember(who(req), id(gid), body(b));
  }

  @Post('groups/:id/members/:userId/remove')
  @HttpCode(200)
  @RequireAction('contracts.manage')
  removeMember(@Param('id') gid: string, @Param('userId') uid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.admin.removeMember(who(req), id(gid), id(uid), body(b));
  }

  @Post('groups/:id/rights')
  @RequireAction('contracts.manage')
  addRight(@Param('id') gid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.admin.addRight(who(req), id(gid), body(b));
  }

  @Post('groups/:id/rights/:rightId/remove')
  @HttpCode(200)
  @RequireAction('contracts.manage')
  removeRight(@Param('id') gid: string, @Param('rightId') rid: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.admin.removeRight(who(req), id(gid), id(rid), body(b));
  }
}
