import type { ObservatoryAuthState } from '../../observatory-models';

/** What the main button on a sign-in state page does. */
export type ObsAuthAction = 'login' | 'retry-logout' | 'retry-session' | 'sign-out';
export type ObsAuthIcon = 'checking' | 'lock' | 'log-out' | 'clock' | 'circle-alert' | 'wifi-off';
export type ObsAuthTone = 'accent' | 'neutral' | 'warning' | 'danger';

export interface ObsAuthButton {
  readonly action: ObsAuthAction;
  readonly label: string;
  /** Label while the action runs (only for actions that stay on this page). */
  readonly busyLabel?: string;
}

/**
 * Wording for the whole-page session states (OBS-H-04..10, boards W2ObsHStatesApp and
 * W2ObsHSignIn). Plain words; no policy or protocol names. Based on the older
 * `authCopyForState` (observatory-models.ts), which stays for the old components.
 */
export interface ObsAuthCopy {
  readonly icon: ObsAuthIcon;
  readonly tone: ObsAuthTone;
  readonly title: string;
  readonly message: string;
  /** Read once by screen readers when the page appears. */
  readonly announcement: string;
  readonly primary: ObsAuthButton | null;
  readonly secondary: ObsAuthButton | null;
  readonly footnote: string;
  /** OBS-H-08 denied: name the signed-in account when it is known. */
  readonly namesAccount: boolean;
}

const SIGN_IN: ObsAuthButton = { action: 'login', label: 'Sign in as owner' };

export function obsAuthCopy(state: ObservatoryAuthState): ObsAuthCopy {
  switch (state) {
    case 'initial':
      return {
        icon: 'lock', tone: 'accent', title: 'Sign in to the Observatory',
        message: "This page is only for Aura's owner. Sign in with your owner account to see how Aura is doing.",
        announcement: 'Sign in to the Observatory to continue.',
        primary: SIGN_IN, secondary: null,
        footnote: 'After signing in you come back to the page you asked for. Not the owner? Use Aura itself instead; nothing here is needed to chat.',
        namesAccount: false,
      };
    case 'explicit_logout':
      return {
        icon: 'log-out', tone: 'neutral', title: "You're signed out of the Observatory",
        message: 'Sign in again whenever you want to check on Aura.',
        announcement: 'You are signed out of the Observatory.',
        primary: SIGN_IN, secondary: null, footnote: '', namesAccount: false,
      };
    case 'expired':
      return {
        icon: 'clock', tone: 'warning', title: 'Your session expired',
        message: 'Sessions end after a while to keep the Observatory private. Sign in again to pick up on the same page.',
        announcement: 'Your session expired. Sign in again to continue.',
        primary: SIGN_IN, secondary: null, footnote: '', namesAccount: false,
      };
    case 'callback_denied':
      return {
        icon: 'lock', tone: 'danger', title: "This account can't open the Observatory",
        message: "Only Aura's owner can open the Observatory, so no session was created. Sign out, then sign in with the owner's account.",
        announcement: "This account can't open the Observatory. No session was created.",
        primary: { action: 'login', label: 'Use the owner account' },
        secondary: { action: 'sign-out', label: 'Sign out', busyLabel: 'Signing out…' },
        footnote: '', namesAccount: true,
      };
    case 'callback_failed':
      return {
        icon: 'circle-alert', tone: 'warning', title: "Sign-in didn't finish",
        message: 'Something went wrong on the way back from the sign-in page. No session was created. Please try again.',
        announcement: "Sign-in didn't finish. No session was created. You can try again.",
        primary: { action: 'login', label: 'Try owner sign-in again' }, secondary: null, footnote: '', namesAccount: false,
      };
    case 'logout_unconfirmed':
      return {
        icon: 'circle-alert', tone: 'warning', title: "We couldn't confirm you're signed out",
        message: 'Your session may still be active on this device. Try signing out again.',
        announcement: "We couldn't confirm you're signed out. Your session may still be active.",
        primary: { action: 'retry-logout', label: 'Try sign-out again', busyLabel: 'Signing out…' },
        secondary: SIGN_IN, footnote: '', namesAccount: false,
      };
    case 'identity_unavailable':
      return {
        icon: 'wifi-off', tone: 'warning', title: "Owner sign-in isn't available right now",
        message: "The sign-in service didn't answer. Aura itself may still be working fine. Check again in a minute.",
        announcement: "Owner sign-in isn't available right now.",
        primary: { action: 'retry-session', label: 'Check session again', busyLabel: 'Checking…' },
        secondary: SIGN_IN, footnote: '', namesAccount: false,
      };
    case 'checking':
    case 'authenticated':
    default:
      return {
        icon: 'checking', tone: 'neutral', title: 'Checking your session…', message: 'This takes a second.',
        announcement: '', primary: null, secondary: null, footnote: '', namesAccount: false,
      };
  }
}
