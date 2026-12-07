import { MAX_EXAMINED_ATTACHMENTS, htmlToText, parseInboundMail, senderAllowed, signPayload, tokenOf, verifySignature } from './inbound-payload';

describe('inbound mail payload', () => {
  const secret = 'a'.repeat(40);
  const body = Buffer.from('{"x":1}');

  it('accepts only a fresh signature over the exact bytes', () => {
    const now = 1_800_000_000;
    const header = `t=${now},v1=${signPayload(secret, now, body)}`;
    expect(verifySignature(secret, header, body, now + 10)).toBe(true);
    expect(verifySignature(secret, header, Buffer.from('{"x":2}'), now)).toBe(false);
    expect(verifySignature(secret, header, body, now + 301)).toBe(false);
    expect(verifySignature('b'.repeat(40), header, body, now)).toBe(false);
    expect(verifySignature(secret, undefined, body, now)).toBe(false);
    expect(verifySignature('', header, body, now)).toBe(false);
  });

  it('finds the mailbox token only in an address on our domain', () => {
    const token = 'Ab3_dEf9-ghIJklmNOPq';
    expect(tokenOf(`Bills <bills+${token}@in.virtex.app>`, 'in.virtex.app')).toBe(token.toLowerCase());
    expect(tokenOf(`bills+${token}@other.com`, 'in.virtex.app')).toBeNull();
    expect(tokenOf('bills@in.virtex.app', 'in.virtex.app')).toBeNull();
  });

  it('normalises a message, and passes on every attachment to be judged by its bytes, not by its declared type', () => {
    const parsed = parseInboundMail({
      to: ['bills+tok@in.virtex.app'],
      from: '"Ana Pérez" <Ana@Supplier.com>',
      subject: 'Factura\r\nB0100000123',
      messageId: '<1@mail>',
      html: '<p>Adjunto la <b>factura</b></p><script>x()</script>',
      authentication: { spf: 'pass', dkim: 'fail' },
      attachments: [
        { fileName: '../factura.pdf', contentType: 'application/pdf; name=x', contentBase64: Buffer.from('%PDF').toString('base64') },
        { fileName: 'virus.exe', contentType: 'application/octet-stream', contentBase64: 'AAAA' },
      ],
    });
    expect(parsed).toMatchObject({ from: 'ana@supplier.com', fromName: 'Ana Pérez', subject: 'Factura B0100000123', text: 'Adjunto la factura', authenticated: false });
    // Only the last segment of a name, never a path; and no declared type is carried at all.
    expect(parsed.attachments).toEqual([
      { fileName: 'factura.pdf', buffer: Buffer.from('%PDF') },
      { fileName: 'virus.exe', buffer: Buffer.from('AAAA', 'base64') },
    ]);
    expect(parsed.skipped).toEqual([]);
    expect(() => parseInboundMail({ to: 'x', from: 'y' })).toThrow();
  });

  it('decodes only the first attachments of a message, and names the next ones as not kept', () => {
    const many = Array.from({ length: 3 * MAX_EXAMINED_ATTACHMENTS }, (_, index) => ({
      fileName: `f-${index}.pdf`,
      contentType: 'application/pdf',
      contentBase64: Buffer.from(`%PDF-${index}`).toString('base64'),
    }));
    const parsed = parseInboundMail({ to: ['bills+tok@in.virtex.app'], from: 'ana@supplier.com', messageId: '<2@mail>', attachments: many });
    expect(parsed.attachments).toHaveLength(MAX_EXAMINED_ATTACHMENTS);
    expect(parsed.attachments.at(-1)).toEqual({ fileName: `f-${MAX_EXAMINED_ATTACHMENTS - 1}.pdf`, buffer: Buffer.from(`%PDF-${MAX_EXAMINED_ATTACHMENTS - 1}`) });
    // As many again are named for the inbox; past that a message is not a supplier writing.
    expect(parsed.skipped).toHaveLength(MAX_EXAMINED_ATTACHMENTS);
    expect(parsed.skipped[0]).toEqual({ fileName: `f-${MAX_EXAMINED_ATTACHMENTS}.pdf`, reason: 'count' });
  });

  it('names a file by its last segment, without the characters that disguise one', () => {
    const parsed = parseInboundMail({
      to: ['bills+tok@in.virtex.app'],
      from: 'ana@supplier.com',
      messageId: '<3@mail>',
      attachments: [
        { fileName: 'C:\\fakepath\\factura.pdf', contentBase64: '' },
        { fileName: 'factura\u202efdp.exe', contentBase64: '' },
        { fileName: '..', contentBase64: '' },
        {},
      ],
    });
    expect(parsed.attachments.map((item) => item.fileName)).toEqual(['factura.pdf', 'facturafdp.exe', 'file', 'file']);
  });

  it('lets a mailbox narrow its senders to addresses or domains', () => {
    expect(senderAllowed('ana@supplier.com', [])).toBe(true);
    expect(senderAllowed('ana@supplier.com', ['@supplier.com'])).toBe(true);
    expect(senderAllowed('ana@evil.com', ['@supplier.com', 'bob@x.com'])).toBe(false);
  });

  it('reads HTML as text', () => {
    expect(htmlToText('a&nbsp;&amp;<br>b')).toBe('a &\nb');
    expect(htmlToText('<p>Factura&#32;N.&#xBA; 12</p><p>Total: 5&nbsp;000</p>')).toBe('Factura N.º 12\nTotal: 5 000');
  });

  it('decodes each reference once: text written as `&amp;lt;` reads `&lt;`, not `<`', () => {
    expect(htmlToText('&amp;lt;script&amp;gt; &amp;amp; &amp;#60;')).toBe('&lt;script&gt; &amp; &#60;');
    expect(htmlToText('&lt;b&gt;')).toBe('<b>');
  });

  it('leaves a reference it does not know, or one to no character, as written', () => {
    expect(htmlToText('&copy; &bogus; &#0; &#xD800; &#x110000;')).toBe('&copy; &bogus; &#0; &#xD800; &#x110000;');
  });

  it('drops scripts and styles whatever the whitespace before their end tag', () => {
    expect(htmlToText('a<script type="x">alert(1)</script >b<STYLE>p{}</style\n>c')).toBe('a b c');
  });
});
