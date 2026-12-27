import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../core/services/auth';
import { DialogService } from '../../../core/services/dialog.service';
import { SettingsModalComponent } from './settings-modal.component';

/** Audit 2026-12-18, R-04: nobody could tell which version a customer was looking at. */
describe('SettingsModalComponent', () => {
  function create(section = 'none') {
    TestBed.configureTestingModule({
      imports: [SettingsModalComponent],
      providers: [
        provideTranslateService(),
        provideRouter([]),
        { provide: AuthService, useValue: { hasPermissions: () => true, hasFeature: () => true, currentUser: signal(null) } },
        { provide: DialogService, useValue: {} },
        { provide: LocaleStore, useValue: { tenantContext: signal(null) } },
      ],
    });
    TestBed.inject(TranslateService).setTranslation('en', { 'settings.shell.version': 'Version {{version}}' });
    TestBed.inject(TranslateService).use('en');
    const fixture = TestBed.createComponent(SettingsModalComponent);
    fixture.componentInstance.sectionName = section;
    fixture.detectChanges();
    // The dialog is drawn over the page, outside the component.
    return document.querySelector('.sm-sidebar .sm-version');
  }

  afterEach(() => jest.restoreAllMocks());

  /** «Settings» and «My profile», one below the other in the account menu, did the same thing on a phone. */
  it.each([
    ['', true],
    ['my-profile', false],
  ])('on a phone, «%s» opens the list of sections: %s', (section, list) => {
    jest.replaceProperty(window, 'innerWidth', 320);
    create(section);
    TestBed.tick();
    expect(document.querySelector('.sm-body')?.classList.contains('sm-body--show-list')).toBe(list);
    expect(document.activeElement?.classList.contains('nav-link')).toBe(list);
  });

  it('says its version at the foot of the sections, for whoever asks for support', () => {
    jest.replaceProperty(environment, 'version', '1.4.0 (784df47)');
    expect(create()?.textContent).toBe('Version 1.4.0 (784df47)');
  });

  it('makes no version up where nothing was published', () => {
    expect(create()).toBeNull();
  });
});
