import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../../core/services/auth';
import { authServiceMock } from '../../../../testing/service-mocks';
import { RecordLinkDirective } from './record-link.directive';

@Component({
  standalone: true,
  imports: [RecordLinkDirective],
  template: `<a [appRecordLink]="link()">Caribe SRL</a>`,
})
class Host {
  readonly link = signal<string | unknown[] | null>(['/contacts/customers', 'c-1', 'edit']);
}

@Component({
  standalone: true,
  imports: [RecordLinkDirective],
  template: `
    <table><tbody>
      <tr tabindex="0" (click)="opened.push('row')" (keydown.enter)="opened.push('row')">
        <td><a [appRecordLink]="['/contacts/customers', 'c-1', 'edit']">Caribe SRL</a></td>
      </tr>
    </tbody></table>
  `,
})
class RowHost {
  readonly opened: string[] = [];
}

/** The name is information, for everybody; the link is an offer, for whoever can open it (V-06). */
describe('RecordLinkDirective', () => {
  const setup = (held: string[]) => {
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { ...authServiceMock({ user: { id: 'u1' }, permissions: held }), hasModule: () => true, hasFeature: () => true } },
      ],
    });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const anchor = () => fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
    return { fixture, anchor };
  };

  it('links to the record for whoever can open it', () => {
    const { anchor } = setup(['customers:view']);
    expect(anchor().getAttribute('href')).toBe('/contacts/customers/c-1/edit');
  });

  it('leaves the name as text for whoever cannot', () => {
    const { anchor } = setup(['inventory:view']);
    expect(anchor().getAttribute('href')).toBeNull();
    expect(anchor().textContent).toBe('Caribe SRL');
    expect(anchor().hidden).toBe(false);
  });

  it('a record that is not known yet has no link, and gets it when it is', () => {
    const { fixture, anchor } = setup(['customers:view']);
    fixture.componentInstance.link.set(['/contacts/customers', undefined, 'edit']);
    fixture.detectChanges();
    expect(anchor().getAttribute('href')).toBeNull();
    fixture.componentInstance.link.set('/contacts/customers/c-2/edit');
    fixture.detectChanges();
    expect(anchor().getAttribute('href')).toBe('/contacts/customers/c-2/edit');
  });

  it('an address no screen answers stays a link: hiding it would hide that it is broken', () => {
    const { fixture, anchor } = setup([]);
    fixture.componentInstance.link.set('/nowhere/at-all');
    fixture.detectChanges();
    expect(anchor().getAttribute('href')).toBe('/nowhere/at-all');
  });

  describe('inside a row that opens on its own click', () => {
    const press = (held: string[]) => {
      TestBed.configureTestingModule({
        imports: [RowHost],
        providers: [
          provideRouter([]),
          { provide: AuthService, useValue: { ...authServiceMock({ user: { id: 'u1' }, permissions: held }), hasModule: () => true, hasFeature: () => true } },
        ],
      });
      const fixture = TestBed.createComponent(RowHost);
      fixture.detectChanges();
      const anchor = fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
      anchor.addEventListener('click', (event) => event.preventDefault());
      anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      anchor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      return fixture.componentInstance.opened;
    };

    it('the link wins, with the mouse and with Enter', () => {
      expect(press(['customers:view'])).toEqual([]);
    });

    it('the text of whoever has no link is part of the row', () => {
      expect(press(['inventory:view'])).toEqual(['row', 'row']);
    });
  });
});
