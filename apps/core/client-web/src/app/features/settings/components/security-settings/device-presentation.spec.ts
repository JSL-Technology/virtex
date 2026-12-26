import { deviceIconFor, isDesktopApp } from './device-presentation';

describe('device-presentation', () => {
  describe('isDesktopApp', () => {
    it('reconoce el testigo del armazón de escritorio en el User-Agent', () => {
      expect(isDesktopApp({ userAgent: 'Mozilla/5.0 … VirtexDesktop/1.2.3 Chrome/120 Electron/28' })).toBe(true);
    });

    it('acepta sesiones antiguas sin testigo por el browser "Electron"', () => {
      expect(isDesktopApp({ browser: 'Electron' })).toBe(true);
    });

    it('un navegador normal no es la app de escritorio', () => {
      expect(isDesktopApp({ browser: 'Chrome', os: 'Windows', userAgent: 'Mozilla/5.0 … Chrome/120' })).toBe(false);
    });
  });

  describe('deviceIconFor', () => {
    it('la app de escritorio lleva la marca Virtex sea cual sea el SO', () => {
      expect(deviceIconFor({ browser: 'Electron', os: 'macOS' })).toBe('virtex');
    });

    it('resuelve por navegador antes que por sistema operativo', () => {
      // El mismo macOS, dos navegadores distintos: iconos distintos (no dos Apple iguales).
      expect(deviceIconFor({ browser: 'Chrome', os: 'macOS', deviceType: 'desktop' })).toBe('chrome');
      expect(deviceIconFor({ browser: 'Safari', os: 'macOS', deviceType: 'desktop' })).toBe('safari');
      expect(deviceIconFor({ browser: 'Firefox', os: 'Windows', deviceType: 'desktop' })).toBe('firefox');
      expect(deviceIconFor({ browser: 'Opera', os: 'Windows', deviceType: 'desktop' })).toBe('opera');
    });

    it('Edge gana a Chrome aunque su UA mencione Chrome', () => {
      expect(deviceIconFor({ browser: 'Microsoft Edge', os: 'Windows' })).toBe('edge');
    });

    it('cae al sistema operativo cuando el navegador es desconocido', () => {
      expect(deviceIconFor({ browser: 'Samsung Internet', os: 'Android', deviceType: 'mobile' })).toBe('android');
      expect(deviceIconFor({ browser: 'Yandex', os: 'Windows', deviceType: 'desktop' })).toBe('windows');
      expect(deviceIconFor({ browser: 'Unknown', os: 'Linux', deviceType: 'desktop' })).toBe('linux');
    });

    it('cae a la forma del dispositivo cuando no hay navegador ni SO', () => {
      expect(deviceIconFor({ os: 'Unknown', deviceType: 'mobile' })).toBe('smartphone');
      expect(deviceIconFor({ os: 'Unknown', deviceType: 'tablet' })).toBe('tablet');
      expect(deviceIconFor({ os: 'Unknown', deviceType: 'desktop' })).toBe('monitor');
    });

    it('cae al globo cuando no sabe nada', () => {
      expect(deviceIconFor({ os: 'Unknown', deviceType: 'Unknown' })).toBe('globe');
      expect(deviceIconFor({})).toBe('globe');
    });
  });
});
