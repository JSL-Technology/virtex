import type { DataSource } from 'typeorm';

/** What a suite or a verification probe created, to erase when it ends. */
export interface TestRecords {
  companies: readonly string[];
  /** People it created who are not (or not only) its companies' people: an invitee who never joined. */
  people: readonly string[];
  signups: readonly string[];
}

export interface ErasedRecords {
  companies: number;
  people: number;
  signups: number;
}

/**
 * Erases, in one transaction, what a run recorded, and proves it is gone; throws otherwise.
 * `reason` is the motive of the retention exception the erasure runs inside.
 */
export type TestRecordEraser = (
  dataSource: DataSource,
  reason: string,
  records: Partial<TestRecords>,
) => Promise<ErasedRecords>;

let installed: TestRecordEraser | null = null;

/**
 * The seam between the platform's test harness and the module that owns companies, people and
 * signups (F-43b).
 *
 * The harness (`integration-db.ts`) is what every module's suites use to make and drop a company,
 * and it belongs to the platform, which depends on no module. The rows it drops are the identity
 * module's: erasing them from here would be the platform writing another module's tables
 * (`verify:boundaries`, `foreign-raw-write`). So the identity module erases its own
 * (`organizations/testing/test-erasure.ts`) and installs that here, once per test file, from the
 * run's setup (`jest.test-erasure.cts`); the harness calls what is installed.
 */
export function installTestRecordEraser(eraser: TestRecordEraser): void {
  installed = eraser;
}

/** The installed eraser. A run without one fails at its first clean-up, naming the setup file. */
export function testRecordEraser(): TestRecordEraser {
  if (!installed) {
    throw new Error(
      'No test record eraser is installed: the run sets it up in apps/backend/api/jest.test-erasure.cts ' +
        '(setupFiles). A company, a person or a signup cannot be erased without it.',
    );
  }
  return installed;
}
