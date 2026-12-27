/** The kinds of effect `EXTERNAL_EFFECTS` switches (`external-effects.ts` says what each one covers). */
export enum ExternalEffect {
  FiscalAuthority = 'fiscal_authority',
  ReferenceData = 'reference_data',
}

const ALL = Object.values(ExternalEffect);

const isKind = (kind: string): kind is ExternalEffect => (ALL as string[]).includes(kind);

/** `all`, `none` or a list of kinds. Unknown kinds are an error, not a no-op. */
export function parseExternalEffects(written: string): ReadonlySet<ExternalEffect> {
  const value = written.trim().toLowerCase();
  if (value === 'all') return new Set(ALL);
  if (value === 'none') return new Set();
  const kinds = value.split(',').map((kind) => kind.trim()).filter(Boolean);
  const unknown = kinds.filter((kind) => !isKind(kind));
  if (unknown.length) {
    throw new Error(`names unknown kinds: ${unknown.join(', ')} (known: ${ALL.join(', ')}, or all / none)`);
  }
  return new Set(kinds.filter(isKind));
}
