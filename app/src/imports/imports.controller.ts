import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Req, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { ImportBatchesService } from './authorise';
import { ImportsService } from './imports.service';
import { MAX_IMPORT_BYTES } from './parse';

const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** One small file, in memory. A file past 2 MB is refused by the reader with its own message; this only guards memory. */
const upload = FileInterceptor('file', {
  storage: memoryStorage(),
  limits: { fileSize: MAX_IMPORT_BYTES * 2, files: 1, fields: 5, fieldSize: 64 * 1024, parts: 8 },
});

type Uploaded = { originalname: string; buffer: Buffer } | undefined;
const needFile = (f: Uploaded): { originalname: string; buffer: Buffer } => {
  if (!f) throw new BadRequestException('Choose a file to import.');
  return f;
};

/** Importing a task list in the first 24 hours of a project (D161). Access is decided per project inside the service. */
@Controller('projects/:id/imports')
export class ImportsController {
  constructor(
    private readonly imports: ImportsService,
    private readonly batches: ImportBatchesService,
  ) {}

  /** The project's imports, most recent first, with what each still needs (D161). */
  @Get()
  @AnySignedInUser()
  list(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.batches.list(who(req), id);
  }

  @Get('window')
  @AnySignedInUser()
  window(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.imports.window(who(req), id);
  }

  @Get('template')
  @AnySignedInUser()
  async template(@Param('id') id: string, @Req() req: HttpRequest, @Res({ passthrough: true }) res: { setHeader: (k: string, v: string) => void }) {
    const file = await this.imports.template(who(req), id);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="task-list-template.xlsx"');
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(file);
  }

  /** Multipart `file` (.xlsx or .csv) → the rows as checked; nothing is written. */
  @Post('preview')
  @AnySignedInUser()
  @HttpCode(200)
  @UseInterceptors(upload)
  preview(@Param('id') id: string, @UploadedFile() file: Uploaded, @Req() req: HttpRequest) {
    return this.imports.preview(who(req), id, needFile(file));
  }

  /** Multipart `file` → one batch of proposals for the project's approvers to authorise (Task 8). */
  @Post()
  @AnySignedInUser()
  @HttpCode(201)
  @UseInterceptors(upload)
  create(@Param('id') id: string, @UploadedFile() file: Uploaded, @Req() req: HttpRequest) {
    return this.imports.create(who(req), id, needFile(file));
  }

  /** { leaveOut: proposalId[] } by an Owner or Sponsor: every other waiting row of the batch, in one transaction. */
  @Post(':batchId/authorise')
  @AnySignedInUser()
  @HttpCode(200)
  authorise(@Param('id') id: string, @Param('batchId') batchId: string, @Body() body: Record<string, unknown>, @Req() req: HttpRequest) {
    return this.batches.authorise(who(req), id, batchId, body ?? {});
  }

  /** { reason } by the importer, the Project Manager or a Deputy: "Withdraw this import". */
  @Post(':batchId/withdraw')
  @AnySignedInUser()
  @HttpCode(200)
  withdraw(@Param('id') id: string, @Param('batchId') batchId: string, @Body() body: Record<string, unknown>, @Req() req: HttpRequest) {
    return this.batches.withdrawBatch(who(req), id, batchId, body ?? {});
  }
}

/** Correcting or withdrawing one imported row before it is authorised (calls 5 and 6). */
@Controller('proposals/:id')
export class ImportProposalsController {
  constructor(private readonly batches: ImportBatchesService) {}

  /** { terms, reason } by the Project Manager, Owner or a Sponsor, on a pending imported row only. */
  @Post('correct')
  @AnySignedInUser()
  @HttpCode(200)
  correct(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: HttpRequest) {
    return this.batches.correct(who(req), id, body ?? {});
  }

  /** { reason } by the importer, the Project Manager or a Deputy, on a pending imported row only. */
  @Post('withdraw')
  @AnySignedInUser()
  @HttpCode(200)
  withdraw(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: HttpRequest) {
    return this.batches.withdrawOne(who(req), id, body ?? {});
  }
}
