import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { Observable, of, throwError } from 'rxjs';
import { SearchResultGroup, SearchService } from '../../../../core/services/search.service';
import { SearchResultTextService } from '../../../../core/services/search-result-text.service';
import { AuthService } from '../../../../core/services/auth';
import { authServiceMock, routerMock } from '../../../../../testing/service-mocks';
import { GlobalSearchComponent } from './global-search.component';

/** The search of the top bar: in its place on a computer, and the whole bar on a phone (auditoría V-25). */
@Component({
  imports: [GlobalSearchComponent],
  template: `<app-global-search [compact]="compact()" [(expanded)]="expanded" /><p>Fuera</p>`,
})
class BarComponent {
  readonly compact = signal(false);
  readonly expanded = signal(false);
}

describe('GlobalSearchComponent', () => {
  const FOUND = [{ type: 'Customers', results: [{ id: '1', title: 'Panadería Sol', descriptionKey: 'x' }] }] as unknown as SearchResultGroup[];
  let fixture: ComponentFixture<BarComponent>;
  let answer: () => Observable<SearchResultGroup[]>;
  let search: jest.Mock;
  let navigate: jest.Mock;

  beforeEach(() => {
    answer = () => of(FOUND);
    search = jest.fn(() => answer());
    const router = routerMock();
    navigate = router.navigate as jest.Mock;
    TestBed.configureTestingModule({
      imports: [BarComponent, TranslateModule.forRoot()],
      providers: [
        { provide: SearchService, useValue: { search } },
        { provide: Router, useValue: router },
        { provide: AuthService, useValue: authServiceMock() },
        { provide: SearchResultTextService, useValue: { prepare: jest.fn(), title: (item: { title: string }) => item.title, describe: () => '', amount: () => '', status: () => '' } },
      ],
    });
    fixture = TestBed.createComponent(BarComponent);
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
  });
  afterEach(() => (fixture.nativeElement as HTMLElement).remove());

  const $ = (selector: string) => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(selector);
  const draw = () => {
    fixture.detectChanges();
    TestBed.tick();
  };
  const type = (text: string) => {
    const field = $('input') as HTMLInputElement;
    field.value = text;
    field.dispatchEvent(new Event('input'));
    tick(300);
    draw();
  };
  const escape = () => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(event);
    draw();
    return event;
  };
  const phone = () => {
    fixture.componentInstance.compact.set(true);
    draw();
  };

  it('en un teléfono es un botón, y al abrirlo tiene la barra entera y el cursor dentro', () => {
    phone();
    expect($('input')).toBeNull();
    $('button')?.click();
    draw();
    expect(fixture.componentInstance.expanded()).toBe(true);
    expect(document.activeElement).toBe($('input'));
  });

  it('Escape cierra primero los resultados y luego la búsqueda, y el foco vuelve a quien la abrió', fakeAsync(() => {
    phone();
    $('button')?.click();
    draw();
    type('pan');
    expect($('.results')?.textContent).toContain('Panadería Sol');

    expect(escape().defaultPrevented).toBe(true);
    expect($('.results')).toBeNull();
    expect(document.activeElement).toBe($('input'));

    escape();
    expect(fixture.componentInstance.expanded()).toBe(false);
    expect(document.activeElement).toBe($('button[aria-expanded="false"]'));
  }));

  it('sin nada abierto, Escape es de otro', () => {
    $('input')?.focus();
    expect(escape().defaultPrevented).toBe(false);
  });

  it('no volver no es «no hay»', fakeAsync(() => {
    type('nada');
    answer = () => throwError(() => new Error('sin red'));
    type('otra');
    expect($('.nothing__title')?.textContent).toBe('main.search_failed');
    answer = () => of([]);
    type('tercera');
    expect($('.nothing__title')?.textContent).toBe('main.no_results_found');
  }));

  it('un clic fuera la cierra; uno en un icono de dentro, no', fakeAsync(() => {
    type('pan');
    $('.results lucide-icon')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    draw();
    expect($('.results')).not.toBeNull();
    $('p')?.click();
    draw();
    expect($('.results')).toBeNull();
  }));

  it('Intro lleva a todos los resultados y suelta la barra; con el campo vacío no hace nada', fakeAsync(() => {
    phone();
    $('button')?.click();
    draw();
    $('input')?.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
    expect(navigate).not.toHaveBeenCalled();
    type(' pan ');
    $('input')?.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
    draw();
    expect(navigate).toHaveBeenCalledWith(['/global-search'], { queryParams: { q: 'pan' } });
    expect(fixture.componentInstance.expanded()).toBe(false);
  }));
});
