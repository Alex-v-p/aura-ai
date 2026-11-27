import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const storybookBaseUrl = (
  process.env.AURA_WEB_E2E_STORYBOOK_URL ??
  `http://127.0.0.1:${process.env.AURA_WEB_E2E_STORYBOOK_PORT ?? '6300'}`
).replace(/\/$/, '');
const themes = ['light', 'dark'] as const;
const memoryStories = [
  'records',
  'selected-record-detail',
  'create-memory',
  'first-run-setup',
  'review-queue',
  'empty-records',
  'filtered-empty-records',
  'configured-settings',
  'reindex-settings',
  'settings-error',
  'mobile-dark-records',
  'mobile-detail',
  'agent-policy-automatic',
  'agent-policy-off',
] as const;
const managementStories = [
  'agent-library',
  'agent-builder',
  'persona-library',
  'persona-builder',
  'persona-detail',
] as const;
const documentStories = [
  'empty',
  'ready',
  'failed',
  'dark-detail',
  'loading',
  'duplicate-upload',
  'unavailable',
  'ready-detail-preview',
  'deletion-confirmation',
] as const;
const reminderStories = [
  'workspace',
  'history',
  'composer',
  'detail',
  'loading',
  'empty',
  'recovery',
  'mobile',
] as const;
// These IDs mirror the named exports in apps/storybook/src/reminders.stories.ts.
// Keep this list explicit: a typo here silently turns accessibility coverage
// into a 404 page instead of exercising the recurring-reminder states.
const recurringReminderStories = [
  'recurring-composer',
  'series-detail',
  'series-history',
  'paused',
  'completed',
  'canceled',
  'dark',
  'error-recovery',
  'conflict',
  'offline',
  'unknown-outcome',
] as const;
const notificationStories = [
  'inbox',
  'briefing',
  'history',
  'detail',
  'loading',
  'empty',
  'recovery',
  'mobile',
  'workflow',
] as const;
const approvalStories = [
  'pending',
  'history',
  'detail',
  'terminal-detail',
  'loading',
  'empty',
  'authentication-error',
  'permission-error',
  'conflict',
  'unknown-outcome',
  'unavailable-stream',
  'recovery',
  'mobile',
  'workflow-detail',
] as const;
const workflowStories = [
  'empty-authoring',
  'authored-workflow',
  'waiting-for-approval',
  'recovery-required',
  'authenticated-error',
  'permission-error',
  'reconnecting',
  'mobile-authoring',
] as const;
const calendarStories = [
  'connected',
  'loading',
  'disconnected',
  'reauthorization-required',
  'revocation-uncertain',
  'partial-read',
  'stale-snapshot',
  'rate-limited',
  'empty-selection',
  'long-titles',
] as const;
const briefingStories = ['management'] as const;
const applyStoryTheme = (theme: 'light' | 'dark'): void => {
  document.documentElement.dataset['theme'] = theme;
  document.documentElement.style.colorScheme = theme;
  document.body.style.background = 'var(--canvas)';
  document.body.style.color = 'var(--text)';
};
const applyAndSettleStoryTheme = async (
  page: import('@playwright/test').Page,
  theme: 'light' | 'dark',
): Promise<void> => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(applyStoryTheme, theme);
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForFunction(() => {
    const root = document.documentElement;
    const styles = getComputedStyle(root);
    return (
      styles.getPropertyValue('--canvas').trim() !== '' &&
      styles.getPropertyValue('--text').trim() !== ''
    );
  });
  const motion = await page.locator('body').evaluate((element) => ({
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    scrollBehavior: getComputedStyle(element).scrollBehavior,
    transitionDuration: getComputedStyle(element).transitionDuration,
  }));
  expect(motion.reduced).toBe(true);
  expect(motion.scrollBehavior).toBe('auto');
  expect(Number.parseFloat(motion.transitionDuration.replace('s', ''))).toBeLessThan(0.001);
  await page.waitForTimeout(50);
};
const watchRuntimeErrors = (page: import('@playwright/test').Page): (() => void) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return () => expect(errors).toEqual([]);
};
const computedContrast = (locator: import('@playwright/test').Locator): Promise<number> =>
  locator.evaluate((element) => {
    const parse = (value: string): [number, number, number] => {
      const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (!match) throw new Error(`Unexpected color ${value}`);
      return [Number(match[1]), Number(match[2]), Number(match[3])];
    };
    const luminance = ([red, green, blue]: [number, number, number]): number =>
      [red, green, blue]
        .map((channel) => channel / 255)
        .map((channel) =>
          channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
        )
        .reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const foreground = luminance(parse(getComputedStyle(element).color));
    const background = luminance(parse(getComputedStyle(element).backgroundColor));
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  });

