/**
 * Sign-in page that brings the person back to `returnTo` afterwards. Every "Sign in again"
 * on the assistant pages navigates here (never a reload).
 */
export function assistantSignInUrl(returnTo: string): string {
  return `/api/v1/auth/login?return_to=${encodeURIComponent(returnTo)}`;
}

/** Navigate to sign-in, returning to the current page. No-op outside a browser. */
export function goToAssistantSignIn(): void {
  if (typeof window === 'undefined') return;
  window.location.assign(assistantSignInUrl(`${window.location.pathname}${window.location.search}`));
}
