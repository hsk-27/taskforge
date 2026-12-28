import { AlertTriangle, X } from 'lucide-react';
import { useId, useRef } from 'react';
import { useDialogFocus } from './useDialogFocus';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();

  useDialogFocus(open, dialogRef, onCancel, cancelRef);

  if (!open) {
    return null;
  }

  return (
    <div
      className="animate-tf-fade fixed inset-0 z-[55] flex items-center justify-center bg-terminal/45 p-4 backdrop-blur-[2px]"
      onClick={() => {
        if (!busy) {
          onCancel();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        className="animate-tf-dialog w-full max-w-md rounded-[12px] border border-line bg-surface shadow-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3.5 px-5 pt-5 pb-4">
          {tone === 'danger' && (
            <span
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-status-failed-line bg-status-failed-bg text-status-failed-fg"
              aria-hidden="true"
            >
              <AlertTriangle className="h-4 w-4" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base font-semibold tracking-tight text-ink">
              {title}
            </h2>
            <p id={descId} className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
              {description}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close confirmation dialog"
            disabled={busy}
            onClick={onCancel}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] text-ink-muted transition hover:bg-surface-hover hover:text-ink disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-line bg-surface-subtle px-5 py-3.5 sm:flex-row sm:justify-end">
          <button
            ref={cancelRef}
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border border-line-strong bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surface-hover disabled:opacity-50 sm:min-h-[36px]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`inline-flex min-h-[44px] items-center justify-center rounded-[6px] px-4 text-sm font-semibold text-white transition disabled:opacity-50 sm:min-h-[36px] ${
              tone === 'danger'
                ? 'bg-status-failed-fg hover:bg-[#8a162b]'
                : 'bg-ink hover:bg-[#2a2f36]'
            }`}
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
