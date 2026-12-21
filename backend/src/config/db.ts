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
