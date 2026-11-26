import nx from '@nx/eslint-plugin';
import angular from 'angular-eslint';

/**
 * Module boundaries (FRON-4).
 *
 * Every project carries one `scope:*` tag (product isolation) and one `type:*` tag (layer).
 * A project may only depend on projects that satisfy BOTH its scope and its type constraint.
 */
const scopeConstraints = [
  { sourceTag: 'scope:aura-web', onlyDependOnLibsWithTags: ['scope:aura', 'scope:shared'] },
  {
    sourceTag: 'scope:observatory-web',
    onlyDependOnLibsWithTags: ['scope:observatory', 'scope:shared'],
  },
  {
    sourceTag: 'scope:storybook',
    onlyDependOnLibsWithTags: ['scope:aura', 'scope:observatory', 'scope:shared'],
  },
  {
    sourceTag: 'scope:observatory',
    onlyDependOnLibsWithTags: ['scope:observatory', 'scope:shared'],
  },
  { sourceTag: 'scope:aura', onlyDependOnLibsWithTags: ['scope:aura', 'scope:shared'] },
  { sourceTag: 'scope:shared', onlyDependOnLibsWithTags: ['scope:shared'] },
];

const typeConstraints = [
  {
    sourceTag: 'type:app',
    onlyDependOnLibsWithTags: ['type:feature', 'type:data-access', 'type:ui', 'type:layout'],
  },
  {
    sourceTag: 'type:storybook',
    onlyDependOnLibsWithTags: ['type:feature', 'type:data-access', 'type:ui', 'type:layout'],
  },
  // e2e specs may only share generated contract types, never feature code.
  { sourceTag: 'type:e2e', onlyDependOnLibsWithTags: ['type:data-access'] },
  {
    sourceTag: 'type:feature',
    onlyDependOnLibsWithTags: ['type:feature', 'type:data-access', 'type:ui', 'type:layout'],
  },
  { sourceTag: 'type:layout', onlyDependOnLibsWithTags: ['type:layout', 'type:ui'] },
  { sourceTag: 'type:ui', onlyDependOnLibsWithTags: ['type:ui'] },
  { sourceTag: 'type:data-access', onlyDependOnLibsWithTags: ['type:data-access'] },
];

/**
 * Narrow, file-level exceptions for violations that existed when a rule was introduced.
 * The owning slice fixes the file and deletes its entry; never add new entries.
 */
// TEST-6: fixed-time waits in Playwright specs (S18 replaces them with event-based waits).
const legacyWaitForTimeoutFiles = [
  'apps/aura-web-e2e/src/approvals.spec.ts',
  'apps/aura-web-e2e/src/aura-web.spec.ts',
  'apps/aura-web-e2e/src/notifications.spec.ts',
  'apps/aura-web-e2e/src/reminders.spec.ts',
  'apps/aura-web-e2e/src/research-tasks-artifacts.spec.ts',
  'apps/aura-web-e2e/src/storybook-a11y.spec.ts',
  'apps/observatory-web-e2e/src/full-stack.spec.ts',
  'apps/observatory-web-e2e/src/observatory-web.spec.ts',
  'apps/observatory-web-e2e/src/observatory-workflows.spec.ts',
];

/**
 * Rules introduced by FRON-8 (angular-eslint) with violations in files this tooling slice does not
 * own. Each entry turns ONE rule off for the listed files only (inline templates of a listed
 * `.ts` file included). Owners: FRON-7/S16 for Aura and shared templates, S17 for Observatory,
 * S15 for the conversations store, S16 for storybook.
 */
