/** @jest-environment jsdom */
import { act, render } from "@testing-library/react";
import {
	PERUSH_PASUK_ATTR,
	SEFER_PASUK_ATTR,
	scrollToPerushPasuk,
	scrollToSeferPasuk,
	setSeferOpenPerush,
} from "@/app/929/[number]/components/sefer-pasuk-navigation";
import {
	alignElementToScrollAnchor,
	createSeferScrollSync,
	findSeferScrollPanes,
	pasukAtScrollAnchor,
	SeferScrollSync,
} from "@/app/929/[number]/components/sefer-scroll-sync";
import { saveSeferScrollSyncSettings } from "@/lib/sefer-scroll-sync-settings";

const CONTAINER_TOP = 100;
const CONTAINER_HEIGHT = 400;

function domRect(top: number, height = 24): DOMRect {
	return {
		x: 0,
		y: top,
		top,
		bottom: top + height,
		left: 0,
		right: 300,
		width: 300,
		height,
		toJSON: () => ({}),
	} as DOMRect;
}

function mockPaneLayout(
	container: HTMLElement,
	targetOffsets: ReadonlyMap<Element, number>,
	initialScrollTop = 0,
	contentHeight = 1000,
) {
	let scrollTop = initialScrollTop;
	Object.defineProperty(container, "scrollTop", {
		configurable: true,
		get: () => scrollTop,
		set: (value: number) => {
			scrollTop = value;
		},
	});
	Object.defineProperty(container, "scrollHeight", {
		configurable: true,
		value: contentHeight,
	});
	Object.defineProperty(container, "clientHeight", {
		configurable: true,
		value: CONTAINER_HEIGHT,
	});
	container.getBoundingClientRect = () =>
		domRect(CONTAINER_TOP, CONTAINER_HEIGHT);
	for (const target of targetOffsets.keys()) {
		target.getBoundingClientRect = () =>
			domRect(
				CONTAINER_TOP + (targetOffsets.get(target) ?? 0) - container.scrollTop,
			);
	}
}

function animationFrameHarness() {
	const callbacks = new Map<number, FrameRequestCallback>();
	let nextId = 1;
	return {
		callbacks,
		requestAnimationFrame: jest.fn((callback: FrameRequestCallback) => {
			const id = nextId++;
			callbacks.set(id, callback);
			return id;
		}),
		cancelAnimationFrame: jest.fn((id: number) => {
			callbacks.delete(id);
		}),
		flush() {
			const pending = [...callbacks.values()];
			callbacks.clear();
			for (const callback of pending) callback(0);
		},
	};
}

type PanesFixture = ReturnType<typeof mountPanes>;

function mountPanes(root: HTMLElement | Document = document) {
	const host = root instanceof Document ? root.body : root;
	host.innerHTML = `
		<div data-sefer-perek="1">
			<div data-sefer-scripture-scroll>
				<span data-sefer-pasuk="1">א</span>
				<span data-sefer-pasuk="2">ב</span>
				<span data-sefer-pasuk="3">ג</span>
			</div>
		</div>
	<div data-sefer-perush-perek="1">
			<div data-sefer-commentary-scroll>
				<div data-perush-pasuk="1">note 1</div>
				<div data-perush-pasuk="3">note 3</div>
			</div>
		</div>
		<div data-sefer-perek="2">
			<div data-sefer-scripture-scroll>
				<span data-sefer-pasuk="1">other perek</span>
			</div>
		</div>
	<div data-sefer-perush-perek="2">
			<div data-sefer-commentary-scroll>
				<div data-perush-pasuk="1">other note</div>
			</div>
		</div>`;
	const scripture = host.querySelector<HTMLElement>(
		'[data-sefer-perek="1"] [data-sefer-scripture-scroll]',
	) as HTMLElement;
	const commentary = host.querySelector<HTMLElement>(
		'[data-sefer-perush-perek="1"] [data-sefer-commentary-scroll]',
	) as HTMLElement;
	const scriptureTargets = new Map<Element, number>();
	for (const element of scripture.querySelectorAll(`[${SEFER_PASUK_ATTR}]`))
		scriptureTargets.set(
			element,
			(Number(element.getAttribute(SEFER_PASUK_ATTR)) - 1) * 80,
		);
	const commentaryTargets = new Map<Element, number>();
	for (const element of commentary.querySelectorAll(`[${PERUSH_PASUK_ATTR}]`))
		commentaryTargets.set(
			element,
			element.getAttribute(PERUSH_PASUK_ATTR) === "3" ? 100 : 0,
		);
	mockPaneLayout(scripture, scriptureTargets);
	mockPaneLayout(commentary, commentaryTargets);
	return { host, scripture, commentary, scriptureTargets, commentaryTargets };
}

