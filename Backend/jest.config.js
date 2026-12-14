// Quiet node-config warnings in test output (incl. CI, where the gitignored
// Backend/config/*.json files are absent). Workers inherit process.env.
process.env.SUPPRESS_NO_CONFIG_WARNING =
	process.env.SUPPRESS_NO_CONFIG_WARNING ?? "1";

module.exports = {
	preset: "ts-jest",
	testEnvironment: "node",
	coveragePathIgnorePatterns: ["/node_modules/"],
	// transform: {
	//     '^.+\\.tsx?$': 'ts-jest',  // Transform TypeScript files
	// },
	// moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
	globalSetup: "./tests/prisma-environment-setup.ts",
	globalTeardown: "./tests/prisma-environment-teardown.ts",
};
