import english from '../../../assets/i18n/en.json';
import spanish from '../../../assets/i18n/es.json';
import portuguese from '../../../assets/i18n/pt.json';

/**
 * What the server refuses a till, the till must be able to say. It ships no electronic-invoicing
 * screen and so not that namespace; `refusals` in `targets.json` names the server code whose
 * refusals it gets anyway. These are the ones a cashier acts on.
 */
describe('the refusals the till can word', () => {
  const catalogues: Record<string, Record<string, string>> = { es: spanish, en: english, pt: portuguese };

  it.each([
    // Offline sales handed over with no contingency behind them, or past its term.
    'einvoicing.paper_document_requires_contingency',
    'einvoicing.contingency_term_exceeded',
    'einvoicing.contingency_already_open',
    'einvoicing.contingency_overlaps_previous',
    // A sale the regime would reject, refused before it takes a number (QA-05), and one reason it cites.
    'einvoicing.document_refused_before_numbering',
    'einvoicing.do.range_authorization_has_no_expiry_date',
  ])('%s', (key) => {
    for (const [language, catalogue] of Object.entries(catalogues)) {
      expect([language, typeof catalogue[key]]).toEqual([language, 'string']);
    }
  });
});
