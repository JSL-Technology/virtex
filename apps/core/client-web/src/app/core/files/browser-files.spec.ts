import { HttpHeaders, HttpResponse } from '@angular/common/http';
import {
  DownloadedFile,
  FileWindow,
  OBJECT_URL_LIFETIME_MS,
  fileFromResponse,
  inertType,
  safeFileName,
  saveFile,
  showFile,
} from './browser-files';

/**
 * A window to hand the functions: the real document, with the parts of `Window` jsdom does not
 * implement (`URL.createObjectURL`, `open`) or that a test needs to see (`setTimeout`) recorded.
 */
function fakeWindow(options: { tab?: 'opens' | 'blocked' } = {}) {
  const blobs = new Map<string, Blob>();
  const revoked: string[] = [];
  const timers: Array<{ delay: number; run: () => void }> = [];
  const opened: Array<{ url: string; target: string | undefined; features: string | undefined; tab: { opener: unknown } | null }> = [];
  const clicked: Array<{ href: string; download: string; rel: string; inDocument: boolean }> = [];
  let next = 0;

  // Record each link the code clicks, and keep jsdom from trying to follow it.
  const onClick = (event: Event) => {
    const link = event.target as HTMLAnchorElement;
    clicked.push({ href: link.href, download: link.download, rel: link.rel, inDocument: document.body.contains(link) });
    event.preventDefault();
  };
  document.addEventListener('click', onClick, true);

  const view = {
    document,
    URL: {
      createObjectURL: (blob: Blob) => {
        const url = `blob:http://localhost/${++next}`;
        blobs.set(url, blob);
        return url;
      },
      revokeObjectURL: (url: string) => revoked.push(url),
    },
    setTimeout: (run: () => void, delay: number) => timers.push({ run, delay }),
    open: (url: string, target?: string, features?: string) => {
      const tab = options.tab === 'blocked' ? null : { opener: view as unknown };
      opened.push({ url, target, features, tab });
      return tab;
    },
  };
  return {
    view: view as unknown as FileWindow,
    blobs,
    revoked,
    timers,
    opened,
    clicked,
    runTimers: () => timers.splice(0).forEach(({ run }) => run()),
    dispose: () => document.removeEventListener('click', onClick, true),
  };
}

const file = (type: string, fileName = 'factura.pdf'): DownloadedFile => ({ blob: new Blob(['%PDF-1.7'], { type }), fileName });

describe('inertType', () => {
  it.each([
    ['image/png', 'image/png'],
    ['image/jpeg', 'image/jpeg'],
    ['image/webp', 'image/webp'],
    ['image/gif', 'image/gif'],
    ['image/avif', 'image/avif'],
    ['application/pdf', 'application/pdf'],
    ['Application/PDF; name="x"', 'application/pdf'],
  ])('shows %s as %s', (type, inert) => {
    expect(inertType(type)).toBe(inert);
  });

  it.each(['text/html', 'image/svg+xml', 'application/xml', 'text/xml', 'application/xhtml+xml', 'application/octet-stream', 'text/plain', '', null, undefined])(
    'does not show %p',
    (type) => {
      expect(inertType(type)).toBeNull();
    },
  );
});

describe('safeFileName', () => {
  it('keeps the whole name and makes its separators plain', () => {
    expect(safeFileName('2026/0001.pdf')).toBe('2026_0001.pdf');
    expect(safeFileName('..\\..\\etc\\passwd')).toBe('.._.._etc_passwd');
  });

  it('drops control and bidirectional characters, so a name reads as what it is', () => {
    expect(safeFileName('factura‮fdp.exe')).toBe('facturafdp.exe');
    expect(safeFileName('a\u0000b\u0007c\u0085.txt')).toBe('abc.txt');
    expect(safeFileName('⁦nombre⁩.pdf')).toBe('nombre.pdf');
  });

  it('writes accents one way and keeps them', () => {
    expect(safeFileName('Declaración.txt')).toBe('Declaración.txt');
    expect(safeFileName('Año «2026».csv')).toBe('Año «2026».csv');
  });

  it('cuts a long name at 255 characters, not 255 UTF-16 units', () => {
    expect(Array.from(safeFileName('😀'.repeat(300)))).toHaveLength(255);
  });

  it('falls back when nothing is left', () => {
    expect(safeFileName('')).toBe('file');
    expect(safeFileName(null)).toBe('file');
    expect(safeFileName(' ‮ ')).toBe('file');
    expect(safeFileName('..')).toBe('file');
    expect(safeFileName('.', 'documento')).toBe('documento');
  });
});

