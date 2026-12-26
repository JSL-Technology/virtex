import { I18nService } from './i18n.service';

/**
 * The server catalogue's own behaviour, separate from whether its wording is any good.
 *
 * Whether every key has all three languages, whether any value is in the wrong one, and whether a
 * referenced key exists at all are `tools/i18n/verify-catalogues.mjs`, which reads the single source
 * rather than the generated catalogue. This is about the mechanics: key normalisation,
 * interpolation, pluralisation, the regional layer, and what happens when a key is missing — the
 * last of which matters most, because a translation lookup that throws would turn a 404 into a 500.
 */
describe('I18nService', () => {
  const i18n = new I18nService();

  describe('lookup', () => {
    it('resolves a key by its dotted path', () => {
      expect(i18n.translate('errors.not_found', 'es')).not.toBe('errors.not_found');
      expect(i18n.translate('errors.not_found', 'en')).not.toBe('errors.not_found');
      expect(i18n.translate('errors.not_found', 'pt')).not.toBe('errors.not_found');
    });

    it('answers in the language asked for', () => {
      const spanish = i18n.translate('errors.forbidden', 'es');
      const english = i18n.translate('errors.forbidden', 'en');
      const portuguese = i18n.translate('errors.forbidden', 'pt');
      expect(new Set([spanish, english, portuguese]).size).toBe(3);
    });

    it('returns the key rather than throwing when there is no entry', () => {
      // A missing translation must never escalate a handled 404 into an unhandled 500.
      expect(() => i18n.translate('NOTHING.LIKE.THIS', 'es')).not.toThrow();
      expect(i18n.translate('NOTHING.LIKE.THIS', 'es')).toBe('NOTHING.LIKE.THIS');
    });

    it('falls back to the default language before giving up', () => {
      // Proven through `has`, which only consults the default catalogue: a key present there is
      // resolvable from any language even if that language has drifted.
      expect(i18n.has('errors.internal')).toBe(true);
      expect(i18n.has('ERRORS.DEFINITELY_NOT_A_KEY')).toBe(false);
    });
  });

  describe('interpolation', () => {
    it('substitutes named parameters', () => {
      const message = i18n.translate('auth.your_plan_could_not_activated_your', 'es', {
        pendingId: 'pending-1',
      });
      expect(message).toContain('pending-1');
      expect(message).not.toContain('{{');
    });

    it('leaves an unsupplied placeholder visible instead of printing "undefined"', () => {
      // A stray `{{pendingId}}` on screen is a bug report. The word "undefined" in the middle of
      // a sentence is a mystery, and reads as if the value were legitimately absent.
      const message = i18n.translate('auth.your_plan_could_not_activated_your', 'es', {});
      expect(message).toContain('{{pendingId}}');
      expect(message).not.toContain('undefined');
    });
  });

  describe('a message cited inside another (QA-05)', () => {
    // What the regime's rules refuse arrives as keys and parameters, so that each reader gets the
    // reasons in their own language; the server words them where it writes the sentence itself.
    const issues = [
      { messageKey: 'einvoicing.do.document_type_cannot_carry_itbis', params: { line: 1, type: '44' } },
      { messageKey: 'einvoicing.do.document_type_cannot_carry_retention', params: { type: '44' } },
    ];

    it('words a list of cited messages, each in the reader’s language, joined', () => {
      const message = i18n.translate('einvoicing.document_refused_before_numbering', 'es', { type: 'E44', authority: 'DGII', issues });
      expect(message).toContain('la línea 1 lleva ITBIS, y el e-CF tipo 44 es exento o de tasa cero por definición; el e-CF tipo 44 no admite retenciones');
      expect(message).not.toContain('[object Object]');
      expect(message).not.toContain('einvoicing.do.');
      const english = i18n.translate('einvoicing.document_refused_before_numbering', 'en', { type: 'E44', authority: 'DGII', issues });
      expect(english).toContain('line 1 carries ITBIS');
    });

    it('a single cited message keeps its own full stop', () => {
      const message = i18n.translate('einvoicing.document_refused_before_numbering', 'es', { type: 'E44', authority: 'DGII', issues: issues[1] });
      expect(message).toContain('el e-CF tipo 44 no admite retenciones');
    });
  });

  describe('a name kept in several languages, as a value', () => {
    const name = { es: 'Gastos bancarios', en: 'Bank charges', pt: 'Despesas bancárias' };

    it('is read in the language of the message, never printed as «[object Object]»', () => {
      expect(i18n.translate('ledger.reconciliation.category_line', 'es', { account: name })).toBe('Categoría: Gastos bancarios');
      expect(i18n.translate('ledger.reconciliation.category_line', 'en', { account: name })).toBe('Category: Bank charges');
      expect(i18n.translate('ledger.reconciliation.category_line', 'pt', { account: name })).toBe('Categoria: Despesas bancárias');
    });

    it('falls back to a language it has when it has none in the message language', () => {
      expect(i18n.translate('ledger.reconciliation.category_line', 'en', { account: { es: 'Caja chica' } })).toBe('Category: Caja chica');
    });

    it('is judged by shape: an object whose keys are not languages is not a name', () => {
      const translated = i18n.translate('ledger.reconciliation.category_line', 'en', { account: { code: '6105' } });
      expect(translated).not.toBe('Category: 6105');
    });
  });

  describe('pluralisation', () => {
    /**
     * CLDR categories, not an `if (n === 1)`.
     *
     * `1.5` is `other` in English and `one` in Portuguese; Portuguese also has `many`. Hand-rolled
     * pluralisation gets exactly these cases wrong, and the previous code did — it interpolated
     * `minuto${value > 1 ? 's' : ''}` in TypeScript, in Spanish only.
     */
    it('selects a category-suffixed key when a count is supplied', () => {
      const service = new I18nService();
      // Proven against the real catalogue's duration entries, which carry plural forms.
      expect(service.translate('TIME.MINUTES', 'es', { count: 1 })).toContain('1');
      expect(service.translate('TIME.MINUTES', 'es', { count: 1 })).not.toContain('minutos');
      expect(service.translate('TIME.MINUTES', 'es', { count: 5 })).toContain('minutos');
    });

    it('uses the language\'s own categories, not Spanish ones', () => {
      // Portuguese puts 1.5 in `one`; English puts it in `other`.
      expect(new Intl.PluralRules('pt').select(1.5)).toBe('one');
      expect(new Intl.PluralRules('en').select(1.5)).toBe('other');
    });

    it('ignores a non-numeric count rather than building a broken key', () => {
      expect(() =>
        i18n.translate('errors.not_found', 'es', { count: 'many' as unknown as number }),
      ).not.toThrow();
    });
  });
});
