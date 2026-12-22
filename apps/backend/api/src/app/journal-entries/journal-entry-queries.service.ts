import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, FindOptionsOrder, FindOptionsWhere, ILike, In, LessThanOrEqual, MoreThanOrEqual, Not, Repository } from 'typeorm';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { NotFoundError } from '../i18n/localized.exception';
import { JOURNAL_ENTRY_LIST_SORT, JournalEntryListSort } from './dto/journal-entry-list-query.dto';
import { JournalEntry, JournalEntryStatus } from './entities/journal-entry.entity';
import { describeEntryOrigin, type EntryOrigin } from './entry-origin';

/** Another entry this one is related to, as much as a link to it needs. */
export interface RelatedEntry {
  id: string;
  entryNumber: string | null;
  date: Date;
  status: JournalEntryStatus;
}

export interface JournalEntryDetail extends JournalEntry {
  /** Where it came from, so the screen links to the document instead of offering a refused edit. */
  origin: EntryOrigin;
  /** The entries it undoes or replaces, and the ones that undid or replaced it. */
  related: { reverses: RelatedEntry | null; reversedBy: RelatedEntry | null; corrects: RelatedEntry | null; correctedBy: RelatedEntry | null };
}

/** Reads of the ledger's entries, one by one and by page. Writing them is `JournalEntriesService`. */
@Injectable()
export class JournalEntryQueriesService {
  constructor(@InjectRepository(JournalEntry) private readonly entries: Repository<JournalEntry>) {}

  /**
   * A page of entries, newest first.
   *
   * It returned every entry the tenant had ever posted — with `lines`, `journal` and `ledger` all
   * eagerly attached, so an established tenant's whole general ledger arrived in one response on an
   * ordinary screen load. The lines still come with each entry, because the list shows each
   * entry's debit and credit totals; what changed is that the number of entries is bounded.
   */
  async findAll(
    organizationId: string,
    query: {
      page?: number;
      pageSize?: number;
      sort?: JournalEntryListSort;
      direction?: 'asc' | 'desc';
      from?: string;
      to?: string;
      status?: JournalEntryStatus;
      search?: string;
    } = {},
  ): Promise<Page<JournalEntry>> {
    const paging = resolvePaging(query.page, query.pageSize);
    // The chosen column first; the default order breaks ties, so a page boundary never splits
    // equal values differently on the next request.
    const direction = query.direction === 'desc' ? 'DESC' : 'ASC';
    const fallback: Record<string, 'ASC' | 'DESC'> = { date: 'DESC', entryNumber: 'DESC', createdAt: 'DESC', id: 'ASC' };
    const sort = query.sort && JOURNAL_ENTRY_LIST_SORT.includes(query.sort) ? query.sort : null;
    const order = (
      sort
        ? {
            [sort]: { direction, nulls: 'LAST' },
            ...Object.fromEntries(Object.entries(fallback).filter(([column]) => column !== sort)),
          }
        : fallback
    ) as FindOptionsOrder<JournalEntry>;
    const base: FindOptionsWhere<JournalEntry> = { organizationId };
    if (query.from && query.to) base.date = Between(query.from, query.to) as never;
    else if (query.from) base.date = MoreThanOrEqual(query.from) as never;
    else if (query.to) base.date = LessThanOrEqual(query.to) as never;
    if (query.status) base.status = query.status;
    const term = query.search?.trim();
    // An OR across two columns is two `where` objects sharing the same filters.
    const where = term
      ? [
          { ...base, entryNumber: ILike(`%${escapeLike(term)}%`) },
          { ...base, description: ILike(`%${escapeLike(term)}%`) },
        ]
      : base;
    const [rows, total] = await this.entries.findAndCount({
      where,
      order,
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(rows, total, paging);
  }

  async findOne(id: string, organizationId: string): Promise<JournalEntryDetail> {
    const entry = await this.entries.findOne({
      where: { id, organizationId },
      relations: ['lines', 'lines.account', 'attachments', 'journal', 'ledger'],
      order: { lines: { lineNumber: 'ASC' } },
    });
    if (!entry) throw new NotFoundError('journal_entries.journal_entry_id_not_found', { id });
    return Object.assign(entry, { origin: describeEntryOrigin(entry), related: await this.relatedTo(entry) });
  }

  private async relatedTo(entry: JournalEntry): Promise<JournalEntryDetail['related']> {
    const standing = Not(In([JournalEntryStatus.REJECTED, JournalEntryStatus.WITHDRAWN]));
    const { organizationId } = entry;
    const known = [entry.reversesEntryId, entry.modifiedFromEntryId].filter((id): id is string => Boolean(id));
    const related = await this.entries.find({
      where: [
        ...(known.length > 0 ? [{ organizationId, id: In(known) }] : []),
        { organizationId, reversesEntryId: entry.id, status: standing },
        { organizationId, modifiedFromEntryId: entry.id, status: standing },
      ],
      select: ['id', 'entryNumber', 'date', 'status', 'reversesEntryId', 'modifiedFromEntryId'],
      loadEagerRelations: false,
    });
    const link = (match: (candidate: JournalEntry) => boolean): RelatedEntry | null => {
      const found = related.find(match);
      return found ? { id: found.id, entryNumber: found.entryNumber, date: found.date, status: found.status } : null;
    };
    return {
      reverses: link((candidate) => candidate.id === entry.reversesEntryId),
      reversedBy: link((candidate) => candidate.reversesEntryId === entry.id),
      corrects: link((candidate) => candidate.id === entry.modifiedFromEntryId),
      correctedBy: link((candidate) => candidate.modifiedFromEntryId === entry.id),
    };
  }
}

/** Escapes LIKE wildcards so a search for «50%» matches the text, not everything. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
