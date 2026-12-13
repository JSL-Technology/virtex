import { withDgiiCharacterReferences } from './xml-dgii-references';

describe('withDgiiCharacterReferences', () => {
  it('rewrites text between tags only', () => {
    expect(withDgiiCharacterReferences(`<?xml version="1.0"?><A x="a'b" y='c"d'>"1" '2' ©€®</A>`)).toBe(
      `<?xml version="1.0"?><A x="a'b" y='c"d'>&quot;1&quot; &apos;2&apos; &#169;&#8364;&#174;</A>`,
    );
  });

  it('leaves an attribute holding > as it is', () => {
    expect(withDgiiCharacterReferences(`<A t="1 > 0 'q'">'</A>`)).toBe(`<A t="1 > 0 'q'">&apos;</A>`);
  });

  it('leaves comments, CDATA and existing references alone', () => {
    const xml = `<A><!-- "c" --><![CDATA["d"]]>&amp;&quot;</A>`;
    expect(withDgiiCharacterReferences(xml)).toBe(xml);
  });

  it('changes nothing in a document with none of the characters', () => {
    const xml = '<ECF><Encabezado><Version>1.0</Version></Encabezado></ECF>';
    expect(withDgiiCharacterReferences(xml)).toBe(xml);
  });
});