// These IDs mirror the named exports in apps/storybook/src/aura-today-chats.stories.ts
// (title 'Aura/Today and chats'). Keep the list explicit: a typo here silently turns
// accessibility coverage into a 404 page instead of exercising the Today and chat states.
const todayChatsStories = [
  'ask-ready',
  'ask-busy',
  'ask-error',
  'ask-offline',
  'needs-you-loading',
  'needs-you-empty',
  'needs-you-error',
  'needs-you-ready',
  'needs-you-long',
  'needs-you-offline',
  'memory-empty',
  'memory-error',
  'memory-ready',
  'memory-long',
  'memory-no-source',
  'reminders-loading',
  'reminders-empty',
  'reminders-error',
  'reminders-ready',
  'reminders-long',
  'reminders-stale',
  'reminders-offline',
  'pick-up-loading',
  'pick-up-empty',
  'pick-up-error',
  'pick-up-ready',
  'pick-up-long',
  'schedule-loading',
  'schedule-empty',
  'schedule-error',
  'schedule-ready',
  'schedule-long',
  'schedule-not-connected',
  'schedule-stale',
  'briefing-loading',
  'briefing-empty',
  'briefing-error',
  'briefing-ready',
  'briefing-long',
  'briefing-scheduled',
  'briefing-failed',
  'running-loading',
  'running-empty',
  'running-error',
  'running-ready',
  'running-long',
  'live-connected',
  'live-reconnecting',
  'live-paused',
  'live-offline',
  'new-chat-ready',
  'new-chat-only-default-assistant',
  'new-chat-assistants-loading',
  'new-chat-assistants-error',
  'new-chat-assistant-turned-off',
  'new-chat-start-fails',
  'all-chats-loading',
  'all-chats-empty',
  'all-chats-error',
  'all-chats-ready',
  'all-chats-long',
  'all-chats-no-matches',
  'all-chats-show-archived',
  'all-chats-partial-error',
  'all-chats-signed-out',
] as const;
type TodayChatsStory = (typeof todayChatsStories)[number];
// Each story id starts with its group; the group names the component host the story renders
// and the heading that host must show (null when the piece has no heading of its own).
const todayChatsHosts: ReadonlyArray<readonly [prefix: string, host: string, heading: string | null]> = [
  ['ask-', 'aura-today-ask', null],
  ['needs-you-', 'aura-today-needs-you', 'Needs you'],
  ['memory-', 'aura-today-memory-suggestion', null],
  ['reminders-', 'aura-today-reminders', 'Reminders'],
  ['pick-up-', 'aura-today-pick-up', 'Pick up where you left off'],
  ['schedule-', 'aura-today-schedule', 'Schedule'],
  ['briefing-', 'aura-today-briefing', 'Morning briefing'],
  ['running-', 'aura-today-running', 'Running now'],
  ['live-', 'aura-today-live-status', null],
  ['new-chat-', 'aura-new-chat-welcome', 'What can I help with?'],
  ['all-chats-', 'aura-all-chats', 'Chats'],
];
// Copy each state must show, taken from the card templates. A state left out still gets the
// group heading, the Axe scan and the runtime-error check.
const todayChatsStateText: Partial<Record<TodayChatsStory, string>> = {
  'ask-error': "We couldn't start the chat",
  'needs-you-empty': 'Nothing needs you',
  'needs-you-error': "We couldn't load what needs you",
  'memory-error': "Couldn't save your choice. Try again.",
  'reminders-empty': 'Nothing due today',
  'reminders-error': "We couldn't load your reminders",
  'pick-up-empty': 'Start a chat',
  'pick-up-error': "We couldn't load your recent chats",
  'schedule-empty': 'Nothing on the calendar today',
  'schedule-not-connected': 'See your day here',
  'briefing-error': "We couldn't load your briefing",
  'running-error': "We couldn't load running tasks",
  'live-reconnecting': 'Reconnecting…',
  'live-paused': 'Live updates are paused.',
  'live-offline': "You're offline.",
  'all-chats-error': "Couldn't load chats",
  'all-chats-empty': 'Your chats will appear here',
  'all-chats-no-matches': 'No chats match these filters',
  'all-chats-partial-error': "Couldn't update the list",
  'all-chats-signed-out': 'Your session ended',
};

