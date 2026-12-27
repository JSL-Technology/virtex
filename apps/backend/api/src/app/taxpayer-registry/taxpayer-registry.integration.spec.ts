import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { atInstant } from '../common/testing/clock';
import { StatedNumber, TaxpayerSubjectSource } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { ISSUER_MAY_SEND } from '../contracts/taxpayer-registry/taxpayer-registry.events';
import { ChangeAuditPort } from '../contracts/audit/access-audit.contract';
import { RequestNotice, collectNotices } from '../i18n/request-notices';
import { expectLocalizedError } from '../i18n/testing/expect-localized-error';
import { MembershipFilter } from '@virtex/shared/membership-filter';
import { validateTaxId } from '../markets';
import { CounterpartReviewService } from './counterpart-review.service';
import { IssuerStandingService } from './issuer-standing.service';
import { OfflineTaxpayersService } from './offline-taxpayers.service';
import { TaxpayerChecksService } from './taxpayer-checks.service';
import { QaTaxpayer, qaCedula, qaCompanyRnc, qaPopulation, qaRegistryFile, qaTextFile, withWrongDigit } from './testing/qa-registry';
import { RegistryDesk } from './testing/registry-desk';

const WHY = 'Revisada contra la publicación';

/** The registry of taxpayers against the real schema (ADR-0034): what enters, what is held, what is answered. */
describeWithDb('Taxpayer registry', () => {
  let dataSource: DataSource;
  let desk: RegistryDesk;
  let organizationId: string;

  const base = qaPopulation(200, 100);
  /** The same population with some of it changed. */
  const changed = (count: number, change: (taxpayer: QaTaxpayer) => QaTaxpayer): QaTaxpayer[] =>
    base.map((taxpayer, index) => (index < count ? change(taxpayer) : taxpayer));

  beforeAll(async () => {
    Logger.overrideLogger(false);
    dataSource = await openTestDataSource();
    desk = new RegistryDesk(dataSource);
    organizationId = await createTestOrganization(dataSource, 'Padrón');
    await desk.clear();
  });
  beforeEach(() => desk.clear());
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await desk?.clear();
    await deleteTestOrganizations(dataSource, organizationId);
    await dataSource?.destroy();
  });

  describe('collecting it from where the authority publishes it', () => {
    const CSV = 'https://dgii.gov.do/app/WebApps/Consultas/RNC/RNC_CONTRIBUYENTES.zip';
    const TXT = 'https://dgii.gov.do/app/WebApps/Consultas/RNC/DGII_RNC.zip';
    const asked: Array<{ url: string; etag: string | null | undefined }> = [];
    /** The site, by address: a file, or the status it answers with. */
    const publish = (answers: Record<string, Buffer | number>, etag = 'v1') => {
      desk.site = async (url, request) => {
        asked.push({ url, etag: request?.etag });
        const answer = answers[url] ?? 404;
        const found = typeof answer !== 'number';
        if (found && request?.etag === etag) return { status: 304, bytes: Buffer.alloc(0), contentType: '', etag, lastModified: null };
        return { status: found ? 200 : answer, bytes: found ? answer : Buffer.from('<html>Acceso denegado</html>'), contentType: '', etag: found ? etag : null, lastModified: null };
      };
    };
    const sources = async () => (await desk.operations.one('DO')).sources;
    /** The next day, as the clock on the wall would bring it. */
    const nextDay = () => dataSource.query(`UPDATE taxpayer_registry_sources SET checked_at = checked_at - interval '21 hours' WHERE country_code = 'DO'`);
    const previousEffects = process.env['EXTERNAL_EFFECTS'];

    beforeEach(() => {
      asked.length = 0;
      process.env['EXTERNAL_EFFECTS'] = 'reference_data';
    });
    afterAll(() => {
      if (previousEffects === undefined) delete process.env['EXTERNAL_EFFECTS'];
      else process.env['EXTERNAL_EFFECTS'] = previousEffects;
    });

    it('takes a new publication by the same road as one a person sends, and one unchanged only once', async () => {
      await desk.putInForce(base, '2026-12-01');
      desk.attention.length = 0;
      publish({ [CSV]: qaRegistryFile(changed(1, (t) => ({ ...t, status: 'ANULADO' })), '2026-12-02') });
      await desk.collector.hourly();
      await desk.work();
      const { inForce } = await desk.operations.one('DO');
      expect(inForce).toMatchObject({ publishedOn: '2026-12-02', uploadedBy: null, uploadedByName: null, statusChanged: 1, sourceCode: 'DGII_RNC' });
      expect((await sources())[0]).toMatchObject({ code: 'DGII_RNC', enabled: true, outcome: 'RECEIVED', failures: 0, receivedVersionId: inForce?.id });
      // Everyday news is no news.
      expect(desk.attention).toEqual([]);

      await desk.collector.hourly(); // an hour later: not due
      await nextDay();
      await desk.collector.hourly();
      expect(asked).toEqual([{ url: CSV, etag: null }, { url: CSV, etag: 'v1' }].map((look, n) => (n === 0 ? { ...look, etag: undefined } : look)));
      expect((await sources())[0]).toMatchObject({ outcome: 'UNCHANGED', httpStatus: 304, receivedVersionId: inForce?.id });
    });

    it('holds the first one it brings, which any one person may then release', async () => {
      publish({ [CSV]: qaRegistryFile(base, '2026-12-02') });
      await desk.collector.collectNow('do');
      await desk.work();
      const [waiting] = (await desk.operations.one('DO')).waiting;
      expect(desk.attention).toMatchObject([{ matter: 'review', versionId: waiting.id }]);
      await desk.loading.release('DO', waiting.id, WHY, desk.sender);
      await desk.work();
      expect(await desk.status(waiting.id)).toBe('ACTIVE');
    });

    it('is refused by the site: says so once, and reads the other file only if it is newer', async () => {
      await desk.putInForce(base, '2026-12-05');
      desk.attention.length = 0;
      publish({ [CSV]: 403, [TXT]: qaTextFile(base, '2026-12-05') });
      await desk.collector.hourly();
      await nextDay();
      await desk.collector.hourly();
      expect(await sources()).toMatchObject([{ outcome: 'REFUSED', httpStatus: 403, failures: 2 }, { outcome: 'UNCHANGED', failures: 0 }]);
      expect(desk.attention).toMatchObject([{ matter: 'not_collected', source: 'RNC_CONTRIBUYENTES.zip' }]);
      expect(desk.jobs).toEqual([]);

      await nextDay();
      publish({ [CSV]: 403, [TXT]: qaTextFile(changed(1, (t) => ({ ...t, status: 'ANULADO' })), '2026-12-06') }, 'v2');
      await desk.collector.hourly();
      await desk.work();
      expect((await desk.operations.one('DO')).inForce).toMatchObject({ publishedOn: '2026-12-06', sourceCode: 'DGII_RNC_TXT', changed: 1, statusChanged: 1 });
    });

    it('says a file that is not the registry, or a site that is down, the third time in a row', async () => {
      publish({ [CSV]: Buffer.from('<html>En mantenimiento</html>'), [TXT]: 503 });
      for (let day = 0; day < 4; day++) {
        await desk.collector.hourly();
        await nextDay();
      }
      expect(await sources()).toMatchObject([
        { outcome: 'FAILED', httpStatus: 200, detail: 'taxpayer_registry.refusal.not_an_archive', failures: 4 },
        { outcome: 'FAILED', httpStatus: 503, detail: null, failures: 4 },
      ]);
      expect(desk.attention.map(({ matter, source }) => [matter, source])).toEqual([['not_collected', 'RNC_CONTRIBUYENTES.zip'], ['not_collected', 'DGII_RNC.zip']]);
    });

    it('asks for nothing that was turned off, nor from a process that may not reach the outside', async () => {
      publish({});
      await desk.collector.configure('DO', 'DGII_RNC', false, desk.sender);
      await desk.collector.collectNow('DO');
      expect(asked.map(({ url }) => url)).toEqual([TXT]);
      await expectLocalizedError(desk.collector.configure('DO', 'OTRO', false, desk.sender), 'taxpayer_registry.no_such_source');

      process.env['EXTERNAL_EFFECTS'] = 'none';
      await nextDay();
      await desk.collector.hourly();
      expect(asked).toHaveLength(1);
      await expectLocalizedError(desk.collector.collectNow('DO'), 'taxpayer_registry.collection_not_allowed');
    });

    it('makes whole the activities the text file cuts, and leaves the one it cannot tell as published', async () => {
      const LONG = 'QA-VENTA AL POR MAYOR DE PRODUCTOS';
      const people = (activity: (n: number) => string): QaTaxpayer[] => [0, 1, 2, 3].map((n) => ({ taxId: qaCompanyRnc(n), name: `QA-${n}`, activity: activity(n) }));
      const whole = [`${LONG} LACTEOS`, `${LONG} CARNICOS`, 'QA-FABRICACION DE MUEBLES DE MADERA', 'QA-CORTA'];
      await desk.putInForce(people((n) => whole[n]), '2026-12-01');
      publish({ [CSV]: 403, [TXT]: qaTextFile([...people((n) => whole[n]), { taxId: qaCompanyRnc(9), name: 'QA-NUEVA', activity: whole[2] }, { taxId: qaCompanyRnc(10), name: 'QA-OTRA', activity: whole[0] }], '2026-12-02') });
      await dataSource.query(`UPDATE taxpayer_registry_settings SET max_added_bp = 10000 WHERE country_code = 'DO'`);
      await desk.collector.hourly();
      await desk.work();
      expect((await desk.operations.one('DO')).inForce).toMatchObject({ sourceCode: 'DGII_RNC_TXT', added: 2, changed: 0 });
      const activityOf = async (n: number) => (await desk.operations.taxpayer('DO', qaCompanyRnc(n), desk.sender)).entry?.activity;
      expect([await activityOf(0), await activityOf(1), await activityOf(9), await activityOf(10)]).toEqual([whole[0], whole[1], whole[2], LONG.slice(0, 30)]);
    });
  });

  describe('taking force', () => {
    it('holds the first version until somebody other than its sender releases it', async () => {
      const id = await desk.send(base, '2026-12-01');
      expect(await desk.status(id)).toBe('RECEIVED');
      await desk.work();
      expect(await desk.operations.version('DO', id)).toMatchObject({
        status: 'QUARANTINED', rowCount: 300, companyCount: 200, warnings: [{ code: 'first_version' }], publishedOn: '2026-12-01', added: 300,
      });
      expect(desk.attention).toMatchObject([{ matter: 'review', versionId: id }]);
      expect((await desk.operations.one('DO')).inForce).toBeNull();

      await expectLocalizedError(desk.loading.release('DO', id, WHY, desk.sender), 'taxpayer_registry.second_person_needed');
      await desk.loading.release('DO', id, WHY, desk.reviewer);
      await desk.work();
      expect(await desk.operations.version('DO', id)).toMatchObject({ status: 'ACTIVE', reviewedBy: desk.reviewer, reviewReason: WHY });
      expect((await desk.operations.one('DO')).inForce?.id).toBe(id);
    });

    it('lets a day’s worth of changes through on its own, keeping what each one was', async () => {
      const first = await desk.putInForce(base, '2026-12-01');
      const subject = base[1];
      const second = await desk.send(changed(2, (t) => (t === subject ? { ...t, status: 'SUSPENDIDO', name: 'QA-EMPRESA RENOMBRADA SRL' } : t)), '2026-12-02');
      await desk.work();
      expect(await desk.operations.version('DO', second)).toMatchObject({
        status: 'ACTIVE', added: 0, removed: 0, changed: 1, statusChanged: 1, nameChanged: 1, comparedWithId: first,
        report: { transitions: [{ from: 'ACTIVE', to: 'SUSPENDED', count: 1 }], examples: { status_changed: [{ taxId: subject.taxId, from: 'ACTIVE', to: 'SUSPENDED' }] } },
      });
      const { entry, history } = await desk.operations.taxpayer('DO', subject.taxId, desk.reviewer);
      expect(entry).toMatchObject({ status: 'SUSPENDED', legalName: 'QA-EMPRESA RENOMBRADA SRL', regimeKey: 'taxpayer_registry.regime.do.normal' });
      expect(history).toMatchObject([{ status: 'ACTIVE', legalName: subject.name, until: '2026-12-02', removed: false }]);
      // An operator reads what was published, never where the file is kept.
      expect(JSON.stringify(history)).not.toContain('objectKey');
    });

    it.each([
      ['removed', () => base.slice(10)],
      ['status_changed', () => changed(20, (t) => ({ ...t, status: 'RECHAZADO' }))],
      ['name_changed', () => changed(20, (t) => ({ ...t, name: `${t.name} QA` }))],
      ['added', () => [...base, ...Array.from({ length: 20 }, (_, n) => ({ taxId: qaCompanyRnc(500 + n), name: `QA-NUEVA ${n}` }))]],
    ])('holds a version with too many %s, and the one in force goes on answering', async (code, population) => {
      const first = await desk.putInForce(base, '2026-12-01');
      const second = await desk.send(population(), '2026-12-02');
      await desk.work();
      expect(await desk.operations.version('DO', second)).toMatchObject({ status: 'QUARANTINED', warnings: [{ code }] });
      expect((await desk.operations.one('DO')).inForce?.id).toBe(first);
      await desk.loading.discard('DO', second, WHY, desk.sender);
      expect(await desk.status(second)).toBe('DISCARDED');
    });

    it('holds a file that changes hundreds of thousands, as one of another list would', async () => {
      await desk.putInForce(base, '2026-12-01');
      const crowd = Array.from({ length: 215_000 }, (_, n) => ({ taxId: qaCedula(n + 1_000), name: `QA-PERSONA ${n}` }));
      const id = await desk.send([...base, ...crowd], '2026-12-02');
      await desk.work();
      expect(await desk.operations.version('DO', id)).toMatchObject({ status: 'QUARANTINED', added: crowd.length, warnings: [{ code: 'added' }] });
    }, 60_000);

    it('does not let whoever loosened the limits past them with a file of their own', async () => {
      await desk.putInForce(base, '2026-12-01');
      await desk.operations.configure('DO', { maxRemovedBp: 10_000 }, desk.sender);
      const own = await desk.send(base.slice(10), '2026-12-02');
      await desk.work();
      expect(await desk.status(own)).toBe('QUARANTINED');
      await desk.loading.discard('DO', own, WHY, desk.sender);
      const others = await desk.send(base.slice(10), '2026-12-02', desk.reviewer);
      await desk.work();
      expect(await desk.status(others)).toBe('ACTIVE');
    });

    it('is reviewed again when another version took force after it was released', async () => {
      await desk.putInForce(base, '2026-12-01');
      const held = await desk.send(base.slice(10), '2026-12-03');
      await desk.work();
      const newer = await desk.send(changed(1, (t) => ({ ...t, status: 'RECHAZADO' })), '2026-12-02');
      await desk.work();
      expect(await desk.status(newer)).toBe('ACTIVE');
      await desk.loading.release('DO', held, WHY, desk.reviewer);
      await desk.work();
      expect(await desk.operations.version('DO', held)).toMatchObject({ status: 'QUARANTINED', comparedWithId: newer, reviewedBy: null });
    });

    it('brings back a version that was in force, exactly as it was', async () => {
      const first = await desk.putInForce(base, '2026-12-01');
      await desk.putInForce(changed(20, (t) => ({ ...t, status: 'RECHAZADO' })), '2026-12-02');
      const restored = await desk.loading.restore('DO', first, 'La publicación vino mal', desk.reviewer);
      await desk.work();
      expect(await desk.operations.version('DO', restored)).toMatchObject({ status: 'ACTIVE', restoresId: first, publishedOn: '2026-12-01', statusChanged: expect.any(Number) });
      await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
      expect((await desk.registry.lookup('DO', base[1].taxId)).taxpayer?.status).toBe('ACTIVE');
      await expectLocalizedError(desk.loading.restore('DO', restored, WHY, desk.reviewer), 'taxpayer_registry.not_in_that_state');
    });
  });

  describe('what is refused', () => {
    it('the same file twice, an older one, and another while one is being read', async () => {
      const first = await desk.putInForce(base, '2026-12-05');
      await expectLocalizedError(desk.send(base, '2026-12-05'), 'taxpayer_registry.file_already_received');
      await expectLocalizedError(desk.send(base.slice(1), '2026-12-04'), 'taxpayer_registry.older_than_in_force');
      const files = desk.storage.objects.size;
      const moving = await desk.send(changed(1, (t) => ({ ...t, name: 'QA-OTRA' })), '2026-12-06');
      await expectLocalizedError(desk.send(changed(2, (t) => ({ ...t, name: 'QA-OTRA' })), '2026-12-07'), 'taxpayer_registry.load_under_way');
      expect(await desk.status(moving)).toBe('RECEIVED');
      expect((await desk.operations.one('DO')).inForce?.id).toBe(first);
      // What was refused left its file to be reclaimed, never forgotten.
      expect(desk.released).toHaveLength(desk.storage.objects.size - files + 1);
    });

    it('a file dated in the future', async () => {
      await atInstant('2026-12-10T15:00:00Z', () => expectLocalizedError(desk.send(base, '2026-12-11'), 'taxpayer_registry.published_in_the_future'));
    });

    it('a number that comes twice, whole and with its line', async () => {
      const id = await desk.send([...base, { ...base[0], name: 'QA-REPETIDA' }], '2026-12-01');
      await desk.work();
      expect(await desk.operations.version('DO', id)).toMatchObject({ status: 'REJECTED', rejection: { reason: 'repeated_number', line: 302 } });
      expect(desk.attention).toMatchObject([{ matter: 'rejected' }]);
      expect(await dataSource.query(`SELECT count(*)::int AS n FROM taxpayer_registry_staging`)).toEqual([{ n: 0 }]);
    });

    it('a stored file that is not the one received', async () => {
      const id = await desk.send(base, '2026-12-01');
      for (const key of desk.storage.objects.keys()) desk.storage.objects.set(key, Buffer.from('otra cosa'));
      await desk.work();
      expect(await desk.operations.version('DO', id)).toMatchObject({ status: 'REJECTED', rejection: { reason: 'altered_file' } });
    });
  });

  it('a worker that dies half way leaves nothing in force, and whoever takes over starts again', async () => {
    const id = await desk.send(base, '2026-12-01');
    desk.jobs.length = 0;
    const read = jest.spyOn(desk.storage, 'getStream').mockRejectedValueOnce(new Error('storage is down'));
    await expect(desk.loading.load(id, false)).rejects.toThrow('storage is down');
    expect(await desk.status(id)).toBe('READING');
    read.mockRestore();

    await dataSource.query(`UPDATE taxpayer_registry_versions SET updated_at = now() - interval '1 hour' WHERE id = $1`, [id]);
    await desk.upkeep.resume();
    expect(desk.published[0]).toMatchObject({ taxpayer_registry_loads_stuck: [{ labels: { country: 'DO' }, value: 1 }] });
    expect(desk.jobs).toEqual([{ name: 'load', data: { versionId: id } }]);
    await desk.work();
    expect(await desk.status(id)).toBe('QUARANTINED');
  });

  describe('names a person corrects', () => {
    it('need a second person, survive the next version and lapse when the authority changes its own', async () => {
      await desk.putInForce(base, '2026-12-01');
      const { taxId, name } = base[0];
      const { id } = await desk.operations.proposeName('DO', taxId, 'QA-NOMBRE BIEN ESCRITO', 'Se ve en su acta constitutiva', desk.sender);
      await expectLocalizedError(desk.operations.proposeName('DO', taxId, 'QA-OTRO', 'Otra propuesta cualquiera', desk.reviewer), 'taxpayer_registry.correction_already_open');
      await expectLocalizedError(desk.operations.decideName('DO', id, 'APPROVED', desk.sender), 'taxpayer_registry.second_person_needed');
      await desk.operations.decideName('DO', id, 'APPROVED', desk.reviewer);
      const entry = async () => (await desk.operations.taxpayer('DO', taxId, desk.reviewer)).entry;
      expect(await entry()).toMatchObject({ legalName: 'QA-NOMBRE BIEN ESCRITO', sourceName: name });

      await desk.putInForce(changed(1, (t) => ({ ...t, status: 'RECHAZADO' })), '2026-12-02');
      expect(await entry()).toMatchObject({ legalName: 'QA-NOMBRE BIEN ESCRITO', sourceName: name, status: 'REJECTED' });

      await desk.putInForce(changed(1, (t) => ({ ...t, name: 'QA-NOMBRE DE LA AUTORIDAD' })), '2026-12-03');
      expect(await entry()).toMatchObject({ legalName: 'QA-NOMBRE DE LA AUTORIDAD', sourceName: null });
      expect((await desk.operations.correctionsOf('DO', undefined)).rows).toMatchObject([{ id, status: 'LAPSED' }]);
    });
  });

  describe('what it answers', () => {
    const exception = withWrongDigit(qaCompanyRnc(900));
    const person = { taxId: qaCedula(700), name: 'QA-PERSONA DE NOMBRE LARGO', status: 'SUSPENDIDO' };
    const company = { taxId: qaCompanyRnc(901), name: 'QA-PEÑA Y ASOCIADOS, S.R.L.', status: 'DADO DE BAJA', regime: 'RST' };
    const population = [...base, person, company, { taxId: exception, name: 'QA-EMITIDA CON OTRO DÍGITO' }];

    it('nothing while it is only observed, and four answers once it is active', async () => {
      await desk.putInForce(population, '2026-12-01');
      const ask = (taxId: string) => desk.registry.lookup('do', taxId);
      expect(await ask(company.taxId)).toMatchObject({ outcome: 'UNAVAILABLE', concern: 'none', taxpayer: null, source: null });
      expect(await ask(exception)).toMatchObject({ outcome: 'INVALID' });
      expect(validateTaxId('DO', exception)).toBe(false);

      await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
      const formatted = `${company.taxId[0]}-${company.taxId.slice(1, 3)}-${company.taxId.slice(3, 8)}-${company.taxId[8]}`;
      expect(await ask(formatted)).toMatchObject({
        outcome: 'REGISTERED', taxId: company.taxId, concern: 'warning', source: { authority: 'DGII', publishedOn: '2026-12-01' },
        taxpayer: { legalName: company.name, status: 'DEREGISTERED', regimeKey: 'taxpayer_registry.regime.do.rst', kind: 'COMPANY' },
      });
      expect(await ask(qaCompanyRnc(950))).toMatchObject({ outcome: 'NOT_LISTED', concern: 'notice', taxpayer: null });
      expect(await ask(withWrongDigit(qaCompanyRnc(950)))).toMatchObject({ outcome: 'INVALID' });
      // Issued with a digit that is not its own: it exists, and so says every form of the product.
      expect(await ask(exception)).toMatchObject({ outcome: 'REGISTERED' });
      expect(validateTaxId('DO', exception)).toBe(true);
      expect((await desk.registry.lookupMany('DO', [company.taxId, exception, '1'])).size).toBe(3);
    });

    it('to a till that will be cut off, who is active and which numbers stand despite their digit, and no number', async () => {
      const offline = new OfflineTaxpayersService(dataSource);
      const twin = new OfflineTaxpayersService(dataSource);
      expect([await offline.version('DO'), await offline.current('DO'), await offline.current('MX')]).toEqual([null, null, null]);
      const first = await desk.putInForce(population, '2026-12-01');
      expect(await offline.current('DO')).toBeNull();

      await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
      const [taken, again, ofAnotherReplica] = await Promise.all([offline.current('do'), offline.current('DO'), twin.current('DO')]);
      expect(again).toBe(taken);
      expect(ofAnotherReplica).toEqual(taken);
      expect(taken).toMatchObject({ versionId: first, authority: 'DGII', publishedOn: '2026-12-01' });
      const filter = (which: 'active' | 'despiteCheckDigit', of = taken) => MembershipFilter.read(Buffer.from(of?.[which] ?? '', 'base64')) as MembershipFilter;
      const isActive = ({ status }: { status?: string }) => (status ?? 'ACTIVO') === 'ACTIVO';
      expect(population.filter(isActive).every(({ taxId }) => filter('active').has(taxId))).toBe(true);
      // One in 256 passes for another: of the hundred or so that are not active, a few at most.
      const others = population.filter((taxpayer) => !isActive(taxpayer));
      expect(others.filter(({ taxId }) => filter('active').has(taxId)).length).toBeLessThan(5);
      expect([filter('despiteCheckDigit').has(exception), filter('despiteCheckDigit').has(withWrongDigit(qaCompanyRnc(950)))]).toEqual([true, false]);

      const next = await desk.putInForce(population.map((taxpayer) => (taxpayer.taxId === company.taxId ? { ...company, status: 'ACTIVO' } : taxpayer)), '2026-12-02');
      const replaced = await offline.current('DO');
      expect(replaced?.versionId).toBe(next);
      expect(filter('active', replaced).has(company.taxId)).toBe(true);
    });

    it('withholds people’s names unless told otherwise, and still says whether a name is theirs', async () => {
      await desk.putInForce(population, '2026-12-01');
      await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
      expect((await desk.registry.lookup('DO', person.taxId)).taxpayer).toMatchObject({ kind: 'INDIVIDUAL', legalName: null, status: 'SUSPENDED' });
      expect(await desk.registry.nameMatches('DO', person.taxId, 'nombre largo, de QA persona')).toBe(true);
      expect(await desk.registry.nameMatches('DO', person.taxId, 'QA-OTRA PERSONA')).toBe(false);
      expect(await desk.registry.nameMatches('DO', qaCedula(999), 'QA')).toBeNull();
      await desk.operations.configure('DO', { showIndividualNames: true }, desk.reviewer);
      expect((await desk.registry.lookup('DO', person.taxId)).taxpayer?.legalName).toBe(person.name);
    });

    it('finds companies by any of their words, with or without accents, and never a person', async () => {
      await desk.putInForce(population, '2026-12-01');
      await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
      expect(await desk.registry.findCompanies('DO', 'asociad PENA')).toEqual([{ taxId: company.taxId, legalName: company.name, status: 'DEREGISTERED' }]);
      expect(await desk.registry.findCompanies('DO', 'nombre largo')).toEqual([]);
      expect(await desk.registry.findCompanies('DO', "'; DROP & | ! (")).toEqual([]);
      expect(await desk.registry.findCompanies('DO', 'pe')).toEqual([]);
    });

    it('says it is unavailable, and not that nobody is listed, when it cannot be read', async () => {
      await desk.putInForce(population, '2026-12-01');
      await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
      jest.spyOn(dataSource, 'query').mockRejectedValueOnce(new Error('connection lost'));
      expect(await desk.registry.lookup('DO', company.taxId)).toMatchObject({ outcome: 'UNAVAILABLE', source: null });
    });
  });

  describe('a company’s own records', () => {
    const customer = randomUUID();
    const source = (taxId: string): TaxpayerSubjectSource => ({
      type: 'CUSTOMER', permission: 'customers:view', listLink: '/contacts/customers', link: (id) => `/contacts/customers/${id}`,
      withTaxIds: async (organization, _country, taxIds) => (organization === organizationId && taxIds.includes(taxId) ? [{ subjectId: customer, name: 'QA-Cliente', taxId }] : []),
      records: async (organization, _country, offset, limit) =>
        organization === organizationId ? base.slice(offset, offset + limit).map((taxpayer) => ({ subjectId: taxpayer.taxId, name: taxpayer.name, taxId: taxpayer.taxId })).concat(offset ? [] : [{ subjectId: 'u', name: 'QA-Sin padrón', taxId: qaCompanyRnc(90_001) }]) : [],
    });

    it('is told once which of them changed state, and only when the registry answers companies', async () => {
      const subject = base[1].taxId;
      desk.subjects.register(source(subject));
      const suspended = changed(2, (t) => (t.taxId === subject ? { ...t, status: 'SUSPENDIDO' } : t));
      await desk.putInForce(base, '2026-12-01');
      await desk.putInForce(suspended, '2026-12-02');
      expect(desk.told).toEqual([]);

      await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
      const back = await desk.putInForce(base, '2026-12-03');
      expect(desk.told).toMatchObject([{ organizationId, permission: 'customers:view', link: `/contacts/customers/${customer}`, changes: [{ name: 'QA-Cliente', from: 'SUSPENDED', to: 'ACTIVE' }] }]);
      expect((await desk.operations.version('DO', back)).toldAt).not.toBeNull();

      await dataSource.query(`UPDATE taxpayer_registry_versions SET told_at = NULL WHERE id = $1`, [back]);
      await desk.loading.tell(back);
      expect(desk.told).toHaveLength(1);
      const checks = new TaxpayerChecksService(dataSource, desk.registry);
      expect(await checks.history(organizationId, 'CUSTOMER', customer)).toMatchObject([{ occasion: 'REGISTRY_CHANGED', status: 'ACTIVE', previousStatus: 'SUSPENDED', versionId: back }]);
    });

    it('keeps what was answered when a record was made, and an evidence that fails does not undo the record', async () => {
      await desk.putInForce(base, '2026-12-01');
      await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
      const checks = new TaxpayerChecksService(dataSource, desk.registry);
      const request = { organizationId, subjectType: 'SUPPLIER' as const, subjectId: randomUUID(), occasion: 'RECORDED' as const, countryCode: 'DO', documentType: 'RNC', taxId: base[7].taxId };
      expect(await checks.record(request)).toMatchObject({ outcome: 'REGISTERED', concern: 'notice' });
      expect(await checks.history(organizationId, 'SUPPLIER', request.subjectId)).toMatchObject([{ outcome: 'REGISTERED', status: 'SUSPENDED', occasion: 'RECORDED' }]);
      expect(await checks.record({ ...request, subjectId: 'no es un identificador' })).toMatchObject({ outcome: 'REGISTERED' });
    });

    it('reviews them all at once, counting each state and showing the ones to look at', async () => {
      await dataSource.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [organizationId]);
      const reviews = new CounterpartReviewService(dataSource, desk.registry);
      expect(await reviews.review(organizationId, source(''))).toEqual({ source: null, reviewed: 0, counts: {}, records: [] });
      await desk.putInForce(base, '2026-12-01');
      await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
      const review = await reviews.review(organizationId, source(''));
      const expected = base.filter(({ status = 'ACTIVO' }) => status !== 'ACTIVO').length;
      expect(review).toMatchObject({ source: { publishedOn: '2026-12-01' }, reviewed: base.length + 1, counts: { NOT_LISTED: 1 } });
      expect(review.records).toHaveLength(expected + 1);
      expect(review.records.find(({ subjectId }) => subjectId === 'u')).toMatchObject({ state: 'NOT_LISTED', link: '/contacts/customers/u' });
      expect(Object.values(review.counts).reduce((sum, count) => sum + count, 0)).toBe(expected + 1);
    });

    describe('what is said of them', () => {
      const stated = (taxId: string | null, documentType: string | null = 'RNC', countryCode = 'DO'): StatedNumber => ({ countryCode, documentType, taxId });
      const [active, suspended, person] = [base[1], base[7], base[200]];
      const unlisted = qaCompanyRnc(90_001);
      let checks: TaxpayerChecksService;

      beforeEach(async () => {
        await desk.putInForce(base, '2026-12-01');
        await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
        checks = new TaxpayerChecksService(dataSource, desk.registry);
      });

      it('nothing of an active taxpayer; of the rest, the state, and of who is bought from, the credit', async () => {
        const codes = async (type: 'CUSTOMER' | 'SUPPLIER') => (await checks.remarksOn(organizationId, type, [active, suspended].map(({ taxId }) => stated(taxId)).concat(stated(unlisted)))).map((remarks) => remarks.map(({ code }) => code));
        expect(await codes('CUSTOMER')).toEqual([[], ['taxpayer_not_active'], ['taxpayer_not_listed']]);
        expect(await codes('SUPPLIER')).toEqual([[], ['taxpayer_not_active', 'tax_credit_at_risk'], ['taxpayer_not_listed']]);
        expect(await checks.remarksOn(organizationId, 'CUSTOMER', [stated(suspended.taxId)])).toEqual([[{ code: 'taxpayer_not_active', messageKey: 'taxpayer_registry.notice.suspended', messageParams: { taxId: suspended.taxId, authority: 'DGII', date: '2026-12-01' } }]]);
      });

      it('nothing of what the registry does not answer for: no number, a passport, another country', async () => {
        const read = jest.spyOn(dataSource, 'query');
        expect(await checks.remarksOn(organizationId, 'CUSTOMER', [stated(null), stated('X1234567', 'PASAPORTE'), stated('DEM010203AB5', 'RFC', 'MX')])).toEqual([[], [], []]);
        expect(read).not.toHaveBeenCalled();
      });

      it('takes a number recorded without its document as one of the company’s own country', async () => {
        await dataSource.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [organizationId]);
        expect(await checks.remarksOn(organizationId, 'CUSTOMER', [{ countryCode: null, documentType: null, taxId: suspended.taxId }])).toMatchObject([[{ code: 'taxpayer_not_active' }]]);
        await dataSource.query(`UPDATE organizations SET country = 'MX' WHERE id = $1`, [organizationId]);
        expect(await checks.remarksOn(organizationId, 'CUSTOMER', [{ countryCode: null, documentType: null, taxId: suspended.taxId }])).toEqual([[]]);
      });

      it('one question for a whole file', async () => {
        const lookups = jest.spyOn(desk.registry, 'lookupMany');
        await checks.remarksOn(organizationId, 'CUSTOMER', base.slice(0, 150).map(({ taxId }) => stated(taxId)));
        expect(lookups).toHaveBeenCalledTimes(1);
      });

      it('nothing while the registry is only being observed', async () => {
        await desk.operations.configure('DO', { mode: 'OBSERVE' }, desk.reviewer);
        expect(await checks.remarksOn(organizationId, 'CUSTOMER', [stated(suspended.taxId), stated(unlisted)])).toEqual([[], []]);
      });

      it('tells who types a record what it is recording, in the answer to that request', async () => {
        const notices: RequestNotice[] = [];
        await collectNotices(notices, () => checks.record({ ...stated(suspended.taxId), organizationId, subjectType: 'SUPPLIER', subjectId: randomUUID(), occasion: 'RECORDED' }));
        expect(notices.map(({ code }) => code)).toEqual(['taxpayer_not_active', 'tax_credit_at_risk']);
      });

      it('of a person’s document, only that it is somebody else’s, and never whose', async () => {
        const told = async (name: string) => {
          const notices: RequestNotice[] = [];
          await collectNotices(notices, () => checks.tellIfAnother(stated(person.taxId, 'CEDULA'), name));
          return notices;
        };
        expect(await told(person.name)).toEqual([]);
        expect(await told('QA-Otra Persona Distinta')).toEqual([{ code: 'document_of_another', messageKey: 'taxpayer_registry.notice.of_another', messageParams: {} }]);
        expect(JSON.stringify(await told('QA-Otra Persona Distinta'))).not.toContain(person.name);
      });

      it('nothing, and nothing breaks, when it cannot be asked', async () => {
        jest.spyOn(desk.registry, 'lookupMany').mockRejectedValueOnce(new Error('connection lost'));
        expect(await checks.record({ ...stated(suspended.taxId), organizationId, subjectType: 'CUSTOMER', subjectId: randomUUID(), occasion: 'RECORDED' })).toBeNull();
      });
    });
  });

  describe('a company’s own number', () => {
    const own = base[1];
    let standing: IssuerStandingService;
    const emit = jest.fn();
    const suspended = changed(2, (t) => (t === own ? { ...t, status: 'SUSPENDIDO' } : t));

    beforeEach(async () => {
      emit.mockClear();
      standing = new IssuerStandingService(dataSource, desk.registry, { recordChangesWithin: async () => undefined } as unknown as ChangeAuditPort, { emit } as unknown as EventEmitter2);
      await dataSource.query(`UPDATE organizations SET country = 'DO', tax_id = $2 WHERE id = $1`, [organizationId, own.taxId]);
    });

    it('stops it when it is suspended, until somebody answers for it or the authority reinstates it', () =>
      atInstant('2026-12-04T15:00:00Z', async () => {
        await desk.putInForce(base, '2026-12-01');
        await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
        expect(await standing.standingOf(organizationId)).toMatchObject({ stopped: false, status: null });
        await expectLocalizedError(standing.override(organizationId, desk.sender, 'No hace falta ahora mismo'), 'taxpayer_registry.issuer_not_stopped');

        await desk.putInForce(suspended, '2026-12-02');
        expect(await standing.standingOf(organizationId)).toMatchObject({ stopped: true, status: 'SUSPENDED', overriddenUntil: null });
        expect(await standing.override(organizationId, desk.sender, 'La DGII ya lo levantó, falta publicarlo')).toMatchObject({ stopped: false, status: 'SUSPENDED', overriddenUntil: expect.any(Date) });
        // What waited goes out at once.
        expect(emit.mock.calls).toEqual([[ISSUER_MAY_SEND, { organizationId, countryCode: 'DO' }]]);

        // They answered for a suspension; not for being struck off.
        await desk.putInForce(changed(2, (t) => (t === own ? { ...t, status: 'DADO DE BAJA' } : t)), '2026-12-03');
        expect(await standing.standingOf(organizationId)).toMatchObject({ stopped: true, status: 'DEREGISTERED' });
        await desk.putInForce(base, '2026-12-04');
        expect(await standing.standingOf(organizationId)).toMatchObject({ stopped: false, status: null });
      }));

    it('does not stop it by a registry too old to trust, nor where the deployment chose not to', async () => {
      await atInstant('2026-12-04T15:00:00Z', async () => {
        await desk.putInForce(suspended, '2026-12-02');
        await desk.operations.configure('DO', { mode: 'ACTIVE' }, desk.reviewer);
        expect(await standing.standingOf(organizationId)).toMatchObject({ stopped: true });
        await desk.operations.configure('DO', { stopSuspendedIssuer: false }, desk.reviewer);
        expect(await standing.standingOf(organizationId)).toMatchObject({ stopped: false, status: 'SUSPENDED' });
        await desk.operations.configure('DO', { stopSuspendedIssuer: true }, desk.reviewer);
      });
      await atInstant('2026-12-20T15:00:00Z', async () => {
        expect(await standing.standingOf(organizationId)).toMatchObject({ stopped: false, status: 'SUSPENDED' });
      });
    });
  });

  describe('looking after itself', () => {
    it('reminds of what waits and of a registry that stopped arriving', async () => {
      await atInstant('2026-12-10T12:19:00Z', async () => {
        const first = await desk.putInForce(base, '2026-12-01');
        const held = await desk.send(base.slice(10), '2026-12-02');
        await desk.work();
        await dataSource.query(`UPDATE taxpayer_registry_versions SET updated_at = '2026-12-08' WHERE id = $1`, [held]);
        desk.attention.length = 0;
        await desk.upkeep.daily();
        expect(desk.attention).toMatchObject([{ matter: 'review_overdue', versionId: held }, { matter: 'stale', versionId: first, ageDays: 9 }]);
        expect(await desk.operations.one('DO')).toMatchObject({ freshness: 'stale', ageDays: 9, waiting: [{ id: held }] });
      });
    });

    it('lets go of people’s past and of old files when their time is up, never of what is in force', async () => {
      const person = 200;
      const first = await desk.putInForce(base, '2026-12-01');
      const second = await desk.putInForce(base.map((t, index) => (index === person + 1 || index === 1 ? { ...t, status: 'RECHAZADO' } : t)), '2026-12-02');
      const past = () => dataSource.query(`SELECT kind FROM taxpayer_registry_history WHERE country_code = 'DO' ORDER BY kind`);
      expect(await past()).toEqual([{ kind: 'COMPANY' }, { kind: 'INDIVIDUAL' }]);
      await desk.upkeep.daily();
      expect(await past()).toHaveLength(2);
      expect(desk.released).toEqual([]);

      await dataSource.query(`UPDATE taxpayer_registry_versions SET activated_at = now() - interval '500 days', superseded_at = CASE WHEN id = $1 THEN now() - interval '500 days' END WHERE id IN ($1, $2)`, [first, second]);
      await desk.upkeep.daily();
      expect(await past()).toEqual([{ kind: 'COMPANY' }]);
      expect(desk.released).toHaveLength(1);
      expect(await desk.operations.version('DO', first)).toMatchObject({ fileKept: false });
      expect(await desk.operations.version('DO', second)).toMatchObject({ fileKept: true, status: 'ACTIVE' });
    });
  });

  describe('what the application may touch', () => {
    /** Run as the role the application connects with. */
    const asTheApplication = async (sql: string, company = ''): Promise<unknown> => {
      const runner = dataSource.createQueryRunner();
      await runner.startTransaction();
      try {
        await runner.query(`SELECT set_config('app.current_organization', $1, true)`, [company]);
        await runner.query(`SET LOCAL ROLE virtex_app`);
        return await runner.query(sql);
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }
    };

    it.each([
      `UPDATE taxpayer_registry_entries SET status = 'ACTIVE'`,
      `INSERT INTO taxpayer_registry_versions (country_code) VALUES ('DO')`,
      `UPDATE taxpayer_registry_versions SET status = 'ACTIVE'`,
      `UPDATE taxpayer_registry_settings SET mode = 'ACTIVE'`,
      `DELETE FROM taxpayer_registry_history`,
      `UPDATE taxpayer_registry_corrections SET status = 'APPROVED'`,
      `SELECT legal_name FROM taxpayer_registry_staging`,
      `UPDATE taxpayer_checks SET status = 'ACTIVE'`,
      `DELETE FROM taxpayer_checks`,
    ])('not: %s', (sql) => expect(asTheApplication(sql)).rejects.toThrow(/permission denied/));

    it('reads the registry, and of the checks only its own company’s', async () => {
      await desk.putInForce(base, '2026-12-01');
      expect(await asTheApplication(`SELECT count(*)::int AS n FROM taxpayer_registry_entries WHERE country_code = 'DO'`)).toEqual([{ n: 300 }]);
      await dataSource.query(
        `INSERT INTO taxpayer_checks (organization_id, subject_type, subject_id, occasion, country_code, tax_id, outcome) VALUES ($1, 'CUSTOMER', $1, 'RECORDED', 'DO', $2, 'NOT_LISTED')`,
        [organizationId, base[0].taxId],
      );
      expect(await asTheApplication(`SELECT 1 FROM taxpayer_checks`)).toEqual([]);
      expect(await asTheApplication(`SELECT 1 FROM taxpayer_checks`, randomUUID())).toEqual([]);
      expect(await asTheApplication(`SELECT outcome FROM taxpayer_checks`, organizationId)).toEqual([{ outcome: 'NOT_LISTED' }]);
    });
  });
});
