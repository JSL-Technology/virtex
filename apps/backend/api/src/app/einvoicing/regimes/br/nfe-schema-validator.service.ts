import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { XsdEngine } from '../xsd-engine';
import { FiscalDocumentRefusedError } from '../fiscal-regime.types';
import { type NfeSchemaName, nfeSchemaPath } from './nfe-xsd';

/**
 * Validates an NF-e against the SEFAZ's own schemas before it is stored and sent (F-53a).
 *
 * The schema is the first thing the SEFAZ checks on receipt. A document it refuses comes back as
 * rejeição 225 (*Falha no Schema XML da NF-e*), which names no element, after the number was spent.
 * Checking on the way out, with the official files (Pacote de Liberação 010i v1.03), names every
 * element that fails, in the words libxml2 uses. It is the same rule and engine the DGII's and the
 * SII's documents go through (`XsdEngine`).
 *
 * The NF-e is UTF-8, the encoding it declares and is sent in, so it is handed over as its text.
 */
@Injectable()
export class NfeSchemaValidatorService implements OnModuleDestroy {
  private readonly engine = new XsdEngine<NfeSchemaName>((schema) => ({
    path: nfeSchemaPath(schema),
  }));

  onModuleDestroy(): Promise<void> {
    return this.engine.close();
  }

  /** Every way `xml` fails `schema`, as libxml2 words it. Empty when it validates. */
  violations(
    xml: string,
    schema: NfeSchemaName = 'nfe_v4.00.xsd',
  ): Promise<string[]> {
    return this.engine.validate(xml, schema);
  }

  /**
   * Throws `FiscalDocumentRefusedError` naming every violation. A document the schema refuses is a
   * fault of its data, and no retry sends it.
   */
  async assertValid(
    xml: string,
    schema: NfeSchemaName = 'nfe_v4.00.xsd',
  ): Promise<void> {
    const found = await this.violations(xml, schema);
    if (found.length === 0) return;
    throw new FiscalDocumentRefusedError(
      found.map((detail) => ({
        field: /Element '(?:\{[^}]*\})?([^']+)'/.exec(detail)?.[1] ?? schema,
        messageKey: 'einvoicing.br.document_fails_nfe_schema',
        params: { schema, detail },
      })),
    );
  }
}
