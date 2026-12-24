import { Injectable } from '@nestjs/common';

/** A return the company has not filed, close to its day or past it. */
export interface DeadlineToMeet {
  /** The obligation, within its market. */
  readonly code: string;
  /** The official name of the return, in the market's language. */
  readonly name: string;
  readonly period: string;
  readonly dueOn: string;
}

/**
 * What a company still has to file, for whoever lists its pending work without knowing how a
 * market's deadlines are counted. Answered by `compliance`.
 */
export abstract class DeadlinesToMeet {
  /** The ones due within `days`, and those already past where the company records what it files. */
  abstract within(organizationId: string, days: number): Promise<readonly DeadlineToMeet[]>;
}

/** Where `compliance` leaves its answer; empty where that module is not running. */
@Injectable()
export class DeadlinesToMeetRegistry extends DeadlinesToMeet {
  private source: DeadlinesToMeet | null = null;

  register(source: DeadlinesToMeet): void {
    this.source ??= source;
  }

  async within(organizationId: string, days: number): Promise<readonly DeadlineToMeet[]> {
    return this.source ? this.source.within(organizationId, days) : [];
  }
}
