import type { Decorator, Meta, StoryObj } from '@storybook/angular';
import { applicationConfig, moduleMetadata } from '@storybook/angular';
import { provideRouter } from '@angular/router';
import {
  ButtonComponent, IconComponent, PageComponent, PageHeaderComponent, TabsComponent, ThemeSelectComponent, type AuraTab,
} from '@aura/shared/ui';

const withTheme = (theme: 'light' | 'dark'): Decorator => (storyFn) => {
  document.documentElement.dataset['theme'] = theme;
  return storyFn();
};

const meta: Meta = {
  title: 'Shared/Page framing',
  decorators: [
    applicationConfig({ providers: [provideRouter([{ path: '**', children: [] }])] }),
    moduleMetadata({ imports: [ButtonComponent, IconComponent, PageComponent, PageHeaderComponent, TabsComponent, ThemeSelectComponent] }),
    withTheme('light'),
  ],
  parameters: { layout: 'fullscreen', a11y: { test: 'error' } },
};
export default meta;
type Story = StoryObj;

const libraryTabs: ReadonlyArray<AuraTab> = [
  { id: 'files', label: 'Files', route: '/documents' },
  { id: 'research', label: 'Research', route: '/research' },
  { id: 'made', label: 'Made by Aura', route: '/artifacts' },
];
const inboxTabs: ReadonlyArray<AuraTab> = [
  { id: 'needs', label: 'Needs you', count: 2, route: '/approvals' },
  { id: 'updates', label: 'Updates', count: 4, route: '/notifications' },
  { id: 'tasks', label: 'Tasks', hint: 'Work Aura is doing in the background', route: '/tasks' },
];
const inPageTabs: ReadonlyArray<AuraTab> = [
  { id: 'overview', label: 'Overview' },
  { id: 'tools', label: 'What it can use', count: 7 },
  { id: 'memory', label: 'What it remembers' },
  { id: 'history', label: 'History', disabled: true },
];

const canvas = (body: string) => `<div style="background:var(--canvas);color:var(--text);min-height:100vh">${body}</div>`;

export const HubWithRouteTabs: Story = {
  name: 'Hub header with route tabs (Library)',
  render: () => ({
    props: { libraryTabs },
    template: canvas(`<aura-page><aura-page-header title="Library" [tabs]="libraryTabs" tabsLabel="Library sections"><button auraButton variant="primary" icon="upload">Upload files</button></aura-page-header><p>Page content</p></aura-page>`),
  }),
};

export const InboxWithCounts: Story = {
  name: 'Hub header with counts and hint (Inbox)',
  render: () => ({
    props: { inboxTabs },
    template: canvas(`<aura-page><aura-page-header title="Inbox" description="What's waiting for your OK, and what Aura has been up to." [tabs]="inboxTabs" /></aura-page>`),
  }),
};

export const InPageTabs: Story = {
  name: 'In-page tabs (ARIA tablist)',
  render: () => ({
    props: { inPageTabs, active: 'overview', select(this: { active: string }, id: string) { this.active = id; } },
    template: canvas(`<aura-page><aura-page-header title="Research helper" eyebrow="Assistant" [tabs]="inPageTabs" [activeTab]="active" panelId="assistant" (tabChange)="select($event)" />
      <section [id]="'assistant-' + active" role="tabpanel" [attr.aria-labelledby]="'assistant-tab-' + active" tabindex="0">Showing: {{ active }}</section></aura-page>`),
  }),
};

export const NarrowSettingsPage: Story = {
  name: 'Narrow page with theme cards (Settings)',
  render: () => ({
    props: { tabs: [{ id: 'appearance', label: 'Appearance', route: '/settings', exact: true }, { id: 'connections', label: 'Connections', route: '/integrations' }, { id: 'advanced', label: 'Advanced', route: '/settings/advanced' }], value: 'system' },
    template: canvas(`<aura-page width="narrow"><aura-page-header title="Settings" description="How Aura looks, what it can read, and options for experts." [tabs]="tabs" tabsLabel="Settings sections" />
      <aura-theme-select variant="cards" [value]="value" (preferenceChange)="value = $event" /></aura-page>`),
  }),
};

export const ThemeSegmented: Story = {
  name: 'Theme choice, segmented (account menu)',
  render: () => ({ props: { value: 'system' }, template: canvas(`<div style="padding:24px"><aura-theme-select [value]="value" (preferenceChange)="value = $event" /></div>`) }),
};

export const HubWithRouteTabsDark: Story = { ...HubWithRouteTabs, name: 'Hub header with route tabs (dark)', decorators: [withTheme('dark')] };
export const NarrowSettingsPageDark: Story = { ...NarrowSettingsPage, name: 'Narrow page with theme cards (dark)', decorators: [withTheme('dark')] };
export const PhoneWidth: Story = { ...InboxWithCounts, name: 'Tabs scroll at 375px', parameters: { viewport: { defaultViewport: 'mobile1' } } };
