export function assertSafeSeedEnvironment(nodeEnv: string): void {
  if (nodeEnv === 'production') {
    throw new Error(
      'Refusing to seed demo accounts and sample projects when NODE_ENV=production'
    );
  }
}
