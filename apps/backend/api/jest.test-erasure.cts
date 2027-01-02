/**
 * Installs, for every test file, the eraser the platform's harness calls to drop what a suite made
 * (F-43b): `deleteTestOrganizations` and `deleteTestPeople` (`common/database/testing/integration-db.ts`).
 *
 * The rows are the identity module's — companies, people, signups — and so is the code that erases
 * them (`organizations/testing/test-erasure.ts`). The harness belongs to the platform, which depends
 * on no module, and declares only the seam (`test-record-eraser.ts`); this is where the two meet, in
 * the run's setup rather than in either module.
 *
 * Loaded by Jest in each test file's own module registry, before the file: what it installs is what
 * that file's harness sees.
 */
const { installTestRecordEraser } =
  require('./src/app/common/database/testing/test-record-eraser') as typeof import('./src/app/common/database/testing/test-record-eraser');
const { eraseTestRecords } =
  require('./src/app/organizations/testing/test-erasure') as typeof import('./src/app/organizations/testing/test-erasure');

installTestRecordEraser(eraseTestRecords);
