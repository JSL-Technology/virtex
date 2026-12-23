import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { SelectQueryBuilder } from 'typeorm';
import { BadRequestError } from '../../i18n/localized.exception';
import { readListPosition } from '../validators/is-list-position.validator';

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;

/** How every list of the public API is asked for. */
export class CursorQueryDto {
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: MAX_PAGE_SIZE, default: DEFAULT_PAGE_SIZE, description: 'How many items to return.' })
  @IsOptional()
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(MAX_PAGE_SIZE, { message: `validation.constraints.max|{"max":${MAX_PAGE_SIZE}}` })
  limit?: number;

  @ApiPropertyOptional({ maxLength: 300, description: 'The `nextCursor` of the previous page. Opaque: do not build or read one.' })
  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'validation.constraints.max_length|{"max":300}' })
  cursor?: string;
}

/** What every list answers beside its `data`. */
export class CursorPage {
  @ApiProperty({ type: String, nullable: true, description: 'Send it as `cursor` for the next page; null on the last one.' })
  nextCursor: string | null;
}

/**
 * One page, newest first, of a table with an instant that never changes — `created_at`, unless
 * another is named — and `id`.
 *
 * By position, not by page number: an offset reads and discards everything before it, so the last
 * page of a long list costs the most, and a record created while a program walks the list moves the
 * rest and makes it skip or repeat one. The position is the pair (created_at, id) of the last item,
 * with the instant as the database writes it: a `Date` keeps milliseconds, the column keeps
 * microseconds, and records created in the same millisecond would be lost between two pages.
 *
 * The query must not join a to-many relation: rows are matched to entities one to one.
 */
export async function cursorPage<T extends { id: string }>(
  query: SelectQueryBuilder<T>,
  { cursor, limit = DEFAULT_PAGE_SIZE }: CursorQueryDto,
  by: Extract<keyof T, string> | 'createdAt' = 'createdAt',
): Promise<{ items: T[]; nextCursor: string | null }> {
  const alias = query.alias;
  const instant = `${alias}.${by}`;
  if (cursor) {
    const after = decodeCursor(cursor);
    query.andWhere(`(${instant}, ${alias}.id) < (:cursorAt, :cursorId)`, { cursorAt: after.at, cursorId: after.id });
  }
  const { entities, raw } = await query
    .addSelect(`(${instant})::text`, 'cursor_at')
    .orderBy(instant, 'DESC')
    .addOrderBy(`${alias}.id`, 'DESC')
    .limit(limit + 1)
    .getRawAndEntities<{ cursor_at: string }>();

  const more = entities.length > limit;
  const items = more ? entities.slice(0, limit) : entities;
  return { items, nextCursor: more ? encodeCursor({ at: raw[limit - 1].cursor_at, id: items[limit - 1].id }) : null };
}

/** The position after an item, for a list read with SQL of its own. */
export function encodeCursor({ at, id }: { at: string; id: string }): string {
  return Buffer.from(`${at}|${id}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { at: string; id: string } {
  const position = readListPosition(Buffer.from(cursor, 'base64url').toString('utf8'));
  if (!position) throw new BadRequestError('common.invalid_cursor');
  return position;
}
