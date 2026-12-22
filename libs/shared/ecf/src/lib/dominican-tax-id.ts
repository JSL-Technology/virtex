/**
 * An RNC (9 digits, weighted modulus 11) or a cédula (11 digits, Luhn) with its check digit, as the
 * DGII numbers taxpayers. A value holding anything but digits and separators is another string, not
 * a badly written number.
 *
 * Shared because the till checks a buyer's identifier before it signs a crédito fiscal without the
 * server (R-05): a mistyped one is a comprobante the DGII rejects, already in the buyer's hands.
 */
export function isValidDominicanTaxId(value: string): boolean {
  if (typeof value !== 'string' || !/^[0-9\s.\-/()]+$/.test(value.trim())) return false;
  const digits = value.replace(/\D/g, '');
  if (digits.length === 9) return rncCheckDigit(digits) === digits[8];
  if (digits.length === 11) return cedulaCheckDigit(digits) === digits[10];
  return false;
}

const RNC_WEIGHTS = [7, 9, 8, 6, 5, 4, 3, 2];

function rncCheckDigit(digits: string): string {
  const remainder = RNC_WEIGHTS.reduce((sum, weight, index) => sum + weight * Number(digits[index]), 0) % 11;
  if (remainder === 0) return '2';
  if (remainder === 1) return '1';
  return String(11 - remainder);
}

function cedulaCheckDigit(digits: string): string {
  let sum = 0;
  // Luhn over the first ten digits: every other one doubled, starting at the rightmost of them.
  for (let index = 0; index < 10; index++) {
    const doubled = Number(digits[index]) * (index % 2 === 1 ? 2 : 1);
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return String((10 - (sum % 10)) % 10);
}
