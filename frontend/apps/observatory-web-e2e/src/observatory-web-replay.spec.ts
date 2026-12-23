import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  failedRunId,
  missingConversationId,
  replayConversationId,
  replayErrorSummary,
} from './support/observatory-insights-fixture';
import { expectNoA11yViolations, openFixture } from './support/observatory-web-fixture';
import { contentLink, expectPath, pageHeading } from './support/observatory-nav';

/**
 * More › Replay a chat (OBS-M-22, OBS-M-23, OBS-M-24; boards W2ObsMReplay, W2ObsMStatesReplay,
 * W2ObsMFlows2). The fixture chat has two turns and 11 items on the flat timeline:
 * turn 1 (the good run) is items 1-5, turn 2 (the failed run) is items 6-11, and its tool step,
 * item 10, is the first error. Metadata only: no message or tool text anywhere.
 */
const problems = { insights: { problems: true } } as const;
const TOTAL = 11;
const TURN_2_START = 6;
const FIRST_ERROR = 10;
const REPLAY_PATH = `/more/replay/${replayConversationId}`;
const PRIVACY_NOTE = "Message text isn't kept by the Observatory; only timing and sizes.";

function main(page: Page): Locator {
  return page.getByRole('main');
}

function control(page: Page, name: RegExp): Locator {
  return main(page).getByRole('button', { name });
}

const FIRST = /^(first|first step|go to the first step)$/i;
const BACK = /^(back|previous|previous step|step back)$/i;
const NEXT = /^(next|next step|step forward)$/i;
const LAST = /^(last|last step|last loaded step|go to the last step)$/i;
const PLAY = /^play$/i;
const PAUSE = /^pause$/i;
const JUMP = /^jump to first error$/i;

/** "Step 3 of 11", with or without "more to load" after it. */
async function expectStep(page: Page, step: number): Promise<void> {
  await expect(main(page).getByText(new RegExp(`^\\s*Step ${step} of ${TOTAL}\\b`)).first()).toBeVisible();
}

async function readStep(page: Page): Promise<number> {
  const text = await main(page).getByText(new RegExp(`^\\s*Step \\d+ of ${TOTAL}\\b`)).first().innerText();
  return Number(/^Step (\d+)/.exec(text)?.[1] ?? Number.NaN);
}

function currentItem(page: Page): Locator {
  return main(page).locator('[aria-current="step"]');
}

test.describe('Observatory Web mocked browser acceptance: replay a chat', () => {
  test('opens a chat from More and steps, plays, changes speed and jumps to the first error', async ({ page }) => {
    await page.clock.install();
    await openFixture(page, problems, '/more');

    await contentLink(page, 'Replay a chat').click();
    await expectPath(page, '/more/replay');
    await expect(pageHeading(page)).toHaveText('Replay a chat');
    await expect(main(page).getByText(PRIVACY_NOTE)).toBeVisible();

    await main(page).locator(`a[href="${REPLAY_PATH}"]`).first().click();
    await expectPath(page, REPLAY_PATH);
    await expect(pageHeading(page)).toHaveText('Chat replay');
    await expect(main(page).getByText(PRIVACY_NOTE)).toBeVisible();
    await expectStep(page, 1);
    await expect(control(page, FIRST)).toBeDisabled();
    await expect(control(page, BACK)).toBeDisabled();
    await expectNoA11yViolations(page);

    // Step forward and back.
    await control(page, NEXT).click();
    await expectStep(page, 2);
    await control(page, NEXT).click();
    await expectStep(page, 3);
    await control(page, BACK).click();
    await expectStep(page, 2);
    await expect(currentItem(page)).toHaveCount(1);

    // Play advances by itself, Pause stops it.
    await control(page, PLAY).click();
    await expect(control(page, PAUSE)).toBeVisible();
    await expect.poll(() => readStep(page), { timeout: 5_000 }).toBeGreaterThan(2);
    await control(page, PAUSE).click();
    await expect(control(page, PLAY)).toBeVisible();
    const paused = await readStep(page);
    // Run past several playback ticks: a paused player must not move.
    await page.clock.runFor(2_000);
    expect(await readStep(page)).toBe(paused);

    // Speed choices.
    const speed = main(page).getByRole('combobox', { name: /speed/i });
    await expect(speed.locator('option')).toHaveText(['0.5x', '1x', '2x', '4x']);
    await speed.selectOption({ label: '2x' });
    await expect(speed.locator('option:checked')).toHaveText('2x');

    // Last and First.
    await control(page, LAST).click();
    await expectStep(page, TOTAL);
    await expect(control(page, NEXT)).toBeDisabled();
    await control(page, FIRST).click();
    await expectStep(page, 1);

    // Jump to first error lands on the failed tool step of turn 2.
    await control(page, JUMP).click();
    await expectStep(page, FIRST_ERROR);
    await expect(currentItem(page)).toContainText(replayErrorSummary);

    // Its turn opens the run page in Problems.
    await main(page).locator(`a[href="/problems/${failedRunId}"]`).first().click();
    await expectPath(page, `/problems/${failedRunId}`);
    await expect(pageHeading(page)).toBeVisible();
  });

  test('the keyboard drives the player', async ({ page }) => {
    await openFixture(page, problems, REPLAY_PATH);
    await expectStep(page, 1);
    await control(page, NEXT).focus();
    await page.keyboard.press('ArrowRight');
    await expectStep(page, 2);
    await page.keyboard.press('ArrowLeft');
    await expectStep(page, 1);
    await page.keyboard.press('e');
    await expectStep(page, FIRST_ERROR);
    await page.keyboard.press('Home');
    await expectStep(page, 1);
    // Last: Next turns off here, so this is the final key press.
    await page.keyboard.press('End');
    await expectStep(page, TOTAL);
  });

  test('the run page links to its chat and the player starts on that turn', async ({ page }) => {
    await openFixture(page, problems, `/problems/${failedRunId}`);
    const replay = main(page).getByRole('link', { name: 'Replay this chat' });
    await expect(replay).toHaveAttribute('href', `${REPLAY_PATH}?run=${failedRunId}`);
    await replay.click();
    await expect(page).toHaveURL((url) => url.pathname === REPLAY_PATH && url.searchParams.get('run') === failedRunId);
    await expect(pageHeading(page)).toHaveText('Chat replay');
    await expectStep(page, TURN_2_START);
    await expect(currentItem(page)).toContainText('Turn 2');
  });

  test("an unknown chat says it can't be found and leads back to the list", async ({ page }) => {
    await openFixture(page, problems, `/more/replay/${missingConversationId}`);
    await expect(main(page).getByText("We can't find this chat")).toBeVisible();
    await main(page).getByRole('link', { name: 'Back to Replay a chat' }).click();
    await expectPath(page, '/more/replay');
    await expect(pageHeading(page)).toHaveText('Replay a chat');
  });
});
