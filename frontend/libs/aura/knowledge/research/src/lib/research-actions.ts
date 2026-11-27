import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import type { ResearchDetail, ResearchSummary } from '@aura/aura-api-client';
import { ResearchDraftStore } from './research-draft';
import { ResearchStore } from './research-store';
import { isActiveResearch } from './research-view';

/**
 * Navigation-level actions shared by the start box, the list and the report drawer, so each
 * component calls one place instead of re-implementing routing and prefills.
 */
@Injectable({ providedIn: 'root' })
export class ResearchActions {
  private readonly router = inject(Router);
  private readonly store = inject(ResearchStore);
  private readonly draft = inject(ResearchDraftStore);

  /** Opens a research in the report drawer (/research/:id). */
  open(id: string): void { void this.router.navigate(['/research', id]); }

  /** Closes the drawer (back to /research). */
  close(): void { void this.router.navigate(['/research']); }

  /** Header "New research": back to /research and focus the start box. */
  newResearch(): void {
    if (this.store.selectedId()) void this.router.navigate(['/research']).then(() => this.draft.requestFocus());
    else this.draft.requestFocus();
  }

  /** "Start new research": an empty start box, focused. */
  startNew(): void {
    this.draft.reset();
    this.newResearch();
  }

  /**
   * "Try again": a new research with the same question and settings, prefilled in the start box
   * (there is no retry endpoint): question, depth and the limits this research had. Sites and
   * starting links aren't returned by the API, so they can't be prefilled. Returns false when the question couldn't be loaded.
   */
  async tryAgain(target: ResearchDetail | ResearchSummary | string): Promise<boolean> {
    const id = typeof target === 'string' ? target : target.id;
    const detail = typeof target !== 'string' && 'question' in target ? target : await this.store.detailFor(id);
    if (!isActiveResearch(detail)) return false;
    this.draft.prefill({ question: detail.question, mode: detail.mode, budget: detail.admittedBudget });
    this.newResearch();
    return true;
  }

  /** List row "Keep going (once)": opens the report with the Keep going panel open. */
  keepGoing(id: string): void {
    this.store.pendingAction.set({ id, action: 'extend' });
    this.open(id);
  }

  /** List row "Delete": opens the report with the delete confirmation open. */
  delete(id: string): void {
    this.store.pendingAction.set({ id, action: 'delete' });
    this.open(id);
  }

  /** "Sign in again": the Aura sign-in, then back to this page. */
  signIn(): void {
    if (typeof window === 'undefined') return;
    const returnTo = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/api/v1/auth/login?return_to=${encodeURIComponent(returnTo)}`);
  }
}
