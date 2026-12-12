import { useCallback, useEffect, useState } from 'react';
import { ApiError, type Project, api } from '../api.ts';
import { type ProjectAnalysisView, explanationSentence, getProjectAnalysis, inheritanceLines, projectReadOnlyMessage } from '../analysisSettings.ts';
import type { ProjectContractView } from '../contracts.ts';
import { loadProjectContract } from './ProjectContract.tsx';
import type { FinanceSettingsView } from '../finance.ts';
import { plural } from '../format.ts';
import { EXPORT_ROLE_LABEL, effectiveSourceLabel, formatLabel } from '../outputs.ts';
import { authorityText, thresholdsText } from '../resourceScreens.ts';
import { type GlanceRow, YOURS, digestSource, projectGlanceRows } from '../projectSettings.ts';
import { leadDaysText } from '../settings.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { SettingsPage, type SettingsPageItem } from '../ui/SettingsPage.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { ProjectAnalysisSettings } from './AnalysisSettings.tsx';
import { ProjectApprovalsCurrent, ProjectApprovalsForm, useProjectApprovals } from './ApprovalSettings.tsx';
import { DeletionDelegationCurrent, DeletionDelegationForm, showsDeletionDelegation } from './DeleteRestore.tsx';
import { DeliveryHistory } from './Deliveries.tsx';
import { DigestSend } from './DigestSend.tsx';
import { type Act, DepartmentCurrent, DepartmentMove, useDepartmentMove } from './ProjectAccessPanels.tsx';
import { Holidays } from './Holidays.tsx';
import { type Group, NOT_ALLOWED, NOT_EDITOR, NotificationSettingsForm, type ProjectView, SOURCE_TEXT, dayList, digestText } from './NotificationSettings.tsx';
import { useRefreshCalendar } from './ProjectCalendar.tsx';
import { InlineForm } from './ContractForms.tsx';
import { ProjectFinanceSettings } from './ProjectFinanceSettings.tsx';
import { StagesEditor, StagesSummary, stagesEditable } from './ProjectStages.tsx';
import { ProjectOutputSettings, useOutputPolicy, who as outputWho } from './ProjectOutputSettings.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

const COLUMNS: Column<GlanceRow>[] = [
  { key: 'setting', header: 'Setting', cell: (r) => r.setting },
  {
    key: 'value',
    header: 'In force',
    cell: (r) => (
      <span className="label-stack">
        <span>{r.value}</span>
        {r.warning && <StatusLabel meaning="attention" word={r.warning} />}
      </span>
    ),
  },
  { key: 'source', header: 'Comes from', cell: (r) => r.source },
  { key: 'who', header: 'Who may change it', cell: (r) => r.who },
];

interface HolidaysResponse { holidays: Array<{ removedAt: string | null }>; organisationHolidays: unknown[] }

/**
 * Project → Settings (spec 7.6, 7.9): at a glance, every value in force with where it comes from (the organisation or
 * this project) and who may change it; then each setting in its own box, whose form opens in place. Everyone who can
 * read the project sees the values; someone who may not change a setting opens its details and history instead.
 */
/** On a parent (D144): its leadership gets one digest for every sub-project, on this project's schedule. */
export const PARENT_DIGEST_NOTE = 'Digests for the sub-projects follow this setting for the Project Manager, Deputy, Owner and Sponsor.';

