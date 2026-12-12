import { Injectable } from '@nestjs/common';
import { validateXML } from 'xmllint-wasm';
import { DgiiSchemaName, loadDgiiSchema } from './dgii-xsd';
import { EcfValidationError, EcfValidationIssue } from './ecf-validator.service';

/** One way a document fails the DGII's schema, as libxml2 words it. */
export interface DgiiSchemaViolation {
  /** The element the message names, when it names one. */
  element: string | null;
  message: string;
}

/**
 * Validates a document against the DGII's own XSD before anything is signed or sent.
 *
 * ## Why this is in the emission pipeline and not only in the tests
 *
 * Until 2026-12 nothing in the product ever read the schema. The builder was believed to follow it,
 * the conformance script printed «CONFORME AL FORMATO DE LA DGII», and not one of the ten document
 * types validated (audit 2026-12-10, C-01, C-10). A belief about the format is what a test checks;
 * the schema is what reception checks. So every comprobante is now validated against it on the way
 * out — before a signature is spent on it — and a document the schema refuses is never transmitted.
 *
 * The engine is libxml2 compiled to WebAssembly (`xmllint-wasm`): no native build, the same engine
 * as the `xmllint` the audit used, and ~50 ms per document.
 *
 * ## The signature slot
 *
 * Every e-CF schema ends its root with `<xs:any minOccurs="1"/>` — the enveloped `<Signature>`. An
 * unsigned document can therefore never validate as is. {@link validateUnsigned} fills that slot
 * with an empty `Signature` element (the schema skips its content), which is what lets the check
 * run BEFORE the signature rather than after it.
 */
@Injectable()
export class DgiiSchemaValidatorService {
  /** Every way `xml` fails `schema`; empty when it validates. */
  async validate(xml: string, schema: DgiiSchemaName): Promise<DgiiSchemaViolation[]> {
    const result = await validateXML({
      xml: [{ fileName: 'document.xml', contents: xml }],
      schema: [{ fileName: schema, contents: loadDgiiSchema(schema) }],
    });
    if (result.valid) return [];
    return result.errors.map((error) => {
      const message = error.message.replace(/^Schemas validity error : /, '').trim();
      return { element: /Element '([^']+)'/.exec(message)?.[1] ?? null, message };
    });
  }

  /** As {@link validate}, for a document whose `<Signature>` has not been applied yet. */
  async validateUnsigned(xml: string, schema: DgiiSchemaName, rootLocalName: string): Promise<DgiiSchemaViolation[]> {
    const closing = `</${rootLocalName}>`;
    const at = xml.lastIndexOf(closing);
    if (at < 0) return [{ element: rootLocalName, message: `Root element '${rootLocalName}' not found` }];
    const withSlot = `${xml.slice(0, at)}<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"/>${xml.slice(at)}`;
    return this.validate(withSlot, schema);
  }

  /** Throws {@link EcfValidationError} naming every violation, so nothing the schema refuses leaves. */
  async assertValidUnsigned(xml: string, schema: DgiiSchemaName, rootLocalName: string): Promise<void> {
    const violations = await this.validateUnsigned(xml, schema, rootLocalName);
    if (violations.length === 0) return;
    const issues: EcfValidationIssue[] = violations.map((violation) => ({
      field: violation.element ?? rootLocalName,
      messageKey: 'einvoicing.do.document_fails_dgii_schema',
      params: { schema, detail: violation.message },
    }));
    throw new EcfValidationError(issues);
  }
}
