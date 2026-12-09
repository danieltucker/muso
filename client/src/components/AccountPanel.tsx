import { useState } from 'react';
import { api } from '../api';
import type { Notify, User } from '../types';

interface Props {
  user: User;
  notify: Notify;
  onUserChange: (user: User) => void;
  onClose: () => void;
}

/** Account modal: change password, enrol or disable 2FA (TOTP). */
export default function AccountPanel({ user, notify, onUserChange, onClose }: Props) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [enrolling, setEnrolling] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="account-panel" role="dialog" aria-label="Account settings" onClick={(e) => e.stopPropagation()}>
        <div className="account-head">
          <span className="account-title">
            <span className="account-pill-avatar" aria-hidden="true">
              {user.username.slice(0, 1).toUpperCase()}
            </span>
            {user.username}
            {user.role === 'admin' && <span className="chip accent">admin</span>}
          </span>
          <button className="account-close" onClick={onClose} aria-label="Close" title="Close">
            ✕
          </button>
        </div>

        <section className="account-section">
          <h4>Change password</h4>
          <div className="account-form">
            <input
              type="password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              placeholder="Current password"
              autoComplete="current-password"
            />
            <input
              type="password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              placeholder="New password (8+ characters)"
              autoComplete="new-password"
            />
            <input
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Repeat new password"
              autoComplete="new-password"
            />
            <button
              className="btn"
              disabled={busy || !current || !next || next !== confirm}
              onClick={() =>
                run(async () => {
                  await api.changePassword({ current, next });
                  setCurrent('');
                  setNext('');
                  setConfirm('');
                  notify('Password updated — other sessions were signed out');
                })
              }
            >
              Update password
            </button>
          </div>
        </section>

        <section className="account-section">
          <h4>Two-factor authentication</h4>
          {user.totpEnabled ? (
            <div className="account-form">
              <p className="note">
                2FA is <strong>on</strong>: signing in also requires a 6-digit code from your authenticator app.
              </p>
              <input
                type="password"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                placeholder="Password to disable 2FA"
                autoComplete="current-password"
              />
              <button
                className="btn btn-danger"
                disabled={busy || !disablePassword}
                onClick={() =>
                  run(async () => {
                    const { user: updated } = await api.twofaDisable(disablePassword);
                    onUserChange(updated);
                    setDisablePassword('');
                    notify('2FA disabled');
                  })
                }
              >
                Disable 2FA
              </button>
            </div>
          ) : enrolling ? (
            <div className="account-form">
              <p className="note">
                Add this secret to your authenticator app, then enter the code it shows:
              </p>
              <code className="account-secret">{enrolling.secret}</code>
              <code className="account-uri">{enrolling.uri}</code>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                placeholder="6-digit code"
              />
              <div className="row">
                <button
                  className="btn btn-primary"
                  disabled={busy || code.length !== 6}
                  onClick={() =>
                    run(async () => {
                      const { user: updated } = await api.twofaEnable(code);
                      onUserChange(updated);
                      setEnrolling(null);
                      setCode('');
                      notify('2FA enabled');
                    })
                  }
                >
                  Enable 2FA
                </button>
                <button className="btn btn-ghost" disabled={busy} onClick={() => setEnrolling(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="account-form">
              <p className="note">2FA is off. Enrol an authenticator app for a second sign-in factor.</p>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    setEnrolling(await api.twofaStart());
                  })
                }
              >
                Start 2FA enrolment
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
