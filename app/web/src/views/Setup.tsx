import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, type User } from '../api.ts';
import type { Branding } from '../branding.ts';
import { AuthFrame, SignIn } from '../App.tsx';
import { NOT_CHECKED, type SetupKind, type SetupState, checkFailure, setupText } from '../setup.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

type SetupStatus = { state: SetupState; email: string | null; kind?: SetupKind };

/**
 * The page a setup or recovery link opens: sign in as the invited Administrator, or say why the link no longer works.
 * The wording follows the link's kind. A link that could not be checked (the server starting, the network, too many
 * tries) is not called dead: asking for a new one would cancel a good link.
 */
export function Setup({ token, branding, onSignedIn, notice }: { token: string; branding: Branding | null; onSignedIn: (u: User) => void; notice?: string }) {
  const [status, setStatus] = useState<SetupStatus | 'not_checked' | null>(null);
  const [checking, setChecking] = useState(false);
  const check = useCallback(() => {
    setChecking(true);
    api.get<SetupStatus>(`/setup/${token}`).then(
      (s) => setStatus(s),
      (e) => setStatus(checkFailure(e instanceof ApiError ? e.status : null) === 'invalid' ? { state: 'expired', email: null } : 'not_checked'),
    ).finally(() => setChecking(false));
  }, [token]);
  useEffect(check, [check]);

  if (!status) return <p className="loading">Loading</p>;
  if (status === 'not_checked') {
    return (
      <AuthFrame>
        <main className="auth-card">
          <h1>Could not check this link</h1>
          <Notice tone="warning">{NOT_CHECKED}</Notice>
          <p>
            <Button variant="main" disabled={checking} onClick={check}>{checking ? 'Checking' : 'Retry'}</Button>
          </p>
        </main>
      </AuthFrame>
    );
  }
  const text = setupText(status.kind);
  if (status.state !== 'valid') {
    return (
      <AuthFrame>
        <main className="auth-card">
          <h1>{text.heading}</h1>
          <Notice tone="warning">{text.message(status.state)}</Notice>
          <p>
            <a href="#/">Go to sign-in</a>
          </p>
        </main>
      </AuthFrame>
    );
  }
  return (
    <SignIn
      branding={branding}
      notice={notice}
      context={status.kind === 'recovery' ? 'recovery' : 'setup'}
      initialEmail={status.email ?? ''}
      intro={text.intro}
      onSignedIn={(u) => {
        window.location.hash = '#/';
        onSignedIn(u);
      }}
    />
  );
}
