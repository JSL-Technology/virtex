import type { GtinCheck } from '@virtex/shared/types';

export function checkGtin(code: string | null | undefined): GtinCheck {
  if (!code) return 'unchecked';
  const digits = code.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits) || ![8, 12, 13, 14].includes(digits.length)) return 'unchecked';

  const body = digits.slice(0, -1);
  let sum = 0;
  // Weights alternate 3,1,3,1… starting from the digit nearest the check digit.
  for (let i = 0; i < body.length; i++) {
    const digit = Number(body[body.length - 1 - i]);
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === Number(digits[digits.length - 1]) ? 'valid' : 'invalid';
}
