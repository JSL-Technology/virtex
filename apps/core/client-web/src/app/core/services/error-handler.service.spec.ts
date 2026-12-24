import { LocaleStore } from '@virtex/shared/ui-i18n';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { TranslateService, TranslateStore, provideMissingTranslationHandler } from '@ngx-translate/core';

import { ErrorHandlerService } from './error-handler.service';
import { TranslateModule, VirtexMissingTranslationHandler, VirtexTranslateStore } from '@virtex/shared/ui-i18n';
import es from '../../../assets/i18n/es.core.json';

/**
 * The resolution order only works if "can the catalogue render this key?" can answer no.
 *
 * This product replaces `@ngx-translate`'s missing-key behaviour: instead of echoing the key, the
 * handler returns `[[key]]` in development and a humanised last segment in production. The service
 * asked `instant(key) !== key`, which is true for BOTH of those, so the check answered yes for
 * every key — including ones the catalogue does not define. The consequence was visible at a till:
 * a 500 with `code: INTERNAL_ERROR` resolved to `errors.internal_error`, a key that does not
 * exist, and the cashier was shown the literal text `[[errors.internal_error]]` instead of the
 * sentence written for that failure.
 *
 * These tests pin the behaviour that makes the documented order real: an undefined key must be
 * rejected so resolution falls through to one that exists.
 */
