import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { RepositoryPage } from './repository.page';
import { AuthService } from '../../../core/services/auth';
import { environment } from '../../../../environments/environment';

/**
 * This screen listed two folders and four files written into the component — the same six rows for
 * every tenant of the product — with an upload button that uploaded nothing and a search box that
 * filtered a list nobody could add to.
 */
describe('RepositoryPage', () => {
  let fixture: ComponentFixture<RepositoryPage>;
  let component: RepositoryPage;
  let httpMock: HttpTestingController;

  const API = environment.apiUrl;

  const node = (over: Record<string, unknown> = {}) => ({
    id: 'n1',
    parentId: null,
    kind: 'FILE',
    name: 'Contrato.pdf',
    mimeType: 'application/pdf',
    fileSize: 2_202_009,
    templateType: 'NONE',
    description: null,
    createdByUserId: null,
    createdAt: '2026-09-01T10:00:00.000Z',
    updatedAt: '2026-09-01T10:00:00.000Z',
    ...over,
  });

  const page = (rows: unknown[]) => ({ rows, page: 1, pageSize: 50, total: rows.length, hasMore: false });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RepositoryPage],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(RepositoryPage);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  it('lists the root of the tenant’s own tree', () => {
    httpMock.expectOne((c) => c.url === `${API}/documents`).flush(page([node()]));
    fixture.detectChanges();

    expect(component.files().map((item) => item.name)).toEqual(['Contrato.pdf']);
    expect(component.atRoot()).toBe(true);
    httpMock.verify();
  });

  it('opens a folder and asks for its contents', () => {
    httpMock
      .expectOne((c) => c.url === `${API}/documents`)
      .flush(page([node({ id: 'f1', kind: 'FOLDER', name: 'Legal', mimeType: null, fileSize: 0 })]));
    fixture.detectChanges();

    component.open(component.files()[0]);

    const listing = httpMock.expectOne(
      (c) => c.url === `${API}/documents` && c.params.get('parentId') === 'f1',
    );
    listing.flush(page([node()]));
    httpMock.expectOne((c) => c.url === `${API}/documents/f1/breadcrumb`).flush([
      { ...node({ id: 'f1', kind: 'FOLDER', name: 'Legal' }) },
    ]);
    fixture.detectChanges();

    expect(component.atRoot()).toBe(false);
    expect(component.breadcrumb().map((c) => c.name)).toEqual(['Legal']);
    httpMock.verify();
  });

  it('searches the whole tree rather than filtering what is on screen', () => {
    httpMock.expectOne((c) => c.url === `${API}/documents`).flush(page([]));
    fixture.detectChanges();

    component.onSearch('arrendamiento');

    const search = httpMock.expectOne(
      (c) => c.url === `${API}/documents` && c.params.get('search') === 'arrendamiento',
    );
    search.flush(page([node({ name: 'Arrendamiento-2019.pdf' })]));
    fixture.detectChanges();

    expect(component.files().map((f) => f.name)).toEqual(['Arrendamiento-2019.pdf']);
    httpMock.verify();
  });

  it('reports a size a human can read, and does not claim a folder has one', () => {
    httpMock.expectOne((c) => c.url === `${API}/documents`).flush(page([]));

    expect(component.sizeOf(node() as never)).toBe('2.1 MB');
    expect(component.sizeOf(node({ kind: 'FOLDER', fileSize: 0 }) as never)).toBe('—');
    httpMock.verify();
  });

  it('reads the templates as a view of the same library, across every folder', () => {
    httpMock.expectOne((c) => c.url === `${API}/documents`).flush(page([]));

    component.showView('templates');

    const templates = httpMock.expectOne(
      (c) => c.url === `${API}/documents` && c.params.get('templatesOnly') === 'true' && !c.params.has('parentId'),
    );
    templates.flush(page([node({ name: 'Membrete.docx', templateType: 'INVOICE' })]));
    fixture.detectChanges();

    expect(component.files().map((f) => f.name)).toEqual(['Membrete.docx']);
    httpMock.verify();
  });

  it('narrows the templates to one kind without the catch-all overriding it', () => {
    httpMock.expectOne((c) => c.url === `${API}/documents`).flush(page([]));
    component.showView('templates');
    httpMock.expectOne((c) => c.params.get('templatesOnly') === 'true').flush(page([]));

    component.filterTemplates('CONTRACT');

    const narrowed = httpMock.expectOne((c) => c.url === `${API}/documents`);
    expect(narrowed.request.params.get('templateType')).toBe('CONTRACT');
    expect(narrowed.request.params.has('templatesOnly')).toBe(false);
    narrowed.flush(page([]));
    httpMock.verify();
  });

  it('marks a file as a template from its own row', () => {
    httpMock.expectOne((c) => c.url === `${API}/documents`).flush(page([node()]));
    fixture.detectChanges();

    component.retag(component.files()[0], 'CONTRACT');

    const update = httpMock.expectOne((c) => c.url === `${API}/documents/n1` && c.method === 'PATCH');
    expect(update.request.body).toEqual({ templateType: 'CONTRACT' });
    update.flush(node({ templateType: 'CONTRACT' }));
    httpMock.expectOne((c) => c.url === `${API}/documents`).flush(page([]));
    httpMock.verify();
  });
});

