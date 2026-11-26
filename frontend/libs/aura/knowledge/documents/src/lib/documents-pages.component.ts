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
import { DocumentsListComponent } from './documents-list.component';
import { LIBRARY_DESCRIPTION, LIBRARY_TABS } from './documents-models';
import { DocumentsStore } from './documents-store';
import { DocumentsUploadComponent } from './documents-upload.component';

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
    const deleted = this.store.lastDeleted();
    if (!deleted) return;
    untracked(() => {
      this.toast.show({ message: 'File deleted.' });
      if (this.selectedId() === deleted.id) this.closeDetail();
    });
  });

  constructor() { void this.store.load(); }

  openUpload(): void { this.upload?.openPicker(); }
  showFiles(): void { this.filesSection?.nativeElement.scrollIntoView({ block: 'start' }); this.filesSection?.nativeElement.focus({ preventScroll: true }); }
  requestDelete(id: string): void { this.deleteIntent.set(id); if (this.selectedId() !== id) void this.router.navigate(['/documents', id]); }
  closeDetail(): void { this.deleteIntent.set(null); void this.router.navigate(['/documents']); }
  signIn(): void { this.store.signIn(); }
  ngOnDestroy(): void { this.routeSubscription.unsubscribe(); this.resetEffect.destroy(); this.deletedEffect.destroy(); this.store.stopPolling(); }
}
