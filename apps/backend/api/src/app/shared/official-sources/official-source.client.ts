import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

export interface OfficialDocument {
  readonly status: number;
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
}

export interface OfficialSourceRequest {
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  /** What was kept of the last reading: an unchanged document answers 304, without its body. */
  readonly etag?: string | null;
  readonly lastModified?: string | null;
}

/** A page an authority publishes, or a file: past this it is not one of the documents read here. */
const MAX_BYTES = 40_000_000;

/** Who says it asks when the deployment does not name itself: nothing about it or its customers goes to a third party. */
const AGENT = 'virtex-official-sources/1.0';

/**
 * The one way the platform reads what an authority publishes: a GET that says who asks, waits so
 * long and reads so much.
 *
 * It asks as an automated reader and takes no for an answer. An authority that refuses it gets no
 * second attempt dressed as a browser: the refusal is recorded and a person opens the page
 * (ADR-0035). Whether this process may reach the outside at all is the caller's to check
 * (`externalEffectAllowed`), before calling.
 */
@Injectable()
export class OfficialSourceClient {
  private readonly agent: string;

  constructor(
    private readonly http: HttpService,
    config: ConfigService,
  ) {
    this.agent = config.get<string>('OFFICIAL_SOURCES_USER_AGENT') || AGENT;
  }

  async get(url: string, request: OfficialSourceRequest = {}): Promise<OfficialDocument> {
    const response = await firstValueFrom(
      this.http.get<ArrayBuffer>(url, {
        headers: {
          'User-Agent': this.agent,
          Accept: '*/*',
          ...(request.etag ? { 'If-None-Match': request.etag } : {}),
          ...(request.lastModified ? { 'If-Modified-Since': request.lastModified } : {}),
          ...request.headers,
        },
        timeout: request.timeoutMs ?? 30_000,
        responseType: 'arraybuffer',
        maxContentLength: request.maxBytes ?? MAX_BYTES,
        maxRedirects: 3,
        beforeRedirect: (options) => {
          if (options['protocol'] !== 'https:') throw new Error('redirected out of https');
        },
        // The status is the caller's to judge.
        validateStatus: () => true,
      }),
    );
    const header = (name: string): string | null => {
      const value = response.headers[name];
      return typeof value === 'string' && value !== '' ? value : null;
    };
    return {
      status: response.status,
      bytes: Buffer.from(response.data ?? new ArrayBuffer(0)),
      contentType: header('content-type') ?? '',
      etag: header('etag'),
      lastModified: header('last-modified'),
    };
  }
}

/** The authority answered that it does not serve this reader. */
export const isRefusal = (status: number): boolean => [401, 403, 407, 429, 451].includes(status);

/** What went wrong reaching a source, without the request, which may carry a credential. */
export const networkFailure = (error: unknown): string => (error as { code?: string }).code ?? (error as Error)?.name ?? 'Error';
