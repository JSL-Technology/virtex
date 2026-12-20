import {
  containsCardData,
  containsCardNumber,
  containsTrackData,
  lastFourDigits,
  luhnValid,
  maskedCard,
  withoutCardData,
} from './card-data.contract';
import {
  CardAuthorization,
  cardAuthorizationProblem,
  cardSchemeOf,
  fromMinorUnits,
  isPaymentTerminalBrand,
  toMinorUnits,
} from './payment-terminal.contract';

// Card numbers the schemes publish for testing: never a real card.
const VISA_TEST = '4111111111111111';
const MC_TEST = '5555555555554444';
const AMEX_TEST = '378282246310005';

describe('card data (PCI)', () => {
  it('checks the Luhn digit', () => {
    expect(luhnValid(VISA_TEST)).toBe(true);
    expect(luhnValid(AMEX_TEST)).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(luhnValid('41a1')).toBe(false);
  });

  it('finds a full card number, together or grouped, and nothing shorter or longer', () => {
    expect(containsCardNumber(`ref ${VISA_TEST}`)).toBe(true);
    expect(containsCardNumber('5555 5555 5555 4444')).toBe(true);
    expect(containsCardNumber('3782-822463-10005')).toBe(true);
    // An approval code, the last four, a transfer reference that fails Luhn.
    expect(containsCardNumber('AUT 123456 •••• 1111')).toBe(false);
    expect(containsCardNumber('4111111111111112')).toBe(false);
    // A run longer than any card number is some other reference.
    expect(containsCardNumber('41111111111111110000000')).toBe(false);
    // 7–9 lead no payment card (an EAN-13 of a Dominican product passes Luhn by chance only).
    expect(containsCardNumber('7461234567898')).toBe(false);
    expect(containsCardNumber(null)).toBe(false);
  });

  it('finds magnetic-stripe tracks', () => {
    expect(containsTrackData(`%B${VISA_TEST}^QA/CARD^2512101`)).toBe(true);
    expect(containsTrackData(`;${MC_TEST}=25121010000000000?`)).toBe(true);
    expect(containsTrackData('B0200000024')).toBe(false);
    expect(containsCardData(`;${MC_TEST}=2512`)).toBe(true);
  });

  it('keeps only the last four digits of what a terminal reports', () => {
    expect(lastFourDigits(VISA_TEST)).toBe('1111');
    expect(lastFourDigits('411111******1111')).toBe('1111');
    expect(lastFourDigits('XXXXXXXXXXXX4444 ')).toBe('4444');
    expect(lastFourDigits('0005')).toBe('0005');
    expect(lastFourDigits('***')).toBeNull();
    expect(maskedCard('1111')).toBe('•••• 1111');
  });

  it('cleans a terminal message of card data and control characters', () => {
    expect(withoutCardData(`APROBADA\u0002 ${VISA_TEST}`)).toBe('APROBADA •••• 1111');
    expect(withoutCardData(`LEIDA %B${VISA_TEST}^QA/CARD^2512?`)).toBe('LEIDA [track]');
    expect(withoutCardData('REF 123456789')).toBe('REF 123456789');
    expect(withoutCardData('x'.repeat(200)).length).toBe(120);
  });
});

describe('card authorizations', () => {
  const approval: CardAuthorization = {
    brand: 'PAX',
    terminalTransactionId: '000123',
    authorizationCode: 'A1B2C3',
    last4: '1111',
    scheme: 'VISA',
    entryMode: 'CHIP',
    acquirerReference: '412345678901',
    batchNumber: '7',
    terminalSerial: 'QA-PAX-01',
  };

  it('accepts an approval without card data', () => {
    expect(cardAuthorizationProblem(approval)).toBeNull();
    expect(cardAuthorizationProblem({ ...approval, acquirerReference: null, batchNumber: undefined })).toBeNull();
  });

  it('refuses malformed fields and any card number', () => {
    expect(cardAuthorizationProblem({ ...approval, brand: 'ACME' as never })).toBe('invalid_brand');
    expect(cardAuthorizationProblem({ ...approval, last4: VISA_TEST })).toBe('invalid_last4');
    expect(cardAuthorizationProblem({ ...approval, authorizationCode: 'AUT 12' })).toBe('invalid_authorization_code');
    expect(cardAuthorizationProblem({ ...approval, scheme: 'ELO' as never })).toBe('invalid_scheme');
    expect(cardAuthorizationProblem({ ...approval, entryMode: 'NFC' as never })).toBe('invalid_entry_mode');
    expect(cardAuthorizationProblem({ ...approval, batchNumber: '1-2' })).toBe('invalid_batch_number');
    expect(cardAuthorizationProblem({ ...approval, terminalTransactionId: VISA_TEST })).toBe('card_data_forbidden');
    expect(cardAuthorizationProblem({ ...approval, acquirerReference: MC_TEST })).toBe('card_data_forbidden');
  });

  it('names the scheme from the terminal label or the leading digits', () => {
    expect(cardSchemeOf('Visa Credit')).toBe('VISA');
    expect(cardSchemeOf('M/C')).toBe('MASTERCARD');
    expect(cardSchemeOf('American Express')).toBe('AMEX');
    expect(cardSchemeOf('CUP')).toBe('UNIONPAY');
    expect(cardSchemeOf(null, '222100')).toBe('MASTERCARD');
    expect(cardSchemeOf('', '3714')).toBe('AMEX');
    expect(cardSchemeOf('', '3530')).toBe('JCB');
    expect(cardSchemeOf('LOCAL', '9999')).toBe('OTHER');
  });

  it('knows the brands and converts amounts without drift', () => {
    expect(isPaymentTerminalBrand('INGENICO')).toBe(true);
    expect(isPaymentTerminalBrand('ingenico')).toBe(false);
    expect(toMinorUnits(814.07)).toBe(81407);
    expect(toMinorUnits(0.1 + 0.2)).toBe(30);
    expect(fromMinorUnits(81407)).toBe(814.07);
  });
});
