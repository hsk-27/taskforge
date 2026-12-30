export function formatLeaseRemaining(leaseExpiresAt: string | null, nowMs: number): string | null {
  if (!leaseExpiresAt) {
    return null;
  }
  const diffSec = Math.ceil((new Date(leaseExpiresAt).getTime() - nowMs) / 1000);
  if (diffSec <= 0) {
    return 'Expired';
  }
  if (diffSec >= 60) {
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `${mins}m ${secs}s left`;
  }
  return `${diffSec}s left`;
}

export function formatRetryCountdown(nextRunAt: string | null, nowMs: number): string | null {
  if (!nextRunAt) {
    return null;
  }
  const diffSec = Math.ceil((new Date(nextRunAt).getTime() - nowMs) / 1000);
  if (diffSec <= 0) {
    return null;
  }
  if (diffSec >= 60) {
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `Retry in ${mins}m ${secs}s`;
  }
  return `Retry in ${diffSec}s`;
}

export function formatHeartbeatAge(isoTimestamp: string | null, nowMs: number): string {
  if (!isoTimestamp) {
    return '—';
  }
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(isoTimestamp).getTime()) / 1000));
  if (diffSec < 5) {
    return 'just now';
  }
  if (diffSec < 60) {
    return `${diffSec}s ago`;
  }
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) {
    return `${mins}m ago`;
  }
  return `${Math.floor(mins / 60)}h ago`;
}

export function formatDurationMs(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs)) {
    return '—';
  }
  if (durationMs < 1000) {
    return `${durationMs}ms`;
  }
  return `${(durationMs / 1000).toFixed(2)}s`;
}

export function formatLeaseProgress(
  leaseExpiresAt: string | null,
  leaseDurationMs: number,
  nowMs: number
): number {
  if (!leaseExpiresAt || leaseDurationMs <= 0) {
    return 0;
  }
  const remaining = new Date(leaseExpiresAt).getTime() - nowMs;
  if (remaining <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round((remaining / leaseDurationMs) * 100)));
}

export function formatLogTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatRelativeDate(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
}
