// Jest Config for Yarn test using Jest
module.exports = {
	preset: "jest-expo",
	moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json", "node"],
	transformIgnorePatterns: [
		// "node_modules/(?!(jest-)?react-native|react-clone-referenced-element|@react-native-community|expo(nent)?|@expo(nent)?/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|@sentry/.*)",
		"node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg)",
	],
	collectCoverage: false,
	collectCoverageFrom: [
		"**/*.{js,jsx}",
		"!**/coverage/**",
		"!**/node_modules/**",
		"!**/babel.config.js",
		"!**/jest.setup.js",
	],
	// Detox specs run under e2e/jest.config.js, never the unit suite.
	testPathIgnorePatterns: ["/node_modules/", "/e2e/"],
	// First-import/transform of jest-expo + RNTL can exceed the 5s default
	// on slow CI runners; allow headroom instead of false hook timeouts.
	testTimeout: 30000,
	testEnvironment: "node",
	testEnvironmentOptions: {},
	setupFilesAfterEnv: [
		"@testing-library/jest-dom/extend-expect",
		"./__mocks__/@react-native-async-storage/async-storage.js",
	],
};
