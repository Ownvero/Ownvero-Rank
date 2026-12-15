import { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import { apiFetch, type ProjectRecord } from '../api.js';

interface GovernanceState {
  emergencySuspended: boolean;
  emergencySuspendedAt: string | null;
  emergencySuspendReason: string | null;
  requireDualApproval: boolean;
}

type ProjectGrant = {
  id: string;
  projectId: string;
  projectName: string;
  userId: string;
  userEmail: string;
  userName: string;
  role: string;
};

interface MemberSummary {
  userId: string;
  email: string;
  name: string;
  role: string;
  projectScoped?: boolean;
}

export function EmergencySuspensionCard({
  isOwner,
  onChanged,
}: {
  isOwner: boolean;
  onChanged?: () => Promise<void>;
}) {
  const [state, setState] = useState<GovernanceState | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  const load = async () => {
    try {
      const data = await apiFetch<GovernanceState>('/api/admin/governance');
      setState(data);
    } catch {
      // ignore if viewer lacks admin endpoint visibility
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (!state) return null;

  async function suspend() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<GovernanceState & { pausedSchedules: number; cancelledJobs: number }>('/api/admin/emergency-suspend', {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setState(res);
      setReason('');
      setNotice({ status: 'info', text: `Workspace suspended · ${res.pausedSchedules} schedules paused, ${res.cancelledJobs} queued jobs cancelled.` });
      await onChanged?.();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to suspend workspace.' });
    } finally {
      setBusy(false);
    }
  }

  async function resume() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<GovernanceState>('/api/admin/emergency-resume', {
        method: 'POST',
        body: JSON.stringify({ note: reason || 'Owner confirmed invoices and external state.' }),
      });
      setState(res);
      setReason('');
      setNotice({ status: 'info', text: 'Operations resumed. Paused schedules stay disabled until individually re-enabled.' });
      await onChanged?.();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to resume workspace.' });
    } finally {
      setBusy(false);
    }
  }

  async function toggleDualApproval(next: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<GovernanceState>('/api/admin/governance', {
        method: 'PATCH',
        body: JSON.stringify({ requireDualApproval: next }),
      });
      setState(res);
      setNotice({ status: 'info', text: next ? 'Two-person approval enabled for destructive deletions.' : 'Single-operator password approval restored.' });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to update governance policy.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card padding={4}>
      <Stack gap={3}>
        <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
          <Stack gap={1}>
            <Text size="base" weight="semibold">Emergency suspension & governance controls</Text>
            <Text size="sm" color="secondary">
              Immediately halts paid provider calls, crawls, external publications, and background workers across this workspace.
            </Text>
          </Stack>
          <Token size="sm" label={state.emergencySuspended ? 'Suspended' : 'Active'} />
        </Stack>
        {state.emergencySuspended && (
          <Banner
            status="warning"
            title="Emergency suspension active"
            description={state.emergencySuspendReason || 'External dispatches and paid operations are locked.'}
          />
        )}
        {notice && <Banner status={notice.status} title={notice.status === 'error' ? 'Governance error' : 'Governance updated'} description={notice.text} />}
        <Stack direction="horizontal" align="end" wrap="wrap" gap={2}>
          <TextInput
            label={state.emergencySuspended ? 'Resume confirmation note' : 'Suspension reason'}
            value={reason}
            onChange={setReason}
            placeholder={state.emergencySuspended ? 'Confirmed external state and invoices' : 'Reason for emergency stop'}
          />
          {!state.emergencySuspended ? (
            <Button label="Emergency suspend" variant="secondary" isDisabled={busy || reason.trim().length < 4} onClick={() => void suspend()} />
          ) : isOwner ? (
            <Button label="Resume operations" variant="primary" isDisabled={busy} onClick={() => void resume()} />
          ) : (
            <Text size="sm" color="secondary">Only a workspace owner can resume operations.</Text>
          )}
        </Stack>
        {isOwner && (
          <>
            <Divider />
            <CheckboxInput
              label="Require a second owner or administrator to cosign project and workspace deletions"
              value={state.requireDualApproval}
              isDisabled={busy}
              onChange={(v) => void toggleDualApproval(v)}
            />
          </>
        )}
      </Stack>
    </Card>
  );
}

export function ProjectScopedAccessCard({
  projects,
  members,
}: {
  projects: readonly ProjectRecord[];
  members: readonly MemberSummary[];
}) {
  const [grants, setGrants] = useState<ProjectGrant[]>([]);
  const [userId, setUserId] = useState('');
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [role, setRole] = useState('client');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  const load = async () => {
    try {
      const data = await apiFetch<{ projectMemberships: ProjectGrant[] }>('/api/auth/project-memberships');
      setGrants(data.projectMemberships);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void load();
  }, []);

  async function grantAccess() {
    if (!userId || !projectId) return;
    setBusy(true);
    setNotice(null);
    try {
      await apiFetch('/api/auth/project-memberships', {
        method: 'POST',
        body: JSON.stringify({ userId, projectId, role, enforceProjectScope: true }),
      });
      await load();
      setNotice({ status: 'info', text: 'Project-scoped access granted. Member is now restricted to assigned projects.' });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to grant project access.' });
    } finally {
      setBusy(false);
    }
  }

  async function revokeGrant(g: ProjectGrant) {
    setBusy(true);
    setNotice(null);
    try {
      await apiFetch(`/api/auth/project-memberships/${encodeURIComponent(g.projectId)}/${encodeURIComponent(g.userId)}`, {
        method: 'DELETE',
      });
      await load();
      setNotice({ status: 'info', text: `Revoked ${g.userName}'s access to ${g.projectName}.` });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to revoke project access.' });
    } finally {
      setBusy(false);
    }
  }

  const columns: TableColumn<ProjectGrant>[] = [
    { key: 'user', header: 'Member', renderCell: (g) => <Text size="sm">{g.userName} ({g.userEmail})</Text> },
    { key: 'project', header: 'Project', renderCell: (g) => <Text size="sm" weight="medium">{g.projectName}</Text> },
    { key: 'role', header: 'Project role', renderCell: (g) => <Text size="sm">{g.role}</Text> },
    {
      key: 'action',
      header: 'Action',
      align: 'end',
      renderCell: (g) => <Button label="Revoke" size="sm" variant="ghost" isDisabled={busy} onClick={() => void revokeGrant(g)} />,
    },
  ];

  const eligibleMembers = members.filter((m) => m.role !== 'owner');

  return (
    <Card padding={4}>
      <Stack gap={3}>
        <Stack gap={1}>
          <Text size="base" weight="semibold">Project-scoped staff & named client access</Text>
          <Text size="sm" color="secondary">
            Restrict individual staff members or named client accounts to specific projects across API, downloads, portfolio, and tokens.
          </Text>
        </Stack>
        {notice && <Banner status={notice.status} title={notice.status === 'error' ? 'Access notice' : 'Access updated'} description={notice.text} />}
        <Grid columns={{ minWidth: 160, max: 4 }} gap={2} align="end">
          <Selector
            label="Member"
            value={userId}
            onChange={(v) => { if (typeof v === 'string') setUserId(v); }}
            options={eligibleMembers.map((m) => ({ value: m.userId, label: `${m.name} (${m.role})` }))}
          />
          <Selector
            label="Project"
            value={projectId}
            onChange={(v) => { if (typeof v === 'string') setProjectId(v); }}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
          />
          <Selector
            label="Project role"
            value={role}
            onChange={(v) => { if (typeof v === 'string') setRole(v); }}
            options={[
              { value: 'client', label: 'Client (read-only)' },
              { value: 'viewer', label: 'Viewer (read-only)' },
              { value: 'analyst', label: 'Analyst' },
              { value: 'editor', label: 'Editor' },
            ]}
          />
          <Button label="Assign project" variant="secondary" isDisabled={busy || !userId || !projectId} onClick={() => void grantAccess()} />
        </Grid>
        {grants.length > 0 && <Table idKey="id" density="compact" data={grants} columns={columns} />}
      </Stack>
    </Card>
  );
}
