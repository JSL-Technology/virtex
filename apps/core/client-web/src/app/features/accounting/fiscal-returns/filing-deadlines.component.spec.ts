import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../../core/services/auth';
import { NotificationService } from '../../../core/services/notification';
import { VX_CALENDAR_TODAY } from '../../../shared/components/date/calendar-today';
import { CompanyDeadline, FilingCalendar, FilingCalendarService, FilingObligation } from '../data/filing-calendar.service';
import { FilingDeadlinesComponent } from './filing-deadlines.component';

const deadline = (overrides: Partial<CompanyDeadline> = {}): CompanyDeadline => ({
  obligation: 'IT-1',
  name: 'IT-1',
  authority: 'DGII',
  period: '2026-11',
  periodEnd: '2026-11-30',
  dueOn: '2026-12-21',
  movedFrom: '2026-12-20',
  provisional: false,
  legalBasis: 'Código Tributario, art. 353',
  filing: 'IT-1',
  status: 'PENDING',
  filed: null,
  dispensation: null,
  ...overrides,
});

const obligation = (overrides: Partial<FilingObligation> = {}): FilingObligation => ({
  code: 'IT-1',
  name: 'IT-1',
  authority: 'DGII',
  frequency: 'MONTHLY',
  audience: 'ALL',
  applies: true,
  answered: false,
  ...overrides,
});

describe('FilingDeadlinesComponent', () => {
  let service: { between: jest.Mock; decide: jest.Mock; remindOn: jest.Mock; markFiled: jest.Mock; unmark: jest.Mock };

  function create(calendar: Partial<FilingCalendar> = {}, permitted = true) {
    const answer: FilingCalendar = { maintained: true, today: '2026-12-20', obligations: [obligation()], deadlines: [deadline()], reminderDays: [7, 1, 0], ...calendar };
    service = {
      between: jest.fn().mockReturnValue(of(answer)),
      decide: jest.fn().mockReturnValue(of(undefined)),
      remindOn: jest.fn().mockReturnValue(of(undefined)),
      markFiled: jest.fn().mockReturnValue(of(undefined)),
      unmark: jest.fn().mockReturnValue(of(undefined)),
    };
    TestBed.configureTestingModule({
      imports: [FilingDeadlinesComponent],
      providers: [
        { provide: FilingCalendarService, useValue: service },
        { provide: NotificationService, useValue: { showSuccess: jest.fn(), showHttpError: jest.fn() } },
        { provide: AuthService, useValue: { hasPermissions: () => permitted } },
        { provide: VX_CALENDAR_TODAY, useValue: () => '2026-12-20' },
      ],
    });
    const fixture = TestBed.createComponent(FilingDeadlinesComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    return { component: fixture.componentInstance, fixture, element };
  }

  it('asks for the weeks around the company\'s own today', () => {
    create();
    expect(service.between).toHaveBeenCalledWith('2026-11-05', '2027-03-30');
  });

  it('draws nothing in a market whose deadlines are not kept', () => {
    const { element } = create({ maintained: false, deadlines: [], obligations: [] });
    expect(element.querySelector('section')).toBeNull();
  });

  it('says how far each deadline is, and hides what was filed until it is asked for', () => {
    const filed = deadline({ obligation: '606', name: '606', dueOn: '2026-12-15', status: 'FILED', filed: { on: '2026-12-14', reference: 'A-1', withFile: true } });
    const { component, fixture, element } = create({ deadlines: [filed, deadline(), deadline({ obligation: 'TSS', dueOn: '2026-12-18', status: 'OVERDUE' })] });
    expect(component.deadlines().map(({ obligation: code }) => code)).toEqual(['IT-1', 'TSS']);
    expect(component.distance(deadline())).toEqual({ key: 'filing_deadlines.when.tomorrow', params: {} });
    expect(component.distance(deadline({ dueOn: '2026-12-18' }))).toEqual({ key: 'filing_deadlines.when.days_ago', params: { count: 2 } });

    component.showSettled.set(true);
    fixture.detectChanges();
    expect(component.deadlines()).toHaveLength(3);
    expect(element.textContent).toContain('A-1');
    // Its acknowledgement is on the file the product made: it is undone there, not here.
    expect(element.textContent).not.toContain('filing_deadlines.unmark');
  });

  it('names every kind of period', () => {
    const { component } = create();
    expect(component.period('2026-B6')).toEqual({ key: 'filing_deadlines.period.bimester', params: { year: '2026', number: '6' } });
    expect(component.period('2026-Q4').key).toBe('filing_deadlines.period.quarter');
    expect(component.period('2026-C3').key).toBe('filing_deadlines.period.four_months');
    expect(component.period('2026-S2').key).toBe('filing_deadlines.period.semester');
    expect(component.period('2026')).toEqual({ key: 'filing_deadlines.period.year', params: { year: '2026' } });
    expect(component.period('2026-11').key).toBe('filing_deadlines.period.month');
  });

  it('marks a return as filed with the day and the acknowledgement, and tells whoever shows it', () => {
    const { component } = create();
    const changed = jest.fn();
    component.changed.subscribe(changed);
    component.startMarking(deadline());
    component.update({ reference: '  12345  ' });
    component.confirmMarking(deadline());
    expect(service.markFiled).toHaveBeenCalledWith(expect.objectContaining({ obligation: 'IT-1', period: '2026-11' }), '2026-12-20', '12345');
    expect(component.marking()).toBeNull();
    expect(changed).toHaveBeenCalled();
    expect(service.between).toHaveBeenCalledTimes(2);
  });

  it('asks what only the company can answer, and lets it go back to what its country says', () => {
    const question = obligation({ code: 'IR-17', name: 'IR-17', audience: 'CHOICE', applies: null });
    const { component, element } = create({ obligations: [obligation(), question] });
    expect(component.unanswered()).toEqual([question]);
    expect(element.querySelector('.fd__questions')?.textContent).toContain('IR-17');
    component.answer(question, 'yes');
    expect(service.decide).toHaveBeenLastCalledWith('IR-17', true);
    component.answer(question, 'auto');
    expect(service.decide).toHaveBeenLastCalledWith('IR-17', null);
    expect(component.answerOf(obligation({ answered: true, applies: false }))).toBe('no');
    expect(component.automaticKey(question)).toBe('filing_deadlines.answer.unanswered');
  });

  it('keeps a reminder the company chose even if it is not one of those offered', () => {
    const { component } = create({ reminderDays: [20, 1] });
    expect(component.reminderOptions().filter(({ chosen }) => chosen).map(({ days }) => days)).toEqual([20, 1]);
    component.toggleReminder(20, false);
    expect(service.remindOn).toHaveBeenLastCalledWith([1]);
    component.toggleReminder(7, true);
    expect(service.remindOn).toHaveBeenLastCalledWith([20, 1, 7]);
  });

  it('offers no change to who may only read', () => {
    const { element } = create({ obligations: [obligation({ audience: 'CHOICE', applies: null })] }, false);
    expect(element.querySelector('.fd__questions')).toBeNull();
    expect(element.querySelector('tbody button')).toBeNull();
    expect(element.querySelector('fieldset')?.disabled).toBe(true);
  });

  it('says the deadlines could not be read instead of showing none', () => {
    const { component, fixture, element } = create();
    service.between.mockReturnValue(throwError(() => new Error('offline')));
    component.load();
    fixture.detectChanges();
    expect(element.querySelector('[role="alert"]')).not.toBeNull();
  });
});
