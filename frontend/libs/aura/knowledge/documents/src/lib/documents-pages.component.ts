import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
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
import { COLLECTION_QUERY_PARAM, DocumentsListComponent } from './documents-list.component';
import { LIBRARY_DESCRIPTION, LIBRARY_TABS } from './documents-models';
import { DocumentsStore } from './documents-store';
import { DocumentsUploadComponent } from './documents-upload.component';

/**
 * Id of the file whose drawer is open. /documents and /documents/:id rebuild this page, so the id
 * outlives one instance: when the route goes from an id to none (×, Back to Files, browser Back),
 * the new page moves focus back to that file's row.
 */
let openDetailId: string | null = null;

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

  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly routeSubscription = this.route.paramMap.subscribe((params) => {
    const id = params.get('id');
    this.selectedId.set(id);
    if (id) { openDetailId = id; void this.store.loadDetail(id); return; }
    const closedId = openDetailId;
    openDetailId = null;
    this.store.clearSelection();
    if (closedId) this.focusAfterClose(closedId);
  });
  private readonly resetEffect = effect(() => {
    if (this.store.resetEpoch() === 0) return;
    untracked(() => {
      this.deleteIntent.set(null);
      // A session reset from elsewhere (the app's own session check) aborts the list request, which
      // would leave an empty "No files yet". Load again so a signed-out visit shows "Your session ended".
      // A reset caused by this page's own 401/403 has already set the gate, so this never loops.
      if (!this.store.authRequired() && !this.store.permissionDenied()) void this.store.ensureLoaded();
    });
  });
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

  constructor() {
    // Rebuilt on every drawer open/close: keep the loaded rows, paging and search; load only when needed.
    // A link to /documents?collection=… sets the filter first, so the first load is already the filtered one.
    const collection = this.route.snapshot.queryParamMap.get(COLLECTION_QUERY_PARAM) || null;
    if (collection !== this.store.collectionFilter()) void this.store.setCollectionFilter(collection);
    else void this.store.ensureLoaded();
  }

  openUpload(): void { this.upload?.openPicker(); }
  showFiles(): void { this.filesSection?.nativeElement.scrollIntoView({ block: 'start' }); this.filesSection?.nativeElement.focus({ preventScroll: true }); }
  // Opening and closing the drawer keeps `?collection=` so the list stays on the same collection.
  requestDelete(id: string): void { this.deleteIntent.set(id); if (this.selectedId() !== id) void this.router.navigate(['/documents', id], { queryParamsHandling: 'preserve' }); }
  closeDetail(): void { this.deleteIntent.set(null); void this.router.navigate(['/documents'], { queryParamsHandling: 'preserve' }); }
  /**
   * WCAG 2.4.3: closing the drawer rebuilds this page, so the drawer can't return focus to its
   * opener. Put it on the closed file's table row link, else on the "Your files" section. Leaves
   * focus alone when the user already moved it somewhere real.
   */
  private focusAfterClose(id: string, attempt = 0): void {
    setTimeout(() => {
      if (this.selectedId()) return;
      const active = document.activeElement;
      if (active && active !== document.body && document.contains(active)) return;
      const root = this.host.nativeElement as HTMLElement;
      const row = Array.from(root.querySelectorAll<HTMLAnchorElement>('a[data-file-row-link]')).find((link) => link.dataset['documentId'] === id);
      if (row) { row.focus(); return; }
      if (attempt < 10) { this.focusAfterClose(id, attempt + 1); return; }
      this.filesSection?.nativeElement.focus({ preventScroll: true });
    }, attempt === 0 ? 0 : 32);
  }
  /** True while the router is moving to /documents or /documents/:id (a drawer open/close). */
  private staysInFiles(): boolean {
    const navigation = this.router.currentNavigation();
    const target = navigation?.finalUrl ?? navigation?.extractedUrl;
    return target?.root.children['primary']?.segments[0]?.path === 'documents';
  }
  signIn(): void { this.store.signIn(); }
  ngOnDestroy(): void {
    // Leaving Files: the next visit loads fresh and returns focus nowhere.
    if (!this.staysInFiles()) { this.store.forgetLoaded(); openDetailId = null; }
    this.routeSubscription.unsubscribe(); this.resetEffect.destroy(); this.deletedEffect.destroy(); this.store.stopPolling(); }
}
