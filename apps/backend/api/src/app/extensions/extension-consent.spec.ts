import { ForbiddenException } from '@nestjs/common';

import { ExtensionsService } from './extensions.service';

/**
 * El consentimiento del inquilino se podía eludir por dos caminos distintos.
 *
 *  1. **Fijar versión.** `if (version) resolved = items.find(...)` corría ANTES de leer siquiera
 *     la fila de consentimiento. El inquilino consentía la versión X y
 *     `{"pluginName":"...","version":"Y"}` ejecutaba la Y. Las capacidades de Y sí se comprobaban
 *     después, así que el daño estaba acotado a lo ya concedido — pero «esta organización aprobó
 *     ESTE código» dejaba de ser cierto, y esa frase es todo el propósito de `consentedVersionId`.
 *
 *  2. **Una extensión sin capacidades.** El bloque de consentimiento estaba guardado por
 *     `if (dto.pluginName && requiredCapabilities.length > 0)`, de modo que una versión con
 *     `capabilities: []` no pasaba ni por `consent?.enabled`: cualquier inquilino podía ejecutar
 *     cualquier extensión del catálogo sin haberla instalado.
 */
describe('ExtensionsService.execute — el consentimiento no se elude', () => {
  const ORG = 'org-1';

  function build(options: {
    consent?: { enabled: boolean; consentedVersionId?: string; grantedCapabilities?: string[] } | null;
    versions?: Array<{ id: string; version: string; code: string; capabilities: string[]; createdAt: Date }>;
  }) {
    const versions = options.versions ?? [];
    const plugin = { id: 'plugin-1', name: 'demo', status: 'ACTIVE', versions };

    const sandbox = { run: jest.fn().mockResolvedValue({ success: true, logs: [] }) };
    const save = jest.fn().mockImplementation((entity) => Promise.resolve(entity));

    // Constructor order: plugins, versions, consents, admission, sandbox, metering, billing.
    const service = new ExtensionsService(
      { findOne: jest.fn().mockResolvedValue(plugin) } as never,
      { find: jest.fn(), findOne: jest.fn() } as never,
      {
        findOne: jest.fn().mockResolvedValue(options.consent ?? null),
        find: jest.fn(),
        // Running an extension writes nothing to the consent: `save` stays untouched.
        save,
      } as never,
      { validatePlugin: jest.fn() } as never,
      sandbox as never,
      { recordExecution: jest.fn().mockResolvedValue('metering-1'), finishExecution: jest.fn() } as never,
      { reconcile: jest.fn() } as never,
    );

    return { service, sandbox, save };
  }

  const version = (
    over: Partial<{ id: string; version: string; code: string; capabilities: string[]; createdAt: Date }> = {},
  ) => ({
    id: over.id ?? 'v1',
    version: over.version ?? '1.0.0',
    code: over.code ?? 'log("hi")',
    capabilities: over.capabilities ?? [],
    createdAt: over.createdAt ?? new Date('2026-01-01'),
  });

  it('refuses a pinned version the tenant has not consented to', async () => {
    const { service, sandbox } = build({
      consent: { enabled: true, consentedVersionId: 'v1', grantedCapabilities: [] },
      versions: [version({ id: 'v1', version: '1.0.0' }), version({ id: 'v2', version: '2.0.0' })],
    });

    await expect(
      service.execute(ORG, { pluginName: 'demo', version: '2.0.0' } as never, []),
    ).rejects.toThrow(ForbiddenException);

    expect(sandbox.run).not.toHaveBeenCalled();
  });

  it('accepts a pin that names the consented version', async () => {
    const { service, sandbox } = build({
      consent: { enabled: true, consentedVersionId: 'v1', grantedCapabilities: [] },
      versions: [version({ id: 'v1', version: '1.0.0' }), version({ id: 'v2', version: '2.0.0' })],
    });

    await service.execute(ORG, { pluginName: 'demo', version: '1.0.0' } as never, []);

    expect(sandbox.run).toHaveBeenCalled();
  });

  it('refuses an extension the tenant has not enabled, even when it declares no capabilities', async () => {
    const { service, sandbox } = build({
      consent: null,
      versions: [version({ capabilities: [] })],
    });

    await expect(service.execute(ORG, { pluginName: 'demo' } as never, [])).rejects.toThrow(
      ForbiddenException,
    );

    expect(sandbox.run).not.toHaveBeenCalled();
  });

  it('refuses an extension whose consent row has been disabled', async () => {
    const { service, sandbox } = build({
      consent: { enabled: false, grantedCapabilities: [], consentedVersionId: 'v1' },
      versions: [version({ capabilities: [] })],
    });

    await expect(service.execute(ORG, { pluginName: 'demo' } as never, [])).rejects.toThrow(
      ForbiddenException,
    );

    expect(sandbox.run).not.toHaveBeenCalled();
  });

  /**
   * A consent always names its version (ExtensionConsentsArePinned1790203500000). Before, a consent
   * without a pin ran the newest version, and the first read wrote the pin from inside the execution.
   */
  it('runs the consented version, not a newer one, and writes nothing while running', async () => {
    const { service, sandbox, save } = build({
      consent: { enabled: true, grantedCapabilities: [], consentedVersionId: 'v1' },
      versions: [
        version({ id: 'v1', version: '1.0.0', code: 'log("reviewed")' }),
        version({ id: 'v2', version: '2.0.0', code: 'log("published later")', createdAt: new Date('2026-02-01') }),
      ],
    });

    await service.execute(ORG, { pluginName: 'demo' } as never, []);

    expect(sandbox.run).toHaveBeenCalledWith('log("reviewed")', undefined, undefined, []);
    expect(save).not.toHaveBeenCalled();
  });

  /**
   * A pin that names no version of this extension (a version of another one, say) is refused. It
   * used to fall back to the newest: the automatic upgrade the pin exists to prevent.
   */
  it('refuses a consent whose pin names no version of this extension', async () => {
    const { service, sandbox } = build({
      consent: { enabled: true, grantedCapabilities: [], consentedVersionId: 'version-of-another-extension' },
      versions: [version({ id: 'v1' }), version({ id: 'v2', version: '2.0.0', createdAt: new Date('2026-02-01') })],
    });

    await expect(service.execute(ORG, { pluginName: 'demo' } as never, [])).rejects.toMatchObject({
      messageKey: 'extensions.version_not_found',
    });
    expect(sandbox.run).not.toHaveBeenCalled();
  });

  it('does not write a pin when there was no consent row at all', async () => {
    const { service, save } = build({
      consent: null,
      versions: [version({ capabilities: [] })],
    });

    // No consent row exists for this tenant, so nothing to fall back to but "no capabilities
    // required" — which the consent-enabled check below still refuses, but it must not have
    // tried to persist a pin onto a row that was never there.
    await expect(service.execute(ORG, { pluginName: 'demo' } as never, [])).rejects.toThrow(
      ForbiddenException,
    );
    expect(save).not.toHaveBeenCalled();
  });

  it('still refuses inline code to a caller without the platform right', async () => {
    const { service, sandbox } = build({ consent: null, versions: [] });

    await expect(
      service.execute(ORG, { code: 'while(true){}' } as never, ['*']),
    ).rejects.toThrow(ForbiddenException);

    expect(sandbox.run).not.toHaveBeenCalled();
  });
});
