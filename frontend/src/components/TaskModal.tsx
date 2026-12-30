import { AlertCircle, ChevronDown, Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/api';
import type { HandlerMetadata, TaskItem } from '../types/api';
import { StatusBadge } from './StatusBadge';
import { useDialogFocus } from './ui/useDialogFocus';

export interface TaskFormPayload {
  title: string;
  description: string;
  priority: number;
  maxAttempts: number;
  dependsOn?: string[];
  handlerType?: string | null;
  inputPayload?: Record<string, unknown> | null;
}

interface TaskModalProps {
  open: boolean;
  editingTask: TaskItem | null;
  availableTasks: TaskItem[];
  handlers: HandlerMetadata[];
  handlersError?: string | null;
  onClose: () => void;
  onSubmit: (payload: TaskFormPayload, taskId?: string) => Promise<void>;
}

function formatApiError(err: ApiError, titlesById: Map<string, string>): string {
  if (
    err.code === 'CYCLIC_DEPENDENCY' &&
    typeof err.details === 'object' &&
    err.details !== null &&
    'cycle' in err.details &&
    Array.isArray((err.details as { cycle?: unknown }).cycle)
  ) {
    const cycleIds = (err.details as { cycle: unknown[] }).cycle.filter(
      (id): id is string => typeof id === 'string'
    );
    if (cycleIds.length > 0) {
      const cycleLabels = cycleIds.map((id) => titlesById.get(id) ?? id.slice(-6));
      return `Cycle detected: ${cycleLabels.join(' → ')}`;
    }
  }
  if (err.code === 'INVALID_HANDLER_INPUT' && Array.isArray(err.details) && err.details.length > 0) {
    const detailsText = err.details
      .map((item) => {
        if (item && typeof item === 'object' && 'path' in item && 'message' in item) {
          const p = String((item as { path?: unknown }).path ?? '');
          const m = String((item as { message?: unknown }).message ?? '');
          return p ? `${p}: ${m}` : m;
        }
        return '';
      })
      .filter(Boolean)
      .join('; ');
    if (detailsText) {
      return `${err.message} (${detailsText})`;
    }
  }
  return err.message;
}

export function TaskModal({
  open,
  editingTask,
  availableTasks,
  handlers,
  handlersError = null,
  onClose,
  onSubmit,
}: TaskModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleHeadingId = useId();
  const titleFieldId = useId();
  const descFieldId = useId();
  const priorityFieldId = useId();
  const attemptsFieldId = useId();
  const handlerFieldId = useId();
  const payloadFieldId = useId();
  const depSearchId = useId();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState(5);
  const [maxAttemptsInput, setMaxAttemptsInput] = useState('3');
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [handlerType, setHandlerType] = useState<string>('');
  const [payloadText, setPayloadText] = useState('{}');
  const [depSearch, setDepSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = () => {
    if (!submitting) {
      onClose();
    }
  };

  useDialogFocus(open, dialogRef, handleClose, titleInputRef);

  useEffect(() => {
    if (!open) {
      return;
    }
    setError(null);
    setDepSearch('');
    if (editingTask) {
      setTitle(editingTask.title);
      setDescription(editingTask.description);
      setPriority(editingTask.priority);
      setMaxAttemptsInput(String(editingTask.maxAttempts));
      setDependsOn(editingTask.dependsOn);
      setHandlerType(editingTask.handlerType ?? '');
      setPayloadText(
        editingTask.handlerType
          ? JSON.stringify(editingTask.inputPayload ?? {}, null, 2)
          : '{}'
      );
    } else {
      setTitle('');
      setDescription('');
      setPriority(5);
      setMaxAttemptsInput('3');
      setDependsOn([]);
      setHandlerType('');
      setPayloadText('{}');
    }
  }, [open, editingTask]);

  const candidateDeps = useMemo(
    () => availableTasks.filter((t) => t.id !== editingTask?.id),
    [availableTasks, editingTask?.id]
  );

  const filteredDeps = useMemo(() => {
    const query = depSearch.trim().toLowerCase();
    if (!query) {
      return candidateDeps;
    }
    return candidateDeps.filter((t) => t.title.toLowerCase().includes(query));
  }, [candidateDeps, depSearch]);

  const selectedHandlerMeta = useMemo(
    () => handlers.find((h) => h.type === handlerType) ?? null,
    [handlers, handlerType]
  );

  if (!open) {
    return null;
  }

  const dependenciesLocked =
    editingTask !== null && (editingTask.status === 'RUNNING' || editingTask.status === 'COMPLETED');

  const titlesById = new Map<string, string>(availableTasks.map((t) => [t.id, t.title]));

  const toggleDependency = (depId: string) => {
    setDependsOn((prev) =>
      prev.includes(depId) ? prev.filter((id) => id !== depId) : [...prev, depId]
    );
  };

  const handleHandlerChange = (nextType: string) => {
    setHandlerType(nextType);
    if (!nextType) {
      setPayloadText('{}');
      return;
    }
    const meta = handlers.find((h) => h.type === nextType);
    if (meta) {
      setPayloadText(JSON.stringify(meta.defaultInput, null, 2));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    let parsedPayload: Record<string, unknown> | null = null;
    if (!dependenciesLocked && handlerType) {
      try {
        const parsed: unknown = JSON.parse(payloadText.trim() || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setError('Handler input payload must be a JSON object (e.g., {"label": "step"}).');
          return;
        }
        parsedPayload = parsed as Record<string, unknown>;
      } catch {
        setError('Handler input payload is not valid JSON.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const parsedAttempts = Number(maxAttemptsInput);
      const payload: TaskFormPayload = {
        title: title.trim(),
        description: description.trim(),
        priority,
        maxAttempts: Number.isFinite(parsedAttempts)
          ? Math.min(10, Math.max(1, Math.round(parsedAttempts)))
          : 3,
      };
      if (!dependenciesLocked) {
        payload.dependsOn = dependsOn;
        payload.handlerType = handlerType || null;
        payload.inputPayload = handlerType ? parsedPayload : null;
      }
      await onSubmit(payload, editingTask?.id);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(formatApiError(err, titlesById));
      } else {
        setError('Unable to save task. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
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
        aria-labelledby={titleHeadingId}
        tabIndex={-1}
        className="animate-tf-dialog flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-[14px] border border-line bg-surface shadow-dialog sm:max-h-[88vh] sm:rounded-[12px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-4">
          <div>
            <h2 id={titleHeadingId} className="text-base font-semibold tracking-tight text-ink">
              {editingTask ? 'Edit Task' : 'Create New Task'}
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              {editingTask
                ? 'Update task metadata, execution handler, limits, or prerequisites.'
                : 'Assign an execution handler, priority, and prerequisite tasks.'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close task modal"
            disabled={submitting}
            onClick={handleClose}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] text-ink-muted transition hover:bg-surface-hover hover:text-ink disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="tf-scroll flex-1 space-y-5 overflow-y-auto px-5 py-5">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-[7px] border border-status-failed-line bg-status-failed-bg px-3.5 py-2.5 text-sm text-status-failed-fg"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{error}</span>
              </div>
            )}

            <div>
              <label htmlFor={titleFieldId} className="mb-1.5 block text-xs font-semibold text-ink">
                Title
              </label>
              <input
                ref={titleInputRef}
                id={titleFieldId}
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Capture Project Snapshot"
                className="min-h-[44px] w-full rounded-[6px] border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-muted/70 transition focus:border-accent focus:outline-none sm:min-h-[40px]"
              />
            </div>

            <div>
              <label htmlFor={descFieldId} className="mb-1.5 block text-xs font-semibold text-ink">
                Description <span className="font-normal text-ink-muted">(optional)</span>
              </label>
              <textarea
                id={descFieldId}
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Execution notes, artifacts, or verification steps"
                className="w-full rounded-[6px] border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted/70 transition focus:border-accent focus:outline-none"
              />
            </div>

            <div className="space-y-3 rounded-[8px] border border-line bg-surface-subtle p-3.5">
              <div>
                <label
                  htmlFor={handlerFieldId}
                  className="mb-1.5 block text-xs font-semibold text-ink"
                >
                  Execution Handler
                </label>
                <div className="relative">
                  <select
                    id={handlerFieldId}
                    disabled={dependenciesLocked}
                    value={handlerType}
                    onChange={(e) => handleHandlerChange(e.target.value)}
                    className="tf-select h-[40px] w-full rounded-[6px] border border-line-strong bg-surface pr-8 pl-3 text-xs leading-[38px] font-medium text-ink focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <option value="">Planning only (no background worker handler)</option>
                    {handlers.map((h) => (
                      <option key={h.type} value={h.type}>
                        {h.label} ({h.type})
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                    aria-hidden="true"
                  />
                </div>
                {handlersError && (
                  <p className="mt-1.5 text-[11px] text-status-failed-fg">
                    Could not load registered handlers: {handlersError}
                  </p>
                )}
                {selectedHandlerMeta && (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">
                    {selectedHandlerMeta.description}
                  </p>
                )}
                {!handlerType && !handlersError && (
                  <p className="mt-1.5 text-[11px] text-ink-muted">
                    Planning-only tasks are ignored by standalone background workers.
                  </p>
                )}
              </div>

              {handlerType && (
                <div>
                  <label
                    htmlFor={payloadFieldId}
                    className="mb-1.5 block text-xs font-semibold text-ink"
                  >
                    Input Payload (JSON)
                  </label>
                  <textarea
                    id={payloadFieldId}
                    rows={4}
                    disabled={dependenciesLocked}
                    value={payloadText}
                    onChange={(e) => setPayloadText(e.target.value)}
                    spellCheck={false}
                    className="tf-scroll w-full rounded-[6px] border border-line-strong bg-surface px-3 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <p className="mt-1 text-[11px] text-ink-muted">
                    Validated strictly against the handler Zod schema on save and execution.
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-[8px] border border-line bg-surface-subtle p-3.5">
                <div className="mb-2 flex items-center justify-between">
                  <label htmlFor={priorityFieldId} className="text-xs font-semibold text-ink">
                    Priority
                  </label>
                  <span className="tnum rounded-[4px] border border-line-strong bg-surface px-1.5 py-0.5 font-mono text-xs font-semibold text-accent-strong">
                    P{priority}
                  </span>
                </div>
                <input
                  id={priorityFieldId}
                  type="range"
                  min={1}
                  max={10}
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value))}
                  className="h-2 w-full cursor-pointer accent-accent"
                />
                <div className="mt-1.5 flex justify-between font-mono text-[10px] text-ink-muted">
                  <span>1 · Low</span>
                  <span>10 · Urgent</span>
                </div>
              </div>

              <div className="rounded-[8px] border border-line bg-surface-subtle p-3.5">
                <label
                  htmlFor={attemptsFieldId}
                  className="mb-1.5 block text-xs font-semibold text-ink"
                >
                  Max attempts
                </label>
                <input
                  id={attemptsFieldId}
                  type="number"
                  required
                  step={1}
                  min={1}
                  max={10}
                  value={maxAttemptsInput}
                  onChange={(e) => setMaxAttemptsInput(e.target.value)}
                  className="tnum min-h-[40px] w-full rounded-[6px] border border-line-strong bg-surface px-3 font-mono text-sm text-ink transition focus:border-accent focus:outline-none"
                />
                <p className="mt-1.5 text-[11px] text-ink-muted">
                  Retries before marking task failed (1–10).
                </p>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-ink">Prerequisite tasks</span>
                <span className="tnum font-mono text-[11px] text-ink-muted">
                  {dependsOn.length} selected
                </span>
              </div>

              {dependenciesLocked ? (
                <p className="rounded-[7px] border border-status-running-line bg-status-running-bg px-3.5 py-2.5 text-xs leading-relaxed text-status-running-fg">
                  Handler config and prerequisites cannot be modified while a task is{' '}
                  {editingTask.status}. Title, description, priority, and max attempts can still be
                  updated.
                </p>
              ) : candidateDeps.length === 0 ? (
                <p className="rounded-[7px] border border-dashed border-line-strong bg-surface-subtle px-3.5 py-3 text-xs text-ink-muted">
                  No other tasks exist yet. This task will start as READY immediately.
                </p>
              ) : (
                <div className="overflow-hidden rounded-[8px] border border-line bg-surface">
                  {candidateDeps.length > 4 && (
                    <div className="relative border-b border-line bg-surface-subtle p-2">
                      <Search
                        className="pointer-events-none absolute top-1/2 left-4 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                        aria-hidden="true"
                      />
                      <input
                        id={depSearchId}
                        type="search"
                        aria-label="Filter prerequisite tasks"
                        value={depSearch}
                        onChange={(e) => setDepSearch(e.target.value)}
                        placeholder="Filter prerequisites..."
                        className="min-h-[36px] w-full rounded-[5px] border border-line-strong bg-surface pr-3 pl-8 text-xs text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                  )}
                  <div className="tf-scroll max-h-48 divide-y divide-line/60 overflow-y-auto">
                    {filteredDeps.length === 0 ? (
                      <div className="px-3.5 py-4 text-center text-xs text-ink-muted">
                        No matching tasks found.
                      </div>
                    ) : (
                      filteredDeps.map((candidate) => {
                        const checked = dependsOn.includes(candidate.id);
                        return (
                          <label
                            key={candidate.id}
                            className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-2.5 px-3 py-2 text-sm transition ${
                              checked ? 'bg-accent-soft/70' : 'hover:bg-surface-hover'
                            }`}
                          >
                            <span className="flex min-w-0 flex-1 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleDependency(candidate.id)}
                                className="h-4 w-4 shrink-0 rounded border-line-strong accent-accent"
                              />
                              <span className="truncate font-medium text-ink">
                                {candidate.title}
                              </span>
                            </span>
                            <StatusBadge status={candidate.status} compact />
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
              <p className="mt-1.5 text-xs text-ink-muted">
                Circular dependencies are checked and rejected automatically on save.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-line bg-surface-subtle px-5 py-3.5 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={submitting}
              onClick={handleClose}
              className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border border-line-strong bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surface-hover disabled:opacity-50 sm:min-h-[38px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] bg-ink px-4 text-sm font-semibold text-white transition hover:bg-[#272c33] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px]"
            >
              {submitting ? 'Saving...' : editingTask ? 'Save Changes' : 'Create Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
