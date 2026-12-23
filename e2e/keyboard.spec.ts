import type { Locator, Page } from '@playwright/test';
import { OFFICE, OFFICE_EMAIL, SPOT } from './data';
import { confirmPin, expect, investigating, NOTE, placePinByCoordinates, RESULT_WAIT, sendButton, startWithoutPhoto, test } from './test';

/** Fails unless the focused element shows a focus ring (an outline or a box shadow) for keyboard focus. */
async function expectFocusRing(page: Page) {
  const focused = await page.evaluate(() => {
    let element = document.activeElement;
    // Google's search suggestions render in a shadow root; focus inside it shows on the host.
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    if (!element || element === document.body) return null;
    const style = getComputedStyle(element);
    return {
      element: element.outerHTML.slice(0, 120),
      focusVisible: element.matches(':focus-visible'),
      ring: (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none',
    };
  });
  expect(focused, 'Tab moved focus off the page').not.toBeNull();
  expect(focused, `no visible focus on ${focused?.element}`).toMatchObject({ focusVisible: true, ring: true });
}

/** Presses Tab until `target` has focus, checking that every stop on the way shows where focus is. */
async function tabTo(page: Page, target: Locator, maxPresses = 80) {
  await target.waitFor();
  for (let press = 0; press < maxPresses; press += 1) {
    await page.keyboard.press('Tab');
    await expectFocusRing(page);
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error(`${maxPresses} presses of Tab never reached ${target}`);
}

test('a key pressed right after a step moves focus is never undone, even when frames come slowly', async ({ page }) => {
  // A busy phone can take a long time to draw its next frame; nothing may wait for one before moving focus.
  await page.addInitScript(() => {
    window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 400);
  });
  await startWithoutPhoto(page);
  await placePinByCoordinates(page);
  await confirmPin(page);
  // Confirming moves focus to the note step's heading, so a Tab right away goes on from there into the step (to a clue
  // button, or in Safari, which tabs to buttons only on request, to the note), and stays there once the slow frame comes.
  await page.keyboard.press('Tab');
  await page.waitForTimeout(600);
  const heading = page.getByRole('heading', { name: 'Step 3: What’s broken' });
  const step = page.getByRole('listitem').filter({ has: heading });
  await expect(heading).not.toBeFocused();
  await expect(step.locator(':focus')).toHaveCount(1);
});

test('the whole report works from the keyboard, with focus always visible', async ({ page, browserName }) => {
  // Safari's Tab skips links unless "Press Tab to highlight each item on a webpage" is on (Option-Tab otherwise,
  // which Playwright's WebKit can't press outside macOS), so WebKit checks every stop except links.
  const tabsToLinks = browserName !== 'webkit';
  await page.goto('/');

  await tabTo(page, page.getByRole('button', { name: 'Report without a photo' }));
  await page.keyboard.press('Enter');

  await tabTo(page, page.getByText('Enter coordinates instead'));
  await page.keyboard.press('Space');
  await tabTo(page, page.getByLabel('Latitude'));
  await page.keyboard.type(String(SPOT.latitude));
  await tabTo(page, page.getByLabel('Longitude'));
  await page.keyboard.type(String(SPOT.longitude));
  await page.keyboard.press('Enter');

  // Disabled buttons are out of the tab order: wait for the address lookup to enable it.
  const confirm = page.getByRole('button', { name: 'Yes, it’s here' });
  await expect(confirm).toBeEnabled();
  await tabTo(page, confirm);
  await page.keyboard.press('Enter');

  const note = page.getByRole('textbox', { name: 'What’s broken, and where exactly?' });
  await tabTo(page, note);
  await page.keyboard.type(NOTE);
  await tabTo(page, sendButton(page));
  await page.keyboard.press('Space');

  await expect(investigating(page)).toBeVisible();
  const heading = page.getByRole('heading', { name: OFFICE });
  await expect(heading).toBeFocused(RESULT_WAIT);

  // The answer and the email are reachable too.
  if (tabsToLinks) await tabTo(page, page.getByRole('link', { name: 'District 3 maintenance' }));
  const to = page.getByRole('textbox', { name: 'To', exact: true });
  await tabTo(page, to);
  await expect(to).toHaveValue(OFFICE_EMAIL);
  if (tabsToLinks) await tabTo(page, page.getByRole('link', { name: /^(Open in mail app|Other mail app)$/ }));
});
