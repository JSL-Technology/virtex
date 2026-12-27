import { BOARD_COLUMNS, INDICATORS, IndicatorId, PlacedIndicator } from './indicator-catalogue';

/**
 * Arranging the board, as pure functions over a list of cards.
 *
 * Dragging with the mouse is one way to arrange it, and the grid library does that. These are the
 * other: the same moves from a menu, for whoever works with the keyboard or cannot drag (WCAG 2.5.7).
 */
export type Board = readonly PlacedIndicator[];

/** The least a card can be: under this a chart has no room for its axis. */
const MIN_ROWS = 3;
const MAX_ROWS = 16;

const whole = (value: unknown, min: number, max: number): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;

/**
 * A saved board, or null when what was saved is not one.
 *
 * It was written by some version of this screen, on some machine. A card this version does not know
 * is left out; a card with no sensible place takes the first free one. Nothing here is trusted to
 * be drawn as it came.
 */
export function readBoard(payload: unknown): PlacedIndicator[] | null {
  const items = (payload as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return null;
  let board: PlacedIndicator[] = [];
  for (const raw of items as Record<string, unknown>[]) {
    const id = raw?.['id'] as IndicatorId;
    if (!Object.hasOwn(INDICATORS, id) || board.some((card) => card.id === id)) continue;
    const definition = INDICATORS[id];
    const cols = whole(raw['cols'], 1, BOARD_COLUMNS) ?? definition.cols;
    const rows = whole(raw['rows'], MIN_ROWS, MAX_ROWS) ?? definition.rows;
    const x = whole(raw['x'], 0, BOARD_COLUMNS - cols);
    const y = whole(raw['y'], 0, 1_000);
    const type = definition.kind === 'chart' ? definition.types.find((one) => one === raw['chartType']) : undefined;
    const card = { id, cols, rows, ...(type ? { chartType: type } : {}) };
    board = x === null || y === null ? [...board, { ...card, ...firstFree(board, cols, rows) }] : settle([...board, { ...card, x, y }], id);
  }
  return tidy(board);
}

/** What is saved: the arrangement and nothing else, with none of what the grid library adds to a card. */
export function boardPayload(board: Board): { items: PlacedIndicator[] } {
  return { items: board.map(({ id, x, y, cols, rows, chartType }) => ({ id, x, y, cols, rows, ...(chartType ? { chartType } : {}) })) };
}

export function sameBoard(a: Board, b: Board): boolean {
  return JSON.stringify(boardPayload(inOrder(a))) === JSON.stringify(boardPayload(inOrder(b)));
}

export function addCard(board: Board, id: IndicatorId): PlacedIndicator[] {
  if (board.some((card) => card.id === id)) return [...board];
  const { cols, rows } = INDICATORS[id];
  return tidy([...board, { id, cols, rows, ...firstFree(board, cols, rows) }]);
}

export function removeCard(board: Board, id: IndicatorId): PlacedIndicator[] {
  return tidy(board.filter((card) => card.id !== id));
}

/** What changes a card: where it is, how big it is, how it is drawn. Kept inside the board, and nothing overlaps. */
export function changeCard(board: Board, id: IndicatorId, change: Partial<Omit<PlacedIndicator, 'id'>>): PlacedIndicator[] {
  const next = board.map((card) => {
    if (card.id !== id) return card;
    const cols = clamp(change.cols ?? card.cols, 1, BOARD_COLUMNS);
    return {
      ...card, ...change, cols,
      rows: clamp(change.rows ?? card.rows, MIN_ROWS, MAX_ROWS),
      x: clamp(change.x ?? card.x, 0, BOARD_COLUMNS - cols),
      y: Math.max(0, change.y ?? card.y),
    };
  });
  return tidy(settle(next, id));
}

/** Where a card is moved with the keyboard. */
export type BoardDirection = 'up' | 'down' | 'left' | 'right';

/**
 * The card one place up or down: over the nearest card it shares a column with, not one 50 px row
 * at a time — eight presses to pass a chart is not a way of arranging anything.
 */
export function moveCard(board: Board, id: IndicatorId, direction: BoardDirection): PlacedIndicator[] {
  const card = board.find((one) => one.id === id);
  if (!card) return [...board];
  if (direction === 'left' || direction === 'right') return changeCard(board, id, { x: card.x + (direction === 'left' ? -1 : 1) });

  const neighbours = board.filter((one) => one !== card && one.x < card.x + card.cols && card.x < one.x + one.cols);
  if (direction === 'up') {
    const above = neighbours.filter((one) => one.y < card.y).sort((a, b) => b.y - a.y)[0];
    return changeCard(board, id, { y: above ? above.y : 0 });
  }
  const below = neighbours.filter((one) => one.y > card.y).sort((a, b) => a.y - b.y)[0];
  if (!below) return [...board];
  // The one below takes the place this one leaves, and this one goes right after it.
  const swapped = board.map((one) => (one === below ? { ...one, y: card.y } : one === card ? { ...one, y: card.y + below.rows } : one));
  return tidy(settle(settle(swapped, below.id), id));
}

/**
 * The board as it is kept: every card as high as the ones over it let it be, in the order it is seen.
 *
 * A card dropped half a row down left a hole over it and one beside it, and the keyboard and a screen
 * reader kept going through the cards in the order they had before the drag (WCAG 1.3.2). The grid
 * library closes the holes the same way while dragging (`CompactUp`), so nothing jumps on release.
 */
export function tidy(board: Board): PlacedIndicator[] {
  const placed: PlacedIndicator[] = [];
  for (const card of inOrder(board)) {
    let y = card.y;
    while (y > 0 && !placed.some((one) => overlap(one, { ...card, y: y - 1 }))) y--;
    placed.push({ ...card, y });
  }
  return inOrder(placed);
}

/** From top to bottom and from left to right: the order they are read in, and stacked in on a phone. */
function inOrder(board: Board): PlacedIndicator[] {
  return [...board].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Leaves `id` where it is and pushes down whatever it covers, and what those cover in turn. */
function settle(board: PlacedIndicator[], id: IndicatorId): PlacedIndicator[] {
  const fixed = board.find((card) => card.id === id);
  if (!fixed) return board;
  const placed = [fixed];
  for (const card of inOrder(board.filter((one) => one.id !== id))) {
    let next = card;
    for (let hit = placed.find((one) => overlap(one, next)); hit; hit = placed.find((one) => overlap(one, next))) {
      next = { ...next, y: hit.y + hit.rows };
    }
    placed.push(next);
  }
  return board.map((card) => placed.find((one) => one.id === card.id) ?? card);
}

/** The highest place, and in it the leftmost, where a card of this size fits. */
function firstFree(board: Board, cols: number, rows: number): { x: number; y: number } {
  const bottom = Math.max(0, ...board.map((card) => card.y + card.rows));
  for (let y = 0; y < bottom; y++) {
    for (let x = 0; x <= BOARD_COLUMNS - cols; x++) {
      if (!board.some((card) => overlap(card, { x, y, cols, rows }))) return { x, y };
    }
  }
  return { x: 0, y: bottom };
}

type Area = Pick<PlacedIndicator, 'x' | 'y' | 'cols' | 'rows'>;

function overlap(a: Area, b: Area): boolean {
  return a.x < b.x + b.cols && b.x < a.x + a.cols && a.y < b.y + b.rows && b.y < a.y + a.rows;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
