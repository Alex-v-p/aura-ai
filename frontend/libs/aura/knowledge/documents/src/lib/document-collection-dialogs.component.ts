import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Injector, Input, OnChanges, Output, SimpleChanges, ViewChild, afterNextRender, computed, inject, signal,
} from '@angular/core';
import type { DocumentCollection } from '@aura/aura-api-client';
import { AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, IconComponent } from '@aura/shared/ui';
import {
  COLLECTION_NAME_REQUIRED, COLLECTION_NAME_TAKEN, COLLECTION_NAME_TOO_LONG, DOCUMENT_COLLECTION_NAME_MAX, validateCollectionName,
} from './document-collections-models';
import { DocumentCollectionsStore } from './document-collections-store';

export type CollectionDialogMode = 'create' | 'rename' | 'delete';

/** Server refusals about the name itself: they show under the Name field, the rest below it. */
const NAME_MESSAGES: ReadonlySet<string> = new Set([COLLECTION_NAME_REQUIRED, COLLECTION_NAME_TOO_LONG, COLLECTION_NAME_TAKEN]);

let nextDialogsId = 0;

/**
 * New collection, Rename collection and the Delete confirmation. One dialog at a time; the parent sets
 * `mode` (and `collection` for rename/delete) and clears it on `closed`. The name is checked as you go
 * (after the first try) with the same rules as the server; server refusals show under the field.
 * Escape and Cancel close it unless a save is running; focus returns to the button that opened it.
 */
