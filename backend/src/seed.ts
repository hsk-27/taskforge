import bcrypt from 'bcryptjs';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';
import { Project } from './models/project.model.js';
import { Report } from './models/report.model.js';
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
  const demoProjectNames = [
    'Executive Report Pipeline',
    'Resilience & Replay Pipeline',
    'CI/CD Release Pipeline',
    'Analytics Data ETL',
  ];
  const oldProjects = await Project.find({ name: { $in: demoProjectNames } }, { _id: 1 });
  const oldProjectIds = oldProjects.map((p) => p._id);
  if (oldProjectIds.length > 0) {
    await Promise.all([
      Task.deleteMany({ projectId: { $in: oldProjectIds } }),
      Report.deleteMany({ projectId: { $in: oldProjectIds } }),
      Project.deleteMany({ _id: { $in: oldProjectIds } }),
    ]);
  }

  const members = [
    { userId: admin._id, role: 'ADMIN' as const },
    { userId: member._id, role: 'MEMBER' as const },
    { userId: worker._id, role: 'WORKER' as const },
  ];

  const now = new Date();

  // Project 1: Real end-to-end executable report generation pipeline.
  const reportProject = await Project.create({
    name: 'Executive Report Pipeline',
    description:
      'Automated MongoDB-backed workflow: project_snapshot -> calculate_metrics -> aggregate_report -> build_report.',
    ownerId: admin._id,
    members,
  });

  const snapTask = await Task.create({
    projectId: reportProject._id,
    title: 'Capture Project Snapshot',
    description: 'Reads authoritative project metadata and task states from MongoDB.',
    status: 'READY',
    priority: 10,
    dependsOn: [],
    handlerType: 'project_snapshot',
    inputPayload: { includeCompletedOnly: false, note: 'Scheduled workflow health capture' },
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: now, level: 'INFO', message: 'Task created with initial status READY' },
    ],
  });

  const metricsTask = await Task.create({
    projectId: reportProject._id,
    title: 'Calculate Workflow Metrics',
    description: 'Computes completion rates, status counts, attempts, and priority distribution.',
    status: 'PENDING',
    priority: 9,
    dependsOn: [snapTask._id],
    handlerType: 'calculate_metrics',
    inputPayload: { includePriorityBreakdown: true },
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: now, level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  const aggregateTask = await Task.create({
    projectId: reportProject._id,
    title: 'Aggregate Report Payload',
    description: 'Combines validated snapshot and metrics outputs into highlights and recommendations.',
    status: 'PENDING',
    priority: 8,
    dependsOn: [snapTask._id, metricsTask._id],
    handlerType: 'aggregate_report',
    inputPayload: { includeRecommendations: true },
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: now, level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  await Task.create({
    projectId: reportProject._id,
    title: 'Build & Persist Report',
    description: 'Idempotently persists a validated Report artifact in MongoDB keyed by (taskId, executionId).',
    status: 'PENDING',
    priority: 10,
    dependsOn: [aggregateTask._id],
    handlerType: 'build_report',
    inputPayload: { reportTitle: 'Executive Workflow Health Report' },
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: now, level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  // Project 2: Branching workflow demonstrating parallel workers, retries, blocking, and planning-only tasks.
  const resilienceProject = await Project.create({
    name: 'Resilience & Replay Pipeline',
    description:
      'Parallel deterministic steps illustrating worker concurrency, exponential retry backoff, independent branches, and planning-only sign-off.',
    ownerId: admin._id,
    members,
  });

  const rootStep = await Task.create({
    projectId: resilienceProject._id,
    title: 'Initialize Pipeline Run',
    description: 'Fast deterministic setup step fanning out into two independent branches.',
    status: 'READY',
    priority: 10,
    dependsOn: [],
    handlerType: 'deterministic_step',
    inputPayload: { label: 'init', delayMs: 600, failOnAttempts: [] },
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: now, level: 'INFO', message: 'Task created with initial status READY' },
    ],
  });

  const branchA = await Task.create({
    projectId: resilienceProject._id,
    title: 'Branch A — Fast Validation',
    description: 'Independent healthy branch that finishes even if Branch B retries or fails.',
    status: 'PENDING',
    priority: 8,
    dependsOn: [rootStep._id],
    handlerType: 'deterministic_step',
    inputPayload: { label: 'branch-a', delayMs: 1200, failOnAttempts: [] },
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: now, level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  const branchB = await Task.create({
    projectId: resilienceProject._id,
    title: 'Branch B — Transient Retry Demo',
    description: 'Fails deterministically on attempt 1, backs off, and succeeds on attempt 2.',
    status: 'PENDING',
    priority: 7,
    dependsOn: [rootStep._id],
    handlerType: 'deterministic_step',
    inputPayload: {
      label: 'branch-b',
      delayMs: 800,
      failOnAttempts: [1],
      failMessage: 'Simulated transient upstream timeout on attempt 1',
    },
    attempts: 0,
    maxAttempts: 3,
    executionLogs: [
      { timestamp: now, level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  const joinStep = await Task.create({
    projectId: resilienceProject._id,
    title: 'Finalize Verification Gate',
    description: 'Unlocks only after both Branch A and Branch B complete.',
    status: 'PENDING',
    priority: 9,
    dependsOn: [branchA._id, branchB._id],
    handlerType: 'deterministic_step',
    inputPayload: { label: 'finalize', delayMs: 500, failOnAttempts: [] },
    attempts: 0,
    maxAttempts: 2,
    executionLogs: [
      { timestamp: now, level: 'INFO', message: 'Task created with initial status PENDING' },
    ],
  });

  await Task.create({
    projectId: resilienceProject._id,
    title: 'Human Release Sign-Off (Planning Only)',
    description: 'No handlerType assigned; background workers intentionally skip this task.',
    status: 'PENDING',
    priority: 5,
    dependsOn: [joinStep._id],
    handlerType: null,
    inputPayload: null,
    attempts: 0,
    maxAttempts: 1,
    executionLogs: [
      { timestamp: now, level: 'INFO', message: 'Planning-only task created with status PENDING' },
    ],
  });

  console.log('[Seed] Created demo users:');
  console.log(`  ADMIN : admin@taskforge.dev  / ${DEMO_PASSWORD}`);
  console.log(`  MEMBER: member@taskforge.dev / ${DEMO_PASSWORD}`);
  console.log(`  WORKER: worker@taskforge.dev / ${DEMO_PASSWORD}`);
  console.log('[Seed] Created 2 executable demo projects (9 tasks total).');

  await disconnectDatabase();
}

seed().catch(async (err: unknown) => {
  console.error('[Seed] Error:', err);
  await disconnectDatabase().catch(() => undefined);
  process.exit(1);
});
