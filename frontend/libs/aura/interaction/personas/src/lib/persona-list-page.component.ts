import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { LoadingStateComponent, StatePanelComponent } from '@aura/shared/ui';
import { PersonaStore } from './persona-store';
import { PersonaListLayoutComponent } from './persona-list-layout.component';

/**
 * /personas: the Personalities tab of the Assistants hub. Desktop shows the list with a
 * "pick one" pane on the right; a row opens /personas/:id beside the list. On phones the
 * list is full screen.
 */
@Component({
  selector: 'aura-persona-list-page',
  standalone: true,
  imports: [LoadingStateComponent, StatePanelComponent, PersonaListLayoutComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-persona-list-layout view="list">
      @if (store.loading() && store.personas().length === 0) {
        <aura-loading-state label="Loading personalities…" skeleton="card" [count]="1" [slowAfterMs]="0" />
      } @else {
        <aura-state-panel layout="centered" border="solid" icon="message-circle" title="Pick a personality"
          message="Open one from the list to see how it talks, try it and change it." />
      }
    </aura-persona-list-layout>
  `,
})
export class PersonaListPageComponent {
  readonly store = inject(PersonaStore);
}
