import sharp from 'sharp';
import { crc32, deflateSync } from 'node:zlib';
import { HttpException } from '@nestjs/common';
import { UPLOAD_REFUSALS, UploadInspector, UploadRefusal, refusalError } from './upload-inspector';
import { CONTENT_KINDS, RASTER_IMAGE_KINDS } from './content-detection';
import { LARGEST_UPLOAD_BYTES, UPLOAD_POLICIES, UPLOAD_PURPOSES, UploadPurpose } from './upload-policy';
import { isLocalizedError } from '../../i18n/localized.exception';
import {
  brokenPng,
  sampleDocm,
  sampleDocx,
  sampleEncryptedOoxml,
  sampleExe,
  sampleHeic,
  sampleHtml,
  sampleJpeg,
  samplePdf,
  samplePng,
  sampleXml,
  sampleXlsx,
  zipFile,
} from './testing/sample-files';

const inspector = new UploadInspector();
const examine = (purpose: UploadPurpose, originalname: string, buffer: Buffer) => inspector.examine({ originalname, buffer }, purpose);

/** A PNG whose header declares `width` × `height` pixels and whose data is one empty row: what a decompression bomb looks like before it is decoded. */
function pngDeclaring(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(2, 9);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc(1 + width * 3))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * `UploadInspector` decides, from the bytes alone, whether a file is what its purpose takes — and
 * gives back the file as it will be kept: named and typed by what it is, a photo rewritten.
 */
