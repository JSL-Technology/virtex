/**
 * What an authority publishes and the product applies: amounts, rates, holidays, deadlines, lists of
 * banks. It changes without anybody writing a line of code, so none of it belongs to a release
 * (ADR-0035).
 *
 * A dataset is a handful of flat tables. That is a deliberate limit: a table is what a person can
 * read next to the official publication, compare with the version in force, correct in a screen and
 * sign. Every dataset is checked, shown, compared and approved by the same code.
 */

export type PublishedCell = string | number | boolean | null;
export type PublishedRow = Readonly<Record<string, PublishedCell>>;
/** The rows of each table, by the table's name. */
export type PublishedContent = Readonly<Record<string, readonly PublishedRow[]>>;

export interface PublishedColumn {
  readonly name: string;
  readonly type: 'text' | 'integer' | 'decimal' | 'date' | 'boolean' | 'choice';
  /** A blank is not an answer here. */
  readonly required: boolean;
  readonly choices?: readonly string[];
  readonly maxLength?: number;
  readonly min?: number;
  readonly max?: number;
  /** A regular expression the whole text matches. */
  readonly pattern?: string;
}

export interface PublishedTable {
  readonly name: string;
  readonly columns: readonly PublishedColumn[];
  /** The columns that tell one row from another: two rows never share them. */
  readonly key: readonly string[];
  /** Fewer rows than this is a publication read wrong, not a short one. */
  readonly minRows?: number;
  /**
   * Rows in force between two dates: those that share `per` never overlap, or «the amount on this
   * date» would have two answers. An empty `to` is still in force.
   */
  readonly validity?: { readonly from: string; readonly to: string; readonly per: readonly string[] };
}

/** Where a fact was read: what an accountant opens to confirm it. */
export interface PublishedSource {
  readonly title: string;
  readonly url: string | null;
  readonly legalBasis: string | null;
  readonly publishedOn: string | null;
}

/** An official page or file the platform looks at to notice that something new was published. */
export interface WatchedPublication {
  /** Stable within the dataset: what the watch remembers it by. */
  readonly code: string;
  /** `{comingYear}` is the year the next edition is for: the one after this, and through January this one. */
  readonly url: string;
  readonly title: string;
  /** The address of something not published yet: until it is, «not found» is the answer and not a failure. */
  readonly awaited?: boolean;
}

/** Something wrong with a content: a message key and its values, never a sentence. */
export interface PublishedIssue {
  readonly key: string;
  readonly table: string;
  /** The row it is about, from 1; null when it is the table's. */
  readonly row: number | null;
  readonly column: string | null;
  readonly args?: Readonly<Record<string, string | number>>;
}

/** What kind of fact a dataset holds: its title is `published_data.subject.<subject>`. */
export type PublishedSubject =
  | 'banks'
  | 'excise_specific'
  | 'filing_calendar'
  | 'foreign_countries'
  | 'holidays'
  | 'payroll'
  | 'tax_rates'
  | 'withholding';

export interface PublishedDatasetDefinition<T> {
  /** `DO.HOLIDAYS`: the market and the fact. Stored with every version; never changes. */
  readonly key: string;
  readonly country: string;
  readonly subject: PublishedSubject;
  /** Whose facts they are, as they are known: «DGII». */
  readonly authority: string;
  readonly tables: readonly PublishedTable[];
  /**
   * What the program ships with, in force until a version takes its place. Null where the facts
   * already live in the owner's own tables, which it reads instead.
   */
  readonly factory: { readonly content: PublishedContent; readonly source: PublishedSource } | null;
  /** The content as its readers use it. Runs once per version, so an index is built here. */
  read(content: PublishedContent): T;
  /** What the tables' shape cannot say: that a tariff grows, that a year is complete. */
  check?(content: PublishedContent): readonly PublishedIssue[];
  /** The last day the content has an answer for; null when it holds until something changes. */
  coversUntil(content: PublishedContent): string | null;
  /**
   * For facts with no end —a tax rate, a contribution— the day until which somebody checked that
   * they still hold. Past it the team is asked to confirm them once a year, with their source: a
   * rate nobody has looked at for three years is not one the platform can vouch for. Null where
   * the content says itself how far it reaches.
   */
  readonly confirmedUntil: string | null;
  /** How many days before that the team is told. */
  readonly warnDays: number;
  readonly watched: readonly WatchedPublication[];
}

/** The version a dataset is answering from. */
export interface PublishedVersionRef {
  /** Null: what the program ships with. */
  readonly versionId: string | null;
  readonly revision: number;
}

export interface MarketPublications {
  /** Everything an authority publishes that this market's package reads. */
  readonly datasets: readonly PublishedDatasetHandle[];
}

/** A dataset with the version in force in memory: what a market's code asks. */
export interface PublishedDatasetHandle<T = unknown> {
  readonly definition: PublishedDatasetDefinition<T>;
  /** The facts in force, ready to use. */
  readonly current: T;
  readonly content: PublishedContent;
  readonly inForce: PublishedVersionRef;
  /** Only `published-data` calls these: once a version takes force, in every replica. */
  install(content: PublishedContent, version: PublishedVersionRef): void;
  reset(): void;
}
