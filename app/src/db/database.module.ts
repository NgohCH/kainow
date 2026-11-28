import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import { APP_CONFIG, type AppConfig } from '../config';

export const PG_POOL = Symbol('PG_POOL');

@Injectable()
class PoolShutdown implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [APP_CONFIG],
      // JIT off for the API's connections, as the sweeps already turn it off for theirs. Its estimates on a parent with
      // 300 sub-projects and 150,000 copies made PostgreSQL compile the leadership's Home, grid and dashboard queries
      // first, which took longer than running them (D144: the figures query 3.6 s with JIT, 0.3 s without).
      useFactory: (config: AppConfig) => new Pool({ connectionString: config.databaseUrl, options: '-c jit=off' }),
    },
    PoolShutdown,
  ],
  exports: [PG_POOL],
})
export class DatabaseModule {}