describe('UploadInspector', () => {
  describe('rewrites a photo before anything keeps it', () => {
    it('without the EXIF a phone writes — the GPS position among it — and turned as the camera said', async () => {
      const photo = await sampleJpeg({ width: 60, height: 20, orientation: 6, gps: true });
      expect((await sharp(photo).metadata()).exif).toBeDefined();

      const avatar = await inspector.inspect({ originalname: 'yo.jpeg', buffer: photo }, 'avatar');

      const kept = await sharp(avatar.buffer).metadata();
      expect(kept.exif).toBeUndefined();
      expect(kept.orientation).toBeUndefined();
      expect(avatar.buffer.includes(Buffer.from('QA-Camera'))).toBe(false);
      // The pixels are turned instead: a portrait photo stays a portrait.
      expect([kept.width, kept.height]).toEqual([20, 60]);
      expect(avatar.image).toEqual({ width: 20, height: 60 });
      expect(avatar).toMatchObject({ purpose: 'avatar', kind: 'jpeg', mimeType: 'image/jpeg', fileName: 'yo.jpg', size: avatar.buffer.length });
    });

    it('no larger than its purpose shows it, and never enlarged', async () => {
      const large = await inspector.inspect({ originalname: 'p.png', buffer: await samplePng({ width: 3000, height: 1500 }) }, 'productPhoto');
      expect(large.image).toEqual({ width: 1568, height: 784 });
      const small = await inspector.inspect({ originalname: 'p.png', buffer: await samplePng({ width: 30, height: 10 }) }, 'productPhoto');
      expect(small.image).toEqual({ width: 30, height: 10 });
    });

    it('keeping transparency only where the purpose wants it and the picture has some', async () => {
      const seeThrough = await samplePng({ alpha: 0.5 });
      const opaque = await samplePng({ alpha: 1 });
      // An avatar is a JPEG unless it is transparent.
      expect(await examine('avatar', 'a.png', seeThrough)).toMatchObject({ file: { kind: 'png', fileName: 'a.png' } });
      expect(await examine('avatar', 'a.png', opaque)).toMatchObject({ file: { kind: 'jpeg', fileName: 'a.jpg' } });
      // A logo is always a PNG: documents and e-mail draw it everywhere.
      expect(await examine('logo', 'logo.jpg', await sampleJpeg())).toMatchObject({ file: { kind: 'png', mimeType: 'image/png', fileName: 'logo.png' } });
      // A product photo is always a JPEG, a transparent area made white rather than black.
      const product = (await examine('productPhoto', 'p.png', seeThrough)) as { file: { kind: string; buffer: Buffer } };
      expect(product.file.kind).toBe('jpeg');
      const { dominant } = await sharp(product.file.buffer).stats();
      expect(dominant.r).toBeGreaterThan(200);
      expect(dominant.g).toBeGreaterThan(100);
    });

    it('and refuses a picture that does not decode, or one whose header promises a decompression bomb', async () => {
      expect(await examine('avatar', 'a.png', brokenPng())).toEqual({ refused: 'unreadable_image' });
      expect(await examine('vendorBill', 'recibo.png', pngDeclaring(10_000, 10_000))).toEqual({ refused: 'unreadable_image' });
    });
  });

  it('keeps any other file exactly as it came, named and typed by what it is', async () => {
    const pdf = samplePdf();
    const verdict = await examine('document', 'C:\\fakepath\\Informe Final.JPG', pdf);
    expect(verdict).toEqual({
      file: { purpose: 'document', kind: 'pdf', mimeType: 'application/pdf', fileName: 'Informe Final.pdf', size: pdf.length, buffer: pdf },
    });
    const docx = await inspector.inspect({ originalname: 'contrato', buffer: sampleDocx() }, 'journalAttachment');
    expect(docx).toMatchObject({ kind: 'docx', mimeType: CONTENT_KINDS.docx.mimeType, fileName: 'contrato.docx' });
  });

  it('hands out a file nobody can change between inspection and storage', async () => {
    const file = await inspector.inspect({ originalname: 'f.pdf', buffer: samplePdf() }, 'document');
    expect(Object.isFrozen(file)).toBe(true);
    expect(() => {
      (file as { kind: string }).kind = 'html';
    }).toThrow(TypeError);
  });

  describe('refuses, with a reason a person can act on', () => {
    const cases: Array<[string, UploadPurpose, () => Buffer | Promise<Buffer>, UploadRefusal]> = [
      ['nothing at all', 'document', () => Buffer.alloc(0), 'empty'],
      ['a file larger than its purpose takes', 'logo', () => Buffer.alloc(UPLOAD_POLICIES.logo.maxBytes + 1, 0x20), 'too_large'],
      ['a page sent as a document', 'document', sampleHtml, 'not_allowed'],
      ['a program sent as a bill', 'vendorBill', sampleExe, 'not_allowed'],
      ['a kind its purpose does not take', 'avatar', samplePdf, 'not_allowed'],
      ['a phone photo a purpose that rewrites photos cannot decode', 'avatar', sampleHeic, 'not_allowed'],
      ['an archive', 'auditEvidence', () => zipFile([{ name: 'a.txt', data: 'QA' }]), 'not_allowed'],
      ['an office document with macros', 'journalAttachment', sampleDocm, 'macros'],
      ['a password-protected office document', 'document', sampleEncryptedOoxml, 'encrypted'],
      ['an office document that unpacks to far more than any needs', 'document', () => sampleXlsx([{ name: 'xl/media/x.bin', data: 'x', declaredSize: 2 ** 31 }]), 'unpacks_too_large'],
      ['a picture that does not decode', 'productPhoto', brokenPng, 'unreadable_image'],
    ];
    it.each(cases)('%s', async (_, purpose, bytes, reason) => {
      expect(await examine(purpose, 'archivo.pdf', await bytes())).toEqual({ refused: reason });
    });

    it('as the status and message each reason answers a request with', async () => {
      const statuses = Object.fromEntries(UPLOAD_REFUSALS.map((reason) => [reason, refusalError(reason, UPLOAD_POLICIES.document, 'a.pdf').getStatus()]));
      expect(statuses).toEqual({ empty: 400, too_large: 413, not_allowed: 415, macros: 422, encrypted: 422, unpacks_too_large: 422, unreadable_image: 422 });

      const reject = (purpose: UploadPurpose, name: string, buffer: Buffer) => inspector.inspect({ originalname: name, buffer }, purpose).then(
        () => {
          throw new Error('accepted');
        },
        (error: HttpException) => (isLocalizedError(error) ? { status: error.getStatus(), key: error.messageKey, params: error.params } : error),
      );
      expect(await reject('document', 'vacío.pdf', Buffer.alloc(0))).toEqual({ status: 400, key: 'storage.upload_empty_file', params: { name: 'vacío.pdf' } });
      expect(await reject('logo', 'l.png', Buffer.alloc(UPLOAD_POLICIES.logo.maxBytes + 1))).toEqual({ status: 413, key: 'storage.upload_too_large', params: { maxMegabytes: 2 } });
      expect(await reject('avatar', 'f.pdf', samplePdf())).toEqual({ status: 415, key: 'storage.content_not_allowed', params: { allowed: 'JPG, PNG, WebP, GIF, AVIF' } });
      expect(await reject('document', 'm.docm', sampleDocm())).toEqual({ status: 422, key: 'storage.content_with_macros', params: {} });
      expect(await reject('document', 'e.docx', sampleEncryptedOoxml())).toEqual({ status: 422, key: 'storage.content_encrypted', params: {} });
      expect(await reject('avatar', 'r.png', brokenPng())).toEqual({ status: 422, key: 'storage.content_unreadable_image', params: {} });
    });
  });

  it('takes an archive only where the purpose reads one, and never a document that is one inside', async () => {
    const registry = zipFile([{ name: 'registro.csv', data: 'QA' }]);
    expect(await examine('taxpayerRegistry', 'registro.zip', registry)).toMatchObject({ file: { kind: 'zip', mimeType: 'application/zip', fileName: 'registro.zip' } });
    expect(await examine('vendorBill', 'registro.zip', registry)).toEqual({ refused: 'not_allowed' });
    expect(await examine('taxpayerRegistry', 'informe.docx', sampleDocx())).toEqual({ refused: 'not_allowed' });
  });

  it('judges the same bytes by each purpose: an XML invoice is a bill, never a photo', async () => {
    expect(await examine('vendorBill', 'e-cf.xml', sampleXml())).toMatchObject({ file: { kind: 'xml', mimeType: 'application/xml' } });
    expect(await examine('productPhoto', 'e-cf.xml', sampleXml())).toEqual({ refused: 'not_allowed' });
  });
});

