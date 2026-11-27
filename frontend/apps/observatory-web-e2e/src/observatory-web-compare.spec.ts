import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  runId,
  comparisonRunId,
  openFixture,
  openDestination,
  expectNoA11yViolations,
} from './support/observatory-web-fixture';
import { pageHeading, sectionTab } from './support/observatory-nav';

/**
 * More › Compare two runs (OBS-P-24, OBS-P-25; boards W2ObsPCompare, W2ObsPCompareResult,
 * W2ObsPStatesCompare). A is the run to compare against, B is compared with it. The fixture's
 * comparison has A succeeded in 5.00 s and B failed in 6.20 s.
 */
const RESULT_HEADLINE = 'B was 1.20 s slower and failed.';
const PICKER_LABELS = { A: 'A · compare against this', B: 'B' } as const;

function main(page: Page): Locator {
  return page.getByRole('main');
}

function picker(page: Page, side: 'A' | 'B'): Locator {
  return page.getByRole('combobox', { name: PICKER_LABELS[side], exact: true });
}

function picks(page: Page): Locator {
  return page.getByRole('region', { name: 'Choose two runs' });
}

function compareButton(page: Page): Locator {
  return main(page).getByRole('button', { name: 'Compare', exact: true });
}

function resetButton(page: Page): Locator {
  return main(page).getByRole('button', { name: 'Reset', exact: true });
}

function swapButton(page: Page): Locator {
  return main(page).getByRole('button', { name: 'Swap A and B', exact: true });
}

function resultHeading(page: Page): Locator {
  return main(page).getByRole('heading', { name: RESULT_HEADLINE, exact: true });
}

/** Picks a run by typing its id into the searchable picker and choosing the match with Enter. */
async function pickRun(page: Page, side: 'A' | 'B', id: string): Promise<void> {
  const box = picker(page, side);
  await box.fill(id);
  await box.press('Enter');
}

/** The run chosen in a picker, read from its listbox (option meta shows status and time). */
function selectedOption(page: Page, side: 'A' | 'B'): Locator {
  return page
    .getByRole('listbox', { name: `${PICKER_LABELS[side]} runs` })
    .getByRole('option', { selected: true });
}

async function compareFixtureRuns(page: Page): Promise<void> {
  await pickRun(page, 'A', runId);
  await pickRun(page, 'B', comparisonRunId);
  await compareButton(page).click();
}

