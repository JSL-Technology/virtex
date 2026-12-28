import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { environment } from '../../../../../environments/environment';
import * as files from '../../../../core/files/browser-files';
import { AuthService } from '../../../../core/services/auth';
import { NotificationService } from '../../../../core/services/notification';
import { FiscalArchiveOverview } from '../../data/fiscal-settings.service';
import { FiscalArchiveCardComponent } from './fiscal-archive-card.component';

/** R-06: the company takes its electronic fiscal documents out whole, by year or by month. */
describe('FiscalArchiveCardComponent', () => {
  let fixture: ComponentFixture<FiscalArchiveCardComponent>;
  let http: HttpTestingController;
  let allowed: boolean;
  let saved: jest.SpyInstance;
  const notifications = { showHttpError: jest.fn() };
  const url = `${environment.apiUrl}/einvoicing/archive`;

  const overview: FiscalArchiveOverview = {
    retentionYears: 10,
    legalBasis: 'Código Tributario, art. 50',
    months: [
      { month: '2027-01', issued: 4, received: 0, declared: 0 },
      { month: '2026-12', issued: 31, received: 5, declared: 1 },
      { month: '2026-11', issued: 2, received: 1, declared: 0 },
    ],
  };

  const root = () => fixture.nativeElement as HTMLElement;
  const rows = () => [...root().querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('th, td.num')].map((cell) => cell.textContent?.trim()));
  const create = (answer: FiscalArchiveOverview = overview) => {
    fixture = TestBed.createComponent(FiscalArchiveCardComponent);
    fixture.detectChanges();
    http.expectOne(url).flush(answer);
    fixture.detectChanges();
  };
  const press = (element: Element | null | undefined) => {
    (element as HTMLButtonElement).click();
    fixture.detectChanges();
  };

  beforeEach(() => {
    allowed = true;
    notifications.showHttpError.mockReset();
    saved = jest.spyOn(files, 'saveFile').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      imports: [FiscalArchiveCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateService({ lang: 'es' }),
        { provide: AuthService, useValue: { hasPermissions: () => allowed } },
        { provide: NotificationService, useValue: notifications },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    http.verify();
    saved.mockRestore();
  });

  it('adds the months up by year, and lists them when asked', () => {
    create();
    expect(rows()).toEqual([['2027', '4', '0', '0'], ['2026', '33', '6', '1']]);
    const toggle = root().querySelectorAll('.archive__toggle')[1];
    press(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    // December stays December west of Greenwich.
    expect(rows().slice(2)).toEqual([[expect.stringMatching(/(diciembre|december).*2026/i), '31', '5', '1'], [expect.stringMatching(/(noviembre|november).*2026/i), '2', '1', '0']]);
    press(toggle);
    expect(rows()).toHaveLength(2);
  });

  it('saves the year under the name the server gives it, one download at a time', () => {
    create();
    press(root().querySelectorAll('.actions-column button')[1]);
    expect([...root().querySelectorAll<HTMLButtonElement>('.actions-column button')].every((button) => button.disabled)).toBe(true);
    const request = http.expectOne((sent) => sent.url === `${url}/download` && sent.params.get('period') === '2026');
    request.flush(new Blob(['PK']), { headers: { 'Content-Disposition': `attachment; filename="130456781_archivo-fiscal_2026.zip"` } });
    fixture.detectChanges();
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ fileName: '130456781_archivo-fiscal_2026.zip' }));
    expect(root().querySelector<HTMLButtonElement>('.actions-column button')?.disabled).toBe(false);
  });

  it('says why a download was refused, and lets the person try again', async () => {
    create();
    press(root().querySelector('.actions-column button'));
    http.expectOne((sent) => sent.url === `${url}/download`).flush(new Blob(['{"messageKey":"einvoicing.archive_empty_period"}'], { type: 'application/json' }), { status: 404, statusText: 'Not Found' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();
    expect(notifications.showHttpError).toHaveBeenCalledTimes(1);
    expect(saved).not.toHaveBeenCalled();
    expect(root().querySelector<HTMLButtonElement>('.actions-column button')?.disabled).toBe(false);
  });

  it('says there is nothing yet, instead of an empty table', () => {
    create({ ...overview, months: [] });
    expect(root().querySelector('table')).toBeNull();
    expect(root().textContent).toContain('settings.fiscal.archive.none');
  });

  it('asks for nothing and shows nothing to whoever could not open these documents one by one', () => {
    allowed = false;
    fixture = TestBed.createComponent(FiscalArchiveCardComponent);
    fixture.detectChanges();
    expect(root().querySelector('section')).toBeNull();
  });
});
