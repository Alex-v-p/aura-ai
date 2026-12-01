export function focusNotificationReturnTarget(returnFocusId: string | null | undefined): void {
  if (typeof document === 'undefined') return;
  const opener = returnFocusId ? document.getElementById(returnFocusId) : null;
  const target = opener ?? (document.getElementById('notifications-heading') as HTMLElement | null);
  // The shared page header's h1 is not focusable by default; make it a programmatic focus target.
  if (target && !opener && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  target?.focus();
}
