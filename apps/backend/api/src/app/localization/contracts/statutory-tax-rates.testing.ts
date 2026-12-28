/**
 * The ITBIS as `statutoryTaxesOn` reads it, for a manager with no database behind it. A test that
 * needs a change of law in between answers by the date it is asked for.
 */
export const DOMINICAN_TAX_ROWS = [
  { code: 'ITBIS_GENERAL', name: 'ITBIS 18%', general: true, rate: '18.0000', effectiveFrom: '2013-01-01', effectiveTo: null, inForce: true },
  { code: 'ITBIS_REDUCED', name: 'ITBIS Tasa Reducida 16%', general: false, rate: '16.0000', effectiveFrom: '2013-01-01', effectiveTo: null, inForce: true },
  { code: 'ITBIS_EXEMPT', name: 'ITBIS Exento 0%', general: false, rate: '0.0000', effectiveFrom: '2013-01-01', effectiveTo: null, inForce: true },
];
