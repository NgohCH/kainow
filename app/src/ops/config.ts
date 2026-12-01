/** Settings the ops commands read from the environment. Error messages name the variable, never its value. */
export interface OpsConfig {
  databaseUrl: string;
  backupDir: string;
  backupKeyFile: string;
  dbDataDir: string;
  protectedKeyFile: string | null;
  /** What the administrator sees for the backup folder: the host-side path (KAINOW_BACKUP_DIR_LABEL), else /backups. */
  folderLabel: string;
  /**
   * KAINOW_REQUIRE_PROTECTED_KEY=true (as on api and worker, review M6/G05): the drill, restore and restore-source-files
   * refuse to run without a usable protected key; the backup still runs (the database part never waits for it) and warns.
   */
  requireProtectedKey?: boolean;
}

/** Printed when the protected key is required but did not load. No path. */
export const PROTECTED_KEY_REQUIRED =
  'The protected key is required (KAINOW_REQUIRE_PROTECTED_KEY=true) but could not be loaded. Mount it on ops as in INSTALL.md, "Protected key".';
export const PROTECTED_KEY_REQUIRED_BACKUP = `${PROTECTED_KEY_REQUIRED} The backup runs anyway, so the database is still copied.`;

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (v === undefined || v.trim() === '') throw new Error(`${name} must be set.`);
  return v;
}

export function loadOpsConfig(env: NodeJS.ProcessEnv): OpsConfig {
  const label = env.KAINOW_BACKUP_DIR_LABEL?.trim();
  const protectedKey = env.KAINOW_PROTECTED_KEY_FILE?.trim();
  const require = env.KAINOW_REQUIRE_PROTECTED_KEY?.trim() || 'false';
  if (require !== 'true' && require !== 'false') throw new Error('KAINOW_REQUIRE_PROTECTED_KEY must be true or false.');
  return {
    databaseUrl: required(env, 'DATABASE_URL'),
    backupDir: required(env, 'KAINOW_BACKUP_DIR'),
    backupKeyFile: env.KAINOW_BACKUP_KEY_FILE?.trim() || '/run/secrets/kainow-backup.key',
    dbDataDir: env.KAINOW_DB_DATA_DIR?.trim() || '/pgdata',
    protectedKeyFile: protectedKey ? protectedKey : null,
    folderLabel: label ? label : '/backups',
    requireProtectedKey: require === 'true',
  };
}
