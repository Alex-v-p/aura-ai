/** "Sign in again" target for every memory page: the login route, coming back to `returnTo` afterwards. */
export function memorySignInUrl(returnTo: string): string {
  return `/api/v1/auth/login?return_to=${encodeURIComponent(returnTo)}`;
}

/** The current page (path and query) as the place to come back to after signing in. */
export function memoryCurrentReturnPath(): string {
  return typeof window === 'undefined' ? '/memory' : `${window.location.pathname}${window.location.search}`;
}
