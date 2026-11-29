/** @jest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import type React from "react";
import { FullscreenReaderSettingsButton } from "@/app/components/reading/FullscreenReaderSettingsButton";
import {
	OPEN_READER_SETTINGS_EVENT,
	type OpenReaderSettingsDetail,
} from "@/lib/recitation-settings";

const setFullscreenElement = (element: Element | null) => {
	Object.defineProperty(document, "fullscreenElement", {
		configurable: true,
		value: element,
	});
};

describe("FullscreenReaderSettingsButton", () => {
	let target: HTMLDivElement;
	let targetRef: React.RefObject<HTMLDivElement>;

	beforeEach(() => {
		target = document.createElement("div");
		document.body.append(target);
		targetRef = { current: target };
		setFullscreenElement(null);
	});

	afterEach(() => {
		target.remove();
		setFullscreenElement(null);
		Object.defineProperty(document, "webkitFullscreenElement", {
			configurable: true,
			value: null,
		});
	});

	it("stays hidden outside fullscreen and while another element is fullscreen", () => {
		render(<FullscreenReaderSettingsButton targetRef={targetRef} />);
		expect(
			screen.queryByRole("button", { name: "הגדרות קריאה" }),
		).toBeNull();

		setFullscreenElement(document.createElement("main"));
		fireEvent(document, new Event("fullscreenchange"));
		expect(
			screen.queryByRole("button", { name: "הגדרות קריאה" }),
		).toBeNull();
	});

	it("appears only while the book wrapper is fullscreen and opens reader settings", () => {
		const opened = jest.fn();
		window.addEventListener(OPEN_READER_SETTINGS_EVENT, opened);
		render(<FullscreenReaderSettingsButton targetRef={targetRef} />);

		setFullscreenElement(target);
		fireEvent(document, new Event("fullscreenchange"));
		const button = screen.getByRole("button", { name: "הגדרות קריאה" });
		expect(button).toHaveAttribute("aria-haspopup", "dialog");

		fireEvent.click(button);
		expect(opened).toHaveBeenCalledTimes(1);
		const detail = (opened.mock.calls[0][0] as CustomEvent<OpenReaderSettingsDetail>)
			.detail;
		expect(detail).toEqual({ section: "display", opener: button, scoped: false });

		setFullscreenElement(null);
		fireEvent(document, new Event("fullscreenchange"));
		expect(
			screen.queryByRole("button", { name: "הגדרות קריאה" }),
		).toBeNull();
		window.removeEventListener(OPEN_READER_SETTINGS_EVENT, opened);
	});

	it("tracks vendor-prefixed fullscreen state and errors", () => {
		render(<FullscreenReaderSettingsButton targetRef={targetRef} />);
		Object.defineProperty(document, "webkitFullscreenElement", {
			configurable: true,
			value: target,
		});
		fireEvent(document, new Event("webkitfullscreenchange"));
		expect(
			screen.getByRole("button", { name: "הגדרות קריאה" }),
		).toBeInTheDocument();

		Object.defineProperty(document, "webkitFullscreenElement", {
			configurable: true,
			value: null,
		});
		fireEvent(document, new Event("webkitfullscreenerror"));
		expect(
			screen.queryByRole("button", { name: "הגדרות קריאה" }),
		).toBeNull();
	});
});
