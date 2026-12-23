/**
 * The thread that validates against the DGII's schemas (`dgii-schema-engine.ts` starts it and speaks to
 * it). Plain JavaScript because Node loads it as it is, beside the source or beside the bundle; and a
 * thread of its own because the engine is an ES module the CommonJS bundle cannot load, and so that a
 * document that brings libxml2 down does not take the API with it.
 *
 * A schema is compiled once and kept: it is 120 KB, against documents of two or three.
 */
import { parentPort } from 'node:worker_threads';
import { ParseOption, XmlDocument, XmlParseError, XmlValidateError, XsdValidator } from 'libxml2-wasm';

const compiled = new Map();

function compile(name, text) {
  const document = XmlDocument.fromString(text, { option: ParseOption.XML_PARSE_NONET });
  try {
    compiled.set(name, XsdValidator.fromDoc(document));
  } finally {
    document.dispose();
  }
}

/** What libxml2 says is wrong with the document, in its words; empty when nothing is. */
function violations(xml, schema) {
  let document;
  try {
    document = XmlDocument.fromString(xml, { option: ParseOption.XML_PARSE_NONET });
    compiled.get(schema).validate(document);
    return [];
  } catch (error) {
    if (!(error instanceof XmlParseError || error instanceof XmlValidateError)) throw error;
    const found = error.details.map(({ message }) => message.trim());
    return found.length > 0 ? found : [error.message];
  } finally {
    document?.dispose();
  }
}

parentPort.on('message', ({ xml, schema, text }) => {
  if (text !== undefined) compile(schema, text);
  parentPort.postMessage(violations(xml, schema));
});