export function ProjectSettings({ project, reload, act, showFinance = false }: { project: Project; reload: () => void; act: Act; showFinance?: boolean }) {
  const projectId = project.id;
  const approvals = useProjectApprovals(projectId);
  const department = useDepartmentMove(project);
  // Shared by the Send button and the Email delivery list: a sent digest shows up in the list at once.
  const [deliveriesKey, setDeliveriesKey] = useState(0);
  const roles = project.myRoles;
  const isEmailManager = roles.some((r) => r === 'pm' || r === 'owner' || r === 'sponsor');
  const showsDeletion = showsDeletionDelegation(project);
  const mayDelegate = roles.some((r) => r === 'owner' || r === 'sponsor');
  const [notices, setNotices] = useState<ProjectView | null>(null);
  const [holidays, setHolidays] = useState<{ own: number; organisation: number } | null>(null);
  const [analysis, setAnalysis] = useState<ProjectAnalysisView | null>(null);
  const [finance, setFinance] = useState<FinanceSettingsView | null>(null);
  // Contract management exists only while the register is On (404 otherwise, and for external partners): then no row.
  const [contract, setContract] = useState<ProjectContractView | null>(null);
  const [contractNotice, setContractNotice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { policy: outputs, reload: reloadOutputs } = useOutputPolicy(projectId);
  const refreshCalendar = useRefreshCalendar();

  const load = useCallback(() => {
    api.get<ProjectView>(`/projects/${projectId}/notification-settings`).then(setNotices, (e) => setError(errText(e)));
    api.get<HolidaysResponse>(`/projects/${projectId}/holidays`).then(
      (h) => setHolidays({ own: h.holidays.filter((x) => !x.removedAt).length, organisation: h.organisationHolidays.length }),
      () => setHolidays(null),
    );
    getProjectAnalysis(projectId).then(setAnalysis, () => setAnalysis(null));
    // Finance settings are shown to the managing roles only; anyone else is answered 403 or 404 and sees no finance row.
    loadProjectContract(projectId).then(setContract, () => setContract(null));
    if (showFinance) api.get<FinanceSettingsView>(`/projects/${projectId}/settings/finance`).then(setFinance, () => setFinance(null));
  }, [projectId, showFinance]);
  useEffect(load, [load]);
  const reloadAll = useCallback(() => {
    load();
    reloadOutputs();
  }, [load, reloadOutputs]);

  const whoFor = (g: Group) => (!notices ? '' : notices.canEdit[g] ? YOURS : notices.delegation[g] ? NOT_EDITOR : NOT_ALLOWED);
  const rows: GlanceRow[] = [];
  if (notices) {
    const s = notices.sources;
    rows.push(
      { key: 'dayCounting', setting: 'Day counting', value: notices.dayCounting === 'working' ? 'Working Days' : 'Calendar Days', source: SOURCE_TEXT[s.dayCounting], who: whoFor('calendar') },
      { key: 'weekdays', setting: 'Working weekdays', value: dayList(notices.weekdays), source: SOURCE_TEXT[s.weekdays], who: whoFor('calendar') },
    );
    if (holidays) {
      rows.push({
        key: 'holidays',
        setting: 'Holidays',
        value: `${holidays.organisation} from the organisation, ${holidays.own} set for this project`,
        source: 'The organisation and this project',
        who: whoFor('calendar'),
      });
    }
    rows.push(
      { key: 'leadDays', setting: 'Reminder days before the due date', value: leadDaysText(notices.leadDays), source: SOURCE_TEXT[s.leadDays], who: whoFor('timings') },
      { key: 'escalation', setting: 'Escalation delay after the due date', value: plural(notices.escalationDays, 'day'), source: SOURCE_TEXT[s.escalationDays], who: whoFor('timings') },
      { key: 'digest', setting: 'Action-item email schedule', value: digestText(notices.digest), source: digestSource(notices.digest !== null, notices.delegation.digest), who: whoFor('digest') },
    );
  }
  if (analysis) {
    const from = inheritanceLines(analysis);
    const whoA = projectReadOnlyMessage(analysis) ?? YOURS;
    rows.push(
      { key: 'automatic', setting: 'Automatic analysis', value: analysis.automatic ? 'On' : 'Off', source: from.automatic, who: whoA },
      { key: 'quiet', setting: 'Quiet period before analysis', value: `${analysis.quietMinutes} minutes`, source: from.quietMinutes, who: whoA },
    );
  }
  if (outputs) {
    const d = outputs.destination;
    rows.push(
      {
        key: 'destination',
        setting: 'Output destination',
        value: d ? d.label : 'None chosen: outputs cannot be filed yet',
        warning: d?.needsNewLocation ? 'No longer approved: choose another destination' : d?.libraryWarning ?? undefined,
        source: effectiveSourceLabel(outputs.sources.destination),
        who: outputWho(outputs.editable.destination),
      },
      { key: 'formatsIn', setting: 'Formats it accepts (notes and documents)', value: outputs.formats.input.map((f) => formatLabel(f.format)).join(', ') || 'None', source: effectiveSourceLabel(outputs.sources.formats.input), who: outputWho(outputs.editable.formats) },
      { key: 'formatsOut', setting: 'Formats it makes (outputs)', value: outputs.formats.output.map((f) => formatLabel(f.format)).join(', ') || 'None', source: effectiveSourceLabel(outputs.sources.formats.output), who: outputWho(outputs.editable.formats) },
      {
        key: 'exportRoles',
        setting: 'Who may export',
        value: outputs.exportRoles.map((r) => EXPORT_ROLE_LABEL[r] ?? r).join(', ') || 'Nobody',
        source: `${effectiveSourceLabel(outputs.sources.exportRoles)}. Exports also need the Administrator to allow project exports`,
        who: outputWho(outputs.editable.exportRoles),
      },
    );
  }
  if (finance) {
    const f = finance.settings;
    const whoF = authorityText(finance);
    rows.push(
      { key: 'tracking', setting: 'Financial tracking', value: f.tracking === 'enabled' ? 'Enabled' : 'Not required', source: 'Set for this project', who: whoF },
      { key: 'currency', setting: 'Reporting currency', value: f.currency ?? 'Not chosen', source: f.currency ? 'Set for this project' : `Organisation default: ${finance.organisation.defaultCurrency}`, who: finance.currencyFixed ? 'Fixed once figures exist.' : whoF },
      { key: 'thresholds', setting: 'Budget warnings', value: `${finance.effective.thresholds[0]}% and ${finance.effective.thresholds[1]}%`, source: finance.effective.inherited ? 'From the organisation' : 'Set for this project', who: whoF },
      {
        key: 'readers',
        setting: 'Who can read financial detail',
        value: ['Project Manager, Deputies, Owner and Sponsors', ...(f.membersRead ? ['Members'] : []), ...(f.grantsRead ? ['Audit and oversight holders'] : [])].join('; '),
        source: 'Set for this project',
        who: whoF,
      },
    );
  }

  if (contract) {
    rows.push({ key: 'contract', setting: 'Contract management', value: contract.required ? 'Required' : 'Not required', source: 'Set for this project', who: contract.mayEdit ? YOURS : 'The Project Manager or a Deputy changes it.' });
  }

  const allRows = projectGlanceRows({
    existing: rows,
    approvals: approvals.policy ? { effective: approvals.policy.effective, own: approvals.policy.own !== null, mayEdit: approvals.policy.mayEdit } : null,
    department: project.isAdmin ? { name: project.owningDepartment.name, mayEdit: true } : null,
    recordDeletion: showsDeletion ? { delegated: Boolean(project.recordDeletionDelegation), mayEdit: mayDelegate } : null,
  });

  const loading = !notices && !error;
  const glance = (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      <DataTable caption="Settings in force for this project" columns={COLUMNS} rows={allRows} rowKey={(r) => r.key} loading={loading} empty="No settings could be read." />
    </>
  );

  const anyNotice = notices ? notices.canEdit.calendar || notices.canEdit.timings || notices.canEdit.digest : false;
  const items: SettingsPageItem[] = [
    {
      key: 'reminders',
      title: 'Calendar, reminders and the action-item email',
      opener: anyNotice ? undefined : 'Details',
      current: notices ? (
        <p>
          {notices.dayCounting === 'working' ? 'Working Days' : 'Calendar Days'}; reminders {leadDaysText(notices.leadDays)} days before the due date; escalation after {plural(notices.escalationDays, 'day')}; action-item email: {digestText(notices.digest)}.
          {project.isParent && <span className="hint"> {PARENT_DIGEST_NOTE}</span>}
        </p>
      ) : <p className="loading">Loading</p>,
      form: () => <NotificationSettingsForm projectId={projectId} onSaved={reloadAll} />,
    },
    {
      key: 'holidays',
      title: 'Holidays',
      opener: notices?.canEdit.calendar ? undefined : 'Details',
      current: <p>{holidays ? `${plural(holidays.own, 'holiday')} set for this project, ${holidays.organisation} from the organisation.` : 'Loading'}</p>,
      form: () => (
        <Holidays
          projectId={projectId}
          bare
          canEdit={Boolean(notices?.canEdit.calendar)}
          notice={notices && !notices.delegation.calendar ? NOT_ALLOWED : null}
          onChanged={() => {
            refreshCalendar();
            load();
          }}
        />
      ),
    },
    {
      key: 'stages',
      title: 'Stages',
      opener: stagesEditable(project) ? undefined : 'Details',
      current: <StagesSummary project={project} />,
      form: () => <StagesEditor project={project} reload={reload} />,
    },
    {
      key: 'analysis',
      title: 'Automatic analysis',
      opener: analysis && analysis.canEdit ? undefined : 'Details',
      current: <p>{analysis ? explanationSentence(analysis) : 'Loading'}</p>,
      form: () => <ProjectAnalysisSettings projectId={projectId} bare onSaved={load} />,
    },
    {
      key: 'outputs',
      title: 'Outputs',
      opener: outputs && (outputs.editable.destination || outputs.editable.formats || outputs.editable.exportRoles) ? undefined : 'Details',
      current: <p>{outputs ? `Destination: ${outputs.destination?.label ?? 'none chosen'}. Who may export: ${outputs.exportRoles.map((r) => EXPORT_ROLE_LABEL[r] ?? r).join(', ') || 'nobody'}.` : 'Loading'}</p>,
      form: (close) => <ProjectOutputSettings projectId={projectId} bare onSaved={reloadAll} onClose={close} />,
    },
  ];
  if (showFinance && finance) {
    items.push({
      key: 'finance',
      title: 'Finance',
      opener: finance.editable ? undefined : 'Details',
      current: (
        <p>
          Financial tracking: {finance.settings.tracking === 'enabled' ? `Enabled, in ${finance.settings.currency ?? 'no currency yet'}` : 'Not required'}. {thresholdsText(finance.effective)}
        </p>
      ),
      form: () => <ProjectFinanceSettings projectId={projectId} bare onSaved={load} />,
    });
  }

  if (contract) {
    items.push({
      key: 'contract',
      title: 'Contract management',
      opener: contract.mayEdit ? undefined : 'Details',
      current: (
        <>
          <p>Contract management: {contract.required ? 'Required' : 'Not required'}. {contract.required ? 'The project shows a Contract section on its Overview.' : 'The Contract section is hidden. A link already made is kept.'}</p>
          <StatusRegion>{contractNotice && <Notice tone="success" live={false}>{contractNotice}</Notice>}</StatusRegion>
        </>
      ),
      form: (close) =>
        contract.mayEdit ? (
          <ContractSettingForm
            required={contract.required}
            projectId={projectId}
            onDone={(n) => {
              setContractNotice(n);
              close();
              load();
            }}
            onCancel={close}
          />
        ) : (
          <p className="meta">Only the Project Manager or a Deputy changes this, and only while the project is open.</p>
        ),
    });
  }

  // The settings that used to sit at the end of the Overview, with the same people seeing them as before.
  items.push({
    key: 'approvals',
    title: 'Approvals',
    readOnly: !approvals.policy?.mayEdit,
    current: <ProjectApprovalsCurrent state={approvals} />,
    form: (close) => <ProjectApprovalsForm state={approvals} onDone={close} />,
  });
  if (project.isAdmin) {
    items.push({
      key: 'department',
      title: 'Owning department',
      current: <DepartmentCurrent project={project} act={act} state={department} />,
      form: (close) => <DepartmentMove project={project} act={act} state={department} onDone={close} />,
    });
  }
  if (showsDeletion) {
    items.push({
      key: 'record-deletion',
      title: 'Record deletion',
      opener: project.recordDeletionDelegation ? 'Take back record deletion' : 'Allow the Project Manager to delete records',
      readOnly: !mayDelegate,
      current: <DeletionDelegationCurrent project={project} />,
      form: (close) => <DeletionDelegationForm project={project} act={act} onDone={close} />,
    });
  }
  if (isEmailManager) {
    items.push({
      key: 'action-item-email',
      title: 'Action-item email',
      readOnly: true,
      current: (
        <>
          {project.status === 'active' && <DigestSend bare projectId={projectId} onSent={() => setDeliveriesKey((n) => n + 1)} />}
          <h4>Email delivery</h4>
          <DeliveryHistory path={`/projects/${projectId}/deliveries`} reloadKey={deliveriesKey} captionHidden />
        </>
      ),
      form: () => null,
    });
  }

  return <SettingsPage glance={glance} settings={items} />;
}

/** Not required or Required for this project, with the reason the history keeps. */
function ContractSettingForm({ required, projectId, onDone, onCancel }: { required: boolean; projectId: string; onDone: (n: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(required ? 'required' : 'not_required');
  return (
    <InlineForm
      label="Contract management"
      submitText="Save"
      reasonLabel="Reason for the change"
      run={async (reason) => {
        await api.put(`/projects/${projectId}/contract/settings`, { required: value === 'required', reason });
        return `Contract management is now ${value === 'required' ? 'Required' : 'Not required'}.`;
      }}
      onDone={onDone}
      onCancel={onCancel}
    >
      <label>
        Contract management
        <select value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="not_required">Not required</option>
          <option value="required">Required</option>
        </select>
      </label>
    </InlineForm>
  );
}
