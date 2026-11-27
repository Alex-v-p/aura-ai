import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RECENT_CHAT_LIMIT, SHELL_DESTINATIONS, destinationForUrl, hubTabForUrl, initialOf } from './shell-navigation';
import { routes } from '../app.routes';

const templateSource = readFileSync('apps/aura-web/src/app/shell/aura-shell.component.html', 'utf8');

describe('shell navigation map (design-summary section 2)', () => {
  it('lists the hub-and-spaces destinations in order with the redesign labels', () => {
    expect(SHELL_DESTINATIONS.map((destination) => destination.label)).toEqual(['Today', 'Chats', 'Library', 'Automations', 'Assistants', 'Inbox', 'Settings']);
  });

  it.each([
    ['/today', 'today'], ['/conversation', 'chats'], ['/conversation/abc', 'chats'],
    ['/documents/1', 'library'], ['/research', 'library'], ['/artifacts/9', 'library'],
    ['/reminders/series/2', 'automations'], ['/briefings/1/occurrences/3', 'automations'], ['/workflows/new', 'automations'],
    ['/agents/7/tools', 'assistants'], ['/personas', 'assistants'], ['/memory/candidates', 'assistants'],
    ['/approvals/1', 'inbox'], ['/notifications', 'inbox'], ['/tasks/5', 'inbox'],
    ['/settings', 'settings'], ['/settings/advanced', 'settings'], ['/integrations/calendar', 'settings'],
  ])('marks %s as %s', (url, id) => {
    expect(destinationForUrl(url)?.id).toBe(id);
  });

  it('does not treat lookalike prefixes as the same hub', () => {
    expect(destinationForUrl('/todayish')).toBeNull();
    expect(destinationForUrl('/documents-old')).toBeNull();
  });

  it('finds the hub tab for remembering the last Library tab', () => {
    expect(hubTabForUrl('/research/abc?x=1')).toBe('/research');
    expect(hubTabForUrl('/today')).toBe('/today');
  });

  it('keeps every existing route and adds only /settings', () => {
    const paths = routes.map((route) => route.path);
    for (const path of ['today', 'conversation', 'conversation/:conversationId', 'documents', 'research', 'artifacts', 'reminders', 'briefings', 'workflows', 'agents', 'agents/:id/tools', 'agents/:id/memory', 'personas', 'memory', 'memory/candidates', 'memory/settings', 'approvals', 'notifications', 'tasks', 'integrations', 'integrations/calendar', 'settings', 'settings/advanced']) {
      expect(paths).toContain(path);
    }
  });

  it('shows five recent chats and uses the first letter as avatar', () => {
    expect(RECENT_CHAT_LIMIT).toBe(5);
    expect(initialOf(' robin')).toBe('R');
    expect(initialOf('')).toBe('A');
  });
});

describe('shell template accessibility', () => {
  it('keeps the closed phone drawer out of the tab order and the page inert while it is open', () => {
    expect(templateSource).toContain(`[attr.inert]="isMobile() && !drawerOpen ? '' : null"`);
    expect(templateSource).toContain(`[attr.aria-hidden]="isMobile() && !drawerOpen ? 'true' : null"`);
    expect(templateSource).toContain(`<main id="main-content" class="main-content" tabindex="-1" [attr.inert]="drawerOpen ? '' : null">`);
    expect(templateSource).toContain('[cdkTrapFocus]="drawerOpen"');
  });

  it('puts the drawer dialog role on a wrapper, never on the <nav> landmark', () => {
    expect(templateSource).toContain('<div id="primary-navigation" class="sidebar"');
    expect(templateSource).toContain('<nav class="sidebar-nav" aria-label="Main">');
    expect(templateSource).not.toMatch(/<nav[^>]*role=/);
  });

  it('names icon-only buttons and marks the current page', () => {
    expect(templateSource).toContain('label="Open menu"');
    expect(templateSource).toContain('label="New chat"');
    expect(templateSource).toContain(`[attr.aria-current]="isCurrent(destination) ? 'page' : null"`);
    expect(templateSource).toContain('[attr.aria-label]="inboxLabel()"');
  });

  it('offers search in the sidebar and the phone top bar, with the shortcut named, and renders the command bar once', () => {
    expect(templateSource).toContain('class="nav-link search-button"');
    expect(templateSource).toContain('icon="search" class="search-icon-button" aria-label="Search"');
    expect(templateSource.match(/aria-keyshortcuts="Control\+K Meta\+K"/g)?.length).toBe(2);
    expect(templateSource.match(/<aura-command-bar /g)?.length).toBe(1);
    expect(templateSource).toContain('[open]="commandBarOpen()" (closed)="closeCommandBar()"');
  });

  it('places the toast outlet once and the theme choice in the account menu', () => {
    expect(templateSource.match(/<aura-toast-outlet/g)?.length).toBe(1);
    expect(templateSource).toContain('cdkMenuItemRadio');
  });
});
