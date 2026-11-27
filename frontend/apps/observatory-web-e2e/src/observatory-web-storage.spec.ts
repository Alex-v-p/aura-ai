import { expect, test, type Page } from '@playwright/test';
import {
  fixtureCsrfToken,
  openFixture,
  openDestination,
} from './support/observatory-web-fixture';

/**
 * More › Storage and cleanup (OBS-M-19) with the type-to-confirm dialog (OBS-M-20).
 * Was: the Retention section. The cutoff is picked in the owner's own time and sent as UTC.
 */

const isActionPoll = (url: URL) => /\/retention\/actions\/[^/]+$/.test(url.pathname);

/** Holds the first status check of a started cleanup until `release()` so "running" is observable. */
async function holdFirstCleanupPoll(page: Page): Promise<{ release: () => void }> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false;
  await page.route(isActionPoll, async (route) => {
    if (!held) {
      held = true;
      await gate;
    }
    await route.fallback();
  });
  return { release: () => release() };
}

function cutoffField(page: Page) {
  return page.getByLabel('Delete records from before', { exact: true });
}

function deleteOlderButton(page: Page) {
  return page.getByRole('button', { name: 'Delete older records…', exact: true });
}

function deleteAllButton(page: Page) {
  return page.getByRole('button', { name: 'Delete all records…', exact: true });
}

function deleteBeforeDialog(page: Page) {
  return page.getByRole('alertdialog', { name: /^Delete records from before / });
}

