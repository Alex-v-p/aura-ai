import { CsrfSession } from '@aura/aura-http';

/**
 * Caches the session CSRF token for the reminder API. Behaviour lives in the shared
 * `CsrfSession`: concurrent loads are deduplicated, a load in flight when the session is
 * cleared rejects with `sessionChanged()`, and a failed load is retried on the next `ensure()`.
 */
export class ReminderSessionHydrator extends CsrfSession {}