const legacyRuleExceptions = {
  // FRON-7: replace $any() with typed handlers.
  '@angular-eslint/template/no-any': [
    'apps/aura-web/src/app/shell/aura-shell.component.html',
    'libs/aura/activity/tasks/src/lib/tasks-page.component.html',
    'libs/aura/automation/briefings/src/lib/briefing-pages.component.html',
    'libs/aura/automation/workflows/src/lib/workflow-studio.component.html',
    'libs/aura/interaction/agents/src/lib/agent-pages.component.ts',
    'libs/aura/interaction/agents/src/lib/tool-policy-page.component.ts',
    'libs/aura/interaction/conversations/src/lib/conversation-panel.component.html',
    'libs/aura/interaction/conversations/src/lib/safe-markdown.component.ts',
    'libs/aura/knowledge/artifacts/src/lib/artifacts-page.component.html',
    'libs/aura/knowledge/documents/src/lib/documents-pages.component.html',
    'libs/aura/knowledge/memory/src/lib/memory-candidates.component.html',
    'libs/aura/knowledge/memory/src/lib/memory-pages.component.html',
    'libs/aura/knowledge/research/src/lib/research-page.component.html',
    'libs/observatory/src/lib/features/analytics/analytics.component.ts',
    'libs/observatory/src/lib/features/components/components.component.ts',
    'libs/observatory/src/lib/features/operations/operations-workspace.component.ts',
    'libs/observatory/src/lib/features/traces/trace.component.ts',
  ],
  '@angular-eslint/template/interactive-supports-focus': [
    'apps/aura-web/src/app/shell/aura-shell.component.html',
    'apps/observatory-web/src/app/app.component.ts',
    'libs/observatory/src/lib/features/evaluation/evaluation-workspace.component.ts',
    'libs/shared/ui/src/lib/tabs.component.ts',
  ],
  '@angular-eslint/template/click-events-have-key-events': [
    'libs/aura/automation/notifications/src/lib/notifications-page.component.html',
    'libs/aura/automation/reminders/src/lib/reminders-page.component.html',
    'libs/aura/governance/approvals/src/lib/approvals-page.component.html',
  ],
  '@angular-eslint/template/prefer-control-flow': [
    'libs/observatory/src/lib/features/operations/operations-workspace.component.ts',
  ],
  '@angular-eslint/prefer-inject': [
    'libs/aura/integrations/calendar/src/lib/calendar-store.ts',
    'libs/aura/interaction/conversations/src/lib/conversation-attachments.ts',
    'libs/aura/interaction/conversations/src/lib/conversation-store.ts',
    'libs/aura/knowledge/documents/src/lib/documents-store.ts',
  ],
  // Relative import of a library; use '@aura/aura/automation/workflows'.
  '@nx/enforce-module-boundaries': ['apps/storybook/src/workflow-studio.stories.ts'],
};

const legacyExceptionConfigs = Object.entries(legacyRuleExceptions).map(([rule, files]) => ({
  files: files.flatMap((file) => (file.endsWith('.ts') ? [file, `${file}/**/*.html`] : [file])),
  rules: { [rule]: 'off' },
}));

export default [
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/angular'],
  ...nx.configs['flat/angular-template'],
  ...angular.configs.templateAccessibility.map((config) => ({ ...config, files: ['**/*.html'] })),
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'storybook-static/**',
      'coverage/**',
      '**/test-results/**',
    ],
  },
  {
    files: ['**/*.ts'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          allow: [],
          enforceBuildableLibDependency: true,
          banTransitiveDependencies: true,
          depConstraints: [...scopeConstraints, ...typeConstraints],
        },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/explicit-function-return-type': 'off',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['**/*.html'],
    rules: {
      '@angular-eslint/template/no-any': 'error',
    },
  },
  {
    // TEST-6: Playwright specs synchronise on events, locators or page.clock, never on sleeps.
    files: ['apps/*-e2e/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='waitForTimeout']",
          message:
            'Do not sleep in browser tests: wait for a locator, response or event, or use page.clock.',
        },
      ],
    },
  },
  {
    files: legacyWaitForTimeoutFiles,
    rules: { 'no-restricted-syntax': 'off' },
  },
  ...legacyExceptionConfigs,
];