for (const story of todayChatsStories) {
  for (const theme of themes) {
    test(`Today and chats Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Today and chats Storybook axe coverage runs once in the desktop project.',
      );
      const group = todayChatsHosts.find(([prefix]) => story.startsWith(prefix));
      expect(group, `No host is listed for story ${story}`).toBeDefined();
      const [, host, heading] = group ?? ['', '', null];
      const assertNoRuntimeErrors = watchRuntimeErrors(page);
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-today-and-chats--${story}&viewMode=story`,
      );
      // A full matrix can cold-start Storybook's preview bundle. Keep this
      // readiness wait bounded, while leaving the state assertions, Axe scan,
      // and runtime-error checks unchanged.
      const root = page.locator('[data-story-root]');
      await expect(root).toBeVisible({ timeout: 30_000 });
      // Some states (no memory suggestion, live updates connected) render an empty host on purpose.
      await expect(root.locator(host)).toHaveCount(1);
      await applyAndSettleStoryTheme(page, theme);
      if (heading) {
        await expect(root.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      }
      const stateText = todayChatsStateText[story];
      if (stateText) await expect(root.getByText(stateText).first()).toBeVisible();
      if (story.startsWith('ask-')) {
        await expect(root.getByRole('form', { name: 'Ask Aura' })).toBeVisible();
      }
      if (story === 'memory-empty') {
        await expect(root.getByRole('button', { name: 'Remember', exact: true })).toHaveCount(0);
      } else if (story.startsWith('memory-')) {
        await expect(root.getByRole('button', { name: 'Remember', exact: true })).toBeVisible();
      }
      if (story === 'memory-error') await expect(root.getByRole('alert')).toBeVisible();
      if (story === 'live-connected') await expect(root.getByRole('status')).toHaveCount(0);
      if (story === 'live-paused') {
        await expect(root.getByRole('button', { name: 'Retry live updates' })).toBeVisible();
      }
      if (story === 'all-chats-signed-out') {
        await expect(root.getByRole('search', { name: 'Search and filter chats' })).toHaveCount(0);
      } else if (story.startsWith('all-chats-')) {
        await expect(root.getByRole('search', { name: 'Search and filter chats' })).toBeVisible();
      }
      const results = await new AxeBuilder({ page }).include('[data-story-root]').analyze();
      expect(results.violations).toEqual([]);
      assertNoRuntimeErrors();
    });
  }
}

for (const story of calendarStories) {
  for (const theme of themes) {
    test(`Calendar Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Calendar Storybook axe coverage runs once in the desktop project.',
      );
      const assertNoRuntimeErrors = watchRuntimeErrors(page);
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-calendar-planning--${story}&viewMode=story`,
      );
      await expect(page.locator('.calendar-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      if (story === 'connected') {
        await expect(page.getByRole('heading', { name: 'Readable calendars' })).toBeVisible();
        await expect(page.getByText('Planning day', { exact: true })).toBeVisible();
        await expect(page.getByText('Focus block', { exact: true })).toBeVisible();
      }
      if (story === 'partial-read') {
        await expect(page.locator('.calendar-page .notice')).toContainText(
          /Some calendars could not be read/i,
        );
      }
      if (story === 'stale-snapshot') await expect(page.getByRole('alert')).toBeVisible();
      if (story === 'empty-selection') {
        await expect(page.locator('.calendar-page .notice')).toContainText(
          /Empty selection is allowed/i,
        );
      }
      if (story === 'long-titles') {
        await expect(page.getByText(/deliberately long multi-day planning title/i)).toBeVisible();
        await page.evaluate(() => {
          document.documentElement.style.zoom = '2';
        });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
        ).toBe(true);
      }
      const results = await new AxeBuilder({ page }).include('.calendar-page').analyze();
      expect(results.violations).toEqual([]);
      assertNoRuntimeErrors();
    });
  }
}

