import { expect, test, type Page } from '@playwright/test';

const E2E_EMAIL = process.env.E2E_EMAIL ?? 'admin@taskforge.dev';
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'Password123!';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(E2E_EMAIL);
  await page.getByPlaceholder('••••••••').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/projects$/);
}

async function createProject(page: Page, name: string, description: string) {
  await page.getByRole('button', { name: /new project/i }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByPlaceholder(/video transcoding/i).fill(name);
  await dialog.getByPlaceholder(/describe the workflow/i).fill(description);
  await dialog.getByRole('button', { name: /^create project$/i }).click();
  await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible();
  await page.getByRole('link', { name: new RegExp(name) }).click();
  await expect(page).toHaveURL(/\/projects\/[a-f0-9]{24}$/);
}

async function createTask(
  page: Page,
  options: {
    title: string;
    handlerType?: string;
    payload?: Record<string, unknown>;
    maxAttempts?: number;
    dependsOn?: string[];
  }
) {
  await page.getByRole('button', { name: /add task/i }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^title$/i).fill(options.title);

  if (options.handlerType) {
    await dialog.getByLabel(/execution handler/i).selectOption(options.handlerType);
    if (options.payload !== undefined) {
      await dialog.getByLabel(/input payload/i).fill(JSON.stringify(options.payload, null, 2));
    }
  }
  if (options.maxAttempts !== undefined) {
    await dialog.getByLabel(/max attempts/i).fill(String(options.maxAttempts));
  }
  if (options.dependsOn) {
    for (const depTitle of options.dependsOn) {
      await dialog.getByLabel(depTitle).check();
    }
  }

  await dialog.getByRole('button', { name: /^create task$/i }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(options.title).first()).toBeVisible();
}

async function deleteCurrentProject(page: Page) {
  await page.getByRole('button', { name: /settings/i }).click();
  const settingsDialog = page.getByRole('dialog');
  await settingsDialog.getByRole('button', { name: /delete project/i }).click();
  const confirmDialog = page.getByRole('alertdialog', { name: /delete entire project/i });
  await confirmDialog.getByRole('button', { name: /delete project/i }).click();
  await expect(page).toHaveURL(/\/projects$/);
}

test.describe('TaskForge Critical Workflow Journeys', () => {
  test('executes a 4-stage report workflow across live workers and displays the persisted report', async ({
    page,
  }) => {
    const projectName = `E2E Report ${Date.now()}`;
    await login(page);
    await createProject(page, projectName, 'Automated Playwright report workflow');

    await createTask(page, {
      title: 'E2E Snapshot',
      handlerType: 'project_snapshot',
      payload: { includeCompletedOnly: false, note: 'playwright-e2e' },
    });
    await createTask(page, {
      title: 'E2E Metrics',
      handlerType: 'calculate_metrics',
      payload: { includePriorityBreakdown: true },
      dependsOn: ['E2E Snapshot'],
    });
    await createTask(page, {
      title: 'E2E Aggregate',
      handlerType: 'aggregate_report',
      payload: { includeRecommendations: true },
      dependsOn: ['E2E Snapshot', 'E2E Metrics'],
    });
    await createTask(page, {
      title: 'E2E Build Report',
      handlerType: 'build_report',
      payload: { reportTitle: `${projectName} Artifact` },
      dependsOn: ['E2E Aggregate'],
    });

    // Live workers + SSE automatically transition all 4 stages to COMPLETED.
    await expect(page.getByText('100% complete')).toBeVisible({ timeout: 25_000 });

    await page.getByRole('button', { name: /^reports$/i }).click();
    await expect(page.getByText(`${projectName} Artifact`)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('PERSISTED', { exact: true })).toBeVisible();

    await deleteCurrentProject(page);
  });

  test('propagates terminal failure to BLOCKED, preserves healthy branch, and replays failed subgraph cleanly', async ({
    page,
  }) => {
    const projectName = `E2E Replay ${Date.now()}`;
    await login(page);
    await createProject(page, projectName, 'Automated Playwright failure and replay workflow');

    await createTask(page, {
      title: 'E2E Root',
      handlerType: 'deterministic_step',
      payload: { label: 'root', delayMs: 100, failOnAttempts: [] },
      maxAttempts: 2,
    });
    await createTask(page, {
      title: 'E2E Healthy Branch',
      handlerType: 'deterministic_step',
      payload: { label: 'healthy', delayMs: 100, failOnAttempts: [] },
      maxAttempts: 2,
      dependsOn: ['E2E Root'],
    });
    await createTask(page, {
      title: 'E2E Failing Branch',
      handlerType: 'deterministic_step',
      payload: { label: 'bad', delayMs: 100, failOnAttempts: [1] },
      maxAttempts: 1,
      dependsOn: ['E2E Root'],
    });
    await createTask(page, {
      title: 'E2E Blocked Child',
      handlerType: 'deterministic_step',
      payload: { label: 'child', delayMs: 100, failOnAttempts: [] },
      maxAttempts: 1,
      dependsOn: ['E2E Failing Branch'],
    });

    // Wait for automatic live execution via workers + SSE.
    await expect(page.getByText(/Blocked by failed prerequisite "E2E Failing Branch"/)).toBeVisible(
      { timeout: 25_000 }
    );
    await expect(page.getByText('50% complete')).toBeVisible();

    // Fix the failing task payload and replay only the failed subgraph.
    await page.getByRole('button', { name: 'Edit task E2E Failing Branch' }).click();
    const editDialog = page.getByRole('dialog');
    await editDialog
      .getByLabel(/input payload/i)
      .fill(JSON.stringify({ label: 'fixed', delayMs: 100, failOnAttempts: [] }, null, 2));
    await editDialog.getByRole('button', { name: /save changes/i }).click();
    await expect(editDialog).toBeHidden();

    await page.getByRole('button', { name: 'Replay branch from E2E Failing Branch' }).click();
    const confirmDialog = page.getByRole('alertdialog', { name: /replay workflow branch/i });
    await confirmDialog.getByRole('button', { name: /replay branch/i }).click();

    await expect(page.getByText('100% complete')).toBeVisible({ timeout: 25_000 });
    // Healthy branch stayed on attempt 1 (never rerun).
    const healthyRow = page.locator('tr', { hasText: 'E2E Healthy Branch' });
    await expect(healthyRow).toContainText('1/2');

    await deleteCurrentProject(page);
  });
});
