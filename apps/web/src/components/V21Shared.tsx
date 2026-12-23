import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { hasPermission, isRole, type Permission } from '@ownvero-rank/contracts/rbac';
import { ApiError, apiFetch } from '../api.js';

/**
 * Shared V2.1 panel plumbing: membership-aware controls, honest loading / empty / error /
 * permission-denied / not-configured states, and action notices. The API stays the enforcement
 * point; the role only hides controls a member could not use anyway.
 */
export const V21Role = createContext<string | undefined>(undefined);

export function useCan(permission: Permission): boolean {
  const role = useContext(V21Role);
  return isRole(role) ? hasPermission(role, permission) : false;
}

export type LoadError = { status: number; message: string };

export function toLoadError(err: unknown): LoadError {
  if (err instanceof ApiError) return { status: err.status, message: err.message };
  return { status: 0, message: err instanceof Error ? err.message : 'Request failed.' };
}

export function useV21Load<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!path) {
      setData(null);
      setLoading(false);
      return;
    }
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await apiFetch<T>(path);
      if (mine === seq.current) {
        setData(res);
        setError(null);
      }
    } catch (err) {
      if (mine === seq.current) setError(toLoadError(err));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload };
}

/** Renders the state of one loaded resource, then its children once data is present. */
export function LoadState({
  state,
  isEmpty,
  emptyTitle,
  emptyDescription,
  emptyActions,
  skeletonHeight = 96,
  children,
}: {
  state: { data: unknown; error: LoadError | null; loading: boolean; reload: () => Promise<void> };
  isEmpty?: boolean;
  emptyTitle: string;
  emptyDescription?: string;
  emptyActions?: ReactNode;
  skeletonHeight?: number;
  children?: ReactNode;
}) {
  if (state.error) {
    if (state.error.status === 403) {
      return <Banner status="warning" title="Permission required" description={`${state.error.message} Ask a workspace admin for access to this project area.`} />;
    }
    if (state.error.status === 409 && /NOT_CONFIGURED/i.test(state.error.message)) {
      return <Banner status="info" title="Integration not connected" description={state.error.message} />;
    }
    return (
      <Banner status="error" title="Could not load this panel" description={state.error.message}>
        <Button size="sm" variant="secondary" label="Try again" onClick={() => void state.reload()} />
      </Banner>
    );
  }
  if (state.loading && !state.data) return <Skeleton height={skeletonHeight} />;
  if (isEmpty) return <EmptyState isCompact title={emptyTitle} description={emptyDescription} actions={emptyActions} />;
  return <>{children}</>;
}

export type Notice = { status: 'success' | 'error' | 'info' | 'warning'; text: string } | null;

/** Runs one user action at a time and reports its outcome in a notice. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>, success: string | ((r: T) => string)): Promise<T | null> => {
    setBusy(true);
    setNotice(null);
    try {
      const result = await fn();
      setNotice({ status: 'success', text: typeof success === 'function' ? success(result) : success });
      return result;
    } catch (err) {
      const e = toLoadError(err);
      const notConfigured = e.status === 409 && /NOT_CONFIGURED/i.test(e.message);
      setNotice({
        status: notConfigured ? 'info' : e.status === 403 || e.status === 423 ? 'warning' : 'error',
        text: e.status === 423 ? `Workspace is suspended: ${e.message}` : notConfigured ? e.message.replace(/^INTEGRATION_NOT_CONFIGURED:\s*/, 'Not connected yet. ') : e.message,
      });
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, notice, setNotice, run };
}

export function NoticeBanner({ notice, onDismiss }: { notice: Notice; onDismiss?: () => void }) {
  if (!notice) return null;
  const title = notice.status === 'success' ? 'Done' : notice.status === 'error' ? 'Action failed' : notice.status === 'warning' ? 'Not allowed' : 'Note';
  return <Banner status={notice.status} title={title} description={notice.text} onDismiss={onDismiss} />;
}

export function PanelCard({ title, description, actions, children }: { title: string; description?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <Card padding={4}>
      <Stack gap={3}>
        <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
          <Stack gap={1}>
            <Text as="h2" size="base" weight="semibold">{title}</Text>
            {description && <Text size="sm" color="secondary">{description}</Text>}
          </Stack>
          {actions}
        </Stack>
        {children}
      </Stack>
    </Card>
  );
}

export const pid = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`;
export const post = (body?: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body ?? {}) });
export const fmtCents = (cents: number | null | undefined, currency = 'GBP') =>
  cents === null || cents === undefined ? '—' : new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cents / 100);
export const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
