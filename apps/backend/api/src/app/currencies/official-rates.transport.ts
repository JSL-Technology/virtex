import { Injectable } from '@nestjs/common';
import { OfficialSourceClient } from '../shared/official-sources/official-source.client';
import { sheetRows } from '../shared/official-sources/workbook';

/** What a publisher answered: its status, and its body as the feed's own parser reads it. */
export interface PublisherResponse {
  status: number;
  body: string;
}

/**
 * The one way an official-rate feed reaches its publisher (FINB-03): the body kept as text for the
 * feed's own parser, or the rows of the sheet it names where the publication is a workbook.
 *
 * Its own class so that a test or a verifier replaces it with recorded publications and the network
 * is never touched — and so that whether this process may reach a publisher at all is decided by
 * the external-effects switch in the service, before this is called, and never here.
 */
@Injectable()
export class OfficialRatesTransport {
  constructor(private readonly sources: OfficialSourceClient) {}

  async get(url: string, headers: Readonly<Record<string, string>>, sheet?: string): Promise<PublisherResponse> {
    const { status, bytes } = await this.sources.get(url, { headers, timeoutMs: 20_000, maxBytes: 5_000_000 });
    const answered = status >= 200 && status < 300;
    return { status, body: sheet && answered ? JSON.stringify(await sheetRows(bytes, sheet)) : bytes.toString('utf8') };
  }
}
