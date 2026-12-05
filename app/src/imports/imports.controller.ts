import { BadRequestException, Controller, Get, HttpCode, NotFoundException, Param, Post, Req, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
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
  constructor(private readonly imports: ImportsService) {}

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
}