describe('fileFromResponse', () => {
  const response = (headers: Record<string, string>, body: Blob | null = new Blob(['x'])) =>
    new HttpResponse<Blob>({ body, headers: new HttpHeaders(headers) });

  it('names the file as the API did, exactly', () => {
    const received = response({
      'Content-Disposition': "attachment; filename=\"Declaraci_n.txt\"; filename*=UTF-8''Declaraci%C3%B3n.txt",
    });
    expect(fileFromResponse(received, 'return.txt').fileName).toBe('Declaración.txt');
  });

  it('falls back when the response names nothing', () => {
    expect(fileFromResponse(response({}), 'export.csv').fileName).toBe('export.csv');
  });

  it('holds an empty file when the body is missing', () => {
    expect(fileFromResponse(response({}, null), 'export.csv').blob.size).toBe(0);
  });
});

describe('saveFile', () => {
  it('saves through a link in the document, under a safe name, and frees the URL only later', () => {
    const fake = fakeWindow();
    try {
      const saved = file('application/octet-stream', 'datos/2026.zip');
      saveFile(saved, fake.view);

      expect(fake.clicked).toEqual([{ href: 'blob:http://localhost/1', download: 'datos_2026.zip', rel: 'noopener', inDocument: true }]);
      expect(fake.blobs.get('blob:http://localhost/1')).toBe(saved.blob);
      expect(document.querySelectorAll('a[download]')).toHaveLength(0);
      // A download starts after the click returns: revoking now would cancel it in Firefox.
      expect(fake.revoked).toEqual([]);
      expect(fake.timers.map(({ delay }) => delay)).toEqual([OBJECT_URL_LIFETIME_MS]);
      fake.runTimers();
      expect(fake.revoked).toEqual(['blob:http://localhost/1']);
    } finally {
      fake.dispose();
    }
  });
});

describe('showFile', () => {
  it.each(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'])(
    'shows %s in a tab with no way back to this page',
    (type) => {
      const fake = fakeWindow();
      try {
        expect(showFile(file(type), fake.view)).toBe('shown');
        expect(fake.opened).toHaveLength(1);
        expect(fake.opened[0].target).toBe('_blank');
        expect(fake.opened[0].tab?.opener).toBeNull();
        expect(fake.blobs.get(fake.opened[0].url)?.type).toBe(type);
        expect(fake.clicked).toEqual([]);
        expect(fake.timers.map(({ delay }) => delay)).toEqual([OBJECT_URL_LIFETIME_MS]);
      } finally {
        fake.dispose();
      }
    },
  );

  it('gives the tab the bare inert type, without the parameters the file came with', () => {
    const fake = fakeWindow();
    try {
      expect(showFile(file('application/pdf;name=x'), fake.view)).toBe('shown');
      expect(fake.blobs.get(fake.opened[0].url)?.type).toBe('application/pdf');
    } finally {
      fake.dispose();
    }
  });

  it.each(['text/html', 'text/html;charset=utf-8', 'image/svg+xml', 'application/xml', 'application/octet-stream', ''])(
    'never shows %p: it is saved, so nothing in it runs as this application',
    (type) => {
      const fake = fakeWindow();
      try {
        expect(showFile(file(type, 'factura.pdf'), fake.view)).toBe('saved');
        expect(fake.opened).toEqual([]);
        expect(fake.clicked).toHaveLength(1);
        expect(fake.clicked[0].download).toBe('factura.pdf');
      } finally {
        fake.dispose();
      }
    },
  );

  it('saves the file instead when the browser refuses the tab, and frees the unused URL at once', () => {
    const fake = fakeWindow({ tab: 'blocked' });
    try {
      expect(showFile(file('application/pdf'), fake.view)).toBe('saved_instead');
      expect(fake.opened).toHaveLength(1);
      expect(fake.revoked).toEqual([fake.opened[0].url]);
      expect(fake.clicked).toHaveLength(1);
      expect(fake.clicked[0].download).toBe('factura.pdf');
    } finally {
      fake.dispose();
    }
  });
});
