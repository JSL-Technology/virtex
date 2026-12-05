/**
 * La forma de una URL de empresa, sin estado y sin dependencias.
 *
 * Toda ruta autenticada lleva la empresa: `/e/{empresa}/...`. Estas funciones son lo único que sabe
 * leer y quitar ese prefijo, y viven aparte del servicio de la empresa activa porque las necesita
 * también quien no puede depender de él: `AuthService` lee la empresa de la ventana al arrancar la
 * sesión, y el servicio de la empresa activa depende de `AuthService`. Así no hay un ciclo entre
 * los dos.
 */

/** El prefijo de toda ruta autenticada: `/e/{empresa}/...`. */
export const ORGANIZATION_SEGMENT = 'e';

/** La cabecera que el servidor lee para saber en qué empresa actúa la petición. */
export const ACTIVE_ORGANIZATION_HEADER = 'X-Virtex-Organization';

/** El slug de una URL `/e/{slug}/...`, o null. */
export function slugFromUrl(url: string): string | null {
  const segments = url.split('?')[0].split('#')[0].split('/').filter(Boolean);
  if (segments[0] !== ORGANIZATION_SEGMENT) return null;
  if (!segments[1]) return null;
  try {
    return decodeURIComponent(segments[1]);
  } catch {
    // Un `%` suelto no es un slug que el servidor vaya a reconocer, pero tampoco motivo para
    // romper una navegación: se devuelve tal cual y el guard lo trata como una empresa ajena.
    return segments[1];
  }
}

/**
 * La ruta sin el prefijo de empresa: `/e/nortex/invoices` → `/invoices`.
 *
 * Es la forma en la que el manifiesto, las pestañas y el espacio de trabajo hablan de una página.
 * Una pestaña es «la lista de facturas», no «la lista de facturas de Nortex»: la empresa la pone
 * la ventana, y guardar la pestaña con la empresa dentro haría que restaurar un espacio de trabajo
 * arrastrara a la empresa en la que se guardó.
 */
export function pathWithoutOrganization(url: string): string {
  const hashIndex = url.indexOf('#');
  const withoutHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const [path, query] = withoutHash.split('?');
  const segments = path.split('/').filter(Boolean);
  if (segments[0] !== ORGANIZATION_SEGMENT) return withoutHash;
  const rest = segments.slice(2);
  const base = rest.length ? `/${rest.join('/')}` : '/';
  return query ? `${base}?${query}` : base;
}
