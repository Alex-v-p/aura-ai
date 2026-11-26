import type { Meta, StoryObj } from '@storybook/angular';
import { LoadingStateComponent } from '@aura/shared/ui';

const meta: Meta<LoadingStateComponent> = {
  title: 'Shared/Loading state',
  component: LoadingStateComponent,
  tags: ['autodocs'],
  parameters: { a11y: { test: 'error' } },
};
export default meta;
type Story = StoryObj<LoadingStateComponent>;

export const Conversations: Story = { args: { label: 'Loading your conversation' } };
export const RowSkeleton: Story = { args: { label: 'Loading documents', skeleton: 'row', count: 3 } };
export const Slow: Story = { args: { label: 'Loading documents', skeleton: 'row', slowAfterMs: 1000 } };
export const Progress: Story = { args: { label: 'Research running', progress: { done: 4, total: 12, label: 'Reading 4 of 12 sources' }, stoppable: true } };
