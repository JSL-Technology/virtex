/**
 * Executable proof that pictures are kept as storage keys and shown through signed links
 * (PLT-STO-01..04, and the URLs that stopped working).
 *
 * ## What this exists to stop from happening again
 *
 *  - A person's photo and the company's logo were stored as the URL the storage driver returned at
 *    upload: on S3 a presigned URL dead fifteen minutes later, with the local driver `/uploads/<key>`,
 *    which nothing serves. Every one of them became a broken image.
 *  - A product created from a photo had that URL copied into `products.image_url`, so the till showed
 *    a broken picture for it from then on.
 *  - The objects behind those pictures were reachable only through a static server that published a
 *    folder inside the source tree (PLT-STO-04).
 *  - After a logo changed, the sessions kept showing the previous one — whose object had just been
 *    deleted — until their cache expired.
 *
 * Over the real HTTP API of a freshly provisioned QA company, with the local driver writing to a
 * folder of its own that is removed at the end; run it as `virtex_app` too.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import sharp from 'sharp';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { StorageLinks } from '../../apps/backend/api/src/app/storage/storage-links';
import { StorageService } from '../../apps/backend/api/src/app/storage/storage.service';
import { LocalStorageStrategy } from '../../apps/backend/api/src/app/storage/strategies/local-storage.strategy';
import { asCompany } from './support/as-company';
import { runProbe, type ProbeRun } from './support/probe-run';

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

/** A small picture of one colour, as a browser would upload it. */
const picture = (format: 'png' | 'jpeg', r: number, g: number, b: number) =>
  sharp({ create: { width: 24, height: 16, channels: 3, background: { r, g, b } } })[format]().toBuffer();

/** A multipart body carrying `bytes` as the `file` field. */
function multipart(fileName: string, contentType: string, bytes: Buffer): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----virtex-verify-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { payload: Buffer.concat([head, bytes, tail]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

/** Follows a signed link as a browser's `<img>` does: no session, no token, nothing but the link. */
async function follow(app: NestFastifyApplication, link: string) {
  const { pathname, search } = new URL(link);
  return app.getHttpAdapter().getInstance().inject({ method: 'GET', url: `${pathname}${search}` });
}

const SIGNED_LINK = /^https?:\/\/[^/]+\/api\/v1\/storage\/objects\?key=[A-Za-z0-9_-]+&expires=\d+&signature=[A-Za-z0-9_-]{43}$/;

async function main(run: ProbeRun): Promise<number> {
  // The local driver's folder, this run's own: nothing is written into the checkout. Set before the
  // application is loaded — its configuration is validated when the module is imported — and then
  // read back from the driver, so the checks below look where the objects really are. It is removed
  // however the run ends, an application that never booted included.
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'virtex-verify-storage-'));
  process.env['STORAGE_LOCAL_DIR'] = storageDir;
  try {
    await verify(run, storageDir);
  } finally {
    fs.rmSync(storageDir, { recursive: true, force: true });
  }

  console.log(failures.length ? `\n✗ ${failures.length} check(s) failed` : '\n✓ pictures are kept as keys and shown through signed links');
  return failures.length ? 1 : 0;
}

