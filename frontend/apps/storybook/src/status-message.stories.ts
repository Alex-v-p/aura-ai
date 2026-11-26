import type { Meta, StoryObj } from '@storybook/angular';
import { StatusMessageComponent } from '@aura/shared/ui';

const meta: Meta<StatusMessageComponent> = { title: 'Shared/Status message', component: StatusMessageComponent, tags: ['autodocs'], parameters: { a11y: { test: 'error' } } };
export default meta;
type Story = StoryObj<StatusMessageComponent>;
const template = '<aura-status-message [tone]="tone" [icon]="icon" [title]="title" [dismissible]="dismissible" [live]="live">{{ body }}</aura-status-message>';
export const Information: Story = { args: { tone: 'info', title: '', dismissible: false, live: 'polite' }, render: (args) => ({ props: { ...args, body: 'A local preview keeps your work in this browser.' }, template }) };
export const RecoverableError: Story = { args: { tone: 'danger', title: "We couldn't complete that preview", dismissible: false, live: 'assertive' }, render: (args) => ({ props: { ...args, body: 'Your draft is still here.' }, template }) };
export const DismissibleSuccess: Story = { args: { tone: 'success', title: 'Research finished', dismissible: true, live: 'polite' }, render: (args) => ({ props: { ...args, body: '12 sources, 4 key findings.' }, template }) };
