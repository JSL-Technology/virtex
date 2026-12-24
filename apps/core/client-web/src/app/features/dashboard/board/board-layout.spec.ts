import { addCard, boardPayload, changeCard, moveCard, readBoard, removeCard, sameBoard, tidy, type Board } from './board-layout';
import { BOARD_COLUMNS, DEFAULT_BOARD, INDICATORS, INDICATOR_IDS, type PlacedIndicator } from './indicator-catalogue';

const card = (id: PlacedIndicator['id'], x: number, y: number, cols = 1, rows = 3): PlacedIndicator => ({ id, x, y, cols, rows });
const where = (board: Board, id: string) => {
  const found = board.find((one) => one.id === id);
  return found && [found.x, found.y];
};
const overlaps = (board: Board) =>
  board.flatMap((a, i) => board.slice(i + 1).filter((b) => a.x < b.x + b.cols && b.x < a.x + a.cols && a.y < b.y + b.rows && b.y < a.y + a.rows));

describe('the board of indicators', () => {
  it('starts with cards that do not cover each other and fit', () => {
    expect(overlaps(DEFAULT_BOARD)).toEqual([]);
    expect(DEFAULT_BOARD.every((one) => one.x + one.cols <= BOARD_COLUMNS)).toBe(true);
  });

  it('puts every indicator there is without covering any', () => {
    const full = INDICATOR_IDS.reduce<PlacedIndicator[]>((board, id) => addCard(board, id), []);
    expect(full).toHaveLength(INDICATOR_IDS.length);
    expect(overlaps(full)).toEqual([]);
    expect(addCard(full, 'ebitda')).toHaveLength(INDICATOR_IDS.length);
  });

  it('a new card takes the first gap instead of pushing everything down', () => {
    const board = [card('ebitda', 0, 0), card('net-margin', 2, 0), card('alerts', 0, 3, 4, 7)];
    expect(where(addCard(board, 'quick-ratio'), 'quick-ratio')).toEqual([1, 0]);
  });

  describe('without a mouse', () => {
    const board = [card('ebitda', 0, 0), card('net-margin', 1, 0), card('alerts', 0, 3, 2, 7), card('expenses', 0, 10, 2, 8)];

    it('moves a card past its neighbour, up and down, in one step', () => {
      const down = moveCard(board, 'alerts', 'down');
      expect([where(down, 'expenses'), where(down, 'alerts')]).toEqual([[0, 3], [0, 11]]);
      expect(overlaps(down)).toEqual([]);
      const up = moveCard(down, 'alerts', 'up');
      expect(where(up, 'alerts')?.[1]).toBeLessThan(where(up, 'expenses')?.[1] ?? 0);
      expect(overlaps(up)).toEqual([]);
    });

    it('moves it sideways, and pushes down what was there', () => {
      const right = moveCard(board, 'ebitda', 'right');
      expect(where(right, 'ebitda')).toEqual([1, 0]);
      expect(where(right, 'net-margin')).toEqual([1, 3]);
      expect(overlaps(right)).toEqual([]);
    });

    it('stops at the edges', () => {
      expect(where(moveCard(board, 'ebitda', 'left'), 'ebitda')).toEqual([0, 0]);
      expect(where(moveCard(board, 'ebitda', 'up'), 'ebitda')).toEqual([0, 0]);
      expect(sameBoard(moveCard(board, 'expenses', 'down'), board)).toBe(true);
      const wide = changeCard(board, 'alerts', { cols: 99 });
      expect(wide.find((one) => one.id === 'alerts')).toMatchObject({ x: 0, cols: BOARD_COLUMNS });
      expect(changeCard(board, 'alerts', { rows: 0 }).find((one) => one.id === 'alerts')?.rows).toBe(3);
    });
  });

  describe('what was saved', () => {
    it('comes back as it was, chart type included', () => {
      const board = changeCard(DEFAULT_BOARD, 'budget-vs-actual', { chartType: 'line' });
      const read = readBoard(JSON.parse(JSON.stringify(boardPayload(board))));
      expect(read && sameBoard(read, board)).toBe(true);
    });

    it('is not trusted: unknown and repeated cards go, impossible places are given one', () => {
      const read = readBoard({
        items: [
          card('ebitda', 0, 0),
          { ...card('ebitda', 1, 0) },
          { ...card('ebitda', 1, 0), id: 'recent-activity' },
          { ...card('ebitda', 1, 0), id: 'constructor' },
          { id: 'net-margin', x: 0, y: 0, cols: 1, rows: 3 },
          { id: 'expenses', x: 'left', cols: 40, rows: -2, chartType: 'pie' },
        ],
      });
      expect(read?.map((one) => one.id).sort()).toEqual(['ebitda', 'expenses', 'net-margin']);
      expect(overlaps(read ?? [])).toEqual([]);
      expect(read?.find((one) => one.id === 'expenses')).toEqual({ id: 'expenses', x: 1, y: 0, cols: INDICATORS.expenses.cols, rows: INDICATORS.expenses.rows });
    });

    it('that is not a board is none', () => {
      for (const junk of [null, undefined, 'x', {}, { items: 'x' }]) expect(readBoard(junk)).toBeNull();
      // An empty one is: the person took every card out.
      expect(readBoard({ items: [] })).toEqual([]);
    });
  });

  it('takes a card out, and what was under it goes up', () => {
    const board = [card('ebitda', 0, 0), card('net-margin', 1, 0), card('alerts', 0, 3, 2, 7), card('expenses', 0, 10, 2, 8)];
    const left = removeCard(board, 'alerts');
    expect(left.map((one) => one.id)).toEqual(['ebitda', 'net-margin', 'expenses']);
    expect(where(left, 'expenses')).toEqual([0, 3]);
  });

  describe('leaves no gap, whoever arranged it', () => {
    it('a card dropped half way down goes up until it meets another', () => {
      const dropped = [card('ebitda', 2, 1), card('net-margin', 1, 0), card('free-cash-flow', 3, 0), card('debt-to-equity', 3, 3), card('cash-flow', 2, 9, 2, 8)];
      const board = tidy(dropped);
      expect(where(board, 'ebitda')).toEqual([2, 0]);
      expect(where(board, 'cash-flow')).toEqual([2, 6]);
      expect(overlaps(board)).toEqual([]);
    });

    it('never passes over the card it was under', () => {
      const board = tidy([card('alerts', 0, 0, 4, 3), card('ebitda', 0, 9), card('expenses', 0, 4, 2, 4)]);
      expect(board.map((one) => [one.id, one.y])).toEqual([['alerts', 0], ['expenses', 3], ['ebitda', 7]]);
    });

    it('is read in the order it is seen', () => {
      const board = tidy([card('ebitda', 3, 0), card('net-margin', 0, 0), card('alerts', 0, 3, 4, 7)]);
      expect(board.map((one) => one.id)).toEqual(['net-margin', 'ebitda', 'alerts']);
    });

    it('nor a saved one that had them', () => {
      expect(where(readBoard({ items: [card('ebitda', 0, 12)] }) ?? [], 'ebitda')).toEqual([0, 0]);
    });
  });
});
