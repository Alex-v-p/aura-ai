import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { TitleStrategy, type RouterStateSnapshot } from '@angular/router';

export const OBS_TITLE_SUFFIX = 'Observatory';

export function obsDocumentTitle(pageTitle: string | null | undefined): string {
  const title = pageTitle?.trim();
  return title ? `${title} · ${OBS_TITLE_SUFFIX}` : `Aura ${OBS_TITLE_SUFFIX}`;
}

/**
 * "Health · Observatory". The shell overrides the title while a sign-in state replaces the
 * page (showOverride) and puts the route's title back afterwards (restore).
 */
@Injectable({ providedIn: 'root' })
export class ObsTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);
  private routeTitle: string | undefined;
  private override: string | null = null;

  override updateTitle(snapshot: RouterStateSnapshot): void {
    this.routeTitle = this.buildTitle(snapshot);
    if (this.override === null) this.title.setTitle(obsDocumentTitle(this.routeTitle));
  }

  showOverride(pageTitle: string): void {
    this.override = pageTitle;
    this.title.setTitle(obsDocumentTitle(pageTitle));
  }

  restore(): void {
    this.override = null;
    this.title.setTitle(obsDocumentTitle(this.routeTitle));
  }
}
