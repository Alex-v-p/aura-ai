import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const storybookBaseUrl = (
  process.env['AURA_WEB_E2E_STORYBOOK_URL'] ??
  `http://127.0.0.1:${process.env['AURA_WEB_E2E_STORYBOOK_PORT'] ?? '6300'}`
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
// These IDs mirror the named exports in apps/storybook/src/inbox.stories.ts
// (title 'Aura/Redesign/Inbox and Connections'), which replaced the old approval inbox
// and notification centre stories.
const inboxStories = [
  'needs-you-loaded',
  'needs-you-decided',
  'needs-you-empty',
  'needs-you-loading',
  'needs-you-error',
  'needs-you-no-permission',
  'needs-you-detail',
  'updates-loaded',
  'updates-empty',
  'updates-loading',
  'updates-error',
  'updates-no-permission',
  'updates-detail',
  'tasks-loaded',
  'tasks-empty',
  'tasks-loading',
  'tasks-error',
  'tasks-signed-out',
  'tasks-detail',
  'connections-loaded',
  'connections-empty',
  'connections-loading',
  'connections-error',
  'connections-no-permission',
  'connections-needs-reconnect',
  'calendar-connected',
  'calendar-needs-reconnect',
  'calendar-empty',
  'calendar-loading',
  'calendar-error',
  'calendar-no-permission',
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
// These IDs mirror the named exports in apps/storybook/src/automations.stories.ts
// (title 'Aura/Automations'). Keep this list explicit: a typo here silently turns
// accessibility coverage into a 404 page instead of exercising the screen.
const automationStories = [
  'reminders-upcoming',
  'reminders-empty',
  'reminders-loading',
  'reminders-error',
  'reminders-history',
  'reminders-composer',
  'reminder-detail',
  'reminder-series-view',
  'reminder-series-paused',
  'briefings-list',
  'briefings-empty',
  'briefing-new-form',
  'briefing-page',
  'past-briefing',
  'workflows-list',
  'workflows-empty',
  'workflows-loading',
  'workflows-error',
  'workflow-editor-blank',
  'workflow-editor-from-template',
  'workflow-editor-saved',
  'workflow-run-running',
  'workflow-run-waiting',
  'workflow-run-failed',
  'workflow-not-found',
] as const;
/** Text each story must show once it has settled, so a blank or wrong screen fails. */
const automationStoryText: Partial<Record<(typeof automationStories)[number], string>> = {
  'reminders-upcoming': 'Bring the library books back',
  'reminders-history': 'Call the dentist',
  'reminder-detail': 'Bring the library books back',
  'reminder-series-view': 'Water the plants',
  'reminder-series-paused': 'Water the plants',
  'briefings-list': 'Morning briefing',
  'briefing-page': 'Morning briefing',
  'workflows-list': 'Friday wrap-up',
  'workflows-empty': 'No workflows yet',
  'workflows-error': 'Workflows are unavailable',
  'workflow-editor-from-template': 'Weekly summary',
  'workflow-editor-saved': 'Friday wrap-up',
  'workflow-run-waiting': 'Waiting for your OK',
  'workflow-not-found': "We can't find this workflow",
};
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
        await expect(page.getByRole('heading', { name: 'Calendars Aura can read' })).toBeVisible();
        await expect(page.getByText('Planning day', { exact: true })).toBeVisible();
        await expect(page.getByText('Focus block', { exact: true })).toBeVisible();
      }
      if (story === 'partial-read') {
        await expect(page.locator('.calendar-page .agenda-panel')).toContainText(
          "Some calendars couldn't be read",
        );
      }
      if (story === 'stale-snapshot') await expect(page.getByRole('alert')).toBeVisible();
      if (story === 'empty-selection') {
        await expect(page.locator('.calendar-page .selection-panel')).toContainText(
          'You can leave them all off.',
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
      await expect(page.locator('aura-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      const results = await new AxeBuilder({ page }).include('aura-page').analyze();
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
      await expect(page.locator('aura-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      if (story === 'ready' || story === 'failed') {
        await expect(
          page.getByText(story === 'ready' ? 'A quiet guide.md' : 'Needs retry.docx', {
            exact: true,
          }),
        ).toBeVisible();
      }
      const results = await new AxeBuilder({ page }).include('aura-page').analyze();
      expect(results.violations).toEqual([]);
      assertNoRuntimeErrors();
    });
  }
}

for (const story of inboxStories) {
  for (const theme of themes) {
    test(`Inbox Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Inbox Storybook axe coverage runs once in the desktop project.',
      );
      const assertNoRuntimeErrors = watchRuntimeErrors(page);
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-redesign-inbox-and-connections--${story}&viewMode=story`,
      );
      await expect(page.locator('aura-page').first()).toBeVisible({ timeout: 30_000 });
      await applyAndSettleStoryTheme(page, theme);
      if (story.startsWith('needs-you-') || story.startsWith('updates-') || story.startsWith('tasks-'))
        await expect(
          page.getByRole('heading', { level: 1, name: 'Inbox', exact: true }),
        ).toBeVisible();
      const results = await new AxeBuilder({ page }).include('aura-page').analyze();
      expect(results.violations).toEqual([]);
      assertNoRuntimeErrors();
    });
  }
}

