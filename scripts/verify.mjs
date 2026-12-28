import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND_DIR = path.join(ROOT, 'backend');
const FRONTEND_DIR = path.join(ROOT, 'frontend');
const NODE = process.execPath;

function runStage(label, cwd, args, extraEnv = {}) {
  const startedAt = Date.now();
  process.stdout.write(`\n==> [${label}]\n`);
  const result = spawnSync(NODE, args, {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: 'inherit',
  });
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
  if (result.error) {
    console.error(`FAIL [${label}] (${elapsed}s): ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`FAIL [${label}] exited with code ${result.status ?? 1} (${elapsed}s)`);
    process.exit(result.status ?? 1);
  }
  process.stdout.write(`PASS [${label}] (${elapsed}s)\n`);
}

function buildIsolatedEnv(extraEnv) {
  const cleanEnv = {};
  for (const key of ['PATH', 'Path', 'PATHEXT', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) {
    if (process.env[key] !== undefined) {
      cleanEnv[key] = process.env[key];
    }
  }
  return { ...cleanEnv, ...extraEnv };
}

function runExpectedFailure(label, cwd, args, extraEnv, expectedPattern) {
  const startedAt = Date.now();
  process.stdout.write(`\n==> [${label}]\n`);
  const result = spawnSync(NODE, args, {
    cwd,
    env: buildIsolatedEnv(extraEnv),
    stdio: 'pipe',
    encoding: 'utf8',
  });
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
  if (result.error) {
    console.error(`FAIL [${label}] failed to spawn (${elapsed}s): ${result.error.message}`);
    process.exit(1);
  }
  if (result.status === null) {
    console.error(`FAIL [${label}] terminated by signal ${result.signal ?? 'unknown'} (${elapsed}s)`);
    process.exit(1);
  }
  if (result.status === 0) {
    console.error(`FAIL [${label}] unexpectedly exited 0 (${elapsed}s)`);
    process.exit(1);
  }
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  if (!expectedPattern.test(output)) {
    console.error(
      `FAIL [${label}] exited ${result.status} but output did not match ${expectedPattern} (${elapsed}s):\n${output.trim()}`
    );
    process.exit(1);
  }
  process.stdout.write(`PASS [${label}] rejected as expected (exit ${result.status}, ${elapsed}s)\n`);
}

function walkSourceFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

function runStaticHygieneChecks() {
  const startedAt = Date.now();
  process.stdout.write('\n==> [static:hygiene]\n');

  const scanDirs = [
    path.join(BACKEND_DIR, 'src'),
    path.join(BACKEND_DIR, 'tests'),
    path.join(FRONTEND_DIR, 'src'),
  ];
  const forbiddenSourcePattern = /:\s*any\b|<any>|as\s+any\b|\bany\[\]|window\.confirm/;
  const sourceHits = [];
  for (const dir of scanDirs) {
    for (const file of walkSourceFiles(dir)) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (forbiddenSourcePattern.test(line)) {
          sourceHits.push(`${path.relative(ROOT, file)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
  }
  if (sourceHits.length > 0) {
    console.error(`FAIL [static:hygiene] forbidden patterns found:\n${sourceHits.join('\n')}`);
    process.exit(1);
  }

  const distDir = path.join(FRONTEND_DIR, 'dist');
  const assetsDir = path.join(distDir, 'assets');
  if (!fs.existsSync(assetsDir)) {
    console.error('FAIL [static:hygiene] frontend/dist/assets missing; run build first');
    process.exit(1);
  }
  const bundleForbidden =
    /Password123!|admin@taskforge\.dev|member@taskforge\.dev|worker@taskforge\.dev|taskforge_refresh\b/;
  const walkDistFiles = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...walkDistFiles(full));
      } else if (/\.(js|mjs|css|html|map)$/.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  };
  const bundleHits = [];
  for (const file of walkDistFiles(distDir)) {
    const content = fs.readFileSync(file, 'utf8');
    if (bundleForbidden.test(content)) {
      bundleHits.push(path.relative(ROOT, file));
    }
  }
  if (bundleHits.length > 0) {
    console.error(
      `FAIL [static:hygiene] demo credential or token name leaked into bundle: ${bundleHits.join(', ')}`
    );
    process.exit(1);
  }

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
  process.stdout.write(`PASS [static:hygiene] 0 source violations, 0 bundle leaks (${elapsed}s)\n`);
}

// Execute deterministic verification pipeline in dependency order.
const totalStart = Date.now();
const strongA = crypto.randomBytes(32).toString('hex');
const strongB = crypto.randomBytes(32).toString('hex');

runStage('backend:typecheck', BACKEND_DIR, [
  'node_modules/typescript/bin/tsc',
  '--noEmit',
  '--noUnusedLocals',
  '--noUnusedParameters',
]);
runStage('backend:build', BACKEND_DIR, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json']);
runStage('backend:test', BACKEND_DIR, ['node_modules/vitest/vitest.mjs', 'run']);

runExpectedFailure(
  'backend:prod-reject-placeholder-secrets',
  BACKEND_DIR,
  ['-e', "import('./dist/config/env.js')"],
  {
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb://localhost:27017/taskforge',
    JWT_ACCESS_SECRET: 'change-me-access-secret-minimum-32-chars',
    JWT_REFRESH_SECRET: 'change-me-refresh-secret-minimum-32-chars',
  },
  /placeholder|development|weak/i
);

runExpectedFailure(
  'backend:prod-reject-identical-secrets',
  BACKEND_DIR,
  ['-e', "import('./dist/config/env.js')"],
  {
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb://localhost:27017/taskforge',
    JWT_ACCESS_SECRET: strongA,
    JWT_REFRESH_SECRET: strongA,
  },
  /must be distinct/i
);

runExpectedFailure(
  'backend:prod-block-demo-seed',
  BACKEND_DIR,
  ['dist/seed.js'],
  {
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb://localhost:27017/taskforge',
    JWT_ACCESS_SECRET: strongA,
    JWT_REFRESH_SECRET: strongB,
  },
  /Refusing to seed demo accounts.*NODE_ENV=production/i
);

runStage('frontend:typecheck', FRONTEND_DIR, [
  'node_modules/typescript/bin/tsc',
  '--noEmit',
  '--noUnusedLocals',
  '--noUnusedParameters',
]);
runStage('frontend:test', FRONTEND_DIR, ['node_modules/vitest/vitest.mjs', 'run']);
runStage('frontend:build', FRONTEND_DIR, ['node_modules/vite/bin/vite.js', 'build']);
runStaticHygieneChecks();

const totalElapsed = ((Date.now() - totalStart) / 1000).toFixed(2);
process.stdout.write(`\nALL VERIFICATION STAGES PASSED (${totalElapsed}s)\n`);