function dispatchScroll(element: HTMLElement) {
	element.dispatchEvent(new Event("scroll", { bubbles: false }));
}

beforeEach(() => {
	localStorage.clear();
	saveSeferScrollSyncSettings(false);
	document.body.innerHTML = "";
});

afterEach(() => {
	setSeferOpenPerush(1, null);
	setSeferOpenPerush(2, null);
	jest.restoreAllMocks();
	document.body.innerHTML = "";
});

describe("pasukAtScrollAnchor", () => {
	it("returns the canonical pasuk whose start reached the reading line", () => {
		const { scripture } = mountPanes();
		expect(pasukAtScrollAnchor(scripture, SEFER_PASUK_ATTR)).toBe(1);
		scripture.scrollTop = 70;
		expect(pasukAtScrollAnchor(scripture, SEFER_PASUK_ATTR)).toBe(2);
		scripture.scrollTop = 150;
		expect(pasukAtScrollAnchor(scripture, SEFER_PASUK_ATTR)).toBe(3);
	});

	it("recognizes a pasuk just below the reading line after scrollTop rounds", () => {
		const { scripture, scriptureTargets } = mountPanes();
		const second = scripture.querySelector('[data-sefer-pasuk="2"]');
		if (!second) throw new Error("Missing second pasuk");
		scriptureTargets.set(second, 80.25);
		mockPaneLayout(scripture, scriptureTargets, 64);
		expect(pasukAtScrollAnchor(scripture, SEFER_PASUK_ATTR)).toBe(2);
		scripture.scrollTop = 63;
		expect(pasukAtScrollAnchor(scripture, SEFER_PASUK_ATTR)).toBe(1);
	});

	it("uses the deepest visible pasuk only at the bottom of a scrollable pane", () => {
		const { scripture } = mountPanes();
		Object.defineProperty(scripture, "scrollHeight", {
			configurable: true,
			value: 420,
		});
		// The 20px scroll range can never bring the pasuk at offset 160 to the
		// 16px reading line. Just above bottom the line still owns pasuk 1; at
		// bottom the visible closing pasuk becomes the only reachable position.
		scripture.scrollTop = 19;
		expect(pasukAtScrollAnchor(scripture, SEFER_PASUK_ATTR)).toBe(1);
		scripture.scrollTop = 20;
		expect(pasukAtScrollAnchor(scripture, SEFER_PASUK_ATTR)).toBe(3);
	});

	it("measures only a logarithmic pasuk path on ordinary scroll frames", () => {
		const scripture = document.createElement("div");
		scripture.setAttribute("data-sefer-scripture-scroll", "");
		for (let pasuk = 1; pasuk <= 100; pasuk++) {
			const element = document.createElement("span");
			element.setAttribute(SEFER_PASUK_ATTR, String(pasuk));
			element.textContent = "pasuk";
			scripture.append(element);
		}
		document.body.replaceChildren(scripture);
		const container = document.querySelector<HTMLElement>(
			"[data-sefer-scripture-scroll]",
		) as HTMLElement;
		const targets = new Map<Element, number>();
		let index = 0;
		for (const element of container.querySelectorAll(`[${SEFER_PASUK_ATTR}]`))
			targets.set(element, index++ * 50);
		mockPaneLayout(container, targets, 300, 6000);
		let measurements = 0;
		for (const target of targets.keys()) {
			const measure = target.getBoundingClientRect;
			target.getBoundingClientRect = () => {
				measurements++;
				return measure();
			};
		}

		expect(pasukAtScrollAnchor(container, SEFER_PASUK_ATTR)).toBe(7);
		expect(measurements).toBeLessThanOrEqual(12);
	});

	it("returns null before the first pasuk and ignores malformed numbers", () => {
		document.body.innerHTML = `
			<div data-sefer-scripture-scroll>
				<span data-sefer-pasuk="x">bad</span>
				<span data-sefer-pasuk="0">zero</span>
				<span data-sefer-pasuk="1">one</span>
			</div>`;
		const container = document.querySelector<HTMLElement>(
			"[data-sefer-scripture-scroll]",
		) as HTMLElement;
		const targets = new Map<Element, number>();
		for (const element of container.querySelectorAll(`[${SEFER_PASUK_ATTR}]`))
			targets.set(element, 48);
		mockPaneLayout(container, targets);
		expect(pasukAtScrollAnchor(container, SEFER_PASUK_ATTR)).toBeNull();
		container.scrollTop = 40;
		expect(pasukAtScrollAnchor(container, SEFER_PASUK_ATTR)).toBe(1);
	});
});

