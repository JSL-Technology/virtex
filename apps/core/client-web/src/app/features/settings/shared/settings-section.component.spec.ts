import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import type { AccountChoice } from '@virtex/shared/types';
import { of } from 'rxjs';

import { ChoicesDouble, provideChoices } from '../../../../testing/choices';
import { DialogService } from '../../../core/services/dialog.service';
import { NotificationService } from '../../../core/services/notification';
import type { RecordChoices } from '../../../shared/choices';
import { OrganizationSettingsService, type SettingsSectionView } from '../data/organization-settings.service';
import { SettingsSectionComponent } from './settings-section.component';

/** A default account is chosen among the ones the server says its field accepts (FU-47). */
describe('SettingsSectionComponent', () => {
  const view: SettingsSectionView = {
    section: 'accounting',
    accounts: {
      defaultAccountsReceivableId: { id: 'acc-1130', code: '1130', name: { es: 'Clientes' }, type: 'ASSET' },
      defaultCashOverShortAccountId: null,
    },
    acceptedTypes: { defaultAccountsReceivableId: ['ASSET'], defaultCashOverShortAccountId: ['REVENUE', 'EXPENSE'] },
    fields: {},
    defaultAccounts: {},
    defaultFields: {},
  };

  function create() {
    const choices = new ChoicesDouble();
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        provideChoices(choices),
        { provide: OrganizationSettingsService, useValue: { get: () => of(view) } },
        { provide: NotificationService, useValue: {} },
        { provide: DialogService, useValue: {} },
      ],
    });
    TestBed.overrideComponent(SettingsSectionComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(SettingsSectionComponent);
    fixture.componentRef.setInput('section', 'accounting');
    fixture.detectChanges();
    const page = fixture.componentInstance as unknown as {
      pickers: () => Record<string, RecordChoices<AccountChoice>>;
      expectedTypeOf: (field: string) => string | null;
    };
    return { choices, page };
  }

  it('asks for accounts of the types each field accepts: a cash difference falls on either side of the result', () => {
    const { choices, page } = create();
    for (const field of ['defaultAccountsReceivableId', 'defaultCashOverShortAccountId']) page.pickers()[field].page('', 50).subscribe();
    expect(choices.asked.map(({ purpose, narrowed }) => ({ purpose, ...narrowed }))).toEqual([
      { purpose: 'posting', types: ['ASSET'] },
      { purpose: 'posting', types: ['REVENUE', 'EXPENSE'] },
    ]);
    expect(page.expectedTypeOf('defaultAccountsReceivableId')).toBe('ASSET');
    expect(page.expectedTypeOf('defaultCashOverShortAccountId')).toBeNull();
  });

  it('names the saved account without asking again: the section brought it', () => {
    const { choices, page } = create();
    expect(page.pickers()['defaultAccountsReceivableId'].get('acc-1130')?.code).toBe('1130');
    expect(choices.asked).toEqual([]);
  });
});
