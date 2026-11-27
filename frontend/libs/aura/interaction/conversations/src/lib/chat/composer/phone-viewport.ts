import { DestroyRef, inject, signal, type Signal } from '@angular/core';

/** The page breakpoint from the design tokens: phones get sheets instead of popovers and dialogs. */
export const PHONE_QUERY = '(max-width: 760px)';

/** A signal that is true at phone width. Call it in an injection context. False where matchMedia is missing. */
export function isPhoneViewport(): Signal<boolean> {
  const media = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_QUERY) : null;
  const phone = signal(media?.matches ?? false);
  if (media) {
    const listener = (event: MediaQueryListEvent): void => phone.set(event.matches);
    media.addEventListener?.('change', listener);
    inject(DestroyRef).onDestroy(() => media.removeEventListener?.('change', listener));
  }
  return phone.asReadonly();
}
