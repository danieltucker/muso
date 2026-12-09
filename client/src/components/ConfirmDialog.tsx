import { useEffect } from 'react';

interface Props {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** destructive styling for the confirm button */
  danger?: boolean;
  /** opt-out checkbox ("Don't ask again") — omitted when unused */
  skipLabel?: string;
  skipChecked?: boolean;
  onSkipChange?: (checked: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

/** In-app replacement for window.confirm: styled, keyboard-friendly, with an
    optional persistent "don't ask again" checkbox. */
export default function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger = false,
  skipLabel,
  skipChecked = false,
  onSkipChange,
  onConfirm,
  onCancel,
}: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="confirm-overlay" onClick={onCancel}>
      <div
        className="confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h3>{title}</h3>
        <p>{body}</p>
        {skipLabel && onSkipChange && (
          <label className="check">
            <input type="checkbox" checked={skipChecked} onChange={(e) => onSkipChange(e.target.checked)} />
            {skipLabel}
          </label>
        )}
        <div className="row">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            autoFocus
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
