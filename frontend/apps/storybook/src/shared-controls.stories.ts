import type { Decorator, Meta, StoryObj } from '@storybook/angular';
import { moduleMetadata } from '@storybook/angular';
import {
  AuraInputDirective, BadgeComponent, ButtonComponent, CardComponent, ChipComponent, DialogComponent, DrawerComponent,
  FieldComponent, IconButtonComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent,
  MenuTriggerDirective, PillComponent, SegmentedComponent, SwitchComponent, TableBoxComponent,
} from '@aura/shared/ui';

const controls = [
  AuraInputDirective, BadgeComponent, ButtonComponent, CardComponent, ChipComponent, DialogComponent, DrawerComponent,
  FieldComponent, IconButtonComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent,
  MenuTriggerDirective, PillComponent, SegmentedComponent, SwitchComponent, TableBoxComponent,
];

const withTheme = (theme: 'light' | 'dark'): Decorator => (storyFn) => {
  document.documentElement.dataset['theme'] = theme;
  return storyFn();
};

const frame = (body: string) =>
  `<div style="background:var(--canvas);color:var(--text);font:var(--text-body);min-height:100vh;padding:24px;box-sizing:border-box">${body}</div>`;

const meta: Meta = {
  title: 'Shared/Controls',
  decorators: [moduleMetadata({ imports: controls }), withTheme('light')],
  parameters: { layout: 'fullscreen', a11y: { test: 'error' } },
};
export default meta;
type Story = StoryObj;

const story = (template: string, props: Record<string, unknown> = {}): Story => ({
  render: () => ({ props: { ...props }, template: frame(template) }),
});
/** Same story with the dark theme applied. */
const dark = (base: Story): Story => ({ ...base, decorators: [withTheme('dark')] });

const buttonsTemplate = `
  <div class="aura-stack">
    <div class="aura-row">
      <button auraButton type="button" variant="primary" icon="plus">New item</button>
      <button auraButton type="button" variant="secondary">Secondary</button>
      <button auraButton type="button" variant="ghost">Ghost</button>
      <button auraButton type="button" variant="danger" icon="trash">Delete</button>
    </div>
    <div class="aura-row">
      <button auraButton type="button" variant="primary" size="sm">Small primary</button>
      <button auraButton type="button" size="sm" iconEnd="chevron-down">Small with end icon</button>
      <button auraButton type="button" variant="primary" busy disabled>Saving</button>
      <button auraButton type="button" disabled>Disabled</button>
      <a auraButton variant="secondary" href="#controls" icon="external-link">Link button</a>
    </div>
    <div class="aura-row">
      <button auraIconButton type="button" icon="settings" aria-label="Settings"></button>
      <button auraIconButton type="button" icon="bell" aria-label="Notifications, 3 unread" [badge]="3"></button>
      <button auraIconButton type="button" icon="ellipsis" aria-label="More actions" size="sm"></button>
      <button auraIconButton type="button" icon="x" aria-label="Close" disabled></button>
    </div>
  </div>`;
export const Buttons: Story = story(buttonsTemplate);
export const ButtonsDark: Story = dark(Buttons);

const formTemplate = `
  <form class="aura-stack" style="max-width:480px" (submit)="$event.preventDefault()">
    <aura-field label="Name" for="f-name" help="Shown to people you share with.">
      <input auraInput id="f-name" value="Weekly summary" />
    </aura-field>
    <aura-field label="Email" for="f-email" error="Enter an email address like name@example.com.">
      <input auraInput id="f-email" type="email" value="name@" />
    </aura-field>
    <aura-field label="Frequency" for="f-frequency">
      <select auraInput id="f-frequency"><option>Every day</option><option selected>Every week</option><option>Every month</option></select>
    </aura-field>
    <aura-field label="Notes" for="f-notes" optional help="Up to 500 characters.">
      <textarea auraInput id="f-notes" rows="3"></textarea>
    </aura-field>
    <aura-field label="Disabled field" for="f-disabled">
      <input auraInput id="f-disabled" value="Cannot change" disabled />
    </aura-field>
    <aura-field label="Search" for="f-search" hideLabel>
      <input auraInput id="f-search" type="search" placeholder="Search" />
    </aura-field>
    <div class="aura-row"><button auraButton type="submit" variant="primary">Save changes</button><button auraButton type="button">Cancel</button></div>
  </form>`;
export const Form: Story = story(formTemplate);
export const FormDark: Story = dark(Form);

const togglesTemplate = `
  <div class="aura-stack">
    <aura-switch label="Email me a summary" [checked]="on" (checkedChange)="on = $event" />
    <aura-switch label="Unavailable option" disabled />
    <div class="aura-row"><span id="sw-ext">Externally labelled</span><aura-switch labelledBy="sw-ext" checked /></div>
    <aura-segmented label="View" [options]="views" [value]="view" (valueChange)="view = $event" />
    <aura-segmented label="Period" [options]="periods" value="week" />
  </div>`;
export const Toggles: Story = story(togglesTemplate, {
  on: true,
  view: 'list',
  views: [{ value: 'list', label: 'List', icon: 'menu' }, { value: 'board', label: 'Board', icon: 'list-checks' }, { value: 'calendar', label: 'Calendar', icon: 'calendar' }],
  periods: [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }],
});
export const TogglesDark: Story = dark(Toggles);

