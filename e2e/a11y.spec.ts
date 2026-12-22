import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { OFFICE } from './data';
import { confirmPin, expect, placePinByCoordinates, RESULT_WAIT, sendButton, startWithoutPhoto, test, writeNote } from './test';

// Settled pages only: contrast checks mid-transition would measure half-faded colors.
test.use({ reducedMotion: 'reduce' });

async function expectNoSeriousIssues(page: Page, view: string) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const serious = violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => `${violation.id} (${violation.impact}): ${violation.help}\n    ${violation.nodes.map((node) => node.target.join(' ')).join('\n    ')}`);
  expect(serious, `axe on ${view}`).toEqual([]);
}

test('the report has no serious or critical axe issues at any step', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoSeriousIssues(page, 'the hero');

  await startWithoutPhoto(page);
  await expect(page.getByRole('application', { name: /^Map\./ })).toBeVisible();
  await placePinByCoordinates(page);
  await expect(page.getByRole('button', { name: 'Yes, it’s here' })).toBeEnabled();
  await expectNoSeriousIssues(page, 'the pin step');

  await confirmPin(page);
  await expect(page.getByText('Loading map facts for this spot…')).toHaveCount(0);
  await writeNote(page);
  await expectNoSeriousIssues(page, 'the note step');

  await sendButton(page).click();
  await expect(page.getByRole('heading', { name: OFFICE })).toBeVisible(RESULT_WAIT);
  await expect(page.getByRole('heading', { name: 'Search it yourself' })).toBeVisible();
  await expectNoSeriousIssues(page, 'the result');
});

for (const path of ['/tech', '/privacy']) {
  test(`${path} has no serious or critical axe issues`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSeriousIssues(page, path);
  });
}