const researchTasksArtifactsStories = [
  'quick',
  'auto-detached',
  'deep',
  'agent-led',
  'artifact-preview',
  'deletion-pending',
  'deletion-failed',
  'memory-draft',
] as const;

for (const story of researchTasksArtifactsStories) {
  for (const theme of themes) {
    test(`Research and Artifacts Storybook ${story} is accessible in ${theme} theme`, async ({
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
      const surface = page.locator('aura-page').first();
      await expect(surface).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      // Research and Made by Aura are tabs of the redesigned Library page.
      await expect(
        page.getByRole('heading', { level: 1, name: 'Library', exact: true }),
      ).toBeVisible();
      if (story === 'quick' || story === 'auto-detached' || story === 'deep') {
        await expect(page.getByRole('heading', { name: 'Start research', exact: true })).toBeVisible();
        await expect(page.getByLabel('What do you want to know?', { exact: true })).toBeVisible();
        const label = story === 'quick' ? 'Quick' : story === 'auto-detached' ? 'Standard' : 'Deep';
        const modeRadio = page.getByRole('radio', { name: new RegExp(`^${label}`) });
        await modeRadio.check();
        await expect(modeRadio).toBeChecked();
      }
      if (story === 'agent-led') {
        await page.locator('summary', { hasText: 'Advanced' }).click();
        const letAuraDecide = page.getByRole('checkbox', { name: /Let Aura decide how far to go/ });
        await letAuraDecide.check();
        await expect(letAuraDecide).toBeChecked();
      }
      if (story === 'artifact-preview') {
        await expect(page.getByText(/bounded report preview/i)).toBeVisible();
        await expect(page.locator('.preview script')).toHaveCount(0);
      }
      if (story === 'deletion-pending') {
        await expect(page.getByText('Deleting this item', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Finish deleting', exact: true })).toHaveCount(0);
      }
      if (story === 'deletion-failed') {
        await expect(page.getByText("Deleting didn't finish", { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Finish deleting', exact: true })).toBeVisible();
      }
      if (story === 'memory-draft') {
        await expect(
          page.getByRole('button', { name: 'Start research', exact: true }),
        ).toBeDisabled();
        await expect(
          page.getByRole('button', { name: 'Discard draft', exact: true }),
        ).toBeDisabled();
      }
      const results = await new AxeBuilder({ page }).include('aura-page').analyze();
      expect(results.violations).toEqual([]);
      if (theme === 'dark') {
        expect(await computedContrast(page.locator('body'))).toBeGreaterThanOrEqual(4.5);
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

for (const story of automationStories) {
  for (const theme of themes) {
    test(`Automations Storybook ${story} is accessible in ${theme} theme`, async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'desktop',
        'Automations Storybook axe coverage runs once in the desktop project.',
      );
      const assertNoRuntimeErrors = watchRuntimeErrors(page);
      await page.goto(
        `${storybookBaseUrl}/iframe.html?id=aura-automations--${story}&viewMode=story`,
      );
      await expect(page.locator('aura-page').first()).toBeVisible();
      await applyAndSettleStoryTheme(page, theme);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Automations', exact: true }),
      ).toBeVisible();
      const text = automationStoryText[story];
      if (text) await expect(page.getByText(text).first()).toBeVisible();
      if (story === 'workflows-list' || story === 'workflows-empty')
        await expect(page.getByRole('link', { name: 'Use template: Weekly summary', exact: true })).toBeVisible();
      if (story.endsWith('-loading'))
        await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
      const results = await new AxeBuilder({ page }).include('aura-page').analyze();
      expect(results.violations).toEqual([]);
      assertNoRuntimeErrors();
    });
  }
}
