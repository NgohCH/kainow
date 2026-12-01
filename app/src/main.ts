import 'reflect-metadata';
import { createApp } from './bootstrap';
import type { Pool } from 'pg';
import { appUrlWarning, loadConfig } from './config';
import { PG_POOL } from './db/database.module';
import { startMonitorTicker } from './ops/monitor';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const warning = appUrlWarning(process.env);
  if (warning) console.warn(warning);
  const app = await createApp(config);
  app.enableShutdownHooks();
  await app.listen(config.port);
  // Monitoring (review M8): the API notices a stopped worker, which cannot report itself (ops/monitor.ts).
  startMonitorTicker(app.get<Pool>(PG_POOL));
  console.log(`kainow api listening on ${config.port}`);
}

bootstrap().catch((err: unknown) => {
  console.error('API failed to start:', err instanceof Error ? err.message : err);
  process.exit(1);
});
