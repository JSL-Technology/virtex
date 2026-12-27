import { ChangeDetectionStrategy, Component, computed, inject, signal, ElementRef, effect, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';

import {
  type LucideIconData,
  LucideAngularModule,
  Folder,
  File as FileIcon,
  FileText,
  FileSpreadsheet,
  Image as ImageIcon,
  Upload,
  Download,
  Trash2,
  Pencil,
  CornerLeftUp,
} from 'lucide-angular';
import { ListShellComponent } from '../../../shared/components/gestures';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import type { DocumentTemplateTypeValue } from '@virtex/shared/types';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { DocumentNode, DocumentsService } from '../data/documents.service';
import { saveFile } from '../../../core/files/browser-files';
import { AuthService } from '../../../core/services/auth';

/** What a file can be marked as. `NONE` means an ordinary file. */
const TEMPLATE_TYPES: readonly DocumentTemplateTypeValue[] = ['INVOICE', 'QUOTE', 'EMAIL', 'CONTRACT', 'OTHER'];

/** The two ways of reading the repository: by folder, or the files marked as templates. */
export type RepositoryView = 'files' | 'templates';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { refreshable } from '../../../core/http/reads/refreshable';

/**
 * The tenant's document repository.
 *
 * ## What this was
 *
 * Two folders and four files written into the component — `Facturas de Proveedores, 15 archivos`,
 * `Reporte_Ventas_Q2_2025.pdf, 2.1 MB` — the same six rows for every tenant of the product. The
 * upload button uploaded nothing, the "New folder" button created nothing, the folders did not
 * open, and the search box filtered a list nobody could add to. The storage service it needed had
 * been there the whole time, serving avatars and journal-entry attachments.
 *
 * ## Templates are a view of it, not a second page
 *
 * A template here is a file marked with what it is a model of — the letterhead invoices are printed
 * on, the contract adapted per client. It lived on a page of its own («Plantillas») with its own
 * upload and delete, over the same files. It is now a view of this one: «Plantillas» lists every
 * marked file across the tree, and any file can be marked or unmarked from its row. Odoo's
 * Documents and NetSuite's File Cabinet treat it the same way — a facet of the library, not a
 * second library.
 */
@Component({
  selector: 'app-repository-page',
  standalone: true,
  imports: [...VX_SORT, CanOpenDirective, CommonModule, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent],
  templateUrl: './repository.page.html',
  styleUrls: ['./repository.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RepositoryPage {
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.files(), { size: (item) => (item.kind === 'FOLDER' ? null : Number(item.fileSize)) });
  private readonly documents = inject(DocumentsService);
  private readonly notifications = inject(NotificationService);
  private readonly consequences = inject(ConsequencesService);
  private readonly auth = inject(AuthService);

  /**
   * Whether this seat may change the library — upload, retag, rename, delete — which the API
   * guards with `documents:manage`. A reader (`documents:view` alone) was offered every one of
   * those actions and each ended in a 403 (audit 2026-12-21, H-02). Buttons ask the same through
   * `appRequires`; this is for the type column, which a reader still reads, as text.
   */
  protected readonly canManage = computed(() => this.auth.hasPermissions(['documents:manage']));

  protected readonly FolderIcon = Folder;
  protected readonly UploadIcon = Upload;
  protected readonly DownloadIcon = Download;
  protected readonly DeleteIcon = Trash2;
  protected readonly RenameIcon = Pencil;
  protected readonly UpIcon = CornerLeftUp;

  protected readonly templateTypes = TEMPLATE_TYPES;

  /** By folder, or every file marked as a template wherever it is filed. */
  readonly view = signal<RepositoryView>('files');
  /** In the templates view, narrow to one kind; null shows all of them. */
  readonly templateFilter = signal<DocumentTemplateTypeValue | null>(null);
  /** What an upload made from the templates view is marked as. */
  readonly uploadType = signal<DocumentTemplateTypeValue>('INVOICE');
  readonly inTemplates = computed(() => this.view() === 'templates');

  /** Where we are. Null is the root. */
  readonly currentFolderId = signal<string | null>(null);
  /** The folder on screen: the templates view is of the whole library. */
  private readonly folder = computed(() => (this.inTemplates() ? null : this.currentFolderId()));
  private readonly trailRead = refreshable(() => this.documents.breadcrumb(this.folder()!));
  readonly breadcrumb = computed<DocumentNode[]>(() => this.trailRead.value() ?? []);
  protected readonly listRead = refreshable(() => {
    const search = this.search() || undefined;
    if (!this.inTemplates()) return this.documents.list({ parentId: this.currentFolderId(), search });
    const type = this.templateFilter();
    return this.documents.list(type ? { templateType: type, search } : { templatesOnly: true, search });
  });
  readonly items = computed<DocumentNode[]>(() => this.listRead.value()?.rows ?? []);
  readonly busy = signal(false);

  /**
   * The search box.
   *
   * It used to filter an array that could never grow. It now searches the whole tree, because
   * "find the lease I scanned last year" is the question a repository is for, and it is not a
   * question about the folder you happen to be standing in.
   */
  readonly search = signal('');

  /** Which inline editor is open. Inline rather than a dialog: a rename is one field. */
  readonly newFolderOpen = signal(false);
  readonly renaming = signal<string | null>(null);

  readonly files = computed(() => this.items());
  readonly atRoot = computed(() => this.currentFolderId() === null);

  constructor() {
    this.reload();
  }

  // ── Navigation ─────────────────────────────────────────────────────────────

  open(node: DocumentNode): void {
    if (node.kind === 'FOLDER') {
      this.currentFolderId.set(node.id);
      this.search.set('');
      this.reload();
    } else {
      this.download(node);
    }
  }

  goTo(folderId: string | null): void {
    this.currentFolderId.set(folderId);
    this.search.set('');
    this.reload();
  }

  goUp(): void {
    const trail = this.breadcrumb();
    this.goTo(trail.length > 1 ? trail[trail.length - 2].id : null);
  }

  onSearch(term: string): void {
    this.search.set(term);
    this.reload();
  }

  showView(view: RepositoryView): void {
    if (this.view() === view) return;
    this.view.set(view);
    this.search.set('');
    this.newFolderOpen.set(false);
    this.reload();
  }

  filterTemplates(type: DocumentTemplateTypeValue | ''): void {
    this.templateFilter.set(type === '' ? null : type);
    this.reload();
  }

  /** The catalogue key of a file's type, as the reader sees it when the column is not editable. */
  protected templateTypeKey(node: DocumentNode): string {
    return node.templateType === 'NONE' ? 'documents.repository.not_a_template' : `documents.templates.type.${node.templateType}`;
  }

  /** Marks a file as a template of some kind, or (`NONE`) as an ordinary file again. */
  retag(node: DocumentNode, templateType: DocumentTemplateTypeValue): void {
    if (node.kind !== 'FILE' || node.templateType === templateType) return;
    this.busy.set(true);
    this.documents.update(node.id, { templateType }).subscribe({
      next: () => { this.busy.set(false); this.reload(); },
      error: (error) => this.fail(error),
    });
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  /** The name field, focused when the row opens: the user just asked to type a name. */
  private readonly folderInput = viewChild<ElementRef<HTMLInputElement>>('folderInput');
  private readonly focusFolderInput = effect(() => this.folderInput()?.nativeElement.focus());

  /** What the new folder will be called, as typed. The row stays open until the server agrees. */
  readonly folderName = signal('');

  /**
   * The row closed before the server answered, so a refused name — one already used in this
   * folder — disappeared together with the reason (QA M-14). It now closes on success only.
   */
  createFolder(): void {
    const trimmed = this.folderName().trim();
    if (!trimmed) {
      this.notifications.showError('documents.repository.folder_name_required');
      return;
    }
    this.busy.set(true);
    this.documents.createFolder(trimmed, this.currentFolderId()).subscribe({
      next: () => {
        this.busy.set(false);
        this.folderName.set('');
        this.newFolderOpen.set(false);
        this.reload();
      },
      error: (error) => this.fail(error),
    });
  }

  onFileChosen(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    this.busy.set(true);
    // From the templates view the file is marked, and the server files it in the root «Plantillas»
    // folder (`DocumentsService.templatesFolder`); from a folder it is filed there, unmarked.
    const options = this.inTemplates()
      ? { parentId: null, templateType: this.uploadType() }
      : { parentId: this.currentFolderId() };
    this.documents.upload(file, options).subscribe({
      next: () => {
        this.busy.set(false);
        // Clearing the input is what lets the same file be uploaded twice in a row.
        input.value = '';
        this.reload();
      },
      error: (error) => { input.value = ''; this.fail(error); },
    });
  }

  /**
   * Download through the API, not through a bare link.
   *
   * The route is authenticated, and an `<a href>` carries no credentials. So the file is fetched
   * first, then saved under the name it has in the tree.
   */
  download(node: DocumentNode): void {
    this.documents.download(node.id).subscribe({
      next: (blob) => saveFile({ blob, fileName: node.name }),
      error: (error) => this.fail(error),
    });
  }

  rename(node: DocumentNode, name: string): void {
    const trimmed = name.trim();
    if (!trimmed || trimmed === node.name) return;
    this.busy.set(true);
    this.documents.rename(node.id, trimmed).subscribe({
      next: () => { this.busy.set(false); this.reload(); },
      error: (error) => this.fail(error),
    });
  }

  async remove(node: DocumentNode): Promise<void> {
    // A folder takes everything under it, so the question says which it is.
    const consent = await this.consequences.ask('delete_file', { name: node.name }, node.kind === 'FOLDER' ? 'folder' : undefined);
    if (!consent) return;

    this.busy.set(true);
    this.documents.remove(node.id, consent).subscribe({
      next: () => { this.busy.set(false); this.reload(); },
      error: (error) => this.fail(error),
    });
  }

  // ── Presentation ───────────────────────────────────────────────────────────

  iconFor(node: DocumentNode): LucideIconData {
    if (node.kind === 'FOLDER') return Folder;
    const mime = node.mimeType ?? '';
    if (mime.startsWith('image/')) return ImageIcon;
    if (mime.includes('spreadsheet') || mime.includes('excel') || mime === 'text/csv') {
      return FileSpreadsheet;
    }
    if (mime === 'application/pdf' || mime.startsWith('text/') || mime.includes('word')) {
      return FileText;
    }
    return FileIcon;
  }

  /** `2.1 MB`. A folder has no size of its own, and saying "0 B" for one would be a lie. */
  sizeOf(node: DocumentNode): string {
    if (node.kind === 'FOLDER') return '—';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = Number(node.fileSize) || 0;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private reload(): void {
    this.listRead.load();
    if (this.folder()) this.trailRead.load();
    else this.trailRead.clear();
  }

  private fail(error: unknown): void {
    this.busy.set(false);
    this.notifications.showHttpError(error, 'documents.repository.action_failed');
  }
}
