import type { StatusCounts, TaskStatus } from '../../types/api';

const SEGMENTS: Array<{ key: TaskStatus; label: string; colorClass: string }> = [
  { key: 'COMPLETED', label: 'Completed', colorClass: 'bg-status-completed-bar' },
  { key: 'RUNNING', label: 'Running', colorClass: 'bg-status-running-bar' },
  { key: 'READY', label: 'Ready', colorClass: 'bg-status-ready-bar' },
  { key: 'FAILED', label: 'Failed', colorClass: 'bg-status-failed-bar' },
  { key: 'BLOCKED', label: 'Blocked', colorClass: 'bg-status-blocked-bar' },
  { key: 'PENDING', label: 'Pending', colorClass: 'bg-status-pending-bar' },
];

interface StatusSegmentBarProps {
  counts: StatusCounts;
  heightClass?: string;
}

export function StatusSegmentBar({ counts, heightClass = 'h-2' }: StatusSegmentBarProps) {
  const total =
    counts.COMPLETED +
    counts.RUNNING +
    counts.READY +
    counts.FAILED +
    counts.BLOCKED +
    counts.PENDING;
  const summaryText =
    total === 0
      ? 'No tasks in pipeline'
      : SEGMENTS.filter((seg) => counts[seg.key] > 0)
          .map((seg) => `${counts[seg.key]} ${seg.label.toLowerCase()}`)
          .join(', ');

  return (
    <div
      role="img"
      aria-label={`Pipeline distribution: ${summaryText}`}
      title={summaryText}
      className={`flex w-full overflow-hidden rounded-full bg-surface-inset ${heightClass}`}
    >
      {total > 0 &&
        SEGMENTS.map((seg) => {
          const count = counts[seg.key];
          if (count === 0) {
            return null;
          }
          const pct = (count / total) * 100;
          return (
            <span
              key={seg.key}
              style={{ width: `${pct}%` }}
              className={`h-full transition-[width] duration-300 ${seg.colorClass}`}
            />
          );
        })}
    </div>
  );
}
