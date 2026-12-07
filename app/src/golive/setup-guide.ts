// The Administrator's setup guide (D173): from "Finish setup" to go-live, in the four stages of PREFLIGHT.md.
// Pure: every state is worked out from inputs that the service reads (the go-live checklist's conditions and steps,
// backup and storage signals, AI settings and the guide's own two confirmations). Nothing here reads a database.
import type { StorageLevel } from '../ops/levels';
import type { BackupStatus, FirstBackupDue } from '../ops/status';

export type Stage = 'install' | 'fourteen_days' | 'in_kainow' | 'go_live';
export type LineKind = 'auto' | 'checklist_confirm' | 'guide_confirm' | 'optional';

/** The two lines only a person can know; kept in setup_guide_confirmations. */
export const CONFIRM_KEYS = ['key_copies', 'https'] as const;
export type ConfirmKey = (typeof CONFIRM_KEYS)[number];
export const isConfirmKey = (k: string): k is ConfirmKey => (CONFIRM_KEYS as readonly string[]).includes(k);

export interface Confirmation { by: { id: string; name: string }; at: Date; note: string | null }

export interface GuideInput {
  closedAt: Date | null;
  /** The go-live checklist's conditions() at this moment. */
  holds: Record<string, boolean>;
  /** golive_steps by key: done is a tick (by Kainow or a person), skipped a person's skip. */
  steps: Record<string, { done: boolean; skipped: boolean }>;
  custodianRecorded: boolean;
  everSucceeded: boolean;
  backupStatus: BackupStatus;
  storageWorst: StorageLevel;
  firstBackup: FirstBackupDue;
  aiApprovedModel: boolean;
  aiLimitsSaved: boolean;
  confirmations: Partial<Record<ConfirmKey, Confirmation>>;
}

export interface GuideLine {
  key: string; stage: Stage; kind: LineKind; text: string; explanation: string; link: string; linkText: string;
  done: boolean; skipped: boolean;
  confirmedBy?: { id: string; name: string }; confirmedAt?: string; note?: string | null;
  /** real_use only: which of department, users and project are still missing. */
  missing?: string[];
  /** What the Administrator does next on a line Kainow cannot tick from here. */
  waiting?: string;
}

export interface GuideView {
  closedAt: string | null;
  firstBackup: { phase: FirstBackupDue['phase']; dueBy: string | null; daysLeft: number | null } | null;
  done: number;
  total: number;
  lines: GuideLine[];
}

interface LineDef { key: string; stage: Stage; kind: LineKind; text: string; explanation: string; link: string; linkText: string }

const INSTALL = (section: string): string => `INSTALL.md, the section on ${section}`;

/** Order and keys are fixed. Lines with a link starting `#/` open that page; any other link names an INSTALL.md section. */
export const LINES: readonly LineDef[] = [
  { key: 'database_account', stage: 'install', kind: 'auto', text: 'Kainow runs on its own limited database account', explanation: 'api and worker log in as kainow_app, which cannot rewrite or erase the audit trail. Kainow checks this itself.', link: INSTALL('The database accounts'), linkText: '' },
  { key: 'protected_key', stage: 'install', kind: 'auto', text: 'The protected key is installed on api and worker', explanation: 'Without it AI keys cannot be saved and quarantined files cannot be opened. Kainow checks this itself.', link: INSTALL('Protected key'), linkText: '' },
  { key: 'key_copies', stage: 'install', kind: 'guide_confirm', text: 'Recovery copies of the protected key and the backup key are with the recovery custodian', explanation: 'Kept apart from the server, the backups and each other. Kainow cannot see this, so you confirm it.', link: INSTALL('Recovery custodian'), linkText: '' },
  { key: 'first_backup', stage: 'fourteen_days', kind: 'auto', text: 'The first backup succeeded', explanation: 'A new installation has 14 days for its first backup. Updates are refused until a backup succeeds.', link: INSTALL('Backups'), linkText: '' },
  { key: 'schedule', stage: 'fourteen_days', kind: 'auto', text: 'Daily backups and the storage check run on schedule', explanation: 'Kainow ticks this when a backup succeeded in the last 24 hours and every disk has a reading.', link: INSTALL('Backups'), linkText: '' },
  { key: 'drill', stage: 'fourteen_days', kind: 'auto', text: 'A restore drill passed', explanation: 'A drill proves a backup can be restored. The go-live checklist ticks its backups step only after one.', link: INSTALL('Backups'), linkText: '' },
  { key: 'updater', stage: 'fourteen_days', kind: 'auto', text: 'The updater ran in the last 24 hours', explanation: 'The updater installs releases an Administrator approves. Kainow ticks this once it has run on a release.', link: INSTALL('Updates'), linkText: '' },
  { key: 'organisation', stage: 'in_kainow', kind: 'auto', text: 'Your organisation is registered', explanation: 'Its name, email domains and a department. Done when you chose Finish setup.', link: '#/organisation', linkText: 'Open Organisation' },
  { key: 'second_admin', stage: 'in_kainow', kind: 'auto', text: 'A second Enterprise Administrator', explanation: 'With two, the organisation is never locked out if one is unavailable.', link: '#/people', linkText: 'Open Administrators' },
  { key: 'recovery', stage: 'in_kainow', kind: 'checklist_confirm', text: 'Recovery custodian recorded and recovery tested on the server', explanation: 'Record the custodian on the Organisation page, then test recover-admin --dry-run on the server.', link: '#/organisation', linkText: 'Open Organisation' },
  { key: 'mailbox', stage: 'in_kainow', kind: 'checklist_confirm', text: 'The Microsoft 365 sender mailbox, with an auto-reply', explanation: 'Kainow sends from it; an auto-reply says it is not monitored. On SMTP, mark it done on the go-live checklist with a note saying so.', link: '#/go-live', linkText: 'Open the go-live checklist' },
  { key: 'test_email', stage: 'in_kainow', kind: 'checklist_confirm', text: 'A test email arrived', explanation: 'Send a test email, wait until it shows as sent, then check it reached the inbox.', link: '#/deliveries', linkText: 'Open Email delivery' },
  { key: 'calendar', stage: 'in_kainow', kind: 'checklist_confirm', text: "Working weekdays and this year's holidays", explanation: 'Reminders and due dates follow the working days, so the weekdays and holidays must be right.', link: '#/notifications-settings', linkText: 'Open Reminders and email' },
  { key: 'ai', stage: 'in_kainow', kind: 'auto', text: 'AI: an approved model and the spending limits', explanation: 'Until both are saved every AI request is refused. This does not hold up go-live.', link: '#/ai', linkText: 'Open AI' },
  { key: 'signin', stage: 'in_kainow', kind: 'optional', text: 'Microsoft sign-in (optional)', explanation: 'Staff sign in with their Microsoft account. Without it everyone signs in with an emailed code.', link: '#/settings/sign-in', linkText: 'Open Sign-in' },
  { key: 'logos', stage: 'in_kainow', kind: 'optional', text: 'Logos (optional)', explanation: 'Logos appear on sign-in and on exported documents.', link: '#/organisation', linkText: 'Open Organisation' },
  { key: 'storage', stage: 'in_kainow', kind: 'optional', text: 'Storage in SharePoint or OneDrive (optional)', explanation: 'Kainow keeps source files and filed outputs in your own SharePoint or OneDrive.', link: '#/storage', linkText: 'Open Storage' },
  { key: 'real_use', stage: 'go_live', kind: 'auto', text: 'A real department, real users and the first real project', explanation: 'The last steps of the go-live checklist. It closes by itself once everything needed is done.', link: '#/go-live', linkText: 'Open the go-live checklist' },
  { key: 'https', stage: 'go_live', kind: 'guide_confirm', text: "HTTPS works at Kainow's address, and the firewall and network are signed off", explanation: 'By whoever is responsible for your network. Kainow cannot see this, so you confirm it.', link: INSTALL('What this does and does not protect'), linkText: '' },
];

