import 'reflect-metadata';
import { PERMISSIONS_KEY } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { StepUpScope, stepUpScopeOf } from '../auth/contracts/step-up.contract';
import { SigningCertificatesController } from './signing-certificates.controller';

/** Auditoría V-31: a click switched off the certificate that signs every document of the company. */
describe('SigningCertificatesController', () => {
  const { prototype: controller } = SigningCertificatesController;

  it('asks for the password again to switch a certificate off, and for reading or uploading one it does not', () => {
    expect(stepUpScopeOf(controller.deactivate)).toBe(StepUpScope.MANAGE_FISCAL_CREDENTIALS);
    expect(stepUpScopeOf(controller.list)).toBeUndefined();
    expect(stepUpScopeOf(controller.upload)).toBeUndefined();
  });

  it.each(['list', 'upload', 'deactivate'] as const)('«%s» belongs to whoever edits the company', (route) => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, controller[route])).toEqual([PERMISSIONS.SETTINGS_EDIT_COMPANY]);
  });
});
