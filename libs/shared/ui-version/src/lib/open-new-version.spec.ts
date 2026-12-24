import { APP_BASE_HREF, DOCUMENT } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withNavigationErrorHandler } from '@angular/router';
import { openNewVersion } from './open-new-version';

@Component({ template: '' })
class HomeComponent {}

/** A tab that stays open while a version is published. */
describe('openNewVersion', () => {
  const chrome = 'Failed to fetch dynamically imported module: https://app.example.do/chunk-OLD.js';
  let assign: jest.Mock;
  let fetch: jest.Mock;

  async function open(failure: string, served: () => Promise<unknown>) {
    assign = jest.fn();
    fetch = jest.fn(served);
    const script = { getAttribute: () => 'main-AAAAAAAA.js' };
    // The page as this version was served; the rest of it is jsdom's.
    const page = new Proxy(document, {
      get(target, key) {
        if (key === 'location') return { assign, href: 'https://app.example.do/pos/' };
        if (key === 'defaultView') return { fetch };
        if (key === 'querySelector') return (selector: string) => (selector.includes('module') ? script : target.querySelector(selector));
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: APP_BASE_HREF, useValue: '/pos/' },
        provideRouter(
          [
            { path: '', component: HomeComponent },
            { path: 'invoices', loadComponent: () => Promise.reject(new TypeError(failure)) },
          ],
          withNavigationErrorHandler(openNewVersion),
        ),
        { provide: DOCUMENT, useValue: page },
      ],
    });
    await TestBed.inject(Router).navigateByUrl('/invoices?state=open').catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve));
  }
  const serves = (main: string, ok = true) => () => Promise.resolve({ ok, text: () => Promise.resolve(`<script src="${main}" type="module"></script>`) });

  it.each([
    ['Chrome', chrome],
    ['Firefox', 'error loading dynamically imported module: https://app.example.do/chunk-OLD.js'],
    ['Safari', 'Importing a module script failed.'],
  ])('opens the screen that was asked for in the new version (%s)', async (_browser, message) => {
    await open(message, serves('main-BBBBBBBB.js'));
    expect(assign).toHaveBeenCalledWith('/pos/invoices?state=open');
  });

  it('does not reload when the version is the same, however many times it fails', async () => {
    await open(chrome, serves('main-AAAAAAAA.js'));
    expect(fetch).toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('does not reload without network: a till could not come back', async () => {
    await open(chrome, () => Promise.reject(new TypeError('Failed to fetch')));
    expect(assign).not.toHaveBeenCalled();
  });

  it('does not reload while the server answers with an error', async () => {
    await open(chrome, serves('main-BBBBBBBB.js', false));
    expect(assign).not.toHaveBeenCalled();
  });

  it('leaves any other failure of a screen as it was', async () => {
    await open('Cannot read properties of undefined', serves('main-BBBBBBBB.js'));
    expect(fetch).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });
});
