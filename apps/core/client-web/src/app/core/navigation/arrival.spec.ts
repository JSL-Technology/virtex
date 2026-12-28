import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Component } from '@angular/core';
import { Arrival, splitQuery } from './arrival';
import { openSettingsSection, readSettingsFragment, settingsFragment } from './settings-address';

@Component({ template: '' })
class BlankComponent {}

describe('the address of a settings section', () => {
  it('is written and read in one place, with what the link brought', () => {
    expect(settingsFragment('organizations', { action: 'new' })).toBe('settings/organizations/new');
    const written = settingsFragment('my-profile', { data: { email_change_token: 'a+b&c' } });
    expect(readSettingsFragment(`#${written}`)).toEqual({ section: 'my-profile', action: null, data: { email_change_token: 'a+b&c' } });
  });

  it('a bare one opens Settings without choosing a section, and a fragment about something else opens nothing', () => {
    expect(readSettingsFragment(settingsFragment())).toEqual({ section: null, action: null, data: {} });
    expect(readSettingsFragment('settings-help')).toBeNull();
    expect(readSettingsFragment(null)).toBeNull();
    expect(openSettingsSection('/e/nortex/overview?x=1#settings/billing')).toBe('billing');
    expect(openSettingsSection('/e/nortex/settings/billing')).toBeNull();
  });
});

describe('Arrival', () => {
  async function at(url: string) {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', component: BlankComponent }])] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    const take = async (...names: string[]) => {
      const taken = TestBed.inject(Arrival).take(...names);
      await new Promise((done) => setTimeout(done));
      return { taken, left: router.url };
    };
    return take;
  }

  it('takes the code from the settings fragment and leaves the section open', async () => {
    const take = await at('/overview#settings/my-profile?email_change_token=abc');
    expect(await take('email_change_token')).toEqual({ taken: { email_change_token: 'abc' }, left: '/overview#settings/my-profile' });
    expect((await take('email_change_token')).taken).toEqual({});
  });

  it('leaves the screen below with its own filters, and takes nothing that is not for the section', async () => {
    const take = await at('/inventory/stock?level=out&session_id=x#settings/billing?session_id=cs_1');
    expect(await take('session_id', 'plan_change')).toEqual({ taken: { session_id: 'cs_1' }, left: '/inventory/stock?level=out&session_id=x#settings/billing' });
  });
});

describe('splitQuery', () => {
  it('keeps what is for the application out of the filters of the window', () => {
    expect(splitQuery({ step_up: 'ok', scope: 'manage_users', status: 'draft' })).toEqual({ screen: { status: 'draft' }, application: { step_up: 'ok', scope: 'manage_users' } });
    // `scope` alone is a filter like any other.
    expect(splitQuery({ scope: 'mine' })).toEqual({ screen: { scope: 'mine' }, application: {} });
  });
});