test.describe('Observatory Web mocked browser acceptance: compare', () => {
  test('shows comparison retry only after a failed request and retries the same selection', async ({
    page,
  }) => {
    const fixture = await openFixture(page, {
      comparisonFailure: 'unavailable',
      comparisonRecovers: true,
    });
    await openDestination(page, 'Compare');
    await expect(main(page).getByRole('button', { name: 'Retry comparison', exact: true })).toHaveCount(0);
    await compareFixtureRuns(page);
    await expect(main(page).getByRole('alert')).toContainText('Comparison is unavailable right now.');
    const retry = main(page).getByRole('button', { name: 'Retry comparison', exact: true });
    await expect(retry).toBeVisible();
    await retry.press('Enter');
    await expect(resultHeading(page)).toBeVisible();
    await expect(main(page).getByText(/^A versus B · compared at/)).toBeVisible();
    expect(fixture.comparisonRequests).toEqual([
      { leftRunId: runId, rightRunId: comparisonRunId },
      { leftRunId: runId, rightRunId: comparisonRunId },
    ]);
    await expect(main(page).getByRole('button', { name: 'Retry comparison', exact: true })).toHaveCount(0);
  });

  test('compares two runs with keyboard-safe selection, plain differences, and page-only picks', async ({
    page,
  }) => {
    const fixture = await openFixture(page, { comparisonFailure: 'partial', healthChanged: true });
    await openDestination(page, 'Compare');
    await expect(pageHeading(page)).toHaveText('Compare two runs');
    await expect(picks(page).getByRole('heading', { name: 'Choose two runs', exact: true })).toBeVisible();
    const selectorLayout = await picks(page).locator('form').evaluate((element) => {
      const bounds = (item: Element) => {
        const rect = item.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        };
      };
      const controls = Array.from(element.querySelectorAll('label, input, button')).map(bounds);
      const overlaps = controls.some((left, index) =>
        controls
          .slice(index + 1)
          .some(
            (right) =>
              left.left < right.right &&
              left.right > right.left &&
              left.top < right.bottom &&
              left.bottom > right.top,
          ),
      );
      const container = bounds(element);
      return {
        overflow: element.scrollWidth - element.clientWidth,
        controls,
        overlaps,
        container,
      };
    });
    expect(selectorLayout.overflow).toBeLessThanOrEqual(1);
    expect(selectorLayout.overlaps).toBe(false);
    expect(
      selectorLayout.controls.every((control) => control.width > 0 && control.height > 0),
    ).toBe(true);
    expect(
      selectorLayout.controls.every(
        (control) =>
          control.left >= selectorLayout.container.left - 1 &&
          control.right <= selectorLayout.container.right + 1,
      ),
    ).toBe(true);

    // The same run twice is refused at once and Compare sends nothing.
    await pickRun(page, 'A', runId);
    await pickRun(page, 'B', runId);
    await expect(main(page).getByRole('alert')).toContainText("Pick two different runs. A run can't be compared with itself.");
    await expect(picker(page, 'B')).toHaveAttribute('aria-invalid', 'true');
    await compareButton(page).click();
    expect(fixture.comparisonRequests).toEqual([]);

    await pickRun(page, 'B', comparisonRunId);
    await compareButton(page).click();
    await expect(resultHeading(page)).toBeFocused();
    await expect(page.getByRole('region', { name: 'Run summary' }).getByRole('table')).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Steps of both runs' }).getByRole('table'),
    ).toContainText('Whole answer');
    await expect(
      page.getByRole('region', { name: 'Measurements per part of Aura' }).getByRole('table'),
    ).toContainText('Matched');
    await expect(main(page).getByText(/Recording: A complete, B complete\./)).toBeVisible();
    await expect(
      main(page).getByRole('status').filter({ hasText: 'Partly compared.' }),
    ).toContainText('never "Same"');
    await expect(main(page).getByRole('button', { name: 'Retry comparison', exact: true })).toHaveCount(0);

    // Changing a pick keeps the previous result, marked as previous, until Compare or Reset.
    await pickRun(page, 'A', comparisonRunId);
    await expect(main(page).getByRole('status').filter({ hasText: 'Your picks changed.' })).toBeVisible();
    await expect(main(page).getByText(/^Previous comparison · compared at/)).toBeVisible();
    await expect(resetButton(page)).toBeEnabled();
    await swapButton(page).click();
    await expect(main(page).getByRole('status').filter({ hasText: 'Your picks changed.' })).toBeVisible();
    await resetButton(page).click();
    await expect(resultHeading(page)).toHaveCount(0);
    await expect(resetButton(page)).toBeDisabled();
    expect(fixture.comparisonRequests).toEqual([{ leftRunId: runId, rightRunId: comparisonRunId }]);
    const state = await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
      url: location.href,
    }));
    expect(state.local).toEqual([]);
    expect(state.session).toEqual([]);
    expect(state.url).not.toMatch(/run-comparisons|leftRunId|rightRunId|comparisonRunId|left=|right=/);
    expect(state.url).not.toContain(runId);
    expect(state.url).not.toContain(comparisonRunId);
  });

  test('uses Tab, Enter, and Space for compare, swap, reset, and focus return', async ({
    page,
  }) => {
    const fixture = await openFixture(page, { comparisonFailure: 'partial' });
    await openDestination(page, 'Compare', true);
    const left = picker(page, 'A');
    const right = picker(page, 'B');
    const swap = swapButton(page);
    const submit = compareButton(page);
    await pickRun(page, 'A', runId);
    await pickRun(page, 'B', comparisonRunId);
    await left.focus();
    await page.keyboard.press('Tab');
    await expect(swap).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(right).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(submit).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(resultHeading(page)).toBeFocused();
    expect(fixture.comparisonRequests).toEqual([{ leftRunId: runId, rightRunId: comparisonRunId }]);

    await swap.focus();
    await page.keyboard.press('Space');
    await expect(left).toBeFocused();
    // Focusing a picker opens its list; the chosen run is the selected option.
    await expect(selectedOption(page, 'A')).toContainText('Failed · 6.20 s');
    await page.keyboard.press('Escape');
    await right.focus();
    await expect(selectedOption(page, 'B')).toContainText('Succeeded · 5.00 s');
    await page.keyboard.press('Escape');

    const reset = resetButton(page);
    await reset.focus();
    await page.keyboard.press('Space');
    await expect(left).toBeFocused();
    await expect(left).toHaveValue('');
    await expect(right).toHaveValue('');
    await expect(reset).toBeDisabled();
    await expect(main(page).getByRole('status').filter({ hasText: 'Pick two runs to compare' })).toBeVisible();
    await expect(main(page).getByRole('button', { name: 'Retry comparison', exact: true })).toHaveCount(0);
  });

  test('keeps malformed and service-down comparisons recoverable', async ({ page }) => {
    await openFixture(page, { comparisonFailure: 'malformed' });
    await openDestination(page, 'Compare');
    await compareFixtureRuns(page);
    await expect(main(page).getByRole('alert')).toContainText("The Observatory sent something we couldn't read.");
    await expect(main(page).getByRole('alert')).toContainText('Nothing from it was shown.');
    await expect(main(page).getByRole('button', { name: 'Retry comparison', exact: true })).toBeVisible();
    await expect(resultHeading(page)).toHaveCount(0);
  });

  test('maps rejected and unavailable comparison responses to actionable states', async ({
    page,
  }) => {
    await openFixture(page, { comparisonFailure: 'rejected' });
    await openDestination(page, 'Compare');
    await compareFixtureRuns(page);
    await expect(main(page).getByRole('alert')).toContainText('The comparison was refused.');
    await expect(main(page).getByRole('alert')).toContainText('Pick two different runs that are still kept.');
  });

  test('shows service-down copy for a 503 comparison response', async ({ page }) => {
    await openFixture(page, { comparisonFailure: 'unavailable' });
    await openDestination(page, 'Compare');
    await compareFixtureRuns(page);
    await expect(main(page).getByRole('alert')).toContainText('Comparison is unavailable right now.');
    await expect(main(page).getByRole('alert')).toContainText("The Observatory didn't answer.");
  });

  test('reports successful freshness-unavailable and unavailable markers plainly', async ({
    page,
  }) => {
    await openFixture(page, { comparisonFailure: 'freshness-unavailable' });
    await openDestination(page, 'Compare');
    await compareFixtureRuns(page);
    await expect(resultHeading(page)).toBeVisible();
    await expect(main(page).getByText("We can't tell how recent this data is.", { exact: true })).toBeVisible();
    await expect(main(page).getByText(/1 version value is not available\./)).toBeVisible();
  });

  test('renders unavailable marker evidence without treating it as equal', async ({ page }) => {
    await openFixture(page, { comparisonFailure: 'unavailable-marker' });
    await openDestination(page, 'Compare');
    await compareFixtureRuns(page);
    await expect(main(page).getByText(/1 version value is not available\./)).toBeVisible();
    const toolRules = page
      .getByRole('region', { name: 'Versions used by each run' })
      .getByRole('row', { name: /Tool rules/ });
    await expect(toolRules).toContainText('Not available');
    await expect(toolRules).toContainText("Can't tell");
    await expect(toolRules).not.toContainText('Same');
  });

  test('keeps the chosen comparison visible while live updates are disconnected', async ({
    page,
  }) => {
    await openFixture(page, { comparisonFailure: 'partial', sseDisconnected: true });
    await openDestination(page, 'Compare');
    await compareFixtureRuns(page);
    await expect(main(page).getByRole('status').filter({ hasText: 'Live updates are off.' })).toBeVisible();
    await expect(resultHeading(page)).toBeVisible();
  });

  test('reflows the comparison at narrow, zoomed, dark, and reduced-motion settings', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await openFixture(page, { comparisonFailure: 'partial' });
    await openDestination(page, 'Compare');
    // Compare lives under More: the More tab is the current section.
    await expect(sectionTab(page, 'More')).toHaveAttribute('aria-current', 'page');
    // Pages are mounted only while their route is active: Compare is the only page in main.
    await expect(main(page).getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(pageHeading(page)).toHaveText('Compare two runs');
    await pickRun(page, 'A', runId);
    await pickRun(page, 'B', comparisonRunId);
    await compareButton(page).press('Enter');
    await expect(
      page.getByRole('region', { name: 'Measurements per part of Aura' }).getByRole('table'),
    ).toBeVisible();
    const computedSurface = await picks(page).evaluate((element) => {
      const style = getComputedStyle(element);
      return { color: style.color, background: style.backgroundColor };
    });
    const luminance = (color: string): number => {
      const channels =
        color
          .match(/\d+(?:\.\d+)?/g)
          ?.slice(0, 3)
          .map(Number) ?? [];
      if (channels.length !== 3) return 0;
      const normalized = channels
        .map((channel) => channel / 255)
        .map((channel) =>
          channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
        );
      return normalized[0] * 0.2126 + normalized[1] * 0.7152 + normalized[2] * 0.0722;
    };
    const surfaceLuminance = luminance(computedSurface.background);
    const textLuminance = luminance(computedSurface.color);
    expect(surfaceLuminance).toBeLessThan(0.2);
    expect(textLuminance).toBeGreaterThan(0.5);
    expect((textLuminance + 0.05) / (surfaceLuminance + 0.05)).toBeGreaterThan(4.5);
    expect(computedSurface.background).not.toBe('rgba(0, 0, 0, 0)');
    const reducedMotionTransitionSeconds = await picks(page)
      .getByRole('button')
      .first()
      .evaluate((element) =>
        getComputedStyle(element)
          .transitionDuration.split(',')
          .map((value) => {
            const duration = value.trim();
            return duration.endsWith('ms')
              ? Number.parseFloat(duration) / 1000
              : Number.parseFloat(duration);
          }),
      );
    expect(reducedMotionTransitionSeconds.length).toBeGreaterThan(0);
    expect(
      reducedMotionTransitionSeconds.every(
        (duration) => Number.isFinite(duration) && duration <= 0.01,
      ),
    ).toBe(true);
    const reset = resetButton(page);
    await reset.focus();
    const focusOutline = await reset.evaluate((element) => getComputedStyle(element).outlineWidth);
    expect(focusOutline).not.toBe('0px');
    await page.setViewportSize({ width: 375, height: 800 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1';
    });
    const narrowLayout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      narrowLayout.width,
      `375px overflow at 100% zoom: ${JSON.stringify(narrowLayout)}`,
    ).toBeLessThanOrEqual(narrowLayout.viewport + 1);
    // Chromium CSS zoom scales paint but does not change the layout viewport or media queries.
    // Simulate a 1280px reference viewport at 200%/400% with deterministic 640px/320px widths.
    for (const viewport of [640, 320]) {
      await page.setViewportSize({ width: viewport, height: 900 });
      await page.evaluate(() => {
        document.documentElement.style.zoom = '1';
      });
      await expect(resultHeading(page)).toBeVisible();
      const layout = await page.evaluate(() => {
        const viewport = window.innerWidth;
        const clientWidth = document.documentElement.clientWidth;
        const selectorFor = (element: Element): string => {
          const tag = element.tagName.toLowerCase();
          const id = element.id ? `#${element.id}` : '';
          const classes =
            typeof element.className === 'string'
              ? element.className
                  .trim()
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 3)
                  .map((name) => `.${name}`)
                  .join('')
              : '';
          return `${tag}${id}${classes}`;
        };
        const offenders = Array.from(document.querySelectorAll<HTMLElement>('body *')).flatMap(
          (element) => {
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            const visible =
              style.display !== 'none' &&
              style.visibility !== 'hidden' &&
              rect.width > 0 &&
              rect.height > 0;
            const extendsViewport = rect.left < -1 || rect.right > viewport + 1;
            const oversizedLayout = element.scrollWidth > element.clientWidth + 1;
            return visible && (extendsViewport || oversizedLayout)
              ? [
                  {
                    selector: selectorFor(element),
                    rect: {
                      left: Math.round(rect.left),
                      right: Math.round(rect.right),
                      width: Math.round(rect.width),
                    },
                    scrollWidth: element.scrollWidth,
                    clientWidth: element.clientWidth,
                    overflowX: style.overflowX,
                  },
                ]
              : [];
          },
        );
        return {
          width: document.documentElement.scrollWidth,
          viewport,
          clientWidth,
          offenders: offenders.slice(0, 40),
        };
      });
      const selectorTracks = await picks(page)
        .locator('form')
        .evaluate(
          (element) =>
            getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).filter(Boolean)
              .length,
        );
      expect(
        selectorTracks,
        `Expected one-column comparison controls at simulated ${viewport}px effective width (client width ${layout.clientWidth}px)`,
      ).toBe(1);
      expect(
        layout.width,
        `Visible overflow diagnostics: ${JSON.stringify(layout.offenders)}`,
      ).toBeLessThanOrEqual(layout.viewport + 1);
    }
    await expectNoA11yViolations(page);
  });
});
