import { declaresDocumentType, elementTexts, withoutComments, withoutProlog } from './xml-scan';

describe('xml-scan', () => {
  // R-23: no document of the DGII's exchange declares a type or an entity.
  it('tells a document that declares a type or an entity, in any case, wherever it is', () => {
    expect(declaresDocumentType('<?xml version="1.0"?><ECF><eNCF>E310000000001</eNCF></ECF>')).toBe(false);
    expect(declaresDocumentType('<?xml version="1.0"?><!DOCTYPE ECF [<!ENTITY a "b">]><ECF/>')).toBe(true);
    expect(declaresDocumentType('<!doctype ECF SYSTEM "http://169.254.169.254/"><ECF/>')).toBe(true);
    expect(declaresDocumentType('<ECF><!ENTITY a "b"></ECF>')).toBe(true);
    // A value that only mentions the word is not a declaration.
    expect(declaresDocumentType('<ECF><Nota>DOCTYPE y ENTITY</Nota></ECF>')).toBe(false);
    // Linear on input crafted to backtrack.
    const started = Date.now();
    expect(declaresDocumentType('<!'.repeat(200_000))).toBe(false);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('reads every element by local name, with or without a prefix', () => {
    const xml = '<a><ds:X509Certificate>AA\n</ds:X509Certificate><X509Certificate>BB</X509Certificate></a>';
    expect(elementTexts(xml, 'X509Certificate')).toEqual(['AA\n', 'BB']);
  });

  it('ignores names that only end like the element and unclosed elements', () => {
    expect(elementTexts('<MyX509Certificate>no</MyX509Certificate>', 'X509Certificate')).toEqual([]);
    expect(elementTexts('<X509Certificate>open', 'X509Certificate')).toEqual([]);
    expect(elementTexts('</X509Certificate><X509Certificate>x</X509Certificate>', 'X509Certificate')).toEqual(['x']);
  });

  it('stays fast on input crafted to backtrack', () => {
    const hostile = '<X509Certificate>a'.repeat(100_000);
    const started = Date.now();
    expect(elementTexts(hostile, 'X509Certificate')).toEqual([]);
    expect(withoutProlog('<?xml'.repeat(100_000))).toBe('');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('drops the byte-order mark and the declaration', () => {
    expect(withoutProlog('﻿<?xml version="1.0"?>\n  <SemillaModel/>')).toBe('<SemillaModel/>');
    expect(withoutProlog('<SemillaModel/>')).toBe('<SemillaModel/>');
  });

  it('removes comments without leaving a new one behind', () => {
    expect(withoutComments('a<!-- x -->b<!--y-->c')).toBe('abc');
    expect(withoutComments('<!<!---->--x')).toBe('');
    expect(withoutComments('<!<!---->-- y -->z')).toBe('z');
    expect(withoutComments('a<!-- open')).toBe('a');
  });
});
