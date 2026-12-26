/**
 * Presentación de un dispositivo a partir de lo que el backend dedujo del `User-Agent`
 * (`browser` / `os` / `deviceType`, vía `bowser`).
 *
 * Es lógica pura —sin DOM, sin i18n— para poder razonarla y probarla sola: decide QUÉ icono
 * y QUÉ nombre merece una sesión, no cómo se pintan.
 *
 * El icono se resuelve por NAVEGADOR, no por sistema operativo. Una sesión pertenece al navegador
 * (ahí vive la cookie/el token; es lo que se revoca), no a la máquina. Así dos clientes en el mismo
 * equipo —la app de escritorio y Chrome— se ven distintos en vez de dos iconos de Apple idénticos.
 * Si no reconocemos el navegador, caemos al sistema operativo, luego a la forma del dispositivo y,
 * por último, a un globo.
 */

/** Los iconos que sabe dibujar `DeviceIconComponent`. Añadir uno es añadir un caso allí y aquí. */
export type DeviceIconId =
  | 'virtex'
  | 'chrome'
  | 'safari'
  | 'firefox'
  | 'edge'
  | 'opera'
  | 'apple'
  | 'windows'
  | 'android'
  | 'linux'
  | 'monitor'
  | 'smartphone'
  | 'tablet'
  | 'globe';

/** Lo mínimo que necesitamos de una sesión para describirla. Un subconjunto de `Session`. */
export interface DeviceDescriptor {
  browser?: string | null;
  os?: string | null;
  deviceType?: string | null;
  userAgent?: string | null;
}

/**
 * ¿Es nuestra aplicación de escritorio y no un navegador?
 *
 * El armazón de Electron (`apps/desktop`) añade al `User-Agent` el testigo `VirtexDesktop/<versión>`
 * —esa es la identificación fiable—. Caen aquí también las sesiones antiguas, anteriores al testigo,
 * por el `browser` que `bowser` saca de un UA de Electron: `Electron`.
 */
export function isDesktopApp(device: DeviceDescriptor): boolean {
  if (/VirtexDesktop/i.test(device.userAgent ?? '')) return true;
  return (device.browser ?? '').toLowerCase() === 'electron';
}

/** El glifo de marca del navegador, o `null` si no tenemos uno para él. */
function browserIcon(browser: string): DeviceIconId | null {
  const b = browser.toLowerCase();
  // Edge primero: su UA también dice «Chrome», así que mirar Chrome antes se lo comería.
  if (/edge|edg\//.test(b)) return 'edge';
  if (/chrom(e|ium)|crios/.test(b)) return 'chrome';
  if (/firefox|fxios/.test(b)) return 'firefox';
  if (/safari/.test(b)) return 'safari';
  if (/opera|opr\//.test(b)) return 'opera';
  return null;
}

/** El glifo del sistema operativo, o `null` si no lo reconocemos. */
function osIcon(os: string): DeviceIconId | null {
  const o = os.toLowerCase();
  if (/mac|ios|ipad|iphone|watch/.test(o)) return 'apple';
  if (/windows/.test(o)) return 'windows';
  if (/android/.test(o)) return 'android';
  if (/chrom(e|ium) ?os|cros/.test(o)) return 'chrome';
  if (/linux|ubuntu|debian|fedora|arch|mint|suse|gentoo|centos|red ?hat/.test(o)) return 'linux';
  return null;
}

/** El icono que representa al cliente: la app primero, luego el navegador, el SO y la forma. */
export function deviceIconFor(device: DeviceDescriptor): DeviceIconId {
  if (isDesktopApp(device)) return 'virtex';

  return (
    browserIcon(device.browser ?? '') ??
    osIcon(device.os ?? '') ??
    deviceShapeIcon(device.deviceType)
  );
}

/** Último recurso: la forma física del dispositivo cuando no sabemos navegador ni SO. */
function deviceShapeIcon(deviceType: string | null | undefined): DeviceIconId {
  switch ((deviceType ?? '').toLowerCase()) {
    case 'mobile':
      return 'smartphone';
    case 'tablet':
      return 'tablet';
    case 'desktop':
      return 'monitor';
    default:
      return 'globe';
  }
}
