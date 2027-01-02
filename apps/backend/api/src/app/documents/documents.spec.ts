import { Readable } from 'stream';
import { StorageService, StoredFileStream } from '../storage/storage.service';
import { inspectedFile } from '../common/uploads/testing/inspected-file';
import { sampleDocx } from '../common/uploads/testing/sample-files';
import { DocumentNode, DocumentNodeKind } from './entities/document-node.entity';
import { DocumentsService } from './documents.service';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { StorageReclaimer } from '../storage/storage-reclaimer.service';

/**
 * The document repository.
 *
 * The screen behind it listed six files invented in the browser and its upload button uploaded
 * nothing. These tests are about the three things a repository has to get right: the tree is a
 * tree, a tenant sees only its own, and deleting a folder deletes the *objects* under it — an
 * orphaned object is a confidential file nobody can see and nobody can delete.
 */
/** Storage as a map, so the tests are about the tree and not about a filesystem. */
class FakeStorage extends StorageService {
  readonly objects = new Map<string, { bytes: Buffer; mimeType: string }>();

  protected async put(storageKey: string, bytes: Buffer, mimeType: string): Promise<void> {
    this.objects.set(storageKey, { bytes, mimeType });
  }

  async getStream(storageKey: string): Promise<StoredFileStream> {
    const object = this.objects.get(storageKey);
    if (!object) throw new Error(`missing object ${storageKey}`);
    return { stream: Readable.from(object.bytes), fileSize: object.bytes.length, mimeType: object.mimeType };
  }

  async delete(storageKey: string): Promise<void> {
    this.objects.delete(storageKey);
  }
}

