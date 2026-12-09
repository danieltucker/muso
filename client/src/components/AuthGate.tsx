import { useState } from 'react';
import { api } from '../api';
import type { Notify } from '../types';

interface Props {
  notify: Notify;
  /** true when no accounts exist yet: first account becomes the admin owner */
  bootstrap: boolean;
  signupOpen: boolean;
  onAuthed: () => void;
}

/** Sign-in / create-account screen shown while there is no session. */
export default function AuthGate({ notify, bootstrap, signupOpen, onAuthed }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>(bootstrap ? 'register' : 'login');
  const [username, setUsername] = useState(bootstrap ? 'danieltucker' : '');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (mode === 'register') {
        const { user, claimed } = await api.register({ username: username.trim(), password });
        notify(
          claimed
            ? `Welcome, ${user.username} — this account now owns the existing library`
            : `Welcome, ${user.username}`
        );
      } else {
        await api.login({ username: username.trim(), password, totp: totp.trim() || undefined });
      }
      onAuthed();
    } catch (err) {
      const e2 = err as Error & { code?: string };
      if (e2.code === 'totp-required') setNeedTotp(true);
      else setNeedTotp(false);
      notify(e2.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-gate">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand-mark auth-mark">夢</div>
        <h1>Musō 夢想</h1>
        {bootstrap ? (
          <p className="note">
            No accounts exist yet. The first account becomes the <strong>admin owner</strong> and takes over the
            library, prompts and variables that are already here.
          </p>
        ) : (
          <p className="note">Sign in to your Musō studio.</p>
        )}

        <label>
          Username
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoFocus
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
          />
        </label>
        {needTotp && mode === 'login' && (
          <label>
            Authenticator code
            <input
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="6 digits"
              required
            />
          </label>
        )}

        <button className="btn btn-primary" type="submit" disabled={busy || !username.trim() || !password}>
          {busy ? '…' : mode === 'register' ? 'Create account' : 'Sign in'}
        </button>

        {!bootstrap && signupOpen && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setNeedTotp(false);
              setPassword('');
              setTotp('');
            }}
          >
            {mode === 'login' ? 'Create an account' : 'I already have an account'}
          </button>
        )}
        {!bootstrap && !signupOpen && (
          <p className="note">Sign-ups are disabled — ask an admin to create your account.</p>
        )}
      </form>
    </div>
  );
}
