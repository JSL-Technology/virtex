/**
 * What the tools use of `pg`: a connection of its own, beside the application's.
 *
 * `pg` ships no types and the API reaches it through TypeORM, which has its own. A row is whatever
 * its query names, so it is read as `any`: the checks are about its values, not about its shape.
 */
declare module 'pg' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export interface QueryResult<Row = any> {
    rows: Row[];
    rowCount: number | null;
  }

  export interface ClientConfig {
    host?: string;
    port?: number;
    user?: string;
    password?: string;
    database?: string;
    connectionString?: string;
    ssl?: boolean | import('node:tls').ConnectionOptions;
  }

  export class Client {
    constructor(config?: ClientConfig);
    connect(): Promise<void>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    query<Row = any>(sql: string, params?: unknown[]): Promise<QueryResult<Row>>;
    end(): Promise<void>;
  }
}