describeWithDb('document repository', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let documents: DocumentsService;
  let storage: FakeStorage;

  let organizationId: string;
  let otherOrganizationId: string;

  const ACTOR = '77777777-7777-4777-8777-777777777777';

  /** A file as the documents route hands it over: inspected, a PDF or a Word document by its bytes. */
  const file = (name: string, text = 'hello') =>
    inspectedFile('document', name, name.endsWith('.docx') ? sampleDocx() : Buffer.from(`%PDF-1.7\n${text}\n%%EOF\n`));

  beforeAll(async () => {
    db = await openAppRoleHarness();

    storage = new FakeStorage();
    documents = new DocumentsService(
      db.uow.getRepository(DocumentNode),
      storage,
      new StorageReclaimer(storage, db.uow),
      db.uow,
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  // Two companies per test, from the suites' one factory, and deleted after it: written here by
  // hand, without a market, they stopped every test once the country became required (L-9), and
  // before that none was ever deleted (84 «DOC» and 84 «OTHER» in virtex_test, F-31).
  beforeEach(async () => {
    organizationId = await createTestOrganization(db.admin, 'DOC');
    otherOrganizationId = await createTestOrganization(db.admin, 'OTHER');
    storage.objects.clear();
  });

  afterEach(() => deleteTestOrganizations(db?.admin, organizationId, otherOrganizationId));

  it('stores a file and records it where it was filed', () =>
    db.asTenant(organizationId, async () => {
      const folder = await documents.createFolder({ name: 'Contratos' }, organizationId, ACTOR);
      const lease = await file('Arrendamiento.pdf');
      const node = await documents.upload(lease, { parentId: folder.id }, organizationId, ACTOR);

      expect(node.kind).toBe(DocumentNodeKind.FILE);
      expect(node.parentId).toBe(folder.id);
      expect(node.fileSize).toBe(lease.size);
      expect(node.mimeType).toBe('application/pdf');
      expect(storage.objects.size).toBe(1);
      expect([...storage.objects.keys()][0]).toMatch(new RegExp(`^documents/${organizationId}/\\d+-[0-9a-f]{32}\\.pdf$`));

      const listing = await documents.list(organizationId, { parentId: folder.id });
      expect(listing.rows.map((row) => row.name)).toEqual(['Arrendamiento.pdf']);
    }));

  it('refuses two things with the same name in one folder', () =>
    db.asTenant(organizationId, async () => {
      await documents.upload(await file('Acta.pdf'), {}, organizationId, ACTOR);

      // A path has to mean one thing.
      await expect(
        documents.upload(await file('Acta.pdf'), {}, organizationId, ACTOR),
      ).rejects.toThrow();
      // And the object of the refused upload is not left behind.
      expect(storage.objects.size).toBe(1);
    }));

  it('lets the same name exist in two different folders', () =>
    db.asTenant(organizationId, async () => {
      const first = await documents.createFolder({ name: '2025' }, organizationId, ACTOR);
      const second = await documents.createFolder({ name: '2026' }, organizationId, ACTOR);

      await documents.upload(await file('Balance.pdf'), { parentId: first.id }, organizationId, ACTOR);
      await expect(
        documents.upload(await file('Balance.pdf'), { parentId: second.id }, organizationId, ACTOR),
      ).resolves.toBeTruthy();
    }));

  it('never files into another tenant’s folder', () =>
    db.asTenant(organizationId, async () => {
      // The other company's folder is created in its own unit of work, as its own request would.
      const theirs = await db.asTenant(otherOrganizationId, () => documents.createFolder({ name: 'Ajeno' }, otherOrganizationId, ACTOR));

      // Not "forbidden": a folder that is not ours does not exist as far as we are concerned.
      await expect(
        documents.upload(await file('Fuga.pdf'), { parentId: theirs.id }, organizationId, ACTOR),
      ).rejects.toThrow();
    }));

  it('lists only the caller’s own tree', () =>
    db.asTenant(organizationId, async () => {
      await documents.upload(await file('Nuestro.pdf'), {}, organizationId, ACTOR);
      const theirs = await file('Ajeno.pdf');
      await db.asTenant(otherOrganizationId, () => documents.upload(theirs, {}, otherOrganizationId, ACTOR));

      const listing = await documents.list(organizationId, {});
      expect(listing.rows.map((row) => row.name)).toEqual(['Nuestro.pdf']);
    }));

  it('searches the whole tree, not only the folder in front of you', () =>
    db.asTenant(organizationId, async () => {
      const folder = await documents.createFolder({ name: 'Legal' }, organizationId, ACTOR);
      const deeper = await documents.createFolder(
        { name: 'Arrendamientos', parentId: folder.id },
        organizationId,
        ACTOR,
      );
      await documents.upload(await file('Contrato-2019.pdf'), { parentId: deeper.id }, organizationId, ACTOR);

      // "Find the lease I scanned years ago" is not a question about the folder you are standing in.
      const found = await documents.list(organizationId, { search: 'contrato' });
      expect(found.rows.map((row) => row.name)).toEqual(['Contrato-2019.pdf']);
    }));

  it('gives the chain of folders down to a node, so a breadcrumb can be clicked', () =>
    db.asTenant(organizationId, async () => {
      const legal = await documents.createFolder({ name: 'Legal' }, organizationId, ACTOR);
      const leases = await documents.createFolder({ name: 'Arrendamientos', parentId: legal.id }, organizationId, ACTOR);
      const node = await documents.upload(await file('Contrato.pdf'), { parentId: leases.id }, organizationId, ACTOR);

      const trail = await documents.breadcrumb(node.id, organizationId);
      expect(trail.map((row) => row.name)).toEqual(['Legal', 'Arrendamientos', 'Contrato.pdf']);
    }));

  it('refuses to move a folder inside its own subtree', () =>
    db.asTenant(organizationId, async () => {
      const parent = await documents.createFolder({ name: 'Padre' }, organizationId, ACTOR);
      const child = await documents.createFolder({ name: 'Hijo', parentId: parent.id }, organizationId, ACTOR);

      // It and everything under it would become unreachable while still occupying storage.
      await expect(documents.move(parent.id, { parentId: child.id }, organizationId)).rejects.toThrow();
      await expect(documents.move(parent.id, { parentId: parent.id }, organizationId)).rejects.toThrow();
    }));

  it('deletes the objects under a folder, not only its rows', () =>
    db.asTenant(organizationId, async () => {
      const folder = await documents.createFolder({ name: 'Temporal' }, organizationId, ACTOR);
      const inner = await documents.createFolder({ name: 'Dentro', parentId: folder.id }, organizationId, ACTOR);
      await documents.upload(await file('Uno.pdf'), { parentId: folder.id }, organizationId, ACTOR);
      await documents.upload(await file('Dos.pdf'), { parentId: inner.id }, organizationId, ACTOR);
      expect(storage.objects.size).toBe(2);

      await documents.remove(folder.id, organizationId);

      // An orphaned object is a confidential file nobody can see and nobody can delete.
      expect(storage.objects.size).toBe(0);
      const listing = await documents.list(organizationId, {});
      expect(listing.rows).toEqual([]);
    }));

  it('marks a file as a template, and lists the templates apart', () =>
    db.asTenant(organizationId, async () => {
      await documents.upload(await file('Contrato.pdf'), {}, organizationId, ACTOR);
      const letterhead = await documents.upload(await file('Membrete.docx'), {}, organizationId, ACTOR);
      await documents.update(letterhead.id, { templateType: 'INVOICE' as never }, organizationId);

      const templates = await documents.list(organizationId, { templatesOnly: true });
      expect(templates.rows.map((row) => row.name)).toEqual(['Membrete.docx']);
    }));

  /**
   * QA M-14: uploading a template named like a repository file at the root was refused — the two
   * libraries shared one namespace. Template uploads are filed in their own folder.
   */
  it('files an uploaded template apart, so it does not collide with a repository file', () =>
    db.asTenant(organizationId, async () => {
      await documents.upload(await file('Factura.docx'), {}, organizationId, ACTOR);
      const template = await documents.upload(await file('Factura.docx'), { templateType: 'INVOICE' as never }, organizationId, ACTOR);

      expect(template.parentId).not.toBeNull();
      const second = await documents.upload(await file('Cotización.docx'), { templateType: 'QUOTE' as never }, organizationId, ACTOR);
      expect(second.parentId).toBe(template.parentId);

      const templates = await documents.list(organizationId, { templatesOnly: true });
      expect(templates.rows.map((row) => row.name).sort()).toEqual(['Cotización.docx', 'Factura.docx']);
    }));

  it('refuses to call a folder a template', () =>
    db.asTenant(organizationId, async () => {
      const folder = await documents.createFolder({ name: 'Modelos' }, organizationId, ACTOR);
      await expect(
        documents.update(folder.id, { templateType: 'INVOICE' as never }, organizationId),
      ).rejects.toThrow();
    }));

  it('serves the bytes back', () =>
    db.asTenant(organizationId, async () => {
      const note = await file('Nota.pdf', 'contenido');
      const node = await documents.upload(note, {}, organizationId, ACTOR);
      const { file: stored } = await documents.stream(node.id, organizationId);
      expect(stored.fileSize).toBe(note.size);
    }));

  it('refuses to download a folder', () =>
    db.asTenant(organizationId, async () => {
      const folder = await documents.createFolder({ name: 'Carpeta' }, organizationId, ACTOR);
      await expect(documents.stream(folder.id, organizationId)).rejects.toThrow();
    }));
});
