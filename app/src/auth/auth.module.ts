import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { Pool } from 'pg';
import { APP_CONFIG, type AppConfig } from '../config';
import { PG_POOL } from '../db/database.module';
import { OperationsState } from '../ops/state';
import { OrganisationState } from '../organisation/state';
import { UsersController } from '../users/users.controller';
import { UsersService } from '../users/users.service';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { createCodeSender } from './code-senders';
import { OidcController, SignInOptionsController } from './oidc/oidc.controller';
import { OidcService } from './oidc/oidc.service';
import { OIDC_ISSUERS, OidcProviders, PRODUCTION_ISSUERS, loopbackIssuers, type OidcIssuers } from './oidc/providers';
import { SignInSettingsController } from './sign-in-settings.controller';
import { SignInSettingsService } from './sign-in-settings.service';
import { CLOCK, CODE_SENDER, type Clock, type CodeSender } from './tokens';

/** Replaceable pieces, so tests can capture codes. */
export interface AuthOptions {
  codeSender?: CodeSender;
  /** Tests only: where Microsoft and Google are (a local fake provider). */
  oidcIssuers?: OidcIssuers;
}

@Module({})
export class AuthModule {
  static register(options: AuthOptions = {}): DynamicModule {
    return {
      module: AuthModule,
      // Global so other modules (project invitations) send email through the same sender.
      global: true,
      controllers: [AuthController, UsersController, SignInSettingsController, OidcController, SignInOptionsController],
      providers: [
        AuthService,
        SignInSettingsService,
        UsersService,
        OrganisationState,
        // Protective read-only mode (spec 7.3), cached for 5 s; the guard asks it before any change.
        { provide: OperationsState, inject: [PG_POOL], useFactory: (pool: Pool) => new OperationsState(pool) },
        { provide: APP_GUARD, useClass: AuthGuard },
        {
          provide: OIDC_ISSUERS,
          inject: [APP_CONFIG],
          useFactory: (config: AppConfig): OidcIssuers =>
            options.oidcIssuers ?? (config.devOidcIssuer ? loopbackIssuers(config.devOidcIssuer) : PRODUCTION_ISSUERS),
        },
        OidcProviders,
        OidcService,
        {
          provide: CODE_SENDER,
          inject: [APP_CONFIG, CLOCK],
          useFactory: (config: AppConfig, clock: Clock) => options.codeSender ?? createCodeSender(config.email, clock),
        },
      ],
      exports: [AuthService, SignInSettingsService, UsersService, CODE_SENDER, OrganisationState, OperationsState],
    };
  }
}
