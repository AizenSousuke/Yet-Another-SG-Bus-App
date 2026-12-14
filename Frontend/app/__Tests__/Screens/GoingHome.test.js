import React from "react";
import GoingHome from "../../screens/GoingHome";
import { act, render } from "@testing-library/react-native";
import { create } from "react-test-renderer";
import { Provider } from "react-redux";

// Minimal fake store: importing the real store starts redux-persist,
// whose write timer crashes Jest workers with the mocked AsyncStorage.
// getState must return the SAME reference every call, otherwise
// useSelector re-renders forever (new goingHome array each time).
const initialState = {
	home: { isLoading: false },
	busStop: { goingOut: [], goingHome: [] },
	settings: { darkMode: false },
};
const store = {
	getState: () => initialState,
	subscribe: () => () => {},
	dispatch: () => {},
};

jest.mock("react-native-gesture-handler", () => {
	// eslint-disable-next-line global-require
	const View = require("react-native/Libraries/Components/View/View");
	const ScrollViewMock = require("react-native/Libraries/Components/ScrollView/ScrollView");
	return {
		Swipeable: View,
		DrawerLayout: View,
		State: {},
		// This is needed to not error out below in the tests
		ScrollView: ScrollViewMock,
		Slider: View,
		Switch: View,
		// TextInput: View,
		ToolbarAndroid: View,
		ViewPagerAndroid: View,
		DrawerLayoutAndroid: View,
		WebView: View,
		NativeViewGestureHandler: View,
		TapGestureHandler: View,
		FlingGestureHandler: View,
		ForceTouchGestureHandler: View,
		LongPressGestureHandler: View,
		PanGestureHandler: View,
		PinchGestureHandler: View,
		RotationGestureHandler: View,
		/* Buttons */
		RawButton: View,
		BaseButton: View,
		RectButton: View,
		BorderlessButton: View,
		/* Other */
		FlatList: View,
		gestureHandlerRootHOC: jest.fn(),
		Directions: {},
	};
});

jest.mock("../../api/api.ts");

describe("GoingHome", () => {
	it("renders properly according to snapshot", () => {
		const screen = render(
			<Provider store={store}>
				<GoingHome updateSettings={() => {}} />
			</Provider>
		).toJSON();
		expect(screen).toMatchSnapshot();
	});

	it("renders list of bus stops properly according to snapshot", async () => {
		const settings = {
			GoingHome: [44221],
		};

		await act(async () => {
			const screen = (
				await create(
					<Provider store={store}>
						<GoingHome settings={settings} updateSettings={() => {}} />
					</Provider>
				)
			).toJSON();
			expect(screen).toMatchSnapshot();
		});
	});
});
