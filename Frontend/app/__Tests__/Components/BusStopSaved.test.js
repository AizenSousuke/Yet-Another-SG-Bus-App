import { act, create } from "react-test-renderer";
import BusStopSaved from "../../components/BusStopSaved";

jest.mock("../../api/api");

// OptionsOverlay imports the real store; avoid booting redux-persist in
// tests (its write timer crashes workers with the mocked AsyncStorage).
jest.mock("../../redux/store", () => ({
	store: {
		dispatch: jest.fn(),
		getState: () => ({}),
		subscribe: () => () => {},
	},
}));

// Icon font loading has no native module in Jest. Mock expo-font so
// vector-icons never reach the Asset download path (which rejects
// with "Cannot read properties of undefined (reading 'exists')" from
// expo-file-system, or an instanceof Asset mismatch when module
// resolution duplicates expo-asset through the junctioned
// node_modules). The expo-asset/expo-file-system mocks below are a
// fallback for any code path that still reaches them.
jest.mock("expo-font", () => ({
	loadAsync: jest.fn().mockResolvedValue(undefined),
	isLoaded: jest.fn(() => true),
	isLoading: jest.fn(() => false),
	unloadAllAsync: jest.fn().mockResolvedValue(undefined),
	unloadAsync: jest.fn().mockResolvedValue(undefined),
}));
// Icon font loading (expo-asset -> expo-file-system) has no native
// module in Jest; return a found file so asset checks resolve instead
// of rejecting with "Cannot read properties of undefined (reading
// 'exists')" during async renders.
jest.mock("expo-asset", () => {
	// Must be a constructor: expo-font checks `source instanceof Asset`.
	class Asset {
		static loadAsync = jest.fn().mockResolvedValue([]);
		static fromModule = jest.fn(() => new Asset());
		static fromURI = jest.fn(() => new Asset());
		uri = "";
		name = "";
		type = "";
		hash = "";
		width = 0;
		height = 0;
		downloaded = true;
		localUri = "";
	}
	return { Asset, default: Asset };
});
jest.mock("expo-file-system", () => ({
	cacheDirectory: "file:///cache/",
	documentDirectory: "file:///documents/",
	getInfoAsync: jest
		.fn()
		.mockResolvedValue({ exists: true, isDirectory: false, md5: "mock-md5" }),
	downloadAsync: jest.fn().mockResolvedValue({ md5: "mock-md5", uri: "" }),
}));

describe("BusStopSaved", () => {
	it("renders properly", async () => {
		await act(async () => {
			await create(<BusStopSaved />);
		});
	});

	it("renders properly according to snapshot", async () => {
		await act(async () => {
			const snapshot = (await create(<BusStopSaved />)).toJSON();
			expect(snapshot).toMatchSnapshot();
		});
	});

	it("renders with the correct data", async () => {
		await act(async () => {
			const snapshot = (
				await create(<BusStopSaved GoingOut={true} code={44221} />)
			).toJSON();

			expect(snapshot).toMatchSnapshot();
		});
	});
});
