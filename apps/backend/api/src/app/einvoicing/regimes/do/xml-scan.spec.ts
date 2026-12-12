import { elementTexts, withoutComments, withoutProlog } from './xml-scan';

describe('xml-scan', () => {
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