/**
 * Audit 2026-12-21, H-02. The API guards upload, retag, rename and delete with `documents:manage`;
 * the screen asked only before «Nueva carpeta». A reader (`documents:view` alone) was offered the
 * other four, and each ended in a 403 — or, for the type column, in a select that snapped back.
 */
describe('RepositoryPage — what a seat may change (H-02)', () => {
  const API = environment.apiUrl;
  const permissions = signal<string[]>([]);
  const auth = {
    hasPermissions: (required: string[]) => required.every((p) => permissions().includes(p) || permissions().includes('*')),
    // The company's products and plan allow everything here: what this pins is the role.
    hasModule: () => true,
    hasFeature: () => true,
  };

  const contract = {
    id: 'n1',
    parentId: null,
    kind: 'FILE',
    name: 'QA-Contrato.pdf',
    mimeType: 'application/pdf',
    fileSize: 1024,
    templateType: 'CONTRACT',
    description: null,
    createdByUserId: null,
    createdAt: '2026-12-21T10:00:00.000Z',
    updatedAt: '2026-12-21T10:00:00.000Z',
  };

  /** A control the screen must render for every seat (it may still be hidden): failing loudly beats `!`. */
  function present<T>(value: T | null | undefined, what: string): T {
    if (value === null || value === undefined) throw new Error(`${what} is not on the screen`);
    return value;
  }

  function render(seat: string[], view: 'files' | 'templates' = 'files') {
    permissions.set(seat);
    TestBed.configureTestingModule({
      imports: [RepositoryPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: auth }],
    });
    const fixture = TestBed.createComponent(RepositoryPage);
    const httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const listing = { rows: [contract], page: 1, pageSize: 50, total: 1, hasMore: false };
    httpMock.expectOne((c) => c.url === `${API}/documents`).flush(listing);
    if (view === 'templates') {
      fixture.componentInstance.showView('templates');
      httpMock.expectOne((c) => c.url === `${API}/documents` && c.params.get('templatesOnly') === 'true').flush(listing);
    }
    fixture.detectChanges();
    httpMock.verify();

    const root = fixture.nativeElement as HTMLElement;
    const row = present(
      Array.from(root.querySelectorAll<HTMLElement>('tbody tr')).find((tr) => tr.textContent?.includes(contract.name)),
      `the row of ${contract.name}`,
    );
    const rowButton = (label: string) =>
      Array.from(row.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.getAttribute('aria-label') === label);
    return {
      upload: present(root.querySelector<HTMLElement>('label.upload-label'), 'the upload label'),
      // Only the folder view has folders to create: the templates view does not render it at all.
      newFolder: root.querySelector<HTMLElement>('button.secondary-button[appRequires]'),
      uploadAs: root.querySelector<HTMLElement>('label.inline-field[appRequires]'),
      typeSelect: row.querySelector<HTMLSelectElement>('select'),
      typeText: row.querySelector<HTMLElement>('[data-testid="template-type"]'),
      download: rowButton('documents.repository.download'),
      rename: rowButton('documents.repository.rename'),
      remove: rowButton('common.delete'),
    };
  }

  it('shows a reader the library and its downloads, and none of the doors the API would close', () => {
    const screen = render(['documents:view']);

    expect(screen.newFolder?.hidden).toBe(true);
    expect(screen.upload.hidden).toBe(true);
    expect(screen.rename?.hidden).toBe(true);
    expect(screen.remove?.hidden).toBe(true);
    // The type is still read — as text, not as a control that would only answer 403.
    expect(screen.typeSelect).toBeNull();
    expect(screen.typeText?.textContent?.trim()).toBe('documents.templates.type.CONTRACT');
    expect(screen.download?.hidden ?? false).toBe(false);
  });

  it('does not offer a reader the «upload as» choice of the templates view', () => {
    const screen = render(['documents:view'], 'templates');

    expect(screen.uploadAs?.hidden).toBe(true);
    expect(screen.upload.hidden).toBe(true);
    expect(screen.typeSelect).toBeNull();
  });

  it('gives a seat with documents:manage every action, the type as an editable control', () => {
    const screen = render(['documents:view', 'documents:manage']);

    expect(screen.newFolder?.hidden).toBe(false);
    expect(screen.upload.hidden).toBe(false);
    expect(screen.rename?.hidden).toBe(false);
    expect(screen.remove?.hidden).toBe(false);
    expect(screen.typeSelect).not.toBeNull();
    expect(screen.typeSelect?.value).toBe('CONTRACT');
    expect(screen.typeText).toBeNull();
  });

  it('names an ordinary file as such when the reader reads its type', () => {
    permissions.set(['documents:view']);
    TestBed.configureTestingModule({
      imports: [RepositoryPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: auth }],
    });
    const page = TestBed.createComponent(RepositoryPage).componentInstance as unknown as {
      templateTypeKey(node: unknown): string;
    };

    expect(page.templateTypeKey({ ...contract, templateType: 'NONE' })).toBe('documents.repository.not_a_template');
    expect(page.templateTypeKey(contract)).toBe('documents.templates.type.CONTRACT');
  });
});
