import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAppearance } from './navigation.js';
import { AudioLines as Radar } from 'lucide-react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Center } from '@astryxdesign/core/Center';
import { Icon } from '@astryxdesign/core/Icon';
import { VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from './astryx-themes';
import { authApi, setActiveTenant, setUnauthenticatedHandler, type MembershipRecord, type SessionRecord } from './api.js';

const MIN_PASSWORD = 12;

type GateState =
  | { kind: 'loading' }
  | { kind: 'unreachable'; message: string }
  | { kind: 'setup'; tokenRequired: boolean }
  | { kind: 'locked' }
  | { kind: 'signin' }
  | { kind: 'ready'; session: SessionRecord };

export interface SessionContextValue {
  session: SessionRecord;
  activeMembership: MembershipRecord | null;
  signOut: () => Promise<void>;
}

/**
 * Resolves the server session before rendering the product. The browser never asserts identity,
 * tenant or role: it holds an HttpOnly cookie and the API derives everything from memberships.
 */
export function AuthGate({ children }: { children: (ctx: SessionContextValue) => ReactNode }) {
  const { mode } = useAppearance();
  const [state, setState] = useState<GateState>({ kind: 'loading' });

  // The workspace owns tenant selection. A late session response must not replace a deep link.
  const attempt = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++attempt.current;
    try {
      const session = await authApi.me();
      if (attempt.current !== request) return;
      setState({ kind: 'ready', session });
    } catch (err) {
      if (attempt.current !== request) return;
      const status = (err as { status?: number }).status;
      if (status !== 401) {
        setState({ kind: 'unreachable', message: err instanceof Error ? err.message : 'Ownvero Rank API unavailable' });
        return;
      }
      try {
        const s = await authApi.status();
        if (attempt.current !== request) return;
        setState(
          !s.needsBootstrap ? { kind: 'signin' } : s.setupBlocked ? { kind: 'locked' } : { kind: 'setup', tokenRequired: s.bootstrapTokenRequired },
        );
      } catch (e) {
        if (attempt.current !== request) return;
        setState({ kind: 'unreachable', message: e instanceof Error ? e.message : 'Ownvero Rank API unavailable' });
      }
    }
  }, []);

  useEffect(() => {
    setUnauthenticatedHandler(() => setState({ kind: 'signin' }));
    void refresh();
    return () => { attempt.current++; setUnauthenticatedHandler(null); };
  }, [refresh]);

  const signOut = useCallback(async () => {
    attempt.current++;
    await authApi.logout().catch(() => undefined);
    setActiveTenant(null);
    setState({ kind: 'signin' });
  }, []);

  if (state.kind === 'ready') {
    return <>{children({ session: state.session, activeMembership: state.session.memberships[0] ?? null, signOut })}</>;
  }

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={mode}>
      <Center role="main" axis="both" padding={6} minHeight="100vh">
        <VStack gap={4} hAlign="center" width="100%" maxWidth={400}>
          <VStack gap={2} hAlign="center">
            <img src="/icon.svg" width={44} height={44} alt="" />
            <Text type="body" weight="bold" size="lg">
              Ownvero Rank
            </Text>
          </VStack>
          <Text size="sm" color="secondary">Search intelligence by Ownvero</Text>
          {state.kind === 'loading' && <Text color="secondary">Checking your session…</Text>}
          {state.kind === 'unreachable' && (
            <Card padding={8} width="100%">
              <VStack gap={4} hAlign="stretch">
                <Banner status="error" title="Cannot reach Ownvero Rank" description={state.message} />
                <Button label="Try again" variant="primary" onClick={() => void refresh()} />
              </VStack>
            </Card>
          )}
          {state.kind === 'locked' && (
            <Card padding={8} width="100%">
              <VStack gap={3} hAlign="stretch">
                <Heading level={2} accessibilityLevel={1}>
                  Setup is locked
                </Heading>
                <Text color="secondary">
                  This deployment has no owner yet, and first-time setup is disabled until the server administrator sets
                  OWNVERO_RANK_BOOTSTRAP_TOKEN. Once it is set, reload this page and enter the token to create the owner account.
                </Text>
                <Button label="Check again" variant="secondary" onClick={() => void refresh()} />
              </VStack>
            </Card>
          )}
          {state.kind === 'signin' && <SignInCard onSignedIn={refresh} />}
          {state.kind === 'setup' && <SetupCard tokenRequired={state.tokenRequired} onCreated={refresh} />}
        </VStack>
      </Center>
    </Theme>
  );
}

