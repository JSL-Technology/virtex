import type { FiscalFieldSpec } from '../../markets';

/** Translates one catalogue key into the reader's language. */
export type TranslateKey = (key: string) => string;

/**
 * A market's fiscal field as a reader sees it: a label the market declares a key for is generic
 * vocabulary («Tipo de ingreso», «State») and goes out in the reader's language; one it declares
 * none for is the authority's own term (RNC, CUIT, Ubigeo) and goes out verbatim. The one place
 * that rule is applied, for every response that carries a fiscal field.
 */
export function localizedFiscalField(field: FiscalFieldSpec, translate: TranslateKey): FiscalFieldSpec {
  const t = (text: string, key: string | undefined): string => (key ? translate(key) : text);
  return {
    ...field,
    label: t(field.label, field.labelKey),
    help: field.help ? t(field.help, field.helpKey) : field.help,
    options: field.options?.map((option) => ({ ...option, label: t(option.label, option.labelKey) })),
  };
}
