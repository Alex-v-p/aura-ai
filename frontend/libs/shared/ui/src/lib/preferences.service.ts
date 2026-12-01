import { Injectable, signal } from '@angular/core';

const TECHNICAL_DETAILS_KEY = 'aura-show-technical-details';

function read(key: string): string | null {
  try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
  } catch { /* storage blocked: keep the choice for this visit only */ }
}

/**
 * Per-device display preferences (Settings › Advanced).
 * `showTechnicalDetails()`: pages show ids, version numbers and run status only when this is on.
 */
@Injectable({ providedIn: 'root' })
export class AuraPreferencesService {
  readonly showTechnicalDetails = signal(read(TECHNICAL_DETAILS_KEY) === 'true');

  setShowTechnicalDetails(value: boolean): void {
    this.showTechnicalDetails.set(value);
    write(TECHNICAL_DETAILS_KEY, value ? 'true' : null);
  }
}
