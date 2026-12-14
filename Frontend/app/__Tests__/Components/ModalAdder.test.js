import ModalAdder from "../../components/common/ModalAdder";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import "@testing-library/jest-dom";
import { Text } from "react-native-elements";

describe("ModalAdder", () => {
	it("renders correctly", () => {
		render(<ModalAdder />);
	});

	it("renders according to snapshot", () => {
		const snapshot = render(<ModalAdder />).toJSON();
		expect(snapshot).toMatchSnapshot();
	});

	// Note: jest-dom's toBeVisible does not apply to React Native
	// elements, so visibility here means "rendered in the tree".
	it("renders with no modalElement and children by default", async () => {
		const screen = render(<ModalAdder children={<Text>Children</Text>} modalElement={<Text>Modal Element</Text>} />);
		const children = screen.getByText("Children");
		const modalElement = screen.queryByText("Modal Element");
		await waitFor(() => expect(children).toBeTruthy());
		await waitFor(() => expect(modalElement).toBeNull());
	});

	it("renders with modalElement and children on press", async () => {
		const screen = render(<ModalAdder children={<Text>Children</Text>} modalElement={<Text>Modal Element</Text>} />);
		fireEvent.press(screen.getByTestId("Pressable"));
		const children = screen.getByText("Children");
		const modalElement = screen.getByText("Modal Element");
		await waitFor(() => expect(children).toBeTruthy());
		await waitFor(() => expect(modalElement).toBeTruthy());
	});
});
