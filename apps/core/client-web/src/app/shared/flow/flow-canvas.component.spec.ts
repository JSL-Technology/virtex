import { ComponentRef, TemplateRef, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { FlowCanvasComponent } from './flow-canvas.component';

/**
 * The map was fitted once, to the window it was opened in. Shown in a split tab, or on a phone turned
 * round, the documents were left outside what could be seen (audit V-25).
 */
describe('FlowCanvasComponent', () => {
  let resized: () => void;
  const original = globalThis.ResizeObserver;

  beforeEach(() => {
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    } as unknown as typeof ResizeObserver;
  });
  afterEach(() => (globalThis.ResizeObserver = original));

  function create() {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()], providers: [provideZonelessChangeDetection()] });
    // The engine measures real boxes, which the test DOM does not have: only the decision is under test.
    TestBed.overrideComponent(FlowCanvasComponent, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(FlowCanvasComponent);
    const ref: ComponentRef<FlowCanvasComponent> = fixture.componentRef;
    ref.setInput('nodeTemplate', {} as TemplateRef<unknown>);
    ref.setInput('nodes', [{ id: 'a' }]);
    const canvas = fixture.componentInstance;
    const fits = jest.spyOn(canvas, 'scheduleFit').mockImplementation(() => canvas.fit());
    TestBed.tick();
    return { canvas, fits };
  }

  it('fits what it draws again when the window changes size', () => {
    const { canvas, fits } = create();
    canvas.onNodesRendered();
    expect(fits).toHaveBeenCalledTimes(1);
    resized();
    expect(fits).toHaveBeenCalledTimes(2);
  });

  it('waits for the engine to have drawn', () => {
    const { fits } = create();
    resized();
    expect(fits).not.toHaveBeenCalled();
  });

  it.each([
    ['zooming', (c: FlowCanvasComponent) => c.zoomIn()],
    ['going to a document', (c: FlowCanvasComponent) => c.centerOn('a')],
    ['dragging the surface', (c: FlowCanvasComponent) => {
      c.onPointerDown({ clientX: 0, clientY: 0 } as PointerEvent);
      c.onSurfaceRelease({ clientX: 60, clientY: 0, target: null } as unknown as PointerEvent);
    }],
  ])('leaves the view where the person put it after %s, until they ask to see everything', (_what, move) => {
    const { canvas, fits } = create();
    canvas.onNodesRendered();
    move(canvas);
    resized();
    expect(fits).toHaveBeenCalledTimes(1);
    canvas.fit();
    resized();
    expect(fits).toHaveBeenCalledTimes(2);
  });
});
