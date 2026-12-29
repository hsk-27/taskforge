import { AlertCircle, Trash2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useDialogFocus } from './ui/useDialogFocus';

interface ProjectSettingsModalProps {
  open: boolean;
  suspended: boolean;
  initialName: string;
  initialDescription: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (input: { name: string; description: string }) => Promise<void>;
  onRequestDelete: () => void;
}

export function ProjectSettingsModal({
  open,
  suspended,
  initialName,
  initialDescription,
  busy,
  error,
  onClose,
  onSave,
  onRequestDelete,
}: ProjectSettingsModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const nameId = useId();
  const descId = useId();

  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setName(initialName);
      setDescription(initialDescription);
    }
    wasOpenRef.current = open;
  }, [open, initialName, initialDescription]);

  const handleClose = () => {
    if (!busy) {
      onClose();
    }
  };

  useDialogFocus(open && !suspended, dialogRef, handleClose, nameRef);

  if (!open) {
    return null;
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void onSave({ name: name.trim(), description: description.trim() });
  };

  return (
    <div
      className="animate-tf-fade fixed inset-0 z-50 flex items-end justify-center bg-terminal/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={handleClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        className="animate-tf-dialog max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-[14px] border border-line bg-surface shadow-dialog sm:rounded-[12px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 id={headingId} className="text-base font-semibold tracking-tight text-ink">
            Project Settings
          </h2>
          <button
            type="button"
            aria-label="Close project settings"
            disabled={busy}
            onClick={handleClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-[6px] text-ink-muted transition hover:bg-surface-hover hover:text-ink disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[7px] border border-status-failed-line bg-status-failed-bg px-3.5 py-2.5 text-sm text-status-failed-fg"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label htmlFor={nameId} className="mb-1.5 block text-xs font-semibold text-ink">
              Project Name
            </label>
            <input
              ref={nameRef}
              id={nameId}
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface px-3 text-sm text-ink focus:border-accent focus:outline-none sm:min-h-[40px]"
            />
          </div>

          <div>
            <label htmlFor={descId} className="mb-1.5 block text-xs font-semibold text-ink">
              Description
            </label>
            <textarea
              id={descId}
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-[6px] border border-line-strong bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={handleClose}
              className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border border-line-strong bg-surface px-4 text-xs font-medium text-ink hover:bg-surface-hover disabled:opacity-50 sm:min-h-[38px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] bg-ink px-4 text-xs font-semibold text-white hover:bg-[#272c33] disabled:opacity-60 sm:min-h-[38px]"
            >
              {busy ? 'Saving...' : 'Save Changes'}
            </button>
          </div>

          <div className="border-t border-line pt-4">
            <div className="rounded-[8px] border border-status-failed-line bg-status-failed-bg/60 p-3.5">
              <div className="text-xs font-semibold text-status-failed-fg">Danger zone</div>
              <p className="mt-1 text-xs text-ink-secondary">
                Permanently deletes this project, all tasks, and all execution logs.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={onRequestDelete}
                className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] border border-status-failed-line bg-surface px-3 text-xs font-semibold text-status-failed-fg transition hover:bg-status-failed-bg disabled:opacity-60"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete Project
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