describe('ErrorHandlerService key resolution', () => {
  let service: ErrorHandlerService;
  let translate: TranslateService;

  /** A catalogue shaped like the real one: flat keys that contain dots. */
  const CATALOGUE: Record<string, string> = {
    'errors.unexpected': 'Something went wrong.',
    'errors.network': 'There is no connection to the server.',
    'errors.http_500': 'The server could not complete the request.',
    'errors.http_400': 'That request was not valid.',
    'errors.account_locked': 'This account is locked.',
    'pos.sale_error': 'We could not complete the sale.',
    'inventory.not_enough_stock_in_warehouse': 'Only {{available}} left, {{quantity}} needed, line {{line}}.',
    'inventory.adjustment_date_future': 'The date {{date}} is after today ({{today}}).',
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideMissingTranslationHandler(VirtexMissingTranslationHandler),
        // The same wiring the applications use: one store, reachable under both tokens.
        VirtexTranslateStore,
        { provide: TranslateStore, useExisting: VirtexTranslateStore },
        ErrorHandlerService,
      ],
    });

    service = TestBed.inject(ErrorHandlerService);
    translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', CATALOGUE);
    translate.setFallbackLang('en');
    translate.use('en');
  });

  const failure = (status: number, body: unknown): HttpErrorResponse =>
    new HttpErrorResponse({ status, error: body, url: '/api/v1/test' });

  it('falls through to the status sentence when the code has no catalogue entry', () => {
    // `errors.INTERNAL_ERROR` is not defined; `errors.http_500` is.
    const key = service.keyFor(failure(500, { statusCode: 500, code: 'INTERNAL_ERROR' }));

    expect(key).toBe('errors.http_500');
    expect(translate.instant(key)).toBe('The server could not complete the request.');
  });

  it('prefers the code entry when the catalogue actually defines it', () => {
    // `composeKey` normalises `ACCOUNT_LOCKED` to the catalogue's own casing.
    const key = service.keyFor(failure(401, { statusCode: 401, code: 'ACCOUNT_LOCKED' }));

    expect(key).toBe('errors.account_locked');
  });

  it('uses the server messageKey only when the catalogue can render it', () => {
    const known = service.keyFor(
      failure(400, { statusCode: 400, code: 'NOPE', messageKey: 'pos.sale_error' }),
    );
    expect(known).toBe('pos.sale_error');

    const unknown = service.keyFor(
      failure(400, { statusCode: 400, code: 'NOPE', messageKey: 'pos.not_in_catalogue' }),
    );
    expect(unknown).toBe('errors.http_400');
  });

  it('writes the quantities of a server message as the reader writes numbers, and leaves other numbers alone', () => {
    TestBed.inject(LocaleStore).setPersonalFormat({ numberFormat: 'dot_comma' });
    const described = service.describe(
      failure(400, {
        statusCode: 400,
        code: 'BAD_REQUEST',
        messageKey: 'inventory.not_enough_stock_in_warehouse',
        params: { available: 18.75, quantity: 1000, line: 1200 },
      }),
    );
    expect(described.message).toBe('Only 18,75 left, 1.000 needed, line 1200.');
  });

  it('writes the calendar dates of a server message in the order in force', () => {
    TestBed.inject(LocaleStore).setPersonalFormat({ dateOrder: 'DMY', dateSeparator: '/' });
    const described = service.describe(
      failure(400, { statusCode: 400, code: 'BAD_REQUEST', messageKey: 'inventory.adjustment_date_future', params: { date: '2031-08-10', today: '2026-10-30' } }),
    );
    expect(described.message).toBe('The date 10/08/2031 is after today (30/10/2026).');
  });

  it('never resolves to a key the catalogue cannot render', () => {
    const cases: HttpErrorResponse[] = [
      failure(500, { statusCode: 500, code: 'INTERNAL_ERROR' }),
      failure(503, { statusCode: 503, code: 'UPSTREAM_GONE', messageKey: 'a.b.c' }),
      failure(418, { statusCode: 418 }),  // no errors.http_418 anywhere: must reach errors.unexpected
      failure(0, null),  // offline: resolves to errors.network, which the contract requires
    ];

    for (const error of cases) {
      const key = service.keyFor(error);
      expect(Object.prototype.hasOwnProperty.call(CATALOGUE, key)).toBe(true);
      // And therefore never the marker the missing-key handler would have produced.
      expect(translate.instant(key)).not.toContain('[[');
    }
  });

  it('never renders a sentence the server wrote', () => {
    const key = service.keyFor(
      failure(500, {
        statusCode: 500,
        message: 'QueryFailedError: null value in column "salesTotal"',
      }),
    );

    expect(translate.instant(key)).not.toContain('salesTotal');
    expect(translate.instant(key)).not.toContain('QueryFailedError');
  });

  /** QA A-17: a field the API names in words must not be "translated" into «[[taxRate]]». */
  it('shows a field name the catalogue does not hold as it is, and translates one it does', () => {
    translate.setTranslation('en', {
      ...CATALOGUE,
      'validation.constraints.is_number': '{{property}} must be a number.',
      'validation.fields.amount': 'Amount',
    });
    const described = service.describe(
      failure(400, {
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        messageKey: 'errors.validation_failed',
        fieldErrors: [
          { property: 'amount', key: 'validation.constraints.is_number', params: { property: 'validation.fields.amount' } },
          { property: 'taxRate', key: 'validation.constraints.is_number', params: { property: 'tax rate' } },
        ],
      }),
    );
    expect(described.fieldErrors['amount']).toEqual(['Amount must be a number.']);
    expect(described.fieldErrors['taxRate']).toEqual(['tax rate must be a number.']);
  });

  it('reads a list of keys as one phrase in the reader language', () => {
    translate.setTranslation('en', {
      ...CATALOGUE,
      'invoices.organization_cannot_invoice_yet': 'You cannot invoice yet. Missing: {{missing}}.',
      'invoices.gaps.sales_journal': 'the sales journal',
      'invoices.gaps.default_ledger': 'the default ledger',
    });
    const message = service.describe(
      failure(400, {
        statusCode: 400,
        code: 'BAD_REQUEST',
        messageKey: 'invoices.organization_cannot_invoice_yet',
        params: { missing: ['invoices.gaps.sales_journal', 'invoices.gaps.default_ledger'] },
      }),
    ).message;
    expect(message).toBe('You cannot invoice yet. Missing: the sales journal; the default ledger.');
  });

  /**
   * A dependency the product will not work without, down for a while (PLT-STO-02): the 503 names
   * its code, and the reader is told what happened and that retrying is what to do — from the
   * catalogue the application really loads first, not from a test's own.
   */
  it('words a 503 a person can act on by its code, in the catalogue the application loads first', () => {
    translate.setTranslation('es', es as Record<string, string>);
    translate.use('es');
    for (const [code, key] of [
      ['MALWARE_SCAN_UNAVAILABLE', 'errors.malware_scan_unavailable'],
      ['STORAGE_UNAVAILABLE', 'errors.storage_unavailable'],
    ]) {
      const described = service.describe(failure(503, { statusCode: 503, code, messageKey: key, params: {} }));
      expect(service.keyFor(described)).toBe(key);
      expect(described.message).toBe((es as Record<string, string>)[key]);
      expect(described.message).toContain('Inténtalo de nuevo en unos minutos');
    }
  });

  it('words a message that cites another one, in the same language (QA-13)', () => {
    // A 607 the DGII does not ask for, whose copy for review could not be built: the server names
    // both messages, and the reader gets both sentences — not «[object Object]».
    translate.setTranslation('en', {
      ...CATALOGUE,
      'compliance.return_dispensed_not_buildable': '{{dispensation}} To build it for review, first fix this: {{reason}}',
      'returns.do.dispensed_electronic_issuer': 'The DGII does not ask for the {{code}}.',
      'compliance.report_607_record_incomplete': '{{count}} records are incomplete: {{documents}}.',
    });
    const message = service.describe(
      failure(422, {
        statusCode: 422,
        code: 'UNPROCESSABLE_ENTITY',
        messageKey: 'compliance.return_dispensed_not_buildable',
        params: {
          code: '607',
          dispensation: { messageKey: 'returns.do.dispensed_electronic_issuer', params: { code: '607' } },
          reason: { messageKey: 'compliance.report_607_record_incomplete', params: { count: 1, documents: 'E310000000001 (5)' } },
        },
      }),
    ).message;
    expect(message).toBe(
      'The DGII does not ask for the 607. To build it for review, first fix this: 1 records are incomplete: E310000000001 (5).',
    );
  });

  it('words the reasons a regime refused a document, each one, in the reader’s language (QA-05)', () => {
    translate.setTranslation('en', {
      ...CATALOGUE,
      'einvoicing.document_refused_before_numbering':
        'Document {{type}} was not issued because it breaks the rules of {{authority}}: {{issues}}. No number was spent.',
      'einvoicing.do.document_type_cannot_carry_itbis': 'line {{line}} carries ITBIS, and an e-CF of type {{type}} is exempt by definition',
      'einvoicing.do.document_type_cannot_carry_retention': 'an e-CF of type {{type}} cannot carry withholdings.',
    });
    const message = service.describe(
      failure(422, {
        statusCode: 422,
        code: 'UNPROCESSABLE_ENTITY',
        messageKey: 'einvoicing.document_refused_before_numbering',
        params: {
          type: 'E44',
          authority: 'DGII',
          issues: [
            { messageKey: 'einvoicing.do.document_type_cannot_carry_itbis', params: { line: 1, type: '44' } },
            { messageKey: 'einvoicing.do.document_type_cannot_carry_retention', params: { type: '44' } },
          ],
          fields: ['IndicadorFacturacion', 'TotalITBISRetenido'],
        },
      }),
    ).message;
    // Each item without its own full stop, so the list reads as one sentence.
    expect(message).toBe(
      'Document E44 was not issued because it breaks the rules of DGII: line 1 carries ITBIS, and an e-CF of type 44 is exempt by definition; an e-CF of type 44 cannot carry withholdings. No number was spent.',
    );
  });

  /** QA M-12: a mistyped password was told "your session expired". */
  it('keeps the key of an error that was already described and rethrown', () => {
    translate.setTranslation('en', { ...CATALOGUE, 'errors.auth_invalid_credentials': 'Wrong email or password.', 'errors.http_401': 'Session expired.' });
    const described = service.describe(
      failure(401, { statusCode: 401, code: 'AUTH_INVALID_CREDENTIALS', messageKey: 'errors.auth_invalid_credentials' }),
    );
    expect(service.keyFor(described)).toBe('errors.auth_invalid_credentials');
    expect(service.describe(described)).toBe(described);
  });
});
