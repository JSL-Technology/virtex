import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { VX_CALENDAR_TODAY } from './calendar-today';
import { VxDueDateComponent } from './due-date.component';

describe('vx-due-date', () => {
  const show = (date: string, owed: boolean) => {
    TestBed.configureTestingModule({ providers: [provideTranslateService(), { provide: VX_CALENDAR_TODAY, useValue: () => '2026-12-27' }] });
    const fixture = TestBed.createComponent(VxDueDateComponent);
    fixture.componentRef.setInput('date', date);
    fixture.componentRef.setInput('owed', owed);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('.sr-only')?.textContent ?? null;
  };

  it('says it is late from the day after, in words and not only in colour', () => {
    expect(show('2026-12-26', true)).toBe('shared.due_date.overdue');
  });

  it('is not late on the day itself, nor once nothing is owed', () => {
    expect(show('2026-12-27', true)).toBeNull();
    TestBed.resetTestingModule();
    expect(show('2026-11-01', false)).toBeNull();
  });
});
