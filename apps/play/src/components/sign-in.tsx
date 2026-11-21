// Sign in with Google or email. A guest's rating, handle and history move to the account.
import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';

import { Button } from '@/components/ui';
import { authErrorText, signInWithEmail, signInWithGoogle } from '@/lib/auth';

// Google's four-colour "G" keeps its brand colours, so it lives in public/ rather than as token-coloured SVG.
function GoogleMark() {
  return <img src={`${import.meta.env.BASE_URL}google-g.svg`} width={18} height={18} alt="" aria-hidden />;
}

export function SignInDialog({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<'in' | 'create'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'google' | 'email'>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function run(kind: 'google' | 'email', f: () => Promise<void>) {
    setBusy(kind);
    setError(undefined);
    try {
      await f();
      onClose();
    } catch (e) {
      setError(authErrorText(e));
      setBusy(undefined);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void run('email', () => signInWithEmail(email.trim(), password, mode === 'create'));
  }

  const field = 'h-10 rounded-lg border border-border bg-surface-2 px-3 text-sm text-text outline-none focus-visible:shadow-glow';
  // Portalled to <body>: the sticky header's backdrop blur would otherwise trap this fixed overlay inside it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center glass-bar p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sign-in-title"
        className="flex w-full max-w-sm flex-col gap-4 rounded-2xl border border-border bg-surface p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="sign-in-title" className="text-xl font-semibold">
              {mode === 'in' ? 'Sign in' : 'Create your account'}
            </h2>
            <p className="text-sm leading-relaxed text-text-muted">Keep your rating, handle and history on any device. What you played as a guest comes with you.</p>
          </div>
          <button type="button" onClick={onClose} className="text-sm text-text-muted hover:text-text" aria-label="Close">
            ✕
          </button>
        </div>

        <Button variant="secondary" className="h-11 gap-2.5" disabled={!!busy} onClick={() => void run('google', signInWithGoogle)}>
          <GoogleMark />
          {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
        </Button>

        <div className="flex items-center gap-3 text-xs text-text-muted" aria-hidden>
          <span className="h-px flex-1 bg-border" />
          or with email
          <span className="h-px flex-1 bg-border" />
        </div>

        <form onSubmit={submit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Email
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Password
            <input
              type="password"
              required
              minLength={6}
              autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={field}
            />
          </label>
          <Button type="submit" className="h-11" disabled={!!busy}>
            {busy === 'email' ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}
          </Button>
        </form>

        {error && (
          <p role="alert" className="text-sm text-fail">
            ✕ {error}
          </p>
        )}

        <p className="text-center text-sm text-text-muted">
          {mode === 'in' ? 'New here? ' : 'Have an account? '}
          <button type="button" className="font-medium text-accent hover:underline" onClick={() => setMode(mode === 'in' ? 'create' : 'in')}>
            {mode === 'in' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
      </div>
    </div>,
    document.body,
  );
}
