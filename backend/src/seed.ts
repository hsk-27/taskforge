import bcrypt from 'bcryptjs';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';
import { Project } from './models/project.model.js';
import { Task } from './models/task.model.js';
import { User } from './models/user.model.js';
import { assertSafeSeedEnvironment } from './utils/seedGuard.js';

const DEMO_PASSWORD = 'Password123!';

async function upsertUser(
  name: string,
  email: string,
  role: 'ADMIN' | 'MEMBER' | 'WORKER',
  passwordHash: string
) {
  return User.findOneAndUpdate(
    { email },
    {
      $setOnInsert: {
        name,
        email,
        role,
        passwordHash,
        refreshTokenHashes: [],
      },
    },
    { upsert: true, returnDocument: 'after' }
  );
}

async function seed(): Promise<void> {
  assertSafeSeedEnvironment(env.NODE_ENV);
  await connectDatabase(env.MONGODB_URI);
  console.log('[Seed] Connected to MongoDB');

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  const [admin, member, worker] = await Promise.all([
    upsertUser('Ava Admin', 'admin@taskforge.dev', 'ADMIN', passwordHash),
    upsertUser('Miles Member', 'member@taskforge.dev', 'MEMBER', passwordHash),
    upsertUser('Wren Worker', 'worker@taskforge.dev', 'WORKER', passwordHash),
  ]);

  if (!admin || !member || !worker) {
    throw new Error('Failed to seed demo users');
  }

  // Clear previously seeded demo projects by name so `npm run seed` stays idempotent.
  const demoProjectNames = ['CI/CD Release Pipeline', 'Analytics Data ETL'];
  const oldProjects = await Project.find({ name: { $in: demoProjectNames } }, { _id: 1 });
  const oldProjectIds = oldProjects.map((p) => p._id);
  if (oldProjectIds.length > 0) {
    await Task.deleteMany({ projectId: { $in: oldProjectIds } });
    await Project.deleteMany({ _id: { $in: oldProjectIds } });
  }

  const members = [
    { userId: admin._id, role: 'ADMIN' as const },
    { userId: member._id, role: 'MEMBER' as const },
    { userId: worker._id, role: 'WORKER' as const },
  ];

  // Project 1: CI/CD Release Pipeline (mid-flight DAG showing COMPLETED, READY, PENDING)
  const ciProject = await Project.create({
    name: 'CI/CD Release Pipeline',
    description:
      'Multi-stage build, test, security scan, containerization, and staged rollout DAG.',
    ownerId: admin._id,
    members,
  });

  const now = Date.now();
  const minsAgo = (m: number): Date => new Date(now - m * 60_000);

  const ciCheckout = await Task.create({
    projectId: ciProject._id,
    title: 'Checkout Repository',
    description: 'Fetch commit SHA and warm dependency cache.',
    status: 'COMPLETED',
    priority: 10,
    dependsOn: [],
    claimedBy: worker._id,
    workerId: 'runner-01',
    attempts: 1,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: minsAgo(25), level: 'INFO', message: 'Task created with initial status READY' },
      {
        timestamp: minsAgo(24),
        level: 'INFO',
        message: `Claimed by runner-01 (lease expires at ${new Date(minsAgo(23).getTime() + 30_000).toISOString()})`,
      },
      { timestamp: minsAgo(23), level: 'INFO', message: 'Checked out main@8f4c2a1 in 4.2s' },
    ],
  });

  const ciLint = await Task.create({
    projectId: ciProject._id,
    title: 'Lint & Typecheck',
    description: 'Run tsc --noEmit and ESLint across backend and frontend.',
    status: 'READY',
    priority: 8,
    dependsOn: [ciCheckout._id],
    attempts: 1,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: minsAgo(25), level: 'INFO', message: 'Task created with initial status PENDING' },
      {
        timestamp: minsAgo(23),
        level: 'INFO',
        message: 'All prerequisite tasks completed; transitioned to READY',
      },
      {
        timestamp: minsAgo(22),
        level: 'INFO',
        message: `Claimed by runner-02 (lease expires at ${new Date(minsAgo(21).getTime() + 30_000).toISOString()})`,
      },
      {
        timestamp: minsAgo(21),
        level: 'WARN',
        message: 'Transient registry timeout — re-queued to READY (attempt 1/3)',
      },
    ],
  });

  const ciUnitTests = await Task.create({
    projectId: ciProject._id,
    title: 'Unit & Integration Tests',
    description: 'Execute Vitest + Supertest suite against ephemeral MongoDB.',
    status: 'READY',
    priority: 9,
    dependsOn: [ciCheckout._id],
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: minsAgo(25), level: 'INFO', message: 'Task created with initial status PENDING' },
      {
        timestamp: minsAgo(23),
        level: 'INFO',
        message: 'All prerequisite tasks completed; transitioned to READY',
      },
    ],
  });

  const ciSecScan = await Task.create({
    projectId: ciProject._id,
    title: 'Container Security Scan',
    description: 'Run vulnerability scan on dependencies and base image.',
    status: 'READY',
    priority: 7,
    dependsOn: [ciCheckout._id],
    attempts: 0,
    maxAttempts: 2,
    executionLogs: [
      { timestamp: minsAgo(25), level: 'INFO', message: 'Task created with initial status PENDING' },
      {
        timestamp: minsAgo(23),
        level: 'INFO',
        message: 'All prerequisite tasks completed; transitioned to READY',
      },
    ],
  });

  const ciDockerBuild = await Task.create({
    projectId: ciProject._id,
    title: 'Build Docker Images',
    description: 'Build and tag backend and frontend production images.',
    status: 'PENDING',
    priority: 8,
    dependsOn: [ciLint._id, ciUnitTests._id],
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: minsAgo(25), level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  const ciDeployStaging = await Task.create({
    projectId: ciProject._id,
    title: 'Deploy to Staging',
    description: 'Roll out verified images to staging cluster and run smoke checks.',
    status: 'PENDING',
    priority: 9,
    dependsOn: [ciDockerBuild._id, ciSecScan._id],
    attempts: 0,
    maxAttempts: 2,
    executionLogs: [
      { timestamp: minsAgo(25), level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  await Task.create({
    projectId: ciProject._id,
    title: 'Promote to Production',
    description: 'Switch traffic to release build after staging smoke tests pass.',
    status: 'PENDING',
    priority: 10,
    dependsOn: [ciDeployStaging._id],
    attempts: 0,
    maxAttempts: 2,
    executionLogs: [
      { timestamp: minsAgo(25), level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  // Project 2: Analytics Data ETL (fresh DAG ready to claim from Stage 0)
  const etlProject = await Project.create({
    name: 'Analytics Data ETL',
    description:
      'Daily ingestion, cleaning, warehouse aggregation, and BI cache refresh workflow.',
    ownerId: admin._id,
    members,
  });

  const etlOrders = await Task.create({
    projectId: etlProject._id,
    title: 'Extract Orders Feed',
    description: 'Pull previous 24h order events from primary export.',
    status: 'READY',
    priority: 9,
    dependsOn: [],
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: minsAgo(10), level: 'INFO', message: 'Task created with initial status READY' },
    ],
  });

  const etlUsers = await Task.create({
    projectId: etlProject._id,
    title: 'Extract Users Snapshot',
    description: 'Sync account dimension attributes for cohort attribution.',
    status: 'READY',
    priority: 7,
    dependsOn: [],
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: minsAgo(10), level: 'INFO', message: 'Task created with initial status READY' },
    ],
  });

  const etlValidate = await Task.create({
    projectId: etlProject._id,
    title: 'Validate & Deduplicate',
    description: 'Enforce schema checks and drop duplicate event IDs.',
    status: 'PENDING',
    priority: 8,
    dependsOn: [etlOrders._id, etlUsers._id],
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: minsAgo(10), level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  const etlRevenue = await Task.create({
    projectId: etlProject._id,
    title: 'Compute Revenue Mart',
    description: 'Aggregate daily GMV, refunds, and net revenue by region.',
    status: 'PENDING',
    priority: 8,
    dependsOn: [etlValidate._id],
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: minsAgo(10), level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  const etlCohorts = await Task.create({
    projectId: etlProject._id,
    title: 'Compute Retention Cohorts',
    description: 'Calculate 7d/30d repeat-purchase cohort metrics.',
    status: 'PENDING',
    priority: 6,
    dependsOn: [etlValidate._id],
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: minsAgo(10), level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  await Task.create({
    projectId: etlProject._id,
    title: 'Publish Dashboard Cache',
    description: 'Warm executive BI dashboard views and emit completion webhook.',
    status: 'PENDING',
    priority: 10,
    dependsOn: [etlRevenue._id, etlCohorts._id],
    attempts: 0,
    maxAttempts: 2,
    executionLogs: [
      { timestamp: minsAgo(10), level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  console.log('[Seed] Created demo users:');
  console.log(`  ADMIN : admin@taskforge.dev  / ${DEMO_PASSWORD}`);
  console.log(`  MEMBER: member@taskforge.dev / ${DEMO_PASSWORD}`);
  console.log(`  WORKER: worker@taskforge.dev / ${DEMO_PASSWORD}`);
  console.log('[Seed] Created 2 demo projects with multi-stage DAGs (13 tasks total).');

  await disconnectDatabase();
}

seed().catch(async (err: unknown) => {
  console.error('[Seed] Error:', err);
  await disconnectDatabase().catch(() => undefined);
  process.exit(1);
});
