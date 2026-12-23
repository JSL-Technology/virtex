import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentInjector, createEnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NotificationService } from '../../../core/services/notification';
import { boardPayload, removeCard } from './board-layout';
import { BoardService, SAVE_DELAY_MS } from './board.service';
import { DEFAULT_BOARD } from './indicator-catalogue';

const URL = /\/me\/preferences\/reports\.indicators$/;
const without = (id: 'ebitda' | 'net-margin' | 'alerts') => removeCard(DEFAULT_BOARD, id);
const stored = (revision: number, items = boardPayload(without('ebitda')), schemaVersion = 1) => ({
  schemaVersion, revision, payload: items, updatedAt: '2026-10-11T12:00:00.000Z',
});

describe('BoardService (V-17)', () => {
  let http: HttpTestingController;
  let board: BoardService;
  const notifications = { showInfo: jest.fn(), showHttpError: jest.fn() };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    localStorage.setItem('dashboard_layout', '[{"id":"the last person of this browser"}]');
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: NotificationService, useValue: notifications }, BoardService],
    });
    http = TestBed.inject(HttpTestingController);
    board = TestBed.inject(BoardService);
  });

  afterEach(() => jest.useRealTimers());

  const one = (method: string) => http.expectOne((request) => request.method === method && URL.test(request.url));
  const loaded = (answer: unknown = null) => {
    board.load();
    one('GET').flush(answer as object);
  };
  const ids = () => board.board().map((card) => card.id);

  it('shows the board kept in the account, and the usual one to whoever never arranged it', () => {
    loaded(stored(3));
    expect(ids()).toEqual(without('ebitda').map((card) => card.id));
    expect(board.isDefault()).toBe(false);

    loaded(null);
    expect(board.board()).toEqual(DEFAULT_BOARD);
  });

  it('takes nothing from the browser, and cleans what was left there', () => {
    expect(localStorage.getItem('dashboard_layout')).toBeNull();
    loaded(null);
    expect(board.board()).toEqual(DEFAULT_BOARD);
    http.verify();
  });

  it('does not let arrange a board it could not read', () => {
    board.load();
    expect(board.editable()).toBe(false);
    one('GET').flush(null, { status: 503, statusText: 'Unavailable' });
    expect(board.editable()).toBe(false);
    expect(board.loading()).toBe(false);
    expect(board.board()).toEqual(DEFAULT_BOARD);
  });

  it('shows the usual board rather than one saved by a later version', () => {
    loaded(stored(2, boardPayload(without('ebitda')), 2));
    expect(board.board()).toEqual(DEFAULT_BOARD);
  });

  it('saves once for a run of changes, over the revision it read', () => {
    loaded(stored(3));
    board.change(removeCard(board.board(), 'net-margin'));
    board.change(removeCard(board.board(), 'alerts'));
    http.expectNone((request) => request.method === 'PUT');
    jest.advanceTimersByTime(SAVE_DELAY_MS);
    const put = one('PUT');
    expect(put.request.body.baseRevision).toBe(3);
    expect(put.request.body.payload.items.map((card: { id: string }) => card.id)).toEqual(ids());
    expect(board.saving()).toBe('saving');
    put.flush(stored(4));
    expect(board.saving()).toBe('saved');
  });

  it('waits for the save on its way before sending the next, so its own two never conflict', () => {
    loaded(null);
    board.change(without('ebitda'));
    board.flush();
    const first = one('PUT');
    board.change(removeCard(board.board(), 'alerts'));
    jest.advanceTimersByTime(SAVE_DELAY_MS);
    http.expectNone((request) => request.method === 'PUT');
    first.flush(stored(1));
    expect(one('PUT').request.body.baseRevision).toBe(1);
  });

  it('shows what was arranged in another window, and says so', () => {
    loaded(stored(3));
    board.change(removeCard(board.board(), 'alerts'));
    board.flush();
    one('PUT').flush({ conflict: true, current: stored(5, boardPayload(without('net-margin'))) });
    expect(ids()).toEqual(without('net-margin').map((card) => card.id));
    expect(notifications.showInfo).toHaveBeenCalledWith('indicators.board.changed_elsewhere');

    board.change(removeCard(board.board(), 'alerts'));
    board.flush();
    expect(one('PUT').request.body.baseRevision).toBe(5);
  });

  it('keeps what it could not save, says it, and sends it with the next try', () => {
    loaded(null);
    board.change(without('ebitda'));
    board.flush();
    one('PUT').flush(null, { status: 503, statusText: 'Unavailable' });
    expect(board.saving()).toBe('failed');
    expect(notifications.showHttpError).toHaveBeenCalled();
    // Coming back to the window does not read over what is still to be sent.
    board.load();
    http.expectNone((request) => request.method === 'GET');
    board.flush();
    one('PUT').flush(stored(1));
    expect(board.saving()).toBe('saved');
  });

  it('goes back to the usual board by forgetting the saved one, and can be undone', () => {
    loaded(stored(3));
    const before = board.board();
    board.restore();
    expect(board.board()).toEqual(DEFAULT_BOARD);
    board.flush();
    one('DELETE').flush(null);
    board.change(before);
    board.flush();
    expect(one('PUT').request.body.baseRevision).toBe(0);
  });

  it('sends the last change when the screen closes', () => {
    const screen = createEnvironmentInjector([BoardService], TestBed.inject(EnvironmentInjector));
    board = screen.get(BoardService);
    loaded(null);
    board.change(without('ebitda'));
    screen.destroy();
    expect(one('PUT').cancelled).toBe(false);
  });
});
