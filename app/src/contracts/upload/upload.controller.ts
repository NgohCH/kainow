import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AnySignedInUser } from '../../auth/access';
import type { HttpRequest } from '../../auth/auth.guard';
import type { AuthUser } from '../../auth/tokens';
import { MAX_IMPORT_BYTES } from '../../imports/parse';
import { NOT_FOUND } from '../contracts.service';
import { ContractUploadService, type UploadedWorkbook } from './upload.service';

interface HttpResponse {
  setHeader(name: string, value: string): void;
}

const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException(NOT_FOUND);
  return user;
};

/** One small file, in memory. A file past 2 MB is refused by the reader with its own message; this only guards memory. */
const upload = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: { fileSize: MAX_IMPORT_BYTES * 2, files: 1, fields: 5, fieldSize: 64 * 1024, parts: 8 },
});

function sendXlsx(res: HttpResponse, filename: string, bytes: Buffer): StreamableFile {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  return new StreamableFile(bytes);
}

/**
 * Uploading contracts from a spreadsheet (D185). Any signed-in person reaches these routes; the service decides, before it
 * looks at the file: register Off and external partners get 404, people who handle no category get 403.
 */
@Controller('contracts/uploads')
export class ContractUploadController {
  constructor(private readonly uploads: ContractUploadService) {}

  @Get('template')
  @AnySignedInUser()
  async template(@Req() req: HttpRequest, @Res({ passthrough: true }) res: HttpResponse) {
    return sendXlsx(res, 'contracts-template.xlsx', await this.uploads.template(who(req)));
  }

  /** The person's own uploads of the last 7 days. */
  @Get()
  @AnySignedInUser()
  async recent(@Req() req: HttpRequest) {
    return { uploads: await this.uploads.recent(who(req)) };
  }

  /** Multipart `file` → every row as checked; nothing is written. */
  @Post('preview')
  @AnySignedInUser()
  @HttpCode(200)
  @UseInterceptors(upload)
  preview(@UploadedFile() file: UploadedWorkbook | undefined, @Req() req: HttpRequest) {
    return this.uploads.preview(who(req), file);
  }

  /** Multipart `file` → an .xlsx of the rows that need fixing; nothing is written. */
  @Post('fixes')
  @AnySignedInUser()
  @HttpCode(200)
  @UseInterceptors(upload)
  async fixes(@UploadedFile() file: UploadedWorkbook | undefined, @Req() req: HttpRequest, @Res({ passthrough: true }) res: HttpResponse) {
    return sendXlsx(res, 'contracts-to-fix.xlsx', await this.uploads.fixes(who(req), file));
  }

  /** Multipart `file`, and `check` from its preview → the ready contracts, saved together or not at all. */
  @Post()
  @AnySignedInUser()
  @HttpCode(201)
  @UseInterceptors(upload)
  save(@UploadedFile() file: UploadedWorkbook | undefined, @Query('check') check: unknown, @Req() req: HttpRequest) {
    return this.uploads.save(who(req), file, check);
  }

  /** `{ reason }` → every contract of the upload withdrawn, or none. */
  @Post(':id/undo')
  @AnySignedInUser()
  @HttpCode(200)
  undo(@Param('id') id: string, @Body() body: { reason?: unknown } | undefined, @Req() req: HttpRequest) {
    return this.uploads.undo(who(req), id, body?.reason);
  }
}