test.describe('Observatory Web mocked browser acceptance: storage', () => {
  test('uses keyboard-accessible cleanup confirmation, progress, failure, and refreshes after completion', async ({
    page,
  }) => {
    const fixture = await openFixture(page);
    await openDestination(page, 'Storage and cleanup');
    await expect(page.getByRole('heading', { level: 1, name: 'Storage and cleanup' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Delete older records', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Delete everything', exact: true })).toBeVisible();

    // Nothing can start before a cutoff is picked.
    await expect(deleteOlderButton(page)).toBeDisabled();
    await cutoffField(page).fill('2026-10-01T00:00');
    const expectedCutoff = await page.evaluate(() => new Date('2026-10-01T00:00').toISOString());
    const deleteButton = deleteOlderButton(page);
    await expect(deleteButton).toBeEnabled();
    await deleteButton.focus();
    await page.keyboard.press('Enter');

    const confirmation = deleteBeforeDialog(page);
    await expect(confirmation).toBeVisible();
    const cancel = confirmation.getByRole('button', { name: 'Cancel', exact: true });
    const confirmDelete = confirmation.getByRole('button', { name: 'Delete records', exact: true });
    await expect(cancel).toBeFocused();
    await expect(confirmDelete).toHaveClass(/variant-danger/);
    expect((await cancel.getAttribute('class')) ?? '').not.toMatch(/danger/);

    // Type-to-confirm: the delete button only turns on when DELETE is typed exactly.
    const confirmWord = confirmation.getByRole('textbox', { name: 'Type DELETE to confirm' });
    await expect(confirmDelete).toBeDisabled();
    await confirmWord.fill('delete');
    await expect(confirmDelete).toBeDisabled();

    await cancel.click();
    await expect(confirmation).toBeHidden();
    await expect(deleteButton).toBeFocused();
    expect(fixture.retentionRequests).toHaveLength(0);

    await deleteButton.press('Enter');
    await expect(confirmation).toBeVisible();
    // The typed word is cleared every time the dialog opens.
    await expect(confirmWord).toHaveValue('');
    await expect(confirmDelete).toBeDisabled();
    const firstPoll = await holdFirstCleanupPoll(page);
    await confirmWord.fill('DELETE');
    await expect(confirmDelete).toBeEnabled();
    await confirmWord.press('Enter');

    await expect.poll(() => fixture.retentionRequests.length).toBe(1);
    expect(fixture.retentionRequests[0]?.action).toBe('delete_before');
    expect(fixture.retentionRequests[0]?.body).toMatchObject({
      action: 'delete_before',
      cutoff: expectedCutoff,
    });
    expect(fixture.retentionRequests[0]?.headers['x-observatory-csrf']).toBe(fixtureCsrfToken);
    expect(fixture.retentionRequests[0]?.headers['idempotency-key']).toBeTruthy();
    expect(fixture.retentionRequests[0]?.headers['x-observatory-confirmation']).toBe(
      'delete-before',
    );

    // Progress: announced, and destructive controls are locked while it runs.
    await expect(confirmation).toBeHidden();
    // The day can be 30 Sept in a time zone west of UTC ("Sept" is four letters in en-GB).
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: /Deleting records from before \d{1,2} [A-Z][a-z]{2,3} 2026/ }),
    ).toBeVisible();
    await expect(deleteAllButton(page)).toBeDisabled();
    await expect(deleteOlderButton(page)).toBeDisabled();
    firstPoll.release();

    const done = page.getByRole('status').filter({ hasText: 'Cleanup finished' });
    await expect(done).toBeVisible();
    await expect(done).toContainText(/Deleted 2 records from before/);
    await done.getByText('Advanced', { exact: true }).click();
    await expect(done).toContainText('status succeeded');
    await expect(deleteAllButton(page)).toBeEnabled();

    const purge = deleteAllButton(page);
    await purge.focus();
    await page.keyboard.press('Enter');
    const purgeConfirmation = page.getByRole('alertdialog', { name: /^Delete all (\d+ )?records\?$/ });
    await expect(purgeConfirmation).toBeVisible();
    await expect(
      purgeConfirmation.getByRole('button', { name: 'Cancel', exact: true }),
    ).toBeFocused();
    const confirmPurge = purgeConfirmation.getByRole('button', {
      name: 'Delete everything',
      exact: true,
    });
    await expect(confirmPurge).toBeDisabled();
    // The single-word confirm of the older-records dialog is not enough here.
    const purgeWord = purgeConfirmation.getByRole('textbox', {
      name: 'Type DELETE EVERYTHING to confirm',
    });
    await purgeWord.fill('DELETE');
    await expect(confirmPurge).toBeDisabled();
    await purgeWord.fill('DELETE EVERYTHING');
    await confirmPurge.click();
    await expect.poll(() => fixture.retentionRequests.length).toBe(2);
    expect(fixture.retentionRequests[1]?.action).toBe('purge_all');
    expect(fixture.retentionRequests[1]?.headers['x-observatory-confirmation']).toBe('purge-all');
  });

  test('surfaces a cleanup failure without leaving destructive controls locked', async ({
    page,
  }) => {
    const fixture = await openFixture(page, { retentionFailure: true });
    await openDestination(page, 'Storage and cleanup');
    await cutoffField(page).fill('2026-10-01T00:00');
    await deleteOlderButton(page).click();
    const confirmation = deleteBeforeDialog(page);
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('textbox', { name: 'Type DELETE to confirm' }).fill('DELETE');
    await confirmation.getByRole('button', { name: 'Delete records', exact: true }).click();
    await expect.poll(() => fixture.retentionRequests.length).toBe(1);

    const failure = page.getByRole('alert').filter({ hasText: 'Nothing was deleted' });
    await expect(failure).toBeVisible();
    await expect(failure).toContainText("Storage isn't available right now");
    // The technical failure code stays behind the Details disclosure.
    await failure.getByText('Details', { exact: true }).click();
    await expect(failure.getByText(/storage_(unavailable|failure)/i)).toBeVisible();

    await expect(deleteAllButton(page)).toBeEnabled();
    await expect(deleteOlderButton(page)).toBeEnabled();
    await expect(cutoffField(page)).toBeEnabled();

    // Retry reopens the same confirmation instead of deleting without asking again.
    const retry = failure.getByRole('button', { name: 'Retry cleanup', exact: true });
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect(deleteBeforeDialog(page)).toBeVisible();
    expect(fixture.retentionRequests).toHaveLength(1);
  });

  test.describe('UTC retention boundary', () => {
    test.use({ timezoneId: 'America/Los_Angeles' });

    test('serializes a cutoff picked in the owner time zone as the exact UTC boundary', async ({
      page,
    }) => {
      const fixture = await openFixture(page);
      await openDestination(page, 'Storage and cleanup');
      const cutoff = cutoffField(page);
      await expect(cutoff).toHaveAccessibleDescription(/^Your time \(America\/Los_Angeles\)\./);
      await cutoff.fill('2026-10-01T12:34');
      // 12:34 Pacific daylight time is 19:34 UTC; the field's help says so before anything starts.
      // (The quality data card has the same "Your time" help, so read this field's own description.)
      await expect(cutoff).toHaveAccessibleDescription(
        /^Your time \(America\/Los_Angeles\)\. That's 1 Oct 2026, 19:34 UTC\./,
      );
      await deleteOlderButton(page).click();
      const confirmation = deleteBeforeDialog(page);
      await expect(confirmation).toBeVisible();
      await expect(confirmation).toContainText(
        'Everything recorded before 1 Oct 2026, 12:34 your time (1 Oct 2026, 19:34 UTC)',
      );
      await confirmation.getByRole('textbox', { name: 'Type DELETE to confirm' }).fill('DELETE');
      await confirmation.getByRole('button', { name: 'Delete records', exact: true }).click();
      await expect.poll(() => fixture.retentionRequests.length).toBe(1);
      expect(fixture.retentionRequests[0]?.body).toMatchObject({
        action: 'delete_before',
        cutoff: '2026-10-01T19:34:00.000Z',
      });
    });
  });
});
