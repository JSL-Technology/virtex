/**
 * An amount as the schemas of the DGII write one (`Decimal18D2`): sixteen digits and two decimals, at most.
 * formats-allow: narrower than any decimal, because what does not fit is refused by them.
 */
export function isEcfAmount(value: unknown): value is string {
  return typeof value === 'string' && /^-?\d{1,16}(\.\d{1,2})?$/.test(value);
}