describe("alignElementToScrollAnchor", () => {
	it("aligns the target to the reading line and reports no-op writes", () => {
		const { commentary } = mountPanes();
		const target = commentary.querySelector(
			`[${PERUSH_PASUK_ATTR}="3"]`,
		) as Element;
		expect(alignElementToScrollAnchor(commentary, target)).toBe(84);
		expect(commentary.scrollTop).toBe(84);
		expect(alignElementToScrollAnchor(commentary, target)).toBeNull();
	});

	it("clamps alignment to the scrollable range", () => {
		document.body.innerHTML = `
			<div data-sefer-commentary-scroll>
				<div data-perush-pasuk="1">note</div>
			</div>`;
		const container = document.querySelector<HTMLElement>(
			"[data-sefer-commentary-scroll]",
		) as HTMLElement;
		const target = container.querySelector(`[${PERUSH_PASUK_ATTR}]`) as Element;
		mockPaneLayout(container, new Map([[target, 0]]), 4, 420);
		expect(alignElementToScrollAnchor(container, target)).toBe(0);
		expect(container.scrollTop).toBe(0);

		mockPaneLayout(container, new Map([[target, 800]]), 590, 960);
		expect(alignElementToScrollAnchor(container, target)).toBe(560);
		expect(container.scrollTop).toBe(560);
	});
});

describe("findSeferScrollPanes", () => {
	it("scopes both panes to the requested canonical perek", () => {
		const fixture = mountPanes();
		const panes = findSeferScrollPanes(1, fixture.host) as NonNullable<
			ReturnType<typeof findSeferScrollPanes>
		>;
		expect(panes.scripture).toBe(fixture.scripture);
		expect(panes.commentary).toBe(fixture.commentary);
		const other = findSeferScrollPanes(2, fixture.host) as NonNullable<
			ReturnType<typeof findSeferScrollPanes>
		>;
		expect(other.scripture).not.toBe(fixture.scripture);
		expect(other.commentary).not.toBe(fixture.commentary);
		expect(findSeferScrollPanes(3, fixture.host)).toBeNull();
	});

	it("does not treat the inert מאמרים copy as an open commentary", () => {
		const fixture = mountPanes();
		fixture.host
			.querySelector('[data-sefer-perush-perek="1"]')
			?.setAttribute("inert", "");
		expect(findSeferScrollPanes(1, fixture.host)).toBeNull();
	});
});

