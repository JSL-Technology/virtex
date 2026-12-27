import type { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { LocaleStore } from './locale.store';

/**
 * Tells the server which language this screen is in.
 *
 * Until the person has a stored preference, the server answers in `Accept-Language`, and the browser
 * fills that in with its own: somebody reading VIRTEX in Spanish on a computer set up in English got
 * the server's part of every screen —the names of the address fields, the reason a document was
 * refused— in English. The language on the screen is the one its reader chose or was sent to.
 */
export const readerLanguageInterceptor: HttpInterceptorFn = (request, next) =>
  next(request.clone({ setHeaders: { 'Accept-Language': inject(LocaleStore).language() } }));
