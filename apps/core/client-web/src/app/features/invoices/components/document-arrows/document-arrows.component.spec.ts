import { TestBed } from '@angular/core/testing';
import { DocumentArrowsComponent } from './document-arrows.component';

describe('DocumentArrowsComponent', () => {
  it('an arrow with no document that way is disabled, and the other says which way', () => {
    TestBed.configureTestingModule({ imports: [DocumentArrowsComponent] });
    const fixture = TestBed.createComponent(DocumentArrowsComponent);
    fixture.componentRef.setInput('hasNext', true);
    fixture.detectChanges();
    const moves: string[] = [];
    fixture.componentInstance.moved.subscribe((way) => moves.push(way));
    const [previous, next] = [...fixture.nativeElement.querySelectorAll('button')] as HTMLButtonElement[];

    previous.click();
    next.click();
    expect(previous.disabled).toBe(true);
    expect(moves).toEqual(['next']);
    // Icons only: each has the name a screen reader says.
    expect([previous, next].every((b) => !!b.getAttribute('aria-label'))).toBe(true);
  });
});
