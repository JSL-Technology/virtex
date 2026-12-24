import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { PublishedCell, PublishedContent, PublishedSubject } from '../../markets';

/** What a company was given of a dataset: by the code of whoever keeps the facts, the facts as they were that day. */
export type GivenToCompany = Readonly<Record<string, Readonly<Record<string, PublishedCell>>>>;

/** One company to bring up to date with the facts of its country. */
export interface CompanyToUpdate {
  readonly organizationId: string;
  /** ISO 3166-1 alpha-2, upper case. */
  readonly country: string;
  /** The facts in force, for a consumer that keeps none of its own to read them from. */
  readonly content: PublishedContent;
  /**
   * What it was already given of these facts: null the first time. Something given before and
   * missing now is something the company took out, and is not given back; something that no longer
   * says what it was given is something the company changed, and is left as it is.
   */
  readonly given: GivenToCompany | null;
}

export interface CompanyUpdate {
  /** Everything it has been given so far, this time included. */
  readonly given: GivenToCompany;
  /** Rows of its own that changed: zero for a company that already had it all. */
  readonly changed: number;
}

/**
 * A module that keeps, in each company's own rows, a copy of facts the platform publishes: its
 * list of banks, its taxes. `published-data` asks it to bring every company of a country up to date
 * when a version takes force, and each new company when it is created (ADR-0035).
 */
export interface CompanyDataConsumer {
  readonly subject: PublishedSubject;
  /**
   * In the company's own context and transaction. Asked twice it changes nothing the second time,
   * and it never overwrites what the company decided. It starts with {@link oneAtATimeForCompany}:
   * the creation of a company, a delivery and somebody's click may ask at the same moment.
   */
  bringUpToDate(manager: EntityManager, company: CompanyToUpdate): Promise<CompanyUpdate>;
}

/**
 * Whoever brings a company's copy up to date, waits for whoever is already doing it. Until the end
 * of the transaction, which `manager` has to be in: outside one the lock would last a statement.
 */
export async function oneAtATimeForCompany(manager: EntityManager, organizationId: string, subject: PublishedSubject): Promise<void> {
  if (!manager.queryRunner?.isTransactionActive) throw new Error('A company is brought up to date within a transaction.');
  await manager.query(`SELECT pg_advisory_xact_lock(7312, hashtext($1))`, [`${organizationId}|${subject}`]);
}

@Injectable()
export class CompanyDataRegistry {
  private readonly consumers = new Map<PublishedSubject, CompanyDataConsumer>();

  register(consumer: CompanyDataConsumer): void {
    // Idempotent: a module initialised twice in a test harness must not duplicate a consumer.
    if (!this.consumers.has(consumer.subject)) this.consumers.set(consumer.subject, consumer);
  }

  of(subject: PublishedSubject): CompanyDataConsumer | null {
    return this.consumers.get(subject) ?? null;
  }
}