async function verify(run: ProbeRun, storageDir: string): Promise<void> {
  // A `require`, not `import()`: under `nodenext` a dynamic import stays native and loads no `.ts`.
  const { bootApplication, qaCompanySession } = require('./support/qa-company-session') as typeof import('./support/qa-company-session');
  const stored = (key: string | null | undefined) => Boolean(key) && fs.existsSync(path.join(storageDir, key as string));
  /** The bytes the store holds under `key`: what a link must serve, byte for byte. */
  const storedBytes = (key: string | null | undefined) => (stored(key) ? fs.readFileSync(path.join(storageDir, key as string)) : Buffer.alloc(0));

  const app = await bootApplication();
  const links = app.get(StorageLinks);
  try {
    const driver = app.get(StorageService);
    check(
      'the local driver stores in this run’s own folder',
      driver instanceof LocalStorageStrategy && driver.root === path.resolve(storageDir),
      driver instanceof LocalStorageStrategy ? driver.root : driver.constructor.name,
    );
    const company = await qaCompanySession(app, run, 'Imagenes');
    check('a company is provisioned and its owner signs in', company.signedIn, company.organizationId);
    // Read as the company, whose members and own row these are: its memberships are under its
    // policies (`user_organizations`), as every company table is.
    const [owner] = await company.query<{ id: string }>(
      `SELECT u.id FROM users u JOIN user_organizations uo ON uo.user_id = u.id WHERE uo.organization_id = $1 LIMIT 1`,
      [company.organizationId],
    );

    // ── Nothing serves a folder any more ──────────────────────────────────────────────────
    const server = app.getHttpAdapter().getInstance();
    const legacy = await server.inject({ method: 'GET', url: '/uploads/avatars/1789000000003-0123456789abcdef.jpg' });
    check('no static server answers the old upload paths', legacy.statusCode === 404, String(legacy.statusCode));

    // ── A person's photo ──────────────────────────────────────────────────────────────────
    const firstPhoto = await picture('png', 200, 30, 30);
    const upload = multipart('Foto.PNG', 'image/png', firstPhoto);
    const uploaded = await company.call('POST', '/api/v1/users/profile/avatar', upload.payload, upload.headers);
    const uploadedLink = uploaded.json<{ avatarUrl?: string }>().avatarUrl ?? '';
    check('an uploaded photo answers with a signed link', uploaded.statusCode === 201 && SIGNED_LINK.test(uploadedLink), `${uploaded.statusCode} ${uploadedLink.slice(0, 90)}`);

    const [{ avatar_storage_key: avatarKey, avatarUrl: avatarColumn }] = await company.query<{ avatar_storage_key: string; avatarUrl: string | null }>(
      `SELECT avatar_storage_key, "avatarUrl" FROM users WHERE id = $1`,
      [owner.id],
    );
    // An opaque photo is rewritten as a JPEG before it is kept, whatever it was sent as
    // (`UPLOAD_POLICIES.avatar`), and its key ends in the extension of what is kept.
    check(
      'the row keeps the key, under the person’s own prefix, and no URL',
      typeof avatarKey === 'string' && avatarKey.startsWith(`avatars/${owner.id}/`) && avatarKey.endsWith('.jpg') && avatarColumn === null,
      `${avatarKey} / ${avatarColumn}`,
    );
    check('the object is in the store', stored(avatarKey));
    const keptPhoto = await sharp(storedBytes(avatarKey)).metadata().catch(() => null);
    check(
      'what is kept is the photo rewritten: a JPEG of the same size, with no metadata carried over',
      keptPhoto?.format === 'jpeg' && keptPhoto.width === 24 && keptPhoto.height === 16 && !keptPhoto.exif && !keptPhoto.icc,
      keptPhoto ? `${keptPhoto.format} ${keptPhoto.width}×${keptPhoto.height}` : 'unreadable',
    );

    const session = await company.call('GET', '/api/v1/auth/session');
    const sessionBody = session.body;
    const sessionUser = (session.json<{ user?: { avatarUrl?: string } }>().user ?? session.json<{ avatarUrl?: string }>()) as { avatarUrl?: string };
    check('the session shows the photo as a signed link', SIGNED_LINK.test(sessionUser.avatarUrl ?? ''), (sessionUser.avatarUrl ?? '').slice(0, 90));
    check('and never sends a storage key', !/StorageKey|avatars\/[0-9a-f-]{36}\//.test(sessionBody));

    const image = await follow(app, sessionUser.avatarUrl ?? uploadedLink);
    check(
      'the link opens the photo without a session, inline, as the image type its key names',
      image.statusCode === 200 &&
        image.headers['content-type'] === 'image/jpeg' &&
        // Named by the key's last segment, in both forms (RFC 6266).
        /^inline; filename="[\w.-]+\.jpg"; filename\*=UTF-8''[\w.-]+\.jpg$/.test(String(image.headers['content-disposition'])) &&
        image.rawPayload.length > 0 &&
        image.rawPayload.equals(storedBytes(avatarKey)),
      `${image.statusCode} ${image.headers['content-type']} ${String(image.headers['content-disposition'])} ${image.rawPayload.length}B`,
    );
    check(
      'served inert: nosniff, a sandboxed CSP, cacheable privately until the link expires',
      image.headers['x-content-type-options'] === 'nosniff' &&
        image.headers['content-security-policy'] === "default-src 'none'; sandbox" &&
        /^private, max-age=\d+, immutable$/.test(String(image.headers['cache-control'])),
      `${image.headers['cache-control']}`,
    );

    const { pathname, searchParams } = new URL(uploadedLink);
    const forged = `${pathname}?key=${searchParams.get('key')}&expires=${searchParams.get('expires')}&signature=${'A'.repeat(43)}`;
    const forgedAnswer = await server.inject({ method: 'GET', url: forged });
    check('a link with a forged signature answers 404, like an object that does not exist', forgedAnswer.statusCode === 404, String(forgedAnswer.statusCode));
    const expired = await follow(app, links.objectUrl(avatarKey, Date.now() - 3 * 24 * 3_600_000));
    check(
      'one of ours past its expiry answers 403 «expired»',
      expired.statusCode === 403 && expired.body.includes('storage.link_expired'),
      `${expired.statusCode} ${expired.body.slice(0, 120)}`,
    );

    const secondPhoto = await picture('jpeg', 30, 30, 200);
    const replace = multipart('otra.jpg', 'image/jpeg', secondPhoto);
    const replaced = await company.call('POST', '/api/v1/users/profile/avatar', replace.payload, replace.headers);
    const [{ avatar_storage_key: newAvatarKey }] = await company.query<{ avatar_storage_key: string }>(`SELECT avatar_storage_key FROM users WHERE id = $1`, [owner.id]);
    check(
      'a new photo replaces the key, and the replaced object is deleted',
      replaced.statusCode === 201 && newAvatarKey !== avatarKey && stored(newAvatarKey) && !stored(avatarKey),
      `${replaced.statusCode} ${newAvatarKey}`,
    );
    const profile = await company.call('GET', '/api/v1/users/profile');
    check('the profile links the new photo at once', profile.json<{ avatarUrl?: string }>().avatarUrl === links.objectUrl(newAvatarKey), profile.json<{ avatarUrl?: string }>().avatarUrl?.slice(0, 90));
    const typedIn = await company.call('PATCH', '/api/v1/users/profile', { avatarUrl: 'https://tracker.example/pixel.gif' });
    check('a photo address cannot be typed into the profile', typedIn.statusCode === 400, `${typedIn.statusCode} ${typedIn.body.slice(0, 120)}`);

    // ── The company's logo ────────────────────────────────────────────────────────────────
    const logoBytes = await picture('png', 20, 160, 60);
    const logoUpload = multipart('logo.png', 'image/png', logoBytes);
    const logo = await company.call('POST', '/api/v1/organizations/branding/logo', logoUpload.payload, logoUpload.headers);
    const logoLink = logo.json<{ logoUrl?: string }>().logoUrl ?? '';
    const [{ logo_storage_key: logoKey }] = await company.query<{ logo_storage_key: string }>(`SELECT logo_storage_key FROM organizations WHERE id = $1`, [company.organizationId]);
    check('an uploaded logo answers with a signed link', logo.statusCode === 201 && SIGNED_LINK.test(logoLink), `${logo.statusCode} ${logoLink.slice(0, 90)}`);
    check('the row keeps the key under the company’s own prefix', typeof logoKey === 'string' && logoKey.startsWith(`logos/${company.organizationId}/`) && stored(logoKey), logoKey);
    const logoImage = await follow(app, logoLink);
    // A logo is always rewritten as a PNG (`UPLOAD_POLICIES.logo`): the link serves what was kept.
    const keptLogo = await sharp(storedBytes(logoKey)).metadata().catch(() => null);
    check(
      'the logo link opens the logo, as the PNG it was rewritten into',
      logoImage.statusCode === 200 &&
        logoImage.headers['content-type'] === 'image/png' &&
        logoImage.rawPayload.length > 0 &&
        logoImage.rawPayload.equals(storedBytes(logoKey)) &&
        keptLogo?.format === 'png' &&
        keptLogo.width === 24 &&
        keptLogo.height === 16,
      `${logoImage.statusCode} ${logoImage.headers['content-type']} ${keptLogo ? `${keptLogo.format} ${keptLogo.width}×${keptLogo.height}` : 'unreadable'}`,
    );

    const afterLogo = await company.call('GET', '/api/v1/auth/session');
    check(
      'the session shows the new logo at once — its cached copy of the company was dropped',
      afterLogo.body.includes(JSON.stringify(links.objectUrl(logoKey)).slice(1, -1)) && !/logoStorageKey|"logos\//.test(afterLogo.body),
    );
    const view = await company.call('GET', '/api/v1/organizations/branding');
    check('the branding view links it too', view.json<{ logoUrl?: string }>().logoUrl === links.objectUrl(logoKey));

    const removed = await company.call('DELETE', '/api/v1/organizations/branding/logo');
    const [{ logo_storage_key: keyAfterRemoval }] = await company.query<{ logo_storage_key: string | null }>(`SELECT logo_storage_key FROM organizations WHERE id = $1`, [company.organizationId]);
    check(
      'removing the logo clears the key and deletes the object',
      removed.statusCode === 200 && removed.json<{ logoUrl?: string | null }>().logoUrl === null && keyAfterRemoval === null && !stored(logoKey),
      `${removed.statusCode} ${keyAfterRemoval}`,
    );

    // ── A product's photo ─────────────────────────────────────────────────────────────────
    const productPhoto = multipart('producto.jpg', 'image/jpeg', await picture('jpeg', 240, 200, 20));
    const photo = await company.call('POST', '/api/v1/inventory/images', productPhoto.payload, productPhoto.headers);
    const photoId = photo.json<{ id?: string }>().id;
    check('a product photo is stored before the product exists', photo.statusCode === 201 && Boolean(photoId), `${photo.statusCode} ${photo.body.slice(0, 100)}`);

    const created = await company.call('POST', '/api/v1/inventory', { name: `QA-IMAGENES producto ${Date.now()}`, price: 100, imageIds: [photoId] });
    const product = created.json<{ id?: string; imageUrl?: string | null }>();
    check('a product created with it shows it as a signed link', created.statusCode === 201 && SIGNED_LINK.test(product.imageUrl ?? ''), `${created.statusCode} ${(product.imageUrl ?? created.body).slice(0, 100)}`);
    // `products` is a tenant table: as `virtex_app` it is read as the company, like the API reads it.
    const productRows: Array<{ image_url: string | null }> = await asCompany(app, company.organizationId, (db) =>
      db.query(`SELECT image_url FROM products WHERE id = $1`, [product.id]),
    );
    check('and no URL is copied onto the product', productRows.length === 1 && productRows[0].image_url === null, `${productRows.length} ${productRows[0]?.image_url}`);
    const shownPhoto = await follow(app, product.imageUrl ?? '');
    check('the link opens the photo', shownPhoto.statusCode === 200 && shownPhoto.headers['content-type'] === 'image/jpeg', `${shownPhoto.statusCode} ${shownPhoto.headers['content-type']}`);

    const read = await company.call('GET', `/api/v1/inventory/${product.id}`);
    check('a read of the product links it again', SIGNED_LINK.test(read.json<{ imageUrl?: string }>().imageUrl ?? ''));
    const catalogue = await company.call('GET', '/api/v1/pos/catalog');
    const tillItem = catalogue.json<Array<{ id: string; imageUrl?: string | null }>>().find((item) => item.id === product.id);
    check('the till’s catalogue links it', catalogue.statusCode === 200 && SIGNED_LINK.test(tillItem?.imageUrl ?? ''), `${catalogue.statusCode} ${(tillItem?.imageUrl ?? 'sin producto').slice(0, 90)}`);

    const typed = await company.call('POST', '/api/v1/inventory', { name: `QA-IMAGENES dirección ${Date.now()}`, price: 5, imageUrl: 'https://cdn.example/qa.jpg' });
    check('an address typed in is shown as it is', typed.statusCode === 201 && typed.json<{ imageUrl?: string }>().imageUrl === 'https://cdn.example/qa.jpg', `${typed.statusCode}`);
    const script = await company.call('POST', '/api/v1/inventory', { name: `QA-IMAGENES script ${Date.now()}`, price: 5, imageUrl: 'javascript:alert(1)' });
    check(
      'an address that is not https is refused',
      script.statusCode === 400 && script.body.includes('validation.https_url_required'),
      `${script.statusCode} ${script.body.slice(0, 120)}`,
    );
  } finally {
    await app.close();
  }
}

void runProbe('verify:stored-pictures', main);
