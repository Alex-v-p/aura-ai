import { ChangeDetectionStrategy, Component, ElementRef, Injector, OnDestroy, ViewChild, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  AuraToastService,
  ButtonComponent,
  EmptyStateComponent,
  PageComponent,
  PageHeaderComponent,
  StatePanelComponent,
} from '@aura/shared/ui';
import { DocumentsDetailComponent } from './documents-detail.component';
import { DocumentsListComponent } from './documents-list.component';
import { LIBRARY_DESCRIPTION, LIBRARY_TABS } from './documents-models';
import { DocumentsStore } from './documents-store';
import { DocumentsUploadComponent } from './documents-upload.component';

/** Id of the file whose drawer just closed; the next page instance moves focus back to its row. */
let pendingFocusId: string | null = null;

/**
 * Library › Files (/documents, /documents/:id). The page shell: header with the Library tabs,
 * the session and access gates, and the three parts (upload, list, detail drawer).
 * The route `:id` drives the drawer; closing it goes back to /documents.
 */
@Component({
  selector: 'aura-documents-page',
  standalone: true,
  imports: [
    ButtonComponent,
    DocumentsDetailComponent,
    DocumentsListComponent,
    DocumentsUploadComponent,
    EmptyStateComponent,
    PageComponent,
    PageHeaderComponent,
    RouterLink,
    StatePanelComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './documents-pages.component.html',
  styleUrl: './documents-pages.component.css',
})
export class DocumentsPageComponent implements OnDestroy {
  readonly store = inject(DocumentsStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(AuraToastService);
  readonly tabs = LIBRARY_TABS;
  readonly description = LIBRARY_DESCRIPTION;
  /** Route `:id`; the drawer is open while it is set. */
  readonly selectedId = signal<string | null>(null);
  /** A Delete asked for from a list or queue row; the drawer opens the confirm dialog for it. */
  readonly deleteIntent = signal<string | null>(null);
  @ViewChild(DocumentsUploadComponent) private readonly upload?: DocumentsUploadComponent;
  @ViewChild('filesSection') private readonly filesSection?: ElementRef<HTMLElement>;

  /** One primary action: Upload files turns secondary while the drawer offers "Try reading again". */
  readonly uploadVariant = computed(() => {
    const detail = this.store.selected();
    return this.selectedId() && detail?.id === this.selectedId() && detail.status === 'failed' && detail.failure?.retryable ? 'secondary' : 'primary';
  });
  readonly gated = computed(() => this.store.authRequired() || this.store.permissionDenied());

  private readonly routeSubscription = this.route.paramMap.subscribe((params) => {
    const id = params.get('id');
    this.selectedId.set(id);
    if (id) void this.store.loadDetail(id);
    else this.store.clearSelection();
  });
  private readonly resetEffect = effect(() => { if (this.store.resetEpoch() > 0) untracked(() => this.deleteIntent.set(null)); });
  private readonly deletedEffect = effect(() => {
    if (!this.store.lastDeleted()) return;
    untracked(() => {
      // Consumed once: /documents and /documents/:id rebuild this page, and a new page must not re-toast.
      const deleted = this.store.consumeDeleted();
      if (!deleted) return;
      this.toast.show({ message: 'File deleted.' });
      if (this.selectedId() === deleted.id) this.closeDetail();
    });
  });

  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);
  private destroyed = false;

  constructor() {
    // Rebuilt on every drawer open/close: keep the loaded rows, paging and search; load only when needed.
    void this.store.ensureLoaded();
    afterNextRender(() => this.restoreFocusAfterClose(), { injector: this.injector });
  }

  openUpload(): void { this.upload?.openPicker(); }
  showFiles(): void { this.filesSection?.nativeElement.scrollIntoView({ block: 'start' }); this.filesSection?.nativeElement.focus({ preventScroll: true }); }
  requestDelete(id: string): void { this.deleteIntent.set(id); if (this.selectedId() !== id) void this.router.navigate(['/documents', id]); }
  closeDetail(): void {
    pendingFocusId = this.selectedId();
    this.deleteIntent.set(null);
    // When the router reuses this page instead of rebuilding it, restore focus here as well.
    void this.router.navigate(['/documents']).then(() => { if (!this.destroyed) afterNextRender(() => this.restoreFocusAfterClose(), { injector: this.injector }); });
  }
  /**
   * WCAG 2.4.3: after the drawer closes, focus the closed file's row link (the clicked row was
   * destroyed with the old page), else the "Your files" section.
   */
  private restoreFocusAfterClose(): void {
    const id = pendingFocusId;
    if (!id || this.selectedId()) return;
    pendingFocusId = null;
    const root = this.host.nativeElement as HTMLElement;
    const link = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]')).find((anchor) => anchor.getAttribute('href') === `/documents/${encodeURIComponent(id)}` || anchor.getAttribute('href') === `/documents/${id}`);
    if (link) link.focus();
    else this.filesSection?.nativeElement.focus({ preventScroll: true });
  }
  signIn(): void { this.store.signIn(); }
  ngOnDestroy(): void { this.destroyed = true; this.routeSubscription.unsubscribe(); this.resetEffect.destroy(); this.deletedEffect.destroy(); this.store.stopPolling(); }
}
