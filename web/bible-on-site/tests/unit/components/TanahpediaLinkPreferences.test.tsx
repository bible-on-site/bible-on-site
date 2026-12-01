/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TanahpediaLinkPreferences } from "@/app/components/TanahpediaLinkPreferences";
import {
	READER_SETTINGS_STORAGE_KEY,
	setStoredReaderSettings,
} from "@/lib/reader-settings";

function renderWithPesukim() {
	return render(
		<>
			<TanahpediaLinkPreferences />
			<article data-tanahpedia-pesukim-scope="">
				<a href="/pedia/a" data-tanahpedia-entry="א">
					first
				</a>
				<a href="/pedia/a" data-tanahpedia-entry="א">
					repeat
				</a>
			</article>
		</>,
	);
}

describe("TanahpediaLinkPreferences", () => {
	let animationFrames: FrameRequestCallback[];
	const flushAnimationFrames = () => {
		for (const callback of animationFrames.splice(0)) callback(0);
	};

	beforeEach(() => {
		animationFrames = [];
		localStorage.clear();
		document.body.innerHTML = "";
		jest
			.spyOn(window, "requestAnimationFrame")
			.mockImplementation((callback) => {
				animationFrames.push(callback);
				return animationFrames.length;
			});
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("applies the stored preference initially and live-updates reversibly", () => {
		setStoredReaderSettings({ tanahpediaPesukim: "first" });
		renderWithPesukim();
		const [first, repeat] = [...document.querySelectorAll("a")];
		expect(first).toHaveAttribute("href", "/pedia/a");
		expect(repeat).not.toHaveAttribute("href");

		act(() => {
			setStoredReaderSettings({ tanahpediaPesukim: "all" });
		});
		expect(repeat).toHaveAttribute("href", "/pedia/a");

		act(() => {
			setStoredReaderSettings({ tanahpediaPesukim: "off" });
		});
		expect(first).not.toHaveAttribute("href");
		expect(repeat).not.toHaveAttribute("href");
	});

	it("applies to later client-inserted reading content", async () => {
		setStoredReaderSettings({ tanahpediaPesukim: "off" });
		render(<TanahpediaLinkPreferences />);
		flushAnimationFrames();
		const scope = document.createElement("article");
		scope.setAttribute("data-tanahpedia-pesukim-scope", "");
		const anchor = document.createElement("a");
		anchor.href = "/pedia/a";
		anchor.dataset.tanahpediaEntry = "א";
		scope.append(anchor);

		await act(async () => {
			document.body.append(scope);
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		act(flushAnimationFrames);

		expect(anchor).not.toHaveAttribute("href");
	});

	it("blocks pointer activation of temporarily unlinked occurrences", () => {
		setStoredReaderSettings({ tanahpediaPesukim: "off" });
		renderWithPesukim();
		const anchor = screen.getByText("first");
		expect(anchor).not.toHaveAttribute("href");
		expect(fireEvent.click(anchor)).toBe(false);
	});

	it("uses same-tab event detail when the storage write is blocked", async () => {
		setStoredReaderSettings({ tanahpediaPesukim: "first" });
		jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new DOMException("quota", "QuotaExceededError");
		});
		renderWithPesukim();
		const repeat = document.querySelectorAll("a")[1];
		expect(repeat).not.toHaveAttribute("href");

		act(() => {
			setStoredReaderSettings({ tanahpediaPesukim: "all" });
		});
		expect(repeat).toHaveAttribute("href", "/pedia/a");

		// The applier's own href restoration queues a mutation scan. That scan
		// must reuse the broadcast choice rather than stale blocked storage.
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		act(flushAnimationFrames);
		expect(repeat).toHaveAttribute("href", "/pedia/a");
	});

	it("reacts to cross-tab writes and clears, and stops observing on unmount", () => {
		setStoredReaderSettings({ tanahpediaPesukim: "off" });
		const view = renderWithPesukim();
		const anchor = screen.getByText("first");
		expect(anchor).not.toHaveAttribute("href");

		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({ tanahpediaPesukim: "first" }),
		);
		act(() => {
			window.dispatchEvent(
				new StorageEvent("storage", { key: READER_SETTINGS_STORAGE_KEY }),
			);
		});
		expect(anchor).toHaveAttribute("href", "/pedia/a");
		const repeat = screen.getByText("repeat");
		expect(repeat).not.toHaveAttribute("href");

		localStorage.clear();
		act(() => {
			window.dispatchEvent(new StorageEvent("storage"));
		});
		expect(repeat).toHaveAttribute("href", "/pedia/a");

		view.unmount();
		expect(() => fireEvent.click(anchor)).not.toThrow();
	});
});
