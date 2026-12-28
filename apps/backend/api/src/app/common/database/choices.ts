import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import type { ChoicePage } from '@virtex/shared/types';

import type { ChoicesQueryDto } from '../dto/choices-query.dto';
import { likeTerm } from './search-term';

/** What makes a list one a field can choose from. */
export interface ChoiceRules {
  /** The condition the records that serve meet, over the query's own alias. */
  serves: string;
  /** The condition a record meets to match what was typed, over `:term`. */
  matches: string;
  /** The columns it is ordered by, the first being the one people read. */
  order: readonly string[];
}

/**
 * A page of the records a field offers: the ones that serve and match, in order, one more than fits
 * asked for so the field can say that there are others. The condition is part of the query, never
 * applied to the page afterwards: thrown away there, a record that serves is never offered (FU-47).
 *
 * With `ids`, those records and nothing else, so a saved document can name what it holds.
 */
export async function choicePage<TRow extends ObjectLiteral, TChoice>(
  query: SelectQueryBuilder<TRow>,
  asked: Pick<ChoicesQueryDto, 'ids' | 'search' | 'limit'>,
  rules: ChoiceRules,
  show: (row: TRow) => TChoice,
): Promise<ChoicePage<TChoice>> {
  if (asked.ids) {
    const rows = await query.andWhere(`${query.alias}.id = ANY(:ids)`, { ids: asked.ids }).getMany();
    return { rows: rows.map(show), more: false };
  }
  query.andWhere(rules.serves);
  const term = likeTerm(asked.search);
  if (term) query.andWhere(rules.matches, { term });
  for (const column of rules.order) query.addOrderBy(column, 'ASC');
  query.addOrderBy(`${query.alias}.id`, 'ASC');
  const rows = await query.limit(asked.limit + 1).getMany();
  return { rows: rows.slice(0, asked.limit).map(show), more: rows.length > asked.limit };
}
