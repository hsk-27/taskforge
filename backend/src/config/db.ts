import mongoose from 'mongoose';

const READY_STATE_LABELS: Record<number, string> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

export async function connectDatabase(uri: string): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5_000 });
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}

export function getDatabaseStatus(): { connected: boolean; state: string } {
  const readyState = mongoose.connection.readyState;
  return {
    connected: readyState === 1,
    state: READY_STATE_LABELS[readyState] ?? 'unknown',
  };
}

/**
 * Checks whether the current MongoDB connection targets a replica set (required
 * for Change Streams and multi-document transactions).
 */
export async function supportsReplicaSetFeatures(): Promise<boolean> {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return false;
  }
  try {
    const info = await mongoose.connection.db.admin().command({ hello: 1 });
    return typeof info.setName === 'string' && info.setName.length > 0;
  } catch {
    return false;
  }
}
