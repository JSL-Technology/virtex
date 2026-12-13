import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthorityConductCardComponent } from './authority-conduct-card.component';
import { AuthorityEnvironment, AuthoritySuspension, SubmissionForReview } from '../../data/fiscal-settings.service';
import { DialogService } from '../../../../core/services/dialog.service';
import { environment } from '../../../../../environments/environment';

/**
 * The company's dealings with its authority (audit 2026-12-13): the environment, chosen through
 * its own re-authenticated route and confirmed first; a suspended exchange, with the authority's
 * words and a way to resume; the documents a person has to review.
 */
describe('AuthorityConductCardComponent', () => {
  let fixture: ComponentFixture<AuthorityConductCardComponent>;
  let httpMock: HttpTestingController;
  let confirmed = true;
  const regime = `${environment.apiUrl}/einvoicing/regime`;
  const dialog = { confirm: jest.fn(async () => confirmed) };

  const create = (
    view: AuthorityEnvironment,
    suspension: AuthoritySuspension | null = null,
    review: SubmissionForReview[] = [],
    readonly = false,
  ) => {
    fixture = TestBed.createComponent(AuthorityConductCardComponent);
    fixture.componentRef.setInput('readonly', readonly);
    fixture.detectChanges();
    httpMock.expectOne(`${regime}/environment`).flush(view);
    httpMock.expectOne(`${regime}/authority/suspension`).flush({ suspension });
    httpMock.expectOne(`${regime}/submissions/review`).flush(review);
    fixture.detectChanges();
  };
  const reload = () => {
    httpMock.expectOne(`${regime}/environment`).flush({ environment: 'PRODUCTION', offered: ['TEST', 'CERTIFICATION', 'PRODUCTION'] });
    httpMock.expectOne(`${regime}/authority/suspension`).flush({ suspension: null });
    httpMock.expectOne(`${regime}/submissions/review`).flush([]);
  };
  const dominican: AuthorityEnvironment = { environment: 'TEST', offered: ['TEST', 'CERTIFICATION', 'PRODUCTION'] };

  beforeEach(async () => {
    confirmed = true;
    dialog.confirm.mockClear();
    await TestBed.configureTestingModule({
      imports: [AuthorityConductCardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: DialogService, useValue: dialog }],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('offers every environment of the market, pre-certification included', () => {
    create(dominican);
    const options = [...fixture.nativeElement.querySelectorAll('input[type="radio"]')] as HTMLInputElement[];
    expect(options.map((o) => o.value)).toEqual(['TEST', 'CERTIFICATION', 'PRODUCTION']);
    expect(options.find((o) => o.checked)?.value).toBe('TEST');
  });

  it('says what the environment the company is in cannot do (A-04)', () => {
    create({
      environment: 'CERTIFICATION',
      offered: dominican.offered,
      limitations: { CERTIFICATION: ['einvoicing.do.certification_no_directory'] },
    });
    const note = fixture.nativeElement.querySelector('.authority-note') as HTMLElement;
    expect(note.getAttribute('role')).toBe('note');
    expect(note.textContent).toContain('einvoicing.do.certification_no_directory');
  });

  it('shows no limitation of another environment', () => {
    create({ ...dominican, limitations: { CERTIFICATION: ['einvoicing.do.certification_no_directory'] } });
    expect(fixture.nativeElement.querySelector('.authority-note')).toBeNull();
  });

  it('moves to production only once confirmed, through its own route', async () => {
    create(dominican);
    await fixture.componentInstance.choose('PRODUCTION');
    expect(dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'settings.fiscal.authority.to_production', variant: 'warning' }));
    const saved = httpMock.expectOne((r) => r.url === `${regime}/environment` && r.method === 'PUT');
    expect(saved.request.body).toEqual({ environment: 'PRODUCTION' });
    saved.flush({ environment: 'PRODUCTION', offered: dominican.offered });
    reload();
    expect(fixture.componentInstance.environment()).toBe('PRODUCTION');
  });

  it('changes nothing when the change is not confirmed', async () => {
    create(dominican);
    confirmed = false;
    await fixture.componentInstance.choose('PRODUCTION');
    httpMock.expectNone((r) => r.method === 'PUT');
  });

  it("shows a suspended exchange with the authority's words, and resumes it", async () => {
    create(
      { environment: 'PRODUCTION', offered: dominican.offered },
      { since: '2026-12-13T10:00:00Z', environment: 'PRODUCTION', certificateId: 'c-1', reason: 'El RNC no está delegado.' },
    );
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('El RNC no está delegado.');
    await fixture.componentInstance.resume();
    httpMock.expectOne((r) => r.url === `${regime}/authority/resume` && r.method === 'POST').flush({ requeued: 3 });
    reload();
  });

  it('lists the documents to review and retries one', () => {
    const row = {
      id: 's-1', invoiceId: 'i-1', posSaleId: null, posSaleReturnId: null, fiscalNumber: 'E310000000001', documentType: 'E31',
      status: 'SENT', environment: 'PRODUCTION', lastError: 'einvoicing.submission_verdict_overdue', messages: ['Sin veredicto'],
      statusPolls: 20, reviewRequiredAt: '2026-12-13T10:00:00Z', sentAt: '2026-12-10T10:00:00Z',
    } as SubmissionForReview;
    create({ environment: 'PRODUCTION', offered: dominican.offered }, null, [row]);
    expect(fixture.nativeElement.textContent).toContain('E310000000001');
    fixture.componentInstance.retry(row);
    httpMock.expectOne((r) => r.url === `${regime}/submissions/s-1/retry` && r.method === 'POST').flush({});
    reload();
  });

  it('cannot be changed without the edit permission', () => {
    create(dominican, { since: '2026-12-13T10:00:00Z', environment: 'TEST', certificateId: null, reason: null }, [], true);
    expect((fixture.nativeElement.querySelector('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('[role="alert"] button')).toBeNull();
  });

  it('shows nothing in a market whose regime the product does not operate', () => {
    create({ environment: 'CERTIFICATION', offered: [] });
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
  });
});
