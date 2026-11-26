import { Component, inject } from '@angular/core';
import type { Decorator, Meta, StoryObj } from '@storybook/angular';
import { moduleMetadata } from '@storybook/angular';
import {
  AuraToastService,
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  LoadMoreComponent,
  LoadingStateComponent,
  NoPermissionComponent,
  NotOwnerPageComponent,
  SkeletonComponent,
  StatePanelComponent,
  StatusMessageComponent,
  ToastOutletComponent,
  TruncateComponent,
} from '@aura/shared/ui';

const theme = (mode: 'light' | 'dark'): Decorator => (story) => {
  document.documentElement.dataset['theme'] = mode;
  return story();
};

@Component({
  selector: 'aura-story-toast-demo',
  standalone: true,
  imports: [ButtonComponent, ToastOutletComponent],
  template: `
    <div style="display: flex; flex-wrap: wrap; gap: 8px">
      <button auraButton type="button" (click)="saved()">Show a toast</button>
      <button auraButton type="button" (click)="undo()">Archive with Undo</button>
      <button auraButton type="button" (click)="failed()">Show a failure</button>
      <button auraButton type="button" variant="ghost" (click)="toasts.clear()">Clear all</button>
    </div>
    <p style="margin-top: 12px; color: var(--text-muted)">{{ log }}</p>
    <aura-toast-outlet />
  `,
})
class ToastDemoComponent {
  protected readonly toasts = inject(AuraToastService);
  protected log = '';
  saved(): void { this.toasts.show({ message: 'Workflow saved.', actionLabel: 'Run it now', action: () => (this.log = 'Run it now chosen') }); }
  undo(): void { this.toasts.undo('Chat archived.', () => (this.log = 'Archive undone')); }
  failed(): void { this.toasts.show({ message: "Couldn't save your changes. They're still here.", tone: 'danger' }); }
}

const meta: Meta = {
  title: 'Shared/State patterns',
  tags: ['autodocs'],
  parameters: { a11y: { test: 'error' } },
  decorators: [
    theme('light'),
    moduleMetadata({
      imports: [
        ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadMoreComponent, LoadingStateComponent,
        NoPermissionComponent, NotOwnerPageComponent, SkeletonComponent, StatePanelComponent, StatusMessageComponent,
        TruncateComponent, ToastDemoComponent,
      ],
    }),
  ],
};
export default meta;
type Story = StoryObj;

const wrap = (body: string) => `<div style="display: grid; gap: 24px; max-width: 720px; padding: 16px">${body}</div>`;

const emptyTemplate = wrap(`
  <aura-empty-state icon="file-text" title="No documents yet" message="Add files you want to use in chats and research.">
    <button auraButton variant="primary" icon="upload">Upload a file</button>
  </aura-empty-state>
  <aura-empty-state [filtered]="true" [headingLevel]="3" />
`);
export const Empty: Story = { render: () => ({ template: emptyTemplate }) };
export const EmptyDark: Story = { name: 'Empty (dark)', decorators: [theme('dark')], render: () => ({ template: emptyTemplate }) };

const loadingTemplate = wrap(`
  <aura-loading-state label="Loading your conversation" />
  <aura-loading-state label="Loading documents" skeleton="row" [count]="3" />
  <aura-loading-state label="Loading cards" skeleton="card" [count]="2" />
  <aura-skeleton variant="text" />
  <aura-loading-state label="Research running" skeleton="line" [count]="1"
    [progress]="{ done: 4, total: 12, label: 'Reading 4 of 12 sources' }" [stoppable]="true" />
`);
export const Loading: Story = { render: () => ({ template: loadingTemplate }) };
export const LoadingDark: Story = { name: 'Loading (dark)', decorators: [theme('dark')], render: () => ({ template: loadingTemplate }) };
export const SlowLoading: Story = {
  name: 'Loading, slow',
  render: () => ({ template: wrap(`<aura-loading-state label="Loading documents" skeleton="row" [slowAfterMs]="1000" /><aura-loading-state label="Loading settings" [slowAfterMs]="1000" />`) }),
};

