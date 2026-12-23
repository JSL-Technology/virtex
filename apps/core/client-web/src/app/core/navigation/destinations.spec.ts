import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { DESTINATIONS, opensOneRecord, type Destination, type DestinationType } from '@virtex/shared/types';
import { ROUTE_INDEX, resolveRoute } from '../modules/module-registry';
import { MOVED_ROUTES } from '../modules/moved-routes';
import { AuthService } from '../services/auth';
import { SETTINGS_SECTIONS } from '../../features/settings/shell';
import { OpensDirective, RecordLinkDirective } from '../../shared/components/record-link';
import { authServiceMock } from '../../../testing/service-mocks';
import { Destinations } from './destinations.service';
import { CAN_OPEN_SETTINGS } from './settings-access';
import { readSettingsFragment } from './settings-address';

const TYPES = Object.keys(DESTINATIONS) as DestinationType[];
const APP = join(__dirname, '../..');

/** The source of the screen a route loads, read from the manifest that declares it: its class and its template. */
function sourceOf(load: () => unknown): string {
  const file = /(?:import|require)\(['"`]([^'"`]+)['"`]\)/.exec(load.toString())?.[1];
  if (!file) throw new Error(`cannot tell which screen ${load.toString()} loads`);
  return readFileSync(`${join(APP, 'core/modules/manifests', file)}.ts`, 'utf8');
}

/**
 * Everything the server can send somebody to opens (auditoría V-34).
 *
 * The audit found an entry's approval that opened «Page not found», a «Review» that did nothing and
 * eleven help articles pointing at screens that had moved. The server now names what it is about and
 * the catalogue is the only list of addresses, so walking the catalogue walks all of them.
 */
describe('the catalogue of destinations', () => {
  const screens = TYPES.filter((type) => DESTINATIONS[type].startsWith('/'));
  const sections = TYPES.filter((type) => DESTINATIONS[type].startsWith('#'));

  it.each(screens)('%s is a screen the product has, at its own address', (type) => {
    const path = DESTINATIONS[type].split('?')[0].replace(':id', '7a5f3c0e');
    const match = resolveRoute(path);
    expect({ path, screen: match?.entry.path ?? null }).toEqual({ path, screen: expect.any(String) });
    expect(MOVED_ROUTES.map((moved) => moved.from)).not.toContain(path);
    // A fixed address must not fall into a pattern of its neighbour: `/invoices/new` is not an invoice.
    if (!path.includes('7a5f3c0e')) expect(match?.entry.path).toBe(path);
  });

  it.each(screens.filter((type) => DESTINATIONS[type].includes('?')))('%s carries only what its screen reads', (type) => {
    const [path, query] = DESTINATIONS[type].split('?');
    const entry = resolveRoute(path)?.entry;
    const source = sourceOf(entry?.route.load ?? (() => null));
    for (const name of new URLSearchParams(query).keys()) {
      const reads = new RegExp(`\\b${name} = input|alias: '${name}'|query(?:ParamMap|Params)?\\??\\.?(?:get\\()?\\[?['"\`]${name}['"\`]|\\.get\\(['"\`]${name}['"\`]\\)`);
      expect({ type, name, reads: reads.test(source) }).toEqual({ type, name, reads: true });
    }
  });

  it.each(sections)('%s is a section settings has', (type) => {
    const section = readSettingsFragment(DESTINATIONS[type])?.section;
    expect(SETTINGS_SECTIONS.map((one) => one.id)).toContain(section);
  });

  it('walks every screen the manifests declare without repeating one', () => {
    expect(new Set(ROUTE_INDEX.map((entry) => entry.path)).size).toBe(ROUTE_INDEX.length);
    expect(TYPES.length).toBeGreaterThan(40);
  });
});

@Component({
  imports: [OpensDirective, RecordLinkDirective],
  template: `
    <a class="does" [appOpens]="about">Abrir</a>
    <a class="names" [appRecordLink]="about">F-1</a>
  `,
})
class LinksComponent {
  about: Destination | { type: string; id?: string } = { type: 'invoice', id: 'f 1' };
}

@Component({ template: '' })
class BlankComponent {}

describe('Destinations', () => {
  async function setup(held: string[], openSettings = true) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: BlankComponent }]),
        { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions: held }) },
        { provide: CAN_OPEN_SETTINGS, useValue: () => openSettings },
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/e/nortex/inventory/stock?level=out');
    return { router, destinations: TestBed.inject(Destinations) };
  }

  it('opens a record in the company in use', async () => {
    const { router, destinations } = await setup(['*']);
    expect(await destinations.open({ type: 'workflow_task', id: 't-1' })).toBe(true);
    expect(router.url).toBe('/e/nortex/workflow-tasks?task=t-1');
  });

  it('opens settings over the screen that is showing, with its filters', async () => {
    const { router, destinations } = await setup(['*']);
    await destinations.open({ type: 'settings_users' });
    expect(router.url).toBe('/e/nortex/inventory/stock?level=out#settings/users');
    expect(destinations.isOpen({ type: 'settings_users' })).toBe(true);
    expect(destinations.isOpen({ type: 'settings_billing' })).toBe(false);
  });

  it('a name this version does not know, or a record without its identifier, opens nothing', async () => {
    const { router, destinations } = await setup(['*']);
    for (const about of [{ type: 'from_the_future', id: 'x' }, { type: 'invoice' }, { type: 'manual', id: null }, null]) {
      expect(destinations.canOpen(about)).toBe(false);
      expect(await destinations.open(about)).toBe(false);
    }
    expect(router.url).toBe('/e/nortex/inventory/stock?level=out');
  });

  it('offers it only to whoever can open it: the name stays, the action goes', async () => {
    const { destinations } = await setup(['products:view'], false);
    expect(destinations.canOpen({ type: 'invoice', id: 'x' })).toBe(false);
    expect(destinations.canOpen({ type: 'settings_users' })).toBe(false);
    const fixture = TestBed.createComponent(LinksComponent);
    fixture.detectChanges();
    const [does, names] = ['.does', '.names'].map((one) => (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>(one));
    expect([does?.hidden, does?.getAttribute('href')]).toEqual([true, null]);
    expect([names?.hidden, names?.textContent, names?.getAttribute('href')]).toEqual([false, 'F-1', null]);
  });

  it('and links it for whoever can', async () => {
    await setup(['*']);
    const fixture = TestBed.createComponent(LinksComponent);
    fixture.detectChanges();
    for (const link of (fixture.nativeElement as HTMLElement).querySelectorAll('a')) {
      expect([link.hidden, link.getAttribute('href')]).toEqual([false, '/e/nortex/invoices/f%201']);
    }
  });
});
