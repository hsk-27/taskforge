export function formatLeaseRemaining(leaseExpiresAt: string | null, nowMs: number): string | null {
  if (!leaseExpiresAt) {
    return null;
  }
  const diffSec = Math.ceil((new Date(leaseExpiresAt).getTime() - nowMs) / 1000);
  if (diffSec <= 0) {
    return 'Expired';
  }
  return `${diffSec}s left`;
}