export const GUIDE_MSG = {
  closed: 'The go-live checklist is closed.',
  noteLong: 'A note can be at most 200 characters.',
  already: 'This is already confirmed.',
  notConfirmed: 'This is not confirmed.',
} as const;

const TICK_ON_CHECKLIST = 'Mark it done on the go-live checklist once it is true.';
const CUSTODIAN_RECORDED = 'Custodian recorded. Test recover-admin --dry-run on the server, then mark step 5 done on the go-live checklist.';
const REAL_USE: readonly [string, string][] = [['department', 'a department'], ['users', 'real users'], ['project', 'the first project']];

export function buildGuide(i: GuideInput): GuideView {
  const step = (k: string) => i.steps[k] ?? { done: false, skipped: false };
  const lines = LINES.map((d): GuideLine => {
    const l: GuideLine = { ...d, done: false, skipped: false };
    switch (d.key) {
      case 'database_account': case 'protected_key': case 'organisation': case 'second_admin':
        l.done = i.holds[d.key] === true; break;
      case 'first_backup': l.done = i.everSucceeded; break;
      case 'schedule': l.done = i.backupStatus === 'healthy' && i.storageWorst !== 'unknown'; break;
      case 'drill': l.done = i.holds.backups === true; break;
      case 'updater': l.done = i.holds.updates === true; break;
      case 'ai': l.done = i.aiApprovedModel && i.aiLimitsSaved; break;
      case 'real_use':
        l.missing = REAL_USE.filter(([k]) => !step(k).done).map(([, words]) => words);
        l.done = l.missing.length === 0;
        break;
      default:
        if (d.kind === 'checklist_confirm' || d.kind === 'optional') {
          l.done = step(d.key).done;
          if (d.kind === 'optional') l.skipped = step(d.key).skipped;
          if (d.kind === 'checklist_confirm' && !l.done) l.waiting = d.key === 'recovery' && i.custodianRecorded ? CUSTODIAN_RECORDED : TICK_ON_CHECKLIST;
        } else if (d.kind === 'guide_confirm') {
          const c = i.confirmations[d.key as ConfirmKey];
          l.done = !!c;
          if (c) { l.confirmedBy = c.by; l.confirmedAt = c.at.toISOString(); l.note = c.note; }
        }
    }
    return l;
  });
  const counted = lines.filter((l) => l.kind !== 'optional');
  const fb = i.firstBackup;
  return {
    closedAt: i.closedAt ? i.closedAt.toISOString() : null,
    firstBackup: i.everSucceeded ? null : { phase: fb.phase, dueBy: fb.dueBy ? fb.dueBy.toISOString() : null, daysLeft: fb.daysLeft },
    done: counted.filter((l) => l.done).length,
    total: counted.length,
    lines,
  };
}
