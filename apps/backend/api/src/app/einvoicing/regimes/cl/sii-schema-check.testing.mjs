/**
 * Validates the document on stdin against the SII's own schema (`DTE_v10.xsd`, with the
 * `SiiTypes_v10.xsd` and `xmldsignature_v10.xsd` it includes), in the copy the repository keeps
 * under `docs/fiscal/cl-chile/02-xsd/schema_dte_extraido`, and prints what libxml2 finds wrong as
 * JSON: an empty list when nothing is (`sii-schema.testing.ts` runs it).
 *
 * A process of its own: libxml2-wasm is an ES module the test runner's CommonJS cannot load. The
 * document is read as bytes, so its declared encoding (ISO-8859-1) is the one it is parsed in.
 */
import { readFileSync } from 'node:fs';
import {
  ParseOption,
  XmlDocument,
  XmlParseError,
  XmlValidateError,
  XsdValidator,
} from 'libxml2-wasm';
import { xmlRegisterFsInputProviders } from 'libxml2-wasm/lib/nodejs.mjs';

const [schemaPath] = process.argv.slice(2);
xmlRegisterFsInputProviders();
const schemaDocument = XmlDocument.fromBuffer(readFileSync(schemaPath), {
  url: schemaPath,
  option: ParseOption.XML_PARSE_NONET,
});
const validator = XsdValidator.fromDoc(schemaDocument);

let found = [];
let document;
try {
  document = XmlDocument.fromBuffer(readFileSync(0), {
    option: ParseOption.XML_PARSE_NONET,
  });
  validator.validate(document);
} catch (error) {
  if (!(error instanceof XmlParseError || error instanceof XmlValidateError))
    throw error;
  found = error.details.map(({ message }) => message.trim());
  if (found.length === 0) found = [error.message];
} finally {
  document?.dispose();
  validator.dispose();
  schemaDocument.dispose();
}
process.stdout.write(JSON.stringify(found));