function SignInCard({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  async function submit() {
    if (!email || !password) return setError('Enter your email and password.');
    setIsLoading(true);
    setError(null);
    try {
      await authApi.login(email, password);
      await onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <Card padding={8} width="100%">
      <VStack gap={4} hAlign="stretch">
        <VStack gap={1} hAlign="center">
          <Heading level={2} accessibilityLevel={1}>
            Sign in
          </Heading>
          <Text type="body" color="secondary" size="sm">
            Continue to your workspace
          </Text>
        </VStack>
        <VStack gap={2}>
          <TextInput label="Email" type="email" autoComplete="username" value={email} onChange={setEmail} size="lg" />
          <TextInput
            label="Password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(v: string) => {
              setPassword(v);
              setError(null);
            }}
            size="lg"
            status={error ? { type: 'error', message: error } : undefined}
          />
        </VStack>
        <Button label="Sign in" variant="primary" size="lg" isLoading={isLoading} onClick={() => void submit()} />
        <Text type="supporting" color="secondary" justify="center">
          No account? Ask a workspace admin to invite you.
        </Text>
      </VStack>
    </Card>
  );
}

function SetupCard({ tokenRequired, onCreated }: { tokenRequired: boolean; onCreated: () => Promise<void> }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', workspaceName: '', bootstrapToken: '' });
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const weak = form.password.length > 0 && form.password.length < MIN_PASSWORD;

  async function submit() {
    if (!form.name || !form.email || !form.workspaceName) return setError('All fields are required.');
    if (form.password.length < MIN_PASSWORD) return setError(`Password must be at least ${MIN_PASSWORD} characters.`);
    setIsLoading(true);
    setError(null);
    try {
      await authApi.bootstrap({ ...form, bootstrapToken: tokenRequired ? form.bootstrapToken : undefined });
      await onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <Card padding={8} width="100%">
      <VStack gap={4} hAlign="stretch">
        <VStack gap={1} hAlign="center">
          <Heading level={2} accessibilityLevel={1}>
            Set up Ownvero Rank
          </Heading>
          <Text type="body" color="secondary" size="sm" justify="center">
            Create the owner account for this deployment.
          </Text>
        </VStack>
        {error && <Banner status="error" title="Setup could not finish" description={error} />}
        <VStack gap={2}>
          <TextInput label="Your name" autoComplete="name" value={form.name} onChange={set('name')} isRequired />
          <TextInput label="Work email" type="email" autoComplete="email" value={form.email} onChange={set('email')} isRequired />
          <TextInput
            label="Password"
            type="password"
            autoComplete="new-password"
            description={`At least ${MIN_PASSWORD} characters`}
            value={form.password}
            onChange={set('password')}
            status={weak ? { type: 'warning', message: `${MIN_PASSWORD - form.password.length} more characters needed` } : undefined}
            isRequired
          />
          <TextInput label="Workspace name" description="Your agency or company" value={form.workspaceName} onChange={set('workspaceName')} isRequired />
          {tokenRequired && (
            <TextInput
              label="Setup token"
              type="password"
              description="The OWNVERO_RANK_BOOTSTRAP_TOKEN configured on the server"
              value={form.bootstrapToken}
              onChange={set('bootstrapToken')}
              isRequired
            />
          )}
        </VStack>
        <Button label="Create workspace" variant="primary" size="lg" isLoading={isLoading} onClick={() => void submit()} />
      </VStack>
    </Card>
  );
}
