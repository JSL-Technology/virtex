import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DocumentIntentService, handleDocumentIntents } from './document-intent.service';
import { NavigationActionsService } from './navigation-actions.service';

const asked: string[] = [];

@Component({ standalone: true, template: '' })
class DocumentPage {
  readonly route = signal<string | null>('/purchasing/orders/po-1');
  readonly loaded = signal(false);
  constructor() {
    handleDocumentIntents({ route: this.route, ready: this.loaded, actions: (id) => asked.push(id) });
  }
}

/** A row asks, the document does: with its own dialog, its own checks and its own reasons. */
describe('DocumentIntentService', () => {
  const navigation = { open: jest.fn() };
  let intents: DocumentIntentService;

  beforeEach(() => {
    asked.length = 0;
    navigation.open.mockClear();
    TestBed.configureTestingModule({ providers: [{ provide: NavigationActionsService, useValue: navigation }] });
    intents = TestBed.inject(DocumentIntentService);
  });

  it('opens the document and hands it the action once it has loaded, one time only', () => {
    intents.request('/e/acme/purchasing/orders/po-1', 'approve');
    expect(navigation.open).toHaveBeenCalledWith('/e/acme/purchasing/orders/po-1', 'preview');

    const fixture = TestBed.createComponent(DocumentPage);
    fixture.detectChanges();
    expect(asked).toEqual([]);

    fixture.componentInstance.loaded.set(true);
    fixture.detectChanges();
    fixture.detectChanges();
    expect(asked).toEqual(['approve']);
  });

  it('a document already open answers without being opened again, and another one does not', () => {
    const fixture = TestBed.createComponent(DocumentPage);
    fixture.componentInstance.loaded.set(true);
    fixture.detectChanges();
    intents.request('/purchasing/orders/po-2', 'cancel');
    intents.request('/purchasing/orders/po-1', 'send');
    fixture.detectChanges();
    expect(asked).toEqual(['send']);
  });
});
