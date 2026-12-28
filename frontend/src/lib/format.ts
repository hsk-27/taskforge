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
