module.exports = {
  displayName: 'api',
  preset: '../../../jest.preset.js',
  testEnvironment: 'node',
  transform: {
    '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  // openid-client v6 and its dependencies (oauth4webapi, and its own nested jose) are ESM-only;
  // Jest runs the suite as CommonJS, so let ts-jest transform them instead of leaving them for a
  // bare `require`. otplib 13 is the same story through its @otplib/@scure/@noble packages.
  transformIgnorePatterns: [
    'node_modules/(?!(?:openid-client|oauth4webapi|jose|otplib|@otplib|@scure|@noble)/)',
  ],
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: '../../../coverage/apps/backend/api',
  // Warns once, loudly, when no database is configured and the integration suites will skip —
  // so a green run without a DB cannot be mistaken for full coverage.
  globalSetup: '<rootDir>/jest.global-setup.cts',
  // Fails the run if a suite left a company, a person or a signup behind in the database (F-31, F-43b).
  globalTeardown: '<rootDir>/jest.global-teardown.cts',
  // No test reaches the network beyond this machine and its database and cache (A-08).
  // The harness erases a suite's companies and people through the identity module (F-43b).
  setupFiles: [
    '<rootDir>/jest.no-network.cts',
    '<rootDir>/jest.test-erasure.cts',
  ],
  // A Nest application per integration suite leaves a little of itself behind in the worker; over
  // 400 suites that grows until the runner kills the process. Recycle a worker past this size.
  workerIdleMemoryLimit: '1536MB',
};
