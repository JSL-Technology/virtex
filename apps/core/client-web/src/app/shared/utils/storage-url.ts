import { environment } from '../../../environments/environment';

/**
 * Resolve a URL returned by the file storage (an avatar, a company logo) to one the browser can
 * actually load.
 *
 * Uploaded files are kept by the API and served from ITS origin at `/uploads/…` (ServeStatic with
 * `serveRoot: '/'`, so they sit at the root, NOT under the `api/v1` prefix). The value stored in the
 * database — and handed back on the user and the organization — is that root-relative path. An
 * `<img src="/uploads/…">` therefore resolves against the ORIGIN SHOWING THE PAGE, not the API: in
 * development that is the dev server (`:4200`) while the API is on `:3000`, in the desktop shell it
 * is `app://`/`file://`, and in any split-origin deployment it is the web host. None of them has the
 * file, so the image 404s — the logo and the profile photo simply never appear.
 *
 * Resolving the path against the API origin (taken from `environment.apiUrl`, which the client
 * already uses for every request) makes it load everywhere: a same-origin production build collapses
 * to the very same URL, a split-origin dev/desktop build points back at the API. Values that are
 * already absolute (an external avatar from social sign-in) and inline `data:`/`blob:` previews (a
 * freshly picked file, before it is uploaded) are returned untouched.
 */
export function storageUrl(value: string | ArrayBuffer | null | undefined): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  // Absolute URL (http(s)://, protocol-relative //) or an inline preview: leave it alone.
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(value) || /^(?:data|blob):/i.test(value)) return value;
  try {
    return new URL(value, apiOrigin()).href;
  } catch {
    return value;
  }
}

/** The origin that serves the API (and, from its root, the uploaded files). */
function apiOrigin(): string {
  const pageOrigin = typeof location !== 'undefined' ? location.origin : 'http://localhost';
  try {
    return new URL(environment.apiUrl, pageOrigin).origin;
  } catch {
    return pageOrigin;
  }
}
