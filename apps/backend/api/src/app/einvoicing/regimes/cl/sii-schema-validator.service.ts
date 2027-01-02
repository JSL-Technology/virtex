import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { XsdEngine } from '../xsd-engine';
import { latin1Bytes } from '../latin1-bytes';
import { FiscalDocumentRefusedError } from '../fiscal-regime.types';
import { type SiiSchemaName, siiSchemaPath } from './sii-xsd';

/**
 * Validates a DTE, and the envío that carries it, against the SII's own schemas before they are
 * sent (F-48).
 *
 * The schema is what the SII checks on reception: an envío it refuses comes back as `RSC` (schema
 * error) or `STATUS 7` with the line libxml2 would have named here, after a folio was spent and a
 * token used. Checking it on the way out, with the official files, is the DGII's rule in this
 * product too (`DgiiSchemaValidatorService`), and it runs in the same engine (`XsdEngine`).
 *
 * The document is handed over as its ISO-8859-1 bytes — the encoding it declares and the one it is
 * sent in — so the lengths the schema bounds are counted in its characters.
 */
@Injectable()
export class SiiSchemaValidatorService implements OnModuleDestroy {
  private readonly engine = new XsdEngine<SiiSchemaName>((schema) => ({
    path: siiSchemaPath(schema),
  }));

  onModuleDestroy(): Promise<void> {
    return this.engine.close();
  }

  /** Every way `xml` fails `schema`, as libxml2 words it; empty when it validates. */
  violations(xml: string, schema: SiiSchemaName): Promise<string[]> {
    return this.engine.validate(latin1Bytes(xml), schema);
  }

  /**
   * Throws `FiscalDocumentRefusedError` naming every violation: a document the schema refuses is a
   * fault of its data, and no retry sends it.
   */
  async assertValid(xml: string, schema: SiiSchemaName): Promise<void> {
    const found = await this.violations(xml, schema);
    if (found.length === 0) return;
    throw new FiscalDocumentRefusedError(
      found.map((detail) => ({
        field: /Element '(?:\{[^}]*\})?([^']+)'/.exec(detail)?.[1] ?? schema,
        messageKey: 'einvoicing.cl.document_fails_sii_schema',
        params: { schema, detail },
      })),
    );
  }
}