describe("createSeferScrollSync", () => {
	function harness() {
		const frames = animationFrameHarness();
		const win = {
			requestAnimationFrame: frames.requestAnimationFrame,
			cancelAnimationFrame: frames.cancelAnimationFrame,
		} as unknown as Window;
		return { frames, win };
	}

	it("moves commentary only for covered pesukim and then pulls scripture back", () => {
		const { scripture, commentary } = mountPanes();
		const { frames, win } = harness();
		const stop = createSeferScrollSync({ scripture, commentary }, win);

		scripture.scrollTop = 70;
		dispatchScroll(scripture);
		frames.flush();
		// Pasuk ב has no commentary group: sparse commentary stays exactly put.
		expect(commentary.scrollTop).toBe(0);

		scripture.scrollTop = 150;
		dispatchScroll(scripture);
		frames.flush();
		expect(commentary.scrollTop).toBe(84);

		// The browser's event for that programmatic write is consumed once and
		// never feeds back into the scripture pane.
		dispatchScroll(commentary);
		frames.flush();
		expect(scripture.scrollTop).toBe(150);

		// A later reader scroll in the same commentary group is still input: it
		// reasserts the pasuk even when scripture was moved independently meanwhile.
		scripture.scrollTop = 180;
		commentary.scrollTop = 90;
		dispatchScroll(commentary);
		frames.flush();
		expect(scripture.scrollTop).toBe(144);
		stop();
	});

	it("keeps scripture as the source when commentary content shortens", async () => {
		const fixture = mountPanes();
		const note3 = fixture.commentary.querySelector(
			`[${PERUSH_PASUK_ATTR}="3"]`,
		) as Element;
		// A long first commentary group puts note 3 deep in the pane; removing
		// that content then shifts note 3 upward and clamps the scroll position.
		fixture.commentaryTargets.set(note3, 500);
		Object.defineProperty(fixture.commentary, "scrollHeight", {
			configurable: true,
			value: 900,
		});
		const { frames, win } = harness();
		const stop = createSeferScrollSync(
			{ scripture: fixture.scripture, commentary: fixture.commentary },
			win,
		);
		fixture.scripture.scrollTop = 150;
		dispatchScroll(fixture.scripture);
		frames.flush();
		expect(fixture.commentary.scrollTop).toBe(484);

		fixture.commentaryTargets.set(note3, 100);
		Object.defineProperty(fixture.commentary, "scrollHeight", {
			configurable: true,
			value: 500,
		});
		fixture.commentary.querySelector(`[${PERUSH_PASUK_ATTR}="1"]`)?.remove();
		await act(async () => {});
		// The browser emits this clamp as a scroll event. It is layout fallout,
		// not a reader request to pull scripture back to the first visible note.
		fixture.commentary.scrollTop = 100;
		dispatchScroll(fixture.commentary);
		frames.flush();

		expect(fixture.scripture.scrollTop).toBe(150);
		expect(fixture.commentary.scrollTop).toBe(84);

		// The mute lasts only through the layout clamp. Once released, an
		// ordinary commentary scroll is reader input again.
		frames.flush();
		fixture.scripture.scrollTop = 180;
		fixture.commentary.scrollTop = 90;
		dispatchScroll(fixture.commentary);
		frames.flush();
		expect(fixture.scripture.scrollTop).toBe(144);
		stop();
	});

	it("consumes explicit pasuk jumps instead of inferring clamped positions", () => {
		const fixture = mountPanes();
		const note2 = document.createElement("div");
		note2.setAttribute(PERUSH_PASUK_ATTR, "2");
		note2.textContent = "note 2";
		fixture.commentary.insertBefore(
			note2,
			fixture.commentary.querySelector(`[${PERUSH_PASUK_ATTR}="3"]`),
		);
		fixture.commentaryTargets.set(note2, 40);
		// Both jumps clamp before their requested pasuk reaches the reading line:
		// pasuk 3 wants 160/100px but these panes can only write 100/50px.
		Object.defineProperty(fixture.scripture, "scrollHeight", {
			configurable: true,
			value: 500,
		});
		Object.defineProperty(fixture.commentary, "scrollHeight", {
			configurable: true,
			value: 450,
		});
		Element.prototype.scrollIntoView = jest.fn(function (this: Element) {
			const scroller = this.closest<HTMLElement>(
				"[data-sefer-scripture-scroll],[data-sefer-commentary-scroll]",
			);
			if (!scroller) return;
			const maxScrollTop = Math.max(
				0,
				scroller.scrollHeight - scroller.clientHeight,
			);
			scroller.scrollTop = Math.min(
				maxScrollTop,
				Math.max(
					0,
					scroller.scrollTop +
						this.getBoundingClientRect().top -
						scroller.getBoundingClientRect().top,
				),
			);
		});
		const { frames, win } = harness();
		const stop = createSeferScrollSync(
			{ scripture: fixture.scripture, commentary: fixture.commentary },
			win,
		);

		expect(scrollToSeferPasuk(1, 3)).toBe(true);
		expect(fixture.scripture.scrollTop).toBe(100);
		dispatchScroll(fixture.scripture);
		frames.flush();
		// The clamped scripture stop reads as pasuk 2. Treating the explicit jump
		// as reader input would pull commentary to note 2 and away from note 3's
		// requested counterpart; consuming it leaves the facing pane untouched.
		expect(fixture.commentary.scrollTop).toBe(0);
		expect(frames.requestAnimationFrame).not.toHaveBeenCalled();

		expect(scrollToPerushPasuk(1, 3)).toBe(true);
		expect(fixture.commentary.scrollTop).toBe(50);
		dispatchScroll(fixture.commentary);
		frames.flush();
		// The reverse jump is deliberate too: scripture remains at its explicit
		// destination instead of following the clamped commentary reading line.
		expect(fixture.scripture.scrollTop).toBe(100);
		expect(frames.requestAnimationFrame).not.toHaveBeenCalled();
		stop();
	});

	it("gives the latest scroll source priority within one animation frame", () => {
		const { scripture, commentary } = mountPanes();
		const { frames, win } = harness();
		const stop = createSeferScrollSync({ scripture, commentary }, win);

		scripture.scrollTop = 150;
		commentary.scrollTop = 90;
		dispatchScroll(scripture);
		dispatchScroll(commentary);
		frames.flush();

		// Scripture would have written 84 in the commentary; the later commentary
		// input wins instead, and only scripture is aligned.
		expect(commentary.scrollTop).toBe(90);
		expect(scripture.scrollTop).toBe(144);
		stop();
	});

	it("reuses pasuk element lists across frames and refreshes commentary after mutations", async () => {
		const fixture = mountPanes();
		const scriptureScan = jest.spyOn(fixture.scripture, "querySelectorAll");
		const commentaryScan = jest.spyOn(fixture.commentary, "querySelectorAll");
		const { frames, win } = harness();
		const stop = createSeferScrollSync(
			{ scripture: fixture.scripture, commentary: fixture.commentary },
			win,
		);
		fixture.commentary.scrollTop = 90;
		dispatchScroll(fixture.commentary);
		frames.flush();
		fixture.commentary.scrollTop = 95;
		dispatchScroll(fixture.commentary);
		frames.flush();
		expect(commentaryScan).toHaveBeenCalledTimes(1);
		expect(scriptureScan).toHaveBeenCalledTimes(1);
		fixture.commentary.append(document.createElement("div"));
		await act(async () => {});
		frames.flush();
		expect(commentaryScan).toHaveBeenCalledTimes(2);
		expect(scriptureScan).toHaveBeenCalledTimes(1);
		frames.flush();
		fixture.commentary.scrollTop = 96;
		dispatchScroll(fixture.commentary);
		frames.flush();
		expect(commentaryScan).toHaveBeenCalledTimes(2);
		expect(scriptureScan).toHaveBeenCalledTimes(1);
		stop();
	});

	it("drops cached pesukim when first-paint scripture is replaced", async () => {
		const fixture = mountPanes();
		const { frames, win } = harness();
		const stop = createSeferScrollSync(
			{ scripture: fixture.scripture, commentary: fixture.commentary },
			win,
		);
		dispatchScroll(fixture.scripture);
		frames.flush();
		expect(fixture.commentary.scrollTop).toBe(0);

		const detached = [
			...fixture.scripture.querySelectorAll(`[${SEFER_PASUK_ATTR}]`),
		];
		const replacementTargets = new Map<Element, number>();
		const replacements = [1, 2, 3].map((pasuk) => {
			const element = document.createElement("span");
			element.setAttribute(SEFER_PASUK_ATTR, String(pasuk));
			element.textContent = "replacement";
			replacementTargets.set(element, (pasuk - 1) * 80);
			return element;
		});
		fixture.scripture.replaceChildren(...replacements);
		for (const element of detached)
			element.getBoundingClientRect = () => domRect(0, 0);
		mockPaneLayout(fixture.scripture, replacementTargets);
		await act(async () => {});

		dispatchScroll(fixture.scripture);
		frames.flush();

		// Detached static nodes measure at the viewport origin. Reusing them
		// would select the final pasuk and drag commentary to note 3 even though
		// the rebuilt chapter still rests at pasuk 1.
		expect(fixture.commentary.scrollTop).toBe(0);
		stop();
	});

	it("cancels a pending frame and removes listeners on cleanup", () => {
		const { scripture, commentary } = mountPanes();
		const { frames, win } = harness();
		const stop = createSeferScrollSync({ scripture, commentary }, win);
		scripture.scrollTop = 150;
		dispatchScroll(scripture);
		expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1);
		stop();
		expect(win.cancelAnimationFrame).toHaveBeenCalled();
		frames.flush();
		expect(commentary.scrollTop).toBe(0);

		scripture.scrollTop = 0;
		dispatchScroll(scripture);
		expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1);
	});

	it("follows the live inert state of the commentary tab", () => {
		const { host, scripture, commentary } = mountPanes();
		const panel = host.querySelector('[data-sefer-perush-perek="1"]');
		panel?.setAttribute("inert", "");
		const { frames, win } = harness();
		const stop = createSeferScrollSync({ scripture, commentary }, win);

		scripture.scrollTop = 150;
		dispatchScroll(scripture);
		frames.flush();
		expect(commentary.scrollTop).toBe(0);
		expect(frames.requestAnimationFrame).not.toHaveBeenCalled();

		panel?.removeAttribute("inert");
		dispatchScroll(scripture);
		frames.flush();
		expect(commentary.scrollTop).toBe(84);
		stop();
	});

	it("ignores malformed scroll positions without throwing", () => {
		const { scripture, commentary } = mountPanes();
		const first = scripture.querySelector(`[${SEFER_PASUK_ATTR}]`) as Element;
		const rest = [...scripture.querySelectorAll(`[${SEFER_PASUK_ATTR}]`)].slice(
			1,
		);
		for (const element of rest) element.remove();
		first.setAttribute(SEFER_PASUK_ATTR, "not-a-number");
		const { frames, win } = harness();
		const stop = createSeferScrollSync({ scripture, commentary }, win);
		scripture.scrollTop = 10;
		expect(() => {
			dispatchScroll(scripture);
			frames.flush();
		}).not.toThrow();
		expect(commentary.scrollTop).toBe(0);
		stop();
	});
});