const menuTemplate = `
  <div class="aura-row" style="align-items:flex-start;gap:32px">
    <button auraButton type="button" iconEnd="chevron-down" [auraMenuTriggerFor]="menu">More actions</button>
    <ng-template #menu>
      <aura-menu>
        <button auraMenuItem type="button" icon="pencil">Rename</button>
        <button auraMenuItem type="button" icon="copy">Duplicate</button>
        <aura-menu-separator />
        <button auraMenuItem type="button" icon="trash" tone="danger">Delete</button>
      </aura-menu>
    </ng-template>
    <aura-menu aria-label="Example open menu">
      <aura-menu-label>Item</aura-menu-label>
      <button auraMenuItem type="button" icon="pencil">Rename</button>
      <button auraMenuItem type="button" icon="pin">Pin to top</button>
      <a auraMenuItem href="#controls" icon="external-link">Open in new view</a>
      <button auraMenuItem type="button" icon="archive" disabled>Archive</button>
      <aura-menu-separator />
      <button auraMenuItem type="button" icon="trash" tone="danger">Delete</button>
    </aura-menu>
  </div>`;
export const Menu: Story = story(menuTemplate);
export const MenuDark: Story = dark(Menu);

const dialogTemplate = `
  <button auraButton type="button" (click)="open = true">Open dialog</button>
  <aura-dialog [open]="open" title="Delete this file?" description="The file is removed for everyone it is shared with." size="sm" (closed)="open = false">
    <p style="margin:0">You can't undo this.</p>
    <div dialogActions>
      <button auraButton type="button" (click)="open = false">Cancel</button>
      <button auraButton type="button" variant="danger" (click)="open = false">Delete file</button>
    </div>
  </aura-dialog>`;
export const Dialog: Story = story(dialogTemplate, { open: true });
export const DialogDark: Story = dark(Dialog);

const drawerTemplate = `
  <button auraButton type="button" (click)="open = true">Open details</button>
  <aura-drawer [open]="open" title="Item details" description="Updated 3 November 2026" (closed)="open = false">
    <aura-field label="Title" for="d-title"><input auraInput id="d-title" value="Quarterly report" /></aura-field>
    <aura-field label="Notes" for="d-notes" optional><textarea auraInput id="d-notes" rows="4"></textarea></aura-field>
    <div drawerFooter>
      <button auraButton type="button" (click)="open = false">Cancel</button>
      <button auraButton type="button" variant="primary" (click)="open = false">Save changes</button>
    </div>
  </aura-drawer>`;
export const Drawer: Story = story(drawerTemplate, { open: true });
export const DrawerDark: Story = dark(Drawer);

const tones = ['Queued', 'Running', 'Done', 'Needs review', 'Failed'];
const pillTones = ['neutral', 'info', 'success', 'warning', 'danger'];
const rows = Array.from({ length: 30 }, (_, index) => ({
  name: `Item ${index + 1}`,
  owner: ['Ana', 'Ben', 'Chloé', 'Dries'][index % 4],
  status: tones[index % 5],
  tone: pillTones[index % 5],
  count: (index * 37) % 1000,
}));
const tableTemplate = `
  <aura-table-box label="Items" maxHeight="420px">
    <table class="aura-table">
      <thead><tr><th scope="col">Name</th><th scope="col">Owner</th><th scope="col">Status</th><th scope="col" class="num">Uses</th></tr></thead>
      <tbody>
        @for (row of rows; track row.name) {
          <tr><td>{{ row.name }}</td><td>{{ row.owner }}</td><td><aura-pill [tone]="row.tone">{{ row.status }}</aura-pill></td><td class="num">{{ row.count }}</td></tr>
        }
      </tbody>
    </table>
  </aura-table-box>`;
export const Table: Story = story(tableTemplate, { rows });
export const TableDark: Story = dark(Table);

const displayTemplate = `
  <div class="aura-stack">
    <div class="aura-row">
      <aura-pill>Draft</aura-pill><aura-pill tone="info">Scheduled</aura-pill><aura-pill tone="success">Active</aura-pill>
      <aura-pill tone="warning">Needs attention</aura-pill><aura-pill tone="danger">Failed</aura-pill><aura-pill tone="accent" [dot]="false">Pinned</aura-pill>
    </div>
    <div class="aura-row">
      <aura-badge [count]="3" label="3 unread" /><aura-badge [count]="240" /><aura-badge kind="new" label="New" />
    </div>
    <div class="aura-row">
      <button auraChip type="button" [selected]="true" icon="check">All</button>
      <button auraChip type="button">Unread</button>
      <button auraChip type="button" icon="star">Starred</button>
    </div>
    <div style="display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">
      <aura-card><h3 style="font:var(--text-card-title);margin:0 0 4px">Default card</h3><p class="aura-meta" style="margin:0">Surface with a quiet border.</p></aura-card>
      <aura-card variant="flat" padding="sm"><h3 style="font:var(--text-card-title);margin:0 0 4px">Flat card</h3><p class="aura-meta" style="margin:0">For grouped secondary content.</p></aura-card>
      <a class="aura-card interactive" href="#controls"><span style="font:var(--text-card-title)">Interactive card link</span><p class="aura-meta aura-clamp-2" style="margin:4px 0 0">The whole card is one link, with a hover border and a focus ring from the link.</p></a>
    </div>
    <p class="aura-truncate" style="max-width:240px;margin:0">A single line that is too long to fit and ends in an ellipsis.</p>
  </div>`;
export const Display: Story = story(displayTemplate);
export const DisplayDark: Story = dark(Display);