/** The table every upload is judged by: reviewing it is reviewing every upload route. */
describe('UPLOAD_POLICIES', () => {
  it('lets no purpose that rewrites pictures take one the image library cannot decode', () => {
    for (const purpose of UPLOAD_PURPOSES) {
      const policy = UPLOAD_POLICIES[purpose];
      if (policy.images) expect([purpose, policy.accepts.includes('heic')]).toEqual([purpose, false]);
    }
  });

  it('keeps every raster image a purpose stores either rewritten or as evidence, never a page or a program', () => {
    const neverAccepted = ['html', 'svg', 'exe', 'js'];
    for (const purpose of UPLOAD_PURPOSES) {
      const { accepts, maxBytes, images } = UPLOAD_POLICIES[purpose];
      expect(accepts.length).toBeGreaterThan(0);
      for (const kind of accepts) expect(CONTENT_KINDS[kind]).toBeDefined();
      expect(accepts.some((kind) => neverAccepted.includes(kind))).toBe(false);
      // An archive hides what it holds: only the registry's own reader opens one.
      expect(accepts.includes('zip')).toBe(purpose === 'taxpayerRegistry');
      expect(maxBytes).toBeGreaterThan(0);
      expect(maxBytes).toBeLessThanOrEqual(LARGEST_UPLOAD_BYTES);
      if (images) {
        expect(images.maxEdge).toBeGreaterThan(0);
        expect(accepts.some((kind) => RASTER_IMAGE_KINDS.includes(kind))).toBe(true);
      }
    }
    expect(LARGEST_UPLOAD_BYTES).toBe(40 * 1024 * 1024);
  });
});
