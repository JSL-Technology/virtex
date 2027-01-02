/**
 * The thread that validates against an authority's schemas (`xsd-engine.ts` starts it and speaks to
 * it). Plain JavaScript because Node loads it as it is, beside the source or beside the bundle; and a
 * thread of its own because the engine is an ES module the CommonJS bundle cannot load, and so that a
 * document that brings libxml2 down does not take the API with it.
 *
 * A schema is compiled once and kept: it is 120 KB, against documents of two or three. It arrives as
 * its text, or as the path of its file when it includes or imports the schemas beside it; those are
 * read from the disk relative to it, and nothing is ever fetched from the network
 * (`XML_PARSE_NONET`). A document arrives as text, or as its bytes when it is not UTF-8, so that it is
 * parsed in the encoding it declares.
 */
import { readFileSync } from 'node:fs';
import { parentPort } from 'node:worker_threads';
import {
  ParseOption,
  XmlDocument,
  XmlParseError,
  XmlValidateError,
  XsdValidator,
} from 'libxml2-wasm';
import { xmlRegisterFsInputProviders } from 'libxml2-wasm/lib/nodejs.mjs';

const compiled = new Map();
let readsFiles = false;

function compile(name, { text, path }) {
  let document;
  if (path !== undefined) {
    if (!readsFiles) {
      xmlRegisterFsInputProviders();
      readsFiles = true;
    }
    document = XmlDocument.fromBuffer(readFileSync(path), {
      url: path,
      option: ParseOption.XML_PARSE_NONET,
    });
  } else {
    document = XmlDocument.fromString(text, {
      option: ParseOption.XML_PARSE_NONET,
    });
  }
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
    document =
      typeof xml === 'string'
        ? XmlDocument.fromString(xml, { option: ParseOption.XML_PARSE_NONET })
        : XmlDocument.fromBuffer(xml, { option: ParseOption.XML_PARSE_NONET });
    compiled.get(schema).validate(document);
    return [];
  } catch (error) {
    if (!(error instanceof XmlParseError || error instanceof XmlValidateError))
      throw error;
    const found = error.details.map(({ message }) => message.trim());
    return found.length > 0 ? found : [error.message];
  } finally {
    document?.dispose();
  }
}

parentPort.on('message', ({ xml, schema, text, path }) => {
  if (text !== undefined || path !== undefined) compile(schema, { text, path });
  parentPort.postMessage(violations(xml, schema));
});
