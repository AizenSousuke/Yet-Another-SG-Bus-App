// Quiet node-config warnings in test output (incl. CI, where the gitignored
// Backend/config/*.json files are absent). Workers inherit process.env.
process.env.SUPPRESS_NO_CONFIG_WARNING =
	process.env.SUPPRESS_NO_CONFIG_WARNING ?? "1";

module.exports = {
	preset: "ts-jest",
	// Global setup provisions ONE in-memory replica set shared by all
	// workers (single DATABASE_URL), and some suites truncate whole
	// collections or assert global counts — parallel workers corrupt each
	// other's fixtures (e.g. me.test.ts vs prismaSingleton.integration).
	// Serial execution keeps the shared-DB suites deterministic.
	maxWorkers: 1,
	testEnvironment: "node",
	coveragePathIgnorePatterns: ["/node_modules/"],
	// transform: {
	//     '^.+\\.tsx?$': 'ts-jest',  // Transform TypeScript files
	// },
	// moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
	globalSetup: "./tests/prisma-environment-setup.ts",
	globalTeardown: "./tests/prisma-environment-teardown.ts",
};
