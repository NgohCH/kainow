import { Controller, Get, NotFoundException, Param, Query, Req, Res } from '@nestjs/common';
import { AllowedWhenProtective, AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { isUuid } from './admin.service';
import { NOT_FOUND } from './contracts.service';
import { ContractReportService } from './report.service';

interface HttpResponse {
  setHeader(name: string, value: string): void;
}

const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException(NOT_FOUND);
  return user;
};

/**
 * Reading the register (D167, design §11): the menu flag, the report, its CSV and the contract page. Any signed-in person
 * reaches them; the service answers only what they may see. Registered before `ContractsController`, and the literal
 * routes are declared before `:id`, so `/contracts/me` and `/contracts/export.csv` are never read as an id.
 */
@Controller('contracts')
export class ContractReportController {
  constructor(private readonly report: ContractReportService) {}

  /** Answers while the register is Off (`enabled: false`), so the menu can hide the item. */
  @Get('me')
  @AnySignedInUser()
  me(@Req() req: HttpRequest) {
    return this.report.me(who(req));
  }

  @Get('export.csv')
  @AnySignedInUser()
  // GET audit (design §11, §16): the contracts.exported record is kept in protective mode; an export must never go unrecorded.
  @AllowedWhenProtective()
  async exportCsv(@Query() query: Record<string, unknown>, @Req() req: HttpRequest, @Res({ passthrough: true }) res: HttpResponse): Promise<string> {
    const { text, filename } = await this.report.exportCsv(who(req), query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return text;
  }

  @Get()
  @AnySignedInUser()
  list(@Query() query: Record<string, unknown>, @Req() req: HttpRequest) {
    return this.report.list(who(req), query);
  }

  @Get(':id')
  @AnySignedInUser()
  page(@Param('id') id: string, @Req() req: HttpRequest) {
    if (!isUuid(id)) throw new NotFoundException(NOT_FOUND);
    return this.report.page(who(req), id);
  }
}
