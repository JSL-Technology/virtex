import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { FiscalRangesCardComponent } from './fiscal-ranges-card.component';
import {
  DOMINICAN_TEST_PACK,
  provideMutableTestCountryPack,
  testCountryPack,
} from '../../../../core/api/country-pack.service.testing';
import {
  FiscalDocumentTypeView,
  FiscalRange,
} from '../../data/fiscal-settings.service';
import { environment } from '../../../../../environments/environment';

/**
 * The authorised ranges, in any market.
 *
 * The Dominican page and the regime page of every other market used to keep two copies of this,
 * against two APIs with two sets of rules. One card now, against one API; what differs between
 * markets is the catalogue it is handed and the material the market's ranges carry. What the tests
 * pin is what would fail quietly: the server's reading of a range is shown rather than a second
 * one computed here, the secret never comes back, and a range is retired or reactivated — never
 * deleted.
 */
describe('FiscalRangesCardComponent', () => {
  let fixture: ComponentFixture<FiscalRangesCardComponent>;
  let component: FiscalRangesCardComponent;
  let httpMock: HttpTestingController;

  const ranges = `${environment.apiUrl}/einvoicing/regime/ranges`;

  const type = (
    overrides: Partial<FiscalDocumentTypeView>,
  ): FiscalDocumentTypeView => ({
    code: 'E31',
    labelKey: 'fiscal.do.e31',
    name: 'Factura de Crédito Fiscal Electrónica',
    sequenceFormat: null,
    expirationRequired: true,
    isElectronic: true,
    side: 'sales',
    isCreditNote: false,
    requiresBuyerTaxId: true,
    ...overrides,
  });

  const range = (overrides: Partial<FiscalRange> = {}): FiscalRange => ({
    id: 'range-1',
    documentType: 'E31',
    series: '',
    startsAt: 1,
    endsAt: 100,
    currentSequence: 0,
    remaining: 100,
    isActive: true,
    validUntil: '2027-12-31',
    authorizationCode: 'AUT-2026',
    hasSecret: false,
    secretKind: null,
    runningLow: false,
    expired: false,
    ...overrides,
  });

  const types = [
    type({ code: 'B01', labelKey: 'fiscal.do.b01', isElectronic: false }),
    type({ code: 'E31' }),
    type({ code: '33', labelKey: 'fiscal.cl.33', expirationRequired: false }),
  ];

  const create = (
    rows: FiscalRange[] = [],
    inputs: Record<string, unknown> = {},
  ) => {
    fixture = TestBed.createComponent(FiscalRangesCardComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('documentTypes', types);
    for (const [name, value] of Object.entries(inputs))
      fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    httpMock
      .expectOne((r) => r.url === ranges && r.method === 'GET')
      .flush(rows);
    fixture.detectChanges();
  };

  // The company's market, whose package says what its authority issues with a range: the card
  // reads it there, whichever page shows it (F-48).
  const packs = provideMutableTestCountryPack();
  const inChile = () =>
    packs.set(
      testCountryPack({
        countryCode: 'CL',
        einvoicing: {
          regime: 'SII DTE',
          required: true,
          channel: 'CERTIFICATE',
          settingsFields: [
            'originCity',
            'issuerResolutionNumber',
            'issuerResolutionDate',
          ],
          rangeSecret: 'AUTHORISED_FOLIOS',
        },
      }),
    );

  beforeEach(async () => {
    packs.set(DOMINICAN_TEST_PACK);
    await TestBed.configureTestingModule({
      imports: [FiscalRangesCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        packs.provider,
      ],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  // Every market's label starts with the code already, and the card wrote it once more: «E31 · E31 · Factura…».
  it('writes the code of a document type once, in the list and in the form', () => {
    create([range(), range({ id: 'range-2', documentType: 'X9' })], {
      documentTypes: [
        ...types,
        type({ code: 'X9', labelKey: null, name: 'Nota oficial' }),
      ],
    });
    component.toggleForm();
    fixture.detectChanges();
    const said = (selector: string) =>
      [...fixture.nativeElement.querySelectorAll(selector)].map((e: Element) =>
        e.textContent?.trim(),
      );

    expect(said('tbody tr td:first-child')).toEqual([
      'fiscal.do.e31',
      'X9 · Nota oficial',
    ]);
    expect(said('option:not([disabled])')).toEqual(
      expect.arrayContaining(['fiscal.do.e31', 'X9 · Nota oficial']),
    );
  });

  it("sends the authority file as it was read, and no kind: which it is, is the market's fact (F-47)", () => {
    inChile();
    create([]);

    const file =
      '<?xml version="1.0"?>\n<AUTORIZACION>\n<CAF version="1.0"/>\n</AUTORIZACION>\n';
    component.form.patchValue({
      documentType: '33',
      startsAt: 1,
      endsAt: 100,
      secret: file,
    });
    component.register();

    const created = httpMock.expectOne(
      (r) => r.url === ranges && r.method === 'POST',
    );
    // Not trimmed, not re-typed: the timbre carries the CAF exactly as the SII delivered it.
    expect(created.request.body).toEqual({
      documentType: '33',
      startsAt: 1,
      endsAt: 100,
      secret: file,
    });
    created.flush(range({ documentType: '33' }));
    httpMock
      .expectOne((r) => r.url === ranges && r.method === 'GET')
      .flush([range({ documentType: '33' })]);
  });

  it('asks for what the authority issued with the range before the server refuses the range without it', () => {
    inChile();
    create([]);

    component.form.patchValue({
      documentType: '33',
      startsAt: 1,
      endsAt: 100,
      secret: '',
    });
    component.register();

    httpMock.expectNone((r) => r.method === 'POST');
    expect(component.form.controls.secret.hasError('required')).toBe(true);
  });

  it("asks for the authority's file as soon as the market says it issues one, whenever its package arrives", () => {
    // The fiscal page shows the card before the company's package has loaded, and never passed
    // the kind at all: a Chilean range was asked for without its CAF, and the server refused it.
    packs.set(null);
    create([]);
    component.form.patchValue({
      documentType: '33',
      startsAt: 1,
      endsAt: 100,
      secret: '',
    });
    expect(component.secretKind()).toBeNull();
    expect(component.form.controls.secret.hasError('required')).toBe(false);

    inChile();
    fixture.detectChanges();
    expect(component.secretKind()).toBe('AUTHORISED_FOLIOS');
    expect(component.form.controls.secret.hasError('required')).toBe(true);
  });

  it('asks for no file where the authority issues nothing with a range', () => {
    create([]);
    expect(component.secretKind()).toBeNull();
    component.form.patchValue({
      documentType: 'B01',
      startsAt: 1,
      endsAt: 100,
      validUntil: '2027-12-31',
      secret: '',
    });
    expect(component.form.controls.secret.valid).toBe(true);
  });

  it('reads the SII file in ISO-8859-1, keeping its Ñ, where the browser would have read UTF-8', async () => {
    inChile();
    create([]);
    // «COMPAÑÍA»: Ñ is 0xD1 and Í 0xCD in ISO-8859-1, neither a valid UTF-8 sequence there.
    const bytes = Uint8Array.from(
      [...'<?xml version="1.0"?><AUTORIZACION><RS>COMPA']
        .map((c) => c.charCodeAt(0))
        .concat(
          [0xd1, 0xcd],
          [...'A</RS></AUTORIZACION>'].map((c) => c.charCodeAt(0)),
        ),
    );
    const input = document.createElement('input');
    Object.defineProperty(input, 'files', {
      value: [{ arrayBuffer: async () => bytes.buffer }],
    });

    await component.loadSecretFile({ target: input } as unknown as Event);

    expect(component.form.controls.secret.value).toBe(
      '<?xml version="1.0"?><AUTORIZACION><RS>COMPAÑÍA</RS></AUTORIZACION>',
    );
  });

  it('asks for no secret where the market issues no material with its ranges', () => {
    const changed = jest.fn();
    create();
    component.changed.subscribe(changed);

    component.form.patchValue({
      documentType: 'E31',
      startsAt: 1,
      endsAt: 100,
      validUntil: '2027-12-31',
    });
    component.register();

    const created = httpMock.expectOne(
      (r) => r.url === ranges && r.method === 'POST',
    );
    expect(created.request.body).toEqual({
      documentType: 'E31',
      startsAt: 1,
      endsAt: 100,
      validUntil: '2027-12-31',
    });
    created.flush(range());
    httpMock
      .expectOne((r) => r.url === ranges && r.method === 'GET')
      .flush([range()]);
    // A new range can make a type issuable: whoever shows what the company can issue reads it again.
    expect(changed).toHaveBeenCalled();
  });

  it('refuses a range whose upper bound is below its lower one', () => {
    create();
    component.form.patchValue({ documentType: '33', startsAt: 100, endsAt: 1 });
    component.register();
    httpMock.expectNone((r) => r.method === 'POST');
  });

  it('asks for the expiry of a type whose ranges expire, before the server refuses', () => {
    create();

    component.form.patchValue({
      documentType: 'E31',
      startsAt: 1,
      endsAt: 100,
      validUntil: '',
    });
    expect(component.expiryRequired()).toBe(true);
    component.register();
    httpMock.expectNone((r) => r.method === 'POST');

    component.form.patchValue({ documentType: '33' });
    expect(component.expiryRequired()).toBe(false);
    expect(component.form.valid).toBe(true);
  });

  it('offers only the kind of document the company issues, where the market has both', () => {
    create([], { emissionModeApplies: true, emissionMode: 'TRADITIONAL' });
    expect(component.rangeDocumentTypes().map((t) => t.code)).toEqual(['B01']);

    fixture.componentRef.setInput('emissionMode', 'ELECTRONIC');
    expect(component.rangeDocumentTypes().map((t) => t.code)).toEqual([
      'E31',
      '33',
    ]);

    // A market with one kind is not narrowed by a mode it does not have.
    fixture.componentRef.setInput('emissionModeApplies', false);
    expect(component.rangeDocumentTypes()).toHaveLength(3);
  });

  it('shows only whether the range carries authority material, never the material', () => {
    create([range({ hasSecret: true, secretKind: 'AUTHORISED_FOLIOS' })]);
    const text = fixture.nativeElement.textContent as string;
    // A CAF read back through an API lets whoever reads it stamp documents in the taxpayer's name.
    expect(text).toContain('settings.pages.einvoicing.has_secret');
    expect(text).not.toContain('AUTORIZACION');
  });

  it('says what the server says about a range: running low, expired, exhausted, retired', () => {
    create([
      range({ id: 'low', remaining: 12, runningLow: true }),
      range({ id: 'lapsed', remaining: 900, expired: true }),
      range({
        id: 'spent',
        remaining: 0,
        currentSequence: 100,
        runningLow: true,
      }),
      range({ id: 'retired', isActive: false }),
      range({ id: 'fine' }),
    ]);

    const status = (id: string) => {
      const row = component.ranges().find((candidate) => candidate.id === id);
      if (!row) throw new Error(`no range ${id}`);
      return component.statusKey(row).key;
    };
    expect(status('low')).toBe('settings.fiscal.range_status_running_low');
    // Numbers left is not the same as usable: the authority refuses a number from a lapsed range.
    expect(status('lapsed')).toBe('settings.fiscal.range_status_expired');
    expect(status('spent')).toBe('settings.fiscal.range_status_exhausted');
    expect(status('retired')).toBe('settings.fiscal.range_status_retired');
    expect(status('fine')).toBe('settings.fiscal.range_status_active');
  });

  it('retires a range and puts a superseded one back in force, keeping both on file', () => {
    create([
      range({ id: 'current' }),
      range({ id: 'previous', isActive: false }),
    ]);

    component.setActive(component.ranges()[0], false);
    const retired = httpMock.expectOne(
      (r) => r.url === `${ranges}/current` && r.method === 'PATCH',
    );
    expect(retired.request.body).toEqual({ isActive: false });
    retired.flush(range({ id: 'current', isActive: false }));
    httpMock.expectOne((r) => r.url === ranges && r.method === 'GET').flush([]);

    component.setActive(range({ id: 'previous', isActive: false }), true);
    const reactivated = httpMock.expectOne(
      (r) => r.url === `${ranges}/previous` && r.method === 'PATCH',
    );
    expect(reactivated.request.body).toEqual({ isActive: true });
    reactivated.flush(range({ id: 'previous' }));
    httpMock.expectOne((r) => r.url === ranges && r.method === 'GET').flush([]);
    httpMock.expectNone((r) => r.method === 'DELETE');
  });

  it('offers no reactivation for a range that has nothing left or has lapsed', () => {
    create([
      range({ id: 'spent', isActive: false, remaining: 0 }),
      range({ id: 'lapsed', isActive: false, expired: true }),
    ]);
    expect(fixture.nativeElement.textContent).not.toContain(
      'settings.fiscal.reactivate_range',
    );
  });

  it('is read, not changed, without the permission to edit the fiscal set-up', () => {
    create([range()], { readonly: true });
    const text = fixture.nativeElement.textContent as string;
    expect(text).not.toContain('settings.pages.einvoicing.add_range');
    expect(text).not.toContain('settings.pages.einvoicing.retire');
  });
});
