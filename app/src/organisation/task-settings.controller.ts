import { Body, Controller, Get, NotFoundException, Put, Req } from '@nestjs/common';
import { RequireAction } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { TaskSettingsService } from './task-settings.service';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

@Controller('admin/task-settings')
export class TaskSettingsController {
  constructor(private readonly settings: TaskSettingsService) {}

  @Get()
  @RequireAction('organisation.manage')
  get() {
    return this.settings.get();
  }

  /** { hoursPerDay, importMaxRows, reason } */
  @Put()
  @RequireAction('organisation.manage')
  async update(@Body() b: unknown, @Req() req: HttpRequest) {
    const { reason, ...next } = body(b);
    await this.settings.update(who(req), next, reason);
    return this.settings.get();
  }
}
