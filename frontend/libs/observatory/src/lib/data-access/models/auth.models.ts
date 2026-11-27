/** Owner session: auth states, recovery markers, safe return paths and sign-in copy. */
import { OBSERVATORY_API_OPERATIONS } from '@aura/observatory-api-client';

export type ObservatoryAuthState = 'checking' | 'authenticated' | 'initial' | 'expired' | 'explicit_logout' | 'logout_unconfirmed' | 'callback_failed' | 'callback_denied' | 'identity_unavailable';
export type ObservatoryAuthRecoveryMarker = 'state_missing' | 'state_invalid' | 'code_missing' | 'provider_denied' | 'callback_failed';
const MAX_RETURN_PATH_LENGTH = 2048;
const SENSITIVE_RETURN_KEYS = new Set([
  'access', 'accesstoken', 'apikey', 'aud', 'authorization', 'authorisation',
  'authorizationcode', 'authorisationcode', 'authorizationendpoint',
  'authorisationendpoint', 'azp', 'bearer', 'bearertoken', 'clientkey',
  'clientid', 'clientassertion', 'clientsecret', 'cookie', 'cookievalue',
  'code', 'credential', 'credentials', 'credentialvalue', 'endpoint',
  'body', 'content', 'document', 'file', 'filename', 'input', 'memory',
  'message', 'output', 'payload', 'tool', 'toolargument', 'toolarguments',
  'toolresult', 'toolresults',
  'audience', 'error', 'errordescription', 'erroruri', 'endsessionendpoint',
  'idtoken', 'issuer', 'iss', 'jwksuri', 'loginhint', 'jwt', 'nonce',
  'password', 'prompt', 'privatekey', 'provider', 'redirecturi',
  'redirecturl', 'request', 'requesturi', 'response', 'responsemode',
  'responsetype', 'refreshtoken', 'secret', 'secretkey', 'session',
  'sessionid', 'scope', 'state', 'sub', 'subject', 'token', 'tokenhint',
  'tokenendpoint', 'userinfoendpoint', 'owner', 'owneridentity',
  'displayname', 'preferredusername', 'authrecovery',
]);
const SENSITIVE_RETURN_SUFFIXES = ['token', 'credential', 'credentials', 'secret', 'password'];
const SENSITIVE_RETURN_PREFIXES = ['error', 'oauthstate', 'loginstate', 'authcode', 'oauthcode'];

function isSensitiveReturnKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SENSITIVE_RETURN_KEYS.has(normalized)
    || SENSITIVE_RETURN_PREFIXES.some((prefix) => normalized.startsWith(prefix))
    || SENSITIVE_RETURN_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/** Keep callback recovery finite and content-free at the browser boundary. */
export function authStateForRecoveryMarker(marker: string | null): ObservatoryAuthState | null {
  switch (marker) {
    case 'provider_denied': return 'callback_denied';
    case 'state_missing':
    case 'state_invalid':
    case 'code_missing':
    case 'callback_failed': return 'callback_failed';
    default: return null;
  }
}

/** Consume the one-shot callback marker without retaining it in browser history. */
export function consumeAuthRecoveryMarker(): ObservatoryAuthState | null {
  if (typeof window === 'undefined') return null;
  const url = new URL(window.location.href);
  if (!url.searchParams.has('auth_recovery')) return null;
  const state = authStateForRecoveryMarker(url.searchParams.get('auth_recovery'));
  window.history.replaceState(null, '', boundedReturnPath(`${url.pathname}${url.search}`));
  return state;
}

export function boundedReturnPath(returnTo: string): string {
  if (typeof returnTo !== 'string' || returnTo.length > MAX_RETURN_PATH_LENGTH || !returnTo.startsWith('/') || returnTo.startsWith('//')) return '/';
  try {
    const url = new URL(returnTo, 'http://observatory.invalid');
    if (url.origin !== 'http://observatory.invalid' || !url.pathname.startsWith('/')) return '/';
    const query = new URLSearchParams();
    for (const [key, value] of url.searchParams.entries()) if (!isSensitiveReturnKey(key)) query.append(key, value);
    const sanitized = `${url.pathname}${query.toString() ? `?${query.toString()}` : ''}`;
    return sanitized.length <= MAX_RETURN_PATH_LENGTH ? sanitized : '/';
  } catch {
    return '/';
  }
}

export function ownerLoginHref(baseUrl = '', returnTo = '/'): string {
  return `${baseUrl}${OBSERVATORY_API_OPERATIONS.startOwnerLogin.pathTemplate}?${new URLSearchParams({ return_to: boundedReturnPath(returnTo) }).toString()}`;
}

export type ObservatoryAuthCopy = { readonly title: string; readonly message: string; readonly action: string; readonly announcement: string; readonly retryAction: 'session' | 'logout' | null };
export function authCopyForState(state: ObservatoryAuthState): ObservatoryAuthCopy {
  switch (state) {
    case 'expired': return { title: 'Your Observatory session expired', message: 'Sign in again to continue viewing owner-only operational metadata.', action: 'Sign in as owner', announcement: 'Your Observatory session expired. Sign in again to continue.', retryAction: null };
    case 'explicit_logout': return { title: 'You are signed out of Observatory', message: 'Sign in again when you are ready to view owner-only operational metadata.', action: 'Sign in as owner', announcement: 'You are signed out of Observatory.', retryAction: null };
    case 'callback_denied': return { title: 'Owner sign-in was not authorized', message: 'No Observatory session was created. You can try signing in again.', action: 'Try owner sign-in again', announcement: 'Owner sign-in was not authorized. You can try again.', retryAction: null };
    case 'callback_failed': return { title: 'Owner sign-in could not be completed', message: 'No Observatory session was created. Try signing in again.', action: 'Try owner sign-in again', announcement: 'Owner sign-in could not be completed. You can try again.', retryAction: null };
    case 'logout_unconfirmed': return { title: 'Sign-out could not be confirmed', message: 'The Observatory service did not confirm sign-out. Your session may still be active; try again.', action: 'Try sign-out again', announcement: 'Sign-out could not be confirmed. Your session may still be active.', retryAction: 'logout' };
    case 'identity_unavailable': return { title: 'Owner sign-in is temporarily unavailable', message: 'The identity service did not respond. Check your session again, or use sign-in when it is available.', action: 'Check session again', announcement: 'Owner sign-in is temporarily unavailable.', retryAction: 'session' };
    case 'initial': return { title: 'Sign in to Observatory', message: 'This owner-only workspace requires an Observatory session.', action: 'Sign in as owner', announcement: 'Sign in to Observatory to continue.', retryAction: null };
    default: return { title: 'Checking your Observatory session', message: 'Your owner session is being checked.', action: 'Sign in as owner', announcement: '', retryAction: null };
  }
}
