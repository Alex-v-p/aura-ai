import { Injectable, signal } from '@angular/core';

/** What the person last tried on /personas/:id, so a 403 can name it ("You can't turn this personality off"). */
export type PersonaDetailAction = 'save' | 'turn-off' | 'turn-on' | 'try-it';

const ACTION_TEXT: Record<PersonaDetailAction, string> = {
  'save': 'save changes to this personality',
  'turn-off': 'turn this personality off',
  'turn-on': 'turn this personality on',
  'try-it': 'try this personality',
};

/** Records the latest action started from the detail form; the shared layout reads it for the 403 page. */
@Injectable({ providedIn: 'root' })
export class PersonaDetailActionTracker {
  readonly last = signal<PersonaDetailAction | null>(null);

  start(action: PersonaDetailAction): void { this.last.set(action); }
}

/** The no-permission action text for a 403, from the call that failed. */
export function personaForbiddenAction(
  statuses: { list: number | null; detail: number | null; mutation: number | null },
  lastAction: PersonaDetailAction | null,
  view: 'list' | 'detail',
): string {
  if (statuses.mutation === 403) return lastAction ? ACTION_TEXT[lastAction] : (view === 'detail' ? 'change this personality' : 'change personalities');
  if (statuses.detail === 403 && view === 'detail') return 'open this personality';
  return 'see personalities';
}