@Component({
  selector: 'aura-document-collection-dialogs',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="mode !== null" [role]="mode === 'delete' ? 'alertdialog' : 'dialog'" size="sm" [title]="title()" [description]="mode === 'delete' ? deleteText : null" [dismissible]="!store.saving()" (closed)="close()">
      <div class="body">
        @if (mode === 'create' || mode === 'rename') {
          <form [id]="formId" novalidate (submit)="submit($event)">
            <aura-field label="Name" [for]="inputId" [error]="fieldError()" [help]="fieldError() ? null : 'Up to ' + nameMax + ' characters.'">
              <input #nameInput auraInput [id]="inputId" type="text" autocomplete="off" spellcheck="false" placeholder="For example: Trip to Lisbon"
                [attr.maxlength]="nameMax" [value]="draft()" (input)="onInput(nameInput.value)" />
            </aura-field>
          </form>
        }
        @if (mode && otherError(); as error) { <p class="ferr" role="alert"><aura-icon name="circle-alert" [size]="16" />{{ error }}</p> }
      </div>
      <div dialogActions>
        @if (mode === 'delete') {
          <button #cancelButton auraButton type="button" variant="secondary" [disabled]="store.saving()" (click)="close()">Cancel</button>
          <button auraButton type="button" variant="danger" [busy]="store.saving()" [disabled]="store.saving()" (click)="confirmDelete()">{{ store.saving() ? 'Deleting…' : 'Delete collection' }}</button>
        } @else if (mode) {
          <button auraButton type="button" variant="secondary" [disabled]="store.saving()" (click)="close()">Cancel</button>
          <button auraButton type="submit" variant="primary" [attr.form]="formId" [busy]="store.saving()" [disabled]="store.saving()">{{ saveLabel() }}</button>
        }
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .body:empty { display: none; }
    .body { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .ferr { align-items: flex-start; color: var(--danger-text); display: flex; font: var(--text-meta); gap: var(--space-1); margin: 0; }
    .ferr aura-icon { flex: 0 0 auto; margin-top: 1px; }
    form { margin: 0; }
  `],
})
export class DocumentCollectionDialogsComponent implements OnChanges {
  readonly store = inject(DocumentCollectionsStore);
  private readonly injector = inject(Injector);
  /** Which dialog is open; null when none. */
  @Input() mode: CollectionDialogMode | null = null;
  /** The collection to rename or delete. */
  @Input() collection: DocumentCollection | null = null;
  /** Cancel, Escape, the close button, or after a successful save. */
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly created = new EventEmitter<DocumentCollection>();
  /** Emits the new name. */
  @Output() readonly renamed = new EventEmitter<string>();
  /** Emits the collection that was deleted. */
  @Output() readonly deleted = new EventEmitter<DocumentCollection>();

  @ViewChild('nameInput') private nameInput?: ElementRef<HTMLInputElement>;
  @ViewChild('cancelButton', { read: ElementRef }) private cancelButton?: ElementRef<HTMLButtonElement>;

  private readonly uid = nextDialogsId++;
  readonly inputId = `collection-name-${this.uid}`;
  readonly formId = `collection-name-form-${this.uid}`;
  readonly deleteText = 'The files stay in your library. Only the collection goes away.';
  readonly nameMax = DOCUMENT_COLLECTION_NAME_MAX;
  readonly draft = signal('');
  /** Set after the first Create/Save press: from then on the rules are checked while typing. */
  readonly tried = signal(false);
  private readonly modeValue = signal<CollectionDialogMode | null>(null);
  private readonly collectionValue = signal<DocumentCollection | null>(null);

  readonly title = computed(() => {
    const mode = this.modeValue();
    if (mode === 'create') return 'New collection';
    if (mode === 'rename') return 'Rename collection';
    if (mode === 'delete') return `Delete "${this.collectionValue()?.name ?? ''}"?`;
    return '';
  });
  readonly saveLabel = computed(() => {
    const saving = this.store.saving();
    if (this.modeValue() === 'create') return saving ? 'Creating…' : 'Create collection';
    return saving ? 'Saving…' : 'Save name';
  });
  /** Rule problems (always for "too long", the rest after the first try), else a name refusal from the server. */
  readonly fieldError = computed(() => {
    const problem = validateCollectionName(this.draft(), this.store.collections(), this.modeValue() === 'rename' ? this.collectionValue()?.id : undefined);
    if (problem && (this.tried() || this.draft().trim().length > DOCUMENT_COLLECTION_NAME_MAX)) return problem;
    const server = this.store.dialogError();
    return server && NAME_MESSAGES.has(server) ? server : null;
  });
  /** Any other refusal ("Aura couldn't save that.", the 100-collection limit) shows below the field. */
  readonly otherError = computed(() => {
    const server = this.store.dialogError();
    if (!server) return null;
    return this.modeValue() === 'delete' || !NAME_MESSAGES.has(server) ? server : null;
  });

  ngOnChanges(changes: SimpleChanges): void {
    this.collectionValue.set(this.collection);
    if (!changes['mode']) return;
    this.modeValue.set(this.mode);
    if (!this.mode) return;
    this.store.clearDialogError();
    this.tried.set(false);
    this.draft.set(this.mode === 'rename' ? this.collection?.name ?? '' : '');
    // The native dialog focuses its close button first; move focus to the field (or Cancel for delete).
    afterNextRender(() => {
      if (this.mode === 'delete') { this.cancelButton?.nativeElement.focus(); return; }
      const input = this.nameInput?.nativeElement;
      input?.focus();
      if (this.mode === 'rename') input?.select();
    }, { injector: this.injector });
  }

  onInput(value: string): void {
    this.draft.set(value);
    if (this.store.dialogError()) this.store.clearDialogError();
  }

  close(): void {
    if (this.store.saving()) return;
    this.closed.emit();
  }

  async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.store.saving() || (this.mode !== 'create' && this.mode !== 'rename')) return;
    this.tried.set(true);
    const name = this.draft().trim();
    const exceptId = this.mode === 'rename' ? this.collection?.id : undefined;
    if (validateCollectionName(name, this.store.collections(), exceptId)) { this.nameInput?.nativeElement.focus(); return; }
    if (this.mode === 'create') {
      const created = await this.store.create(name);
      if (created) { this.created.emit(created); this.closed.emit(); } else this.nameInput?.nativeElement.focus();
      return;
    }
    const current = this.collection;
    if (!current) return;
    if (name === current.name) { this.closed.emit(); return; }
    if (await this.store.rename(current.id, name)) { this.renamed.emit(name); this.closed.emit(); } else this.nameInput?.nativeElement.focus();
  }

  async confirmDelete(): Promise<void> {
    const current = this.collection;
    if (!current || this.store.saving()) return;
    if (await this.store.remove(current.id)) { this.deleted.emit(current); this.closed.emit(); }
  }
}
