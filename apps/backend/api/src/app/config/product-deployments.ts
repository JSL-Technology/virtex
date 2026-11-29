import { isProductCode, ProductCode } from '@virtex/shared/types';

/**
 * What a cell serves, as its configuration declares it (ADR-0011, ADR-0014).
 *
 * A cell is one complete installation of VIRTEX, and it knows what it deploys: the ERP at
 * `FRONTEND_URL`, which every emailed link and redirect is already built from, and any other
 * product at the address `PRODUCT_URLS` gives it, a JSON object from product code to address:
 *
 *     PRODUCT_URLS={"retail":"https://retail.example.com"}
 *
 * The catalogue a screen offers is built from this and from the control plane: a product appears
 * only where it is deployed (innegociable 8). Nothing in an application's code holds a product's
 * address (`verify:advertised-products`).
 */
export type ProductUrls = Readonly<Partial<Record<ProductCode, string>>>;

/** `PRODUCT_URLS` read, or refused with the reason. Unset or blank is no other product. */
export function parseProductUrls(raw: string | undefined | null): ProductUrls {
  if (raw === undefined || raw === null || !raw.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('PRODUCT_URLS must be a JSON object from product code to address');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('PRODUCT_URLS must be a JSON object from product code to address');
  }
  const urls: Partial<Record<ProductCode, string>> = {};
  for (const [code, address] of Object.entries(parsed as Record<string, unknown>)) {
    if (!isProductCode(code)) throw new Error(`PRODUCT_URLS names "${code}", which is no product of the catalogue`);
    if (code === 'erp') throw new Error('PRODUCT_URLS cannot name the ERP: its address is FRONTEND_URL');
    if (typeof address !== 'string' || !isHttpAddress(address)) {
      throw new Error(`PRODUCT_URLS gives "${code}" an address that is not an http(s) URL`);
    }
    urls[code] = address;
  }
  return urls;
}

/** Every product this cell deploys and its address: the ERP at `FRONTEND_URL`, the rest as declared. */
export function cellDeployments(frontendUrl: string, productUrls: string | undefined | null): ReadonlyMap<ProductCode, string> {
  return new Map<ProductCode, string>([['erp', frontendUrl], ...(Object.entries(parseProductUrls(productUrls)) as Array<[ProductCode, string]>)]);
}

function isHttpAddress(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
