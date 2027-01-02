import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A tenant's consent to an extension always names the version it consented to (L-6).
 *
 * ## What was wrong
 *
 * ExtensionCatalogueOwnership1789006500000 added `plugin_tenant_consents.consented_version_id` and
 * left it NULL for the consents that existed, «resolved lazily». The code carried that shape from
 * then on, in three places:
 *   - `resolveVersion` wrote the pin while reading, the first time an extension ran (a write in the
 *     path of every execution, there only for rows of the past);
 *   - the extension UI mounted the NEWEST version for a consent without a pin, in the tenant's
 *     browser, under the capabilities it had granted another one;
 *   - `setConsent` could store a consent with no pin at all, for an extension with no version.
 * And deleting a version set every pin to it to NULL (`ON DELETE SET NULL`): the consent then ran
 * whatever came newest, the automatic upgrade the pin exists to prevent.
 *
 * ## What changes
 *
 *   - Each consent without a pin is pinned to the newest version of its extension: the one it runs
 *     today, since the code floated it there, and the one `resolveVersion` would have pinned on its
 *     next read. Nothing a tenant runs changes.
 *   - `consented_version_id` is NOT NULL, and its foreign key is `ON DELETE NO ACTION`: a version a
 *     tenant consented to cannot be deleted from under it. NO ACTION rather than RESTRICT, so that
 *     deleting an extension still cascades to its versions and its consents in one statement.
 *
 * ## Deploy and recovery
 *
 *   - Before changing anything, up counts the consents it cannot pin: those of an extension that has
 *     no version. It stops and says how many. Such a consent runs nothing; the remedy is to delete it,
 *     or publish a version, and run the migration again.
 *   - The table holds one row per tenant and installed extension: the NOT NULL takes its lock for one
 *     scan. The foreign key is added `NOT VALID` and then validated.
 *   - Down makes the column nullable again and the foreign key `SET NULL`. The pins stay: they are
 *     what each tenant runs.
 */
export class ExtensionConsentsArePinned1790203500000 implements MigrationInterface {
  name = 'ExtensionConsentsArePinned1790203500000';

  public async up(q: QueryRunner): Promise<void> {
    const [{ unpinnable }] = await q.query(`
      SELECT count(*)::int AS "unpinnable"
        FROM plugin_tenant_consents c
       WHERE c.consented_version_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM plugin_versions v WHERE v."pluginId" = c."pluginId")
    `);
    if (unpinnable > 0) {
      throw new Error(
        `ExtensionConsentsArePinned: ${unpinnable} consent(s) belong to an extension with no version, and there is nothing to pin them to. ` +
          'Delete them or publish a version of their extension, then run the migration again.',
      );
    }

    await q.query(`
      UPDATE plugin_tenant_consents c
         SET consented_version_id = (SELECT v.id FROM plugin_versions v
                                      WHERE v."pluginId" = c."pluginId"
                                      ORDER BY v."createdAt" DESC, v.id DESC LIMIT 1)
       WHERE c.consented_version_id IS NULL
    `);
    await q.query(`ALTER TABLE plugin_tenant_consents ALTER COLUMN consented_version_id SET NOT NULL`);
    await q.query(`ALTER TABLE plugin_tenant_consents DROP CONSTRAINT "FK_plugin_consent_consented_version"`);
    await q.query(`
      ALTER TABLE plugin_tenant_consents
        ADD CONSTRAINT "FK_plugin_consent_consented_version" FOREIGN KEY (consented_version_id)
            REFERENCES plugin_versions(id) ON DELETE NO ACTION NOT VALID
    `);
    await q.query(`ALTER TABLE plugin_tenant_consents VALIDATE CONSTRAINT "FK_plugin_consent_consented_version"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE plugin_tenant_consents DROP CONSTRAINT "FK_plugin_consent_consented_version"`);
    await q.query(`
      ALTER TABLE plugin_tenant_consents
        ADD CONSTRAINT "FK_plugin_consent_consented_version" FOREIGN KEY (consented_version_id)
            REFERENCES plugin_versions(id) ON DELETE SET NULL
    `);
    await q.query(`ALTER TABLE plugin_tenant_consents ALTER COLUMN consented_version_id DROP NOT NULL`);
  }
}
