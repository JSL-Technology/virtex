import { ComponentFixture, TestBed } from '@angular/core/testing';

import { JournalEntryFormPage } from './journal-entry-form.page';
import { removeRow, shownInRows, typeInRow } from '../../../shared/forms/form-rows.testing';

describe('JournalEntryForm', () => {
  let component: JournalEntryFormPage;
  let fixture: ComponentFixture<JournalEntryFormPage>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [JournalEntryFormPage]
    })
    .compileComponents();

    fixture = TestBed.createComponent(JournalEntryFormPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('is editable until a reason to lock it is known', () => {
    expect(component.readOnly()).toBe(false);
    expect(component.entryForm.enabled).toBe(true);
  });

  // H-09: se quitaba una línea del asiento y desaparecía otra de la pantalla.
  it('takes away the line it was asked to, on screen as well as in the entry', () => {
    while (component.lines.length < 3) component.addLine();
    fixture.detectChanges();
    ['11', '22', '33'].forEach((amount, row) => typeInRow(fixture, 'debit', row, amount));

    removeRow(fixture, 'debit', 1);

    expect(shownInRows(fixture, 'debit')).toEqual(component.lines.controls.map((line) => String(line.value.debit)));
    expect(shownInRows(fixture, 'debit').slice(0, 2)).toEqual(['11', '33']);
  });

  // QA M5: an entry a document generated opened as an editable form whose «Save» did nothing.
  it('shows a locked entry for reading only, with nothing to type or save', () => {
    component.editBlockedKey.set('accounting.journal_entry_form.generated_from_document');
    (component as unknown as { lockForm(): void }).lockForm();
    fixture.detectChanges();

    expect(component.readOnly()).toBe(true);
    expect(component.entryForm.disabled).toBe(true);
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('button[type="submit"]')).toBeNull();
    expect(host.querySelector('#modificationReason')).toBeNull();
    expect(host.querySelector('.entry-locked')).not.toBeNull();
  });
});