for (const story of managementStories) {
  for (const theme of themes) {
    test(`Management Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Storybook axe coverage runs once in the desktop project.',
      );
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-management-surfaces-agents-and-personas--${story}&viewMode=story`,
      );
      await expect(page.locator('[data-feature-root]').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      const results = await new AxeBuilder({ page }).include('[data-feature-root]').analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

for (const story of briefingStories) {
  for (const theme of themes) {
    test(`Briefing Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Briefing Storybook axe coverage runs once in the desktop project.',
      );
      const assertNoRuntimeErrors = watchRuntimeErrors(page);
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-automate-briefings--${story}&viewMode=story`,
      );
      await expect(page.locator('.briefing-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      await expect(page.getByRole('heading', { name: /briefing/i }).first()).toBeVisible();
      if (story === 'responsive-and-private') {
        await expect(page.getByText(/private result|metadata only/i).first()).toBeVisible();
        await page.evaluate(() => {
          document.documentElement.style.zoom = '2';
        });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
        ).toBe(true);
      }
      const results = await new AxeBuilder({ page }).include('.briefing-page').analyze();
      expect(results.violations).toEqual([]);
      assertNoRuntimeErrors();
    });
  }
}

for (const story of memoryStories) {
  const storyThemes = story === 'mobile-dark-records' ? (['dark'] as const) : themes;
  for (const theme of storyThemes) {
    test(`Memory Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Storybook axe coverage runs once in the desktop project.',
      );
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-memory-product--${story}&viewMode=story`,
      );
      await expect(page.locator('.memory-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      const results = await new AxeBuilder({ page }).include('.memory-page').analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

for (const story of documentStories) {
  for (const theme of themes) {
    test(`Document library Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Document Storybook axe coverage runs once in the desktop project.',
      );
      const assertNoRuntimeErrors = watchRuntimeErrors(page);
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-knowledge-documents--${story}&viewMode=story`,
      );
      await expect(page.locator('.documents-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      if (story === 'ready' || story === 'failed') {
        await expect(
          page.getByText(story === 'ready' ? 'A quiet guide.md' : 'Needs retry.docx', {
            exact: true,
          }),
        ).toBeVisible();
      }
      const results = await new AxeBuilder({ page }).include('.documents-page').analyze();
      expect(results.violations).toEqual([]);
      assertNoRuntimeErrors();
    });
  }
}

for (const story of reminderStories) {
  for (const theme of themes) {
    test(`Reminder Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Storybook axe coverage runs once in the desktop project.',
      );
      const assertNoRuntimeErrors = watchRuntimeErrors(page);
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-reminders-product--${story}&viewMode=story`,
      );
      await expect(page.locator('.reminders-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      if (story === 'workspace') {
        await expect(page.getByRole('heading', { name: 'Upcoming', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: /History/ })).toBeVisible();
      }
      if (story === 'history') {
        await page.getByRole('button', { name: /History/ }).click();
        await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible();
        await expect(page.getByText('Call the dentist', { exact: true })).toBeVisible();
      }
      if (story === 'briefing') {
        const detail = page.getByRole('dialog', { name: 'Your daily briefing is ready.' });
        await expect(detail).toBeVisible();
        await expect(
          detail.getByRole('heading', { name: 'Dedicated briefing result', exact: true }),
        ).toBeVisible();
        await expect(
          detail.getByRole('button', { name: /Open dedicated briefing result/ }),
        ).toBeDisabled();
        await expect(page).toHaveURL(/aura-notifications-centre--briefing/);
        await expect(page).not.toHaveURL(/briefing-result-story/);
      }
      if (story === 'composer') {
        await page.getByRole('button', { name: 'New reminder', exact: true }).click();
        await expect(
          page.getByRole('heading', { name: 'What should Aura remind you about?' }),
        ).toBeVisible();
      }
      if (story === 'detail') {
        const detail = page.getByRole('dialog', { name: 'Bring the library books back' });
        await expect(detail).toBeVisible();
        await expect(
          detail.getByRole('button', { name: 'Mark complete', exact: true }),
        ).toBeVisible();
        await expect(
          detail.getByRole('button', { name: 'Cancel reminder', exact: true }),
        ).toBeVisible();
        await expect(detail.getByText('Timezone', { exact: true })).toBeVisible();
      }
      if (story === 'loading')
        await expect(
          page.getByRole('status').filter({ hasText: 'Loading reminders' }),
        ).toBeVisible();
      if (story === 'empty')
        await expect(
          page.getByRole('heading', { name: 'No upcoming reminders', exact: true }),
        ).toBeVisible();
      if (story === 'recovery')
        await expect(
          page.getByRole('alert').filter({ hasText: 'temporarily unavailable' }),
        ).toBeVisible();
      const results = await new AxeBuilder({ page }).include('.reminders-page').analyze();
      expect(results.violations).toEqual([]);
      assertNoRuntimeErrors();
    });
  }
}

for (const story of recurringReminderStories) {
  for (const theme of themes) {
    test(`Recurring reminder Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Storybook axe coverage runs once in the desktop project.',
      );
      const assertNoRuntimeErrors = watchRuntimeErrors(page);
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-reminders-recurring-experience--${story}&viewMode=story`,
      );
      await expect(page.locator('.reminders-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      if (
        story === 'recurring-composer' ||
        story === 'series-detail' ||
        story === 'series-history'
      ) {
        await expect(page.getByRole('heading', { name: /reminder|repeat/i }).first()).toBeVisible();
      }
      if (story === 'recurring-composer') {
        await page.getByRole('button', { name: 'New reminder', exact: true }).click();
        await expect(page.getByLabel('Repeat schedule', { exact: true })).toBeVisible();
      }
      if (story === 'error-recovery' || story === 'unknown-outcome')
        await expect(
          page.getByRole('alert').filter({ hasText: /unknown|reconcile/i }),
        ).toBeVisible();
      if (story === 'conflict')
        await expect(
          page.getByRole('alert').filter({ hasText: /conflict|changed/i }),
        ).toBeVisible();
      if (story === 'offline')
        await expect(
          page.getByRole('alert').filter({ hasText: /offline|unavailable/i }),
        ).toBeVisible();
      const results = await new AxeBuilder({ page }).include('.reminders-page').analyze();
      expect(results.violations).toEqual([]);
      assertNoRuntimeErrors();
    });
  }
}

for (const story of notificationStories) {
  for (const theme of themes) {
    test(`Notification Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Storybook axe coverage runs once in the desktop project.',
      );
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-notifications-centre--${story}&viewMode=story`,
      );
      await expect(page.locator('.notifications-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      if (story === 'inbox') {
        await expect(
          page.getByRole('heading', { name: 'Notifications', exact: true }),
        ).toBeVisible();
        await expect(page.getByRole('button', { name: /Unread/ })).toBeVisible();
      }
      if (story === 'history') {
        await expect(page.getByRole('button', { name: /History/ })).toHaveAttribute(
          'aria-current',
          'page',
        );
        await expect(page.getByText('Acknowledged', { exact: true })).toBeVisible();
      }
      if (story === 'detail') {
        const detail = page.getByRole('dialog', { name: 'Bring the library books back' });
        await expect(detail).toBeVisible();
        await expect(
          detail.getByRole('button', { name: 'Mark reminder complete', exact: true }),
        ).toBeVisible();
        await expect(detail.getByText(/Due/)).toBeVisible();
        await expect(detail.getByText('Unknown time', { exact: true })).toHaveCount(0);
      }
      if (story === 'loading')
        await expect(
          page.getByRole('status').filter({ hasText: 'Loading notifications' }),
        ).toBeVisible();
      if (story === 'empty')
        await expect(
          page.getByRole('heading', { name: 'All caught up', exact: true }),
        ).toBeVisible();
      if (story === 'recovery')
        await expect(
          page.getByRole('alert').filter({ hasText: 'temporarily unavailable' }),
        ).toBeVisible();
      const results = await new AxeBuilder({ page }).include('.notifications-page').analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

for (const story of approvalStories) {
  for (const theme of themes) {
    test(`Approval Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Approval Storybook axe coverage runs once in the desktop project.',
      );
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-governance-approval-inbox--${story}&viewMode=story`,
      );
      await expect(page.locator('.approvals-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      if (story === 'pending') {
        await expect(page.getByRole('heading', { name: 'Approvals', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: /Pending/ })).toBeVisible();
        await expect(page.getByRole('button', { name: /Approve|Reject/ })).toHaveCount(0);
      }
      if (story === 'history') {
        await expect(page.getByRole('button', { name: /History/ })).toHaveAttribute(
          'aria-current',
          'page',
        );
        await expect(page.getByText('Approved', { exact: true })).toBeVisible();
        await expect(page.getByText('Rejected', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: /Approve|Reject/ })).toHaveCount(0);
      }
      if (story === 'detail' || story === 'conflict' || story === 'unknown-outcome') {
        const detail = page.getByRole('dialog', { name: /Create a reminder/ });
        await expect(detail).toBeVisible();
        await expect(detail.getByText('What will happen', { exact: true })).toBeVisible();
        await expect(detail.getByText('Origin', { exact: true })).toBeVisible();
        await expect(detail.getByText('Expires', { exact: true })).toBeVisible();
        await expect(detail.getByText('Technical details', { exact: true })).toBeVisible();
        await expect(detail.getByText('reminder.create v1', { exact: true })).not.toBeVisible();
        await detail.getByText('Technical details', { exact: true }).click();
        await expect(detail.getByText('reminder.create v1', { exact: true })).toBeVisible();
        await expect(detail.getByText('approval-pending', { exact: true })).toBeVisible();
        if (story === 'unknown-outcome') {
          const unknownNotice = detail.getByRole('alert').filter({ hasText: 'outcome is unknown' });
          await expect(unknownNotice).toBeVisible();
          await expect(
            unknownNotice.getByRole('button', { name: 'Retry', exact: true }),
          ).toBeVisible();
          await expect(detail.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
          await expect(detail.getByRole('button', { name: 'Reject', exact: true })).toHaveCount(0);
        } else {
          await expect(detail.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
          await expect(detail.getByRole('button', { name: 'Reject', exact: true })).toBeVisible();
        }
      }
      if (story === 'terminal-detail') {
        const detail = page.getByRole('dialog', { name: /Create a reminder/ });
        await expect(detail).toBeVisible();
        await expect(detail.getByRole('status').filter({ hasText: 'durable' })).toBeVisible();
        await expect(detail.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
        await expect(detail.getByRole('button', { name: 'Reject', exact: true })).toHaveCount(0);
      }
      if (story === 'loading')
        await expect(
          page.getByRole('status').filter({ hasText: 'Loading pending approvals' }),
        ).toBeVisible();
      if (story === 'empty')
        await expect(
          page.getByRole('heading', { name: 'Nothing needs your decision', exact: true }),
        ).toBeVisible();
      if (story === 'authentication-error') {
        const sessionAlert = page.getByRole('alert').filter({ hasText: 'session has expired' });
        await expect(sessionAlert).toBeVisible();
        await expect(sessionAlert.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(
          0,
        );
      }
      if (story === 'permission-error') {
        const permissionAlert = page.getByRole('alert').filter({ hasText: 'permission' });
        await expect(permissionAlert).toBeVisible();
        await expect(
          permissionAlert.getByRole('button', { name: 'Retry', exact: true }),
        ).toHaveCount(0);
      }
      if (story === 'unavailable-stream')
        await expect(
          page.getByRole('button', { name: 'Retry live updates', exact: true }),
        ).toBeVisible();
      if (story === 'recovery') {
        const recoveryNotice = page
          .getByRole('alert')
          .filter({ hasText: 'temporarily unavailable' });
        await expect(recoveryNotice).toBeVisible();
        await expect(
          recoveryNotice.getByRole('button', { name: 'Retry', exact: true }),
        ).toBeVisible();
      }
      const results = await new AxeBuilder({ page }).include('.approvals-page').analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

for (const story of workflowStories) {
  for (const theme of themes) {
    test(`Workflow Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Workflow Storybook axe coverage runs once in the desktop project.',
      );
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-automate-workflows--${story}&viewMode=story`,
      );
      await expect(page.locator('.workflow-studio').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      if (story === 'empty-authoring') {
        await expect(page.getByLabel('Workflow name', { exact: true })).toBeVisible();
        await expect(
          page.getByText('Unsaved content stays in memory', { exact: false }),
        ).toBeVisible();
      }
      if (story === 'authored-workflow')
        await expect(
          page.getByRole('heading', { name: 'Prepare owner update', exact: true }),
        ).toBeVisible();
      if (story === 'waiting-for-approval') {
        await expect(
          page.getByRole('heading', { name: 'Run instance-story', exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole('heading', { name: 'Step execution details', exact: true }),
        ).toBeVisible();
      }
      if (story === 'recovery-required')
        await expect(
          page.getByRole('heading', { name: 'Run instance-recovery-story', exact: true }),
        ).toBeVisible();
      if (story === 'authenticated-error')
        await expect(page.getByRole('link', { name: 'Sign in again', exact: true })).toBeVisible();
      if (story === 'permission-error')
        await expect(
          page.getByRole('button', { name: 'Check permission again', exact: true }),
        ).toBeVisible();
      if (story === 'reconnecting')
        await expect(page.getByRole('status').filter({ hasText: 'Reconnecting' })).toBeVisible();
      const results = await new AxeBuilder({ page }).include('.workflow-studio').analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

const researchTasksArtifactsStories = [
  'quick',
  'auto-detached',
  'deep',
  'agent-led',
  'task-recovery',
  'artifact-preview',
  'deletion-pending',
  'deletion-failed',
  'memory-draft',
] as const;

for (const story of researchTasksArtifactsStories) {
  for (const theme of themes) {
    test(`Research, Tasks, and Artifacts Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Storybook axe coverage runs once in the desktop project.',
      );
      const assertNoRuntimeErrors = watchRuntimeErrors(page);
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-knowledge-and-activity-research-tasks-artifacts--${story}&viewMode=story`,
      );
      const surface = page.locator('.research-page, .tasks-page, .artifacts-page').first();
      await expect(surface).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      if (
        story === 'quick' ||
        story === 'auto-detached' ||
        story === 'deep' ||
        story === 'agent-led'
      ) {
        await expect(page.getByRole('heading', { name: 'Research', exact: true })).toBeVisible();
        await expect(page.getByLabel('Research question', { exact: true })).toBeVisible();
        const mode =
          story === 'quick'
            ? { label: 'Quick', seconds: 90 }
            : story === 'auto-detached'
              ? { label: 'Auto', seconds: 360 }
              : story === 'deep'
                ? { label: 'Deep', seconds: 1200 }
                : { label: 'Agent-led', seconds: 2400 };
        const modeRadio = page.getByRole('radio', {
          name: new RegExp(`^${mode.label}.*${mode.seconds} seconds default`),
        });
        await modeRadio.check();
        await expect(modeRadio).toBeChecked();
      }
      if (story === 'task-recovery') {
        await expect(page.getByRole('heading', { name: 'Task Center', exact: true })).toBeVisible();
        await expect(page.getByText(/unknown/i).first()).toBeVisible();
        await expect(page.getByRole('button', { name: 'Retry task', exact: true })).toBeVisible();
      }
      if (story === 'artifact-preview') {
        await expect(page.getByRole('heading', { name: 'Artifacts', exact: true })).toBeVisible();
        await expect(page.getByText(/bounded report preview/i)).toBeVisible();
        await expect(page.locator('.preview script')).toHaveCount(0);
      }
      if (story === 'deletion-pending') {
        await expect(page.getByRole('heading', { name: 'Artifacts', exact: true })).toBeVisible();
        await expect(page.getByText(/deletion pending/i).first()).toBeVisible();
        await expect(page.getByRole('button', { name: 'Retry cleanup', exact: true })).toHaveCount(
          0,
        );
      }
      if (story === 'deletion-failed') {
        await expect(page.getByRole('heading', { name: 'Artifacts', exact: true })).toBeVisible();
        await expect(page.getByText(/cleanup needs a retry/i).first()).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Retry cleanup', exact: true }),
        ).toBeVisible();
      }
      if (story === 'memory-draft') {
        await expect(
          page.getByRole('button', { name: 'Start research', exact: true }),
        ).toBeDisabled();
        await expect(
          page.getByRole('button', { name: 'Discard draft', exact: true }),
        ).toBeDisabled();
      }
      const results = await new AxeBuilder({ page })
        .include('.research-page, .tasks-page, .artifacts-page')
        .analyze();
      expect(results.violations).toEqual([]);
      if (theme === 'dark') {
        const surface = page
          .locator('.detail-card, .research-page, .tasks-page, .artifacts-page')
          .first();
        expect(await computedContrast(surface)).toBeGreaterThanOrEqual(4.5);
      }
      await page.evaluate(() => {
        document.documentElement.style.zoom = '2';
      });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      assertNoRuntimeErrors();
    });
  }
}