describe("SeferScrollSync", () => {
	function hookHarness(fixture: PanesFixture) {
		const frames = animationFrameHarness();
		jest
			.spyOn(window, "requestAnimationFrame")
			.mockImplementation(frames.requestAnimationFrame);
		jest
			.spyOn(window, "cancelAnimationFrame")
			.mockImplementation(frames.cancelAnimationFrame);
		const rootRef = { current: fixture.host as HTMLElement };
		render(<SeferScrollSync rootRef={rootRef} perekId={1} isVisible={true} />);
		return frames;
	}

	it("attaches to a mounted commentary as soon as the preference is on", () => {
		const fixture = mountPanes();
		const frames = hookHarness(fixture);
		fixture.scripture.scrollTop = 150;
		dispatchScroll(fixture.scripture);
		expect(frames.requestAnimationFrame).not.toHaveBeenCalled();

		act(() => saveSeferScrollSyncSettings(true));
		dispatchScroll(fixture.scripture);
		expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1);
		frames.flush();
		expect(fixture.commentary.scrollTop).toBe(84);

		act(() => saveSeferScrollSyncSettings(false));
		fixture.scripture.scrollTop = 70;
		dispatchScroll(fixture.scripture);
		expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1);
	});

	it("attaches when the FlipBook mounts the panes after the first commit", async () => {
		saveSeferScrollSyncSettings(true);
		const host = document.createElement("div");
		document.body.appendChild(host);
		const frames = animationFrameHarness();
		jest
			.spyOn(window, "requestAnimationFrame")
			.mockImplementation(frames.requestAnimationFrame);
		jest
			.spyOn(window, "cancelAnimationFrame")
			.mockImplementation(frames.cancelAnimationFrame);
		render(
			<SeferScrollSync
				rootRef={{ current: host }}
				perekId={1}
				isVisible={true}
			/>,
		);

		const fixture = mountPanes(host);
		await act(async () => {});
		fixture.scripture.scrollTop = 150;
		dispatchScroll(fixture.scripture);
		expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1);
		frames.flush();
		expect(fixture.commentary.scrollTop).toBe(84);
	});

	it("detaches while Sefer is hidden or its perek leaves the active spread", () => {
		const fixture = mountPanes();
		saveSeferScrollSyncSettings(true);
		setSeferOpenPerush(1, { name: 'רש"י', pesukim: new Set([1, 3]) });
		const frames = animationFrameHarness();
		jest
			.spyOn(window, "requestAnimationFrame")
			.mockImplementation(frames.requestAnimationFrame);
		jest
			.spyOn(window, "cancelAnimationFrame")
			.mockImplementation(frames.cancelAnimationFrame);
		const rootRef = { current: fixture.host as HTMLElement };
		const view = render(
			<SeferScrollSync rootRef={rootRef} perekId={1} isVisible={true} />,
		);
		fixture.scripture.scrollTop = 150;
		dispatchScroll(fixture.scripture);
		expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1);
		frames.flush();
		expect(fixture.commentary.scrollTop).toBe(84);

		view.rerender(
			<SeferScrollSync rootRef={rootRef} perekId={1} isVisible={false} />,
		);
		fixture.commentary.scrollTop = 90;
		dispatchScroll(fixture.commentary);
		expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1);

		view.rerender(
			<SeferScrollSync rootRef={rootRef} perekId={2} isVisible={true} />,
		);
		dispatchScroll(fixture.commentary);
		expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1);
		view.unmount();
	});

	it("does not attach when the open commentary has no mounted pane", () => {
		const fixture = mountPanes();
		fixture.commentary.remove();
		saveSeferScrollSyncSettings(true);
		setSeferOpenPerush(1, { name: 'רש"י', pesukim: new Set([1]) });
		const frames = hookHarness(fixture);
		fixture.scripture.scrollTop = 150;
		dispatchScroll(fixture.scripture);
		expect(frames.requestAnimationFrame).not.toHaveBeenCalled();
	});
});
