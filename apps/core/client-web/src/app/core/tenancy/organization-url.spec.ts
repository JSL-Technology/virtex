import { pathWithoutOrganization, slugFromUrl } from './organization-url';

/**
 * La forma de una URL de empresa. De estas dos funciones depende que una ventana sepa en qué
 * empresa está, y que una pestaña se guarde sin la empresa dentro.
 */
describe('la URL de empresa', () => {
  describe('slugFromUrl', () => {
    it.each([
      ['/e/cliente-a/overview', 'cliente-a'],
      ['/e/cliente-a', 'cliente-a'],
      ['/e/cliente-a/invoices?status=overdue', 'cliente-a'],
      ['/e/cliente-a/settings#settings/profile', 'cliente-a'],
      ['/e/cl%C3%ADnica/overview', 'clínica'],
      ['/overview', null],
      ['/', null],
      ['/es/auth/login', null],
      ['/e', null],
    ])('%s → %s', (input, expected) => {
      expect(slugFromUrl(input)).toBe(expected);
    });

    it('no rompe con un escape mal formado: lo devuelve tal cual, y el guard lo trata como ajeno', () => {
      expect(slugFromUrl('/e/cliente%/overview')).toBe('cliente%');
    });
  });

  describe('pathWithoutOrganization', () => {
    it.each([
      ['/e/cliente-a/accounting/journal-entries', '/accounting/journal-entries'],
      ['/e/cliente-a', '/'],
      ['/e/cliente-a/invoices?status=overdue', '/invoices?status=overdue'],
      ['/overview', '/overview'],
    ])('%s → %s', (input, expected) => {
      expect(pathWithoutOrganization(input)).toBe(expected);
    });

    it('descarta el fragmento, que es de la ventana y no de la ruta', () => {
      expect(pathWithoutOrganization('/e/cliente-a/invoices#settings/profile')).toBe('/invoices');
    });
  });
});