const errorTemplate = wrap(`
  <aura-error-state title="We couldn't load your documents" message="Aura can't reach its server right now. Nothing was lost." details="REF 7F3A-21C9" />
  <aura-error-state [compact]="true" title="Couldn't read this file" message="It may be damaged. Try another copy." [retryable]="false">
    <button auraButton variant="ghost" size="sm">Remove file</button>
  </aura-error-state>
`);
export const ErrorStates: Story = { name: 'Error', render: () => ({ template: errorTemplate }) };
export const ErrorDark: Story = { name: 'Error (dark)', decorators: [theme('dark')], render: () => ({ template: errorTemplate }) };

const bannerTemplate = wrap(`
  <aura-status-message tone="success" title="Research finished" [dismissible]="true">12 sources, 4 key findings. Saved to your library.</aura-status-message>
  <aura-status-message tone="info">A local preview keeps your work in this browser.</aura-status-message>
  <aura-status-message tone="warning" title="Calendar needs to reconnect">Sign in again to keep your agenda up to date. <button auraButton size="sm">Reconnect</button></aura-status-message>
  <aura-status-message tone="danger" live="assertive">We couldn't complete that preview. Your draft is still here.</aura-status-message>
`);
export const Banners: Story = { name: 'Success and banners', render: () => ({ template: bannerTemplate }) };
export const BannersDark: Story = { name: 'Success and banners (dark)', decorators: [theme('dark')], render: () => ({ template: bannerTemplate }) };

export const Toasts: Story = { render: () => ({ template: '<div style="padding: 16px"><aura-story-toast-demo /></div>' }) };
export const ToastsDark: Story = { name: 'Toasts (dark)', decorators: [theme('dark')], render: () => ({ template: '<div style="padding: 16px"><aura-story-toast-demo /></div>' }) };

const longTemplate = wrap(`
  <div style="display: grid; gap: 4px; border: 1px solid var(--border); border-radius: var(--r-md); padding: 12px 16px; background: var(--surface)">
    <aura-truncate style="font-weight: 600" text="A very long conversation title about comparing energy contracts for the house and the garden office" />
    <aura-truncate style="color: var(--text-muted)" [lines]="2" text="This summary is clamped to two lines in lists, with the full text one click away in the detail view, so lists stay easy to scan even when people write a lot." />
  </div>
  <aura-load-more [shown]="50" [total]="312" [hasMore]="true" itemLabel="chats" />
  <aura-load-more [shown]="50" [hasMore]="true" [loading]="true" />
  <aura-load-more [shown]="12" [total]="12" [hasMore]="false" itemLabel="files" />
`);
export const LongContent: Story = { name: 'Long content', render: () => ({ template: longTemplate }) };
export const LongContentDark: Story = { name: 'Long content (dark)', decorators: [theme('dark')], render: () => ({ template: longTemplate }) };

const permissionTemplate = wrap(`
  <aura-no-permission action="connect a calendar"><button auraButton>Back to settings</button></aura-no-permission>
  <aura-no-permission action="publish this workflow" [needsApproval]="true" />
  <aura-no-permission action="delete shared files" [compact]="true" [headingLevel]="3" />
`);
export const NoPermission: Story = { name: 'No permission', render: () => ({ template: permissionTemplate }) };
export const NoPermissionDark: Story = { name: 'No permission (dark)', decorators: [theme('dark')], render: () => ({ template: permissionTemplate }) };

const notOwnerTemplate = '<main><aura-not-owner-page accountName="sam@example.com" /></main>';
export const NotOwnerPage: Story = { name: 'Not the owner', render: () => ({ template: notOwnerTemplate }) };
export const NotOwnerPageDark: Story = { name: 'Not the owner (dark)', decorators: [theme('dark')], render: () => ({ template: notOwnerTemplate }) };
export const NotOwnerSigningOut: Story = { name: 'Not the owner, signing out', render: () => ({ template: '<main><aura-not-owner-page [busy]="true" /></main>' }) };
