/** @jest-environment jsdom */
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";

// The reminder opt-in path navigates to the dedicated bulletin card (#3732).
jest.mock("next/navigation", () => {
	const push = jest.fn();
	const state = { pathname: "/929/1" };
	return {
		useRouter: () => ({ push }),
		usePathname: () => state.pathname,
		__push: push,
		__state: state,
	};
});

import * as nextNavigation from "next/navigation";

const routerPush = () =>
	(nextNavigation as unknown as { __push: jest.Mock }).__push;
const mockPathname = (path: string) => {
	(
		nextNavigation as unknown as { __state: { pathname: string } }
	).__state.pathname = path;
};

import ReaderSettings from "@/app/929/[number]/components/ReaderSettings";
import {
	DIVINE_NAME_MASKING_KEY,
	getDivineNameMaskingSettings,
} from "@/lib/divine-name-settings";
import {
	READER_SETTINGS_STORAGE_KEY,
	READER_SETTINGS_VERSION,
} from "@/lib/reader-settings";
import {
	getRecitationSettings,
	openReaderSettings,
} from "@/lib/recitation-settings";
import { getSeferBookmarkSettings } from "@/lib/sefer-bookmark-settings";
import {
	getSeferScrollSyncSettings,
	SEFER_SCROLL_SYNC_KEY,
} from "@/lib/sefer-scroll-sync-settings";
import { setTaamimContext } from "@/lib/taamim";

beforeAll(() => {
	HTMLDialogElement.prototype.showModal = function () {
		this.setAttribute("open", "");
	};
	HTMLDialogElement.prototype.close = function () {
		this.removeAttribute("open");
	};
});
beforeEach(() => {
	localStorage.clear();
	mockPathname("/929/1");
	setTaamimContext(null);
	document.documentElement.removeAttribute("style");
	delete document.documentElement.dataset.taamim;
	document.documentElement.removeAttribute("data-sefer-view");
	document.documentElement.removeAttribute("data-sefer-scroll-sync-capable");
	document.documentElement.removeAttribute("data-book-view");
	// Default: push unconfigured so the reminder row stays hidden unless a
	// test installs the push environment below.
	global.fetch = jest.fn(async () => ({
		ok: true,
		json: async () => ({ publicKey: null }),
	})) as unknown as typeof fetch;
});
afterEach(() => {
	Reflect.deleteProperty(navigator, "serviceWorker");
	Reflect.deleteProperty(window, "PushManager");
	Reflect.deleteProperty(window, "Notification");
	Object.defineProperty(document, "fullscreenElement", {
		configurable: true,
		value: null,
	});
});

const setFullscreenElement = (element: Element | null) => {
	Object.defineProperty(document, "fullscreenElement", {
		configurable: true,
		value: element,
	});
};

// Minimal push environment mirroring PushNotificationsToggle's suite.
function setupPush(
	env: {
		configured?: boolean;
		supported?: boolean;
		permission?: NotificationPermission;
		subscribed?: boolean;
	} = {},
) {
	const {
		configured = true,
		supported = true,
		permission = "default",
		subscribed = false,
	} = env;
	const endpoint = "https://fcm.googleapis.com/fcm/send/rs";
	const subscription = () => ({
		endpoint,
		toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
		unsubscribe: jest.fn().mockResolvedValue(true),
	});
	const existing = subscribed ? subscription() : null;
	const created = subscription();
	const pushManager = {
		getSubscription: jest.fn().mockResolvedValue(existing),
		subscribe: jest.fn().mockResolvedValue(created),
	};
	const serviceWorker = {
		getRegistration: jest
			.fn()
			.mockResolvedValue(subscribed ? { pushManager } : undefined),
		register: jest.fn().mockResolvedValue({ pushManager }),
		ready: Promise.resolve(),
	};
	const requestPermissionMock = jest.fn().mockResolvedValue(permission);
	global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
		if (!init)
			return {
				ok: true,
				json: async () => ({ publicKey: configured ? "AQID" : null }),
			};
		return { ok: true };
	}) as unknown as typeof fetch;
	if (supported) {
		Object.defineProperty(navigator, "serviceWorker", {
			configurable: true,
			value: serviceWorker,
		});
		Object.assign(window, {
			PushManager: class {},
			Notification: {
				permission,
				requestPermission: requestPermissionMock,
			},
		});
	}
	return { serviceWorker, pushManager, existing, requestPermissionMock };
}

const openPanel = async () => {
	render(<ReaderSettings />);
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
	await act(async () => {});
};
const reminderCheckbox = () =>
	screen.findByRole("checkbox", { name: "התראה יומית בדפדפן" });
// The DOM externs declare a narrower StorageEvent constructor than the
// runtime one; the subscriber only reads `event.key`, so a plain Event
// carrying the property is enough.
const storageEvent = (key: string | null) =>
	Object.assign(new Event("storage"), { key });
// Secondary display settings sit in collapsed groups until revealed.
const expand = (name: string) =>
	fireEvent.click(screen.getByRole("button", { name }));
test("one settings button opens display controls and preserves existing preferences", () => {
	localStorage.setItem(
		READER_SETTINGS_STORAGE_KEY,
		JSON.stringify({ fontStep: 3, lineStep: 1 }),
	);
	render(<ReaderSettings />);
	expect(screen.queryByRole("dialog")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
	expect(screen.getByRole("slider", { name: "גודל גופן" })).toHaveValue("3");
	expand("ריווח");
	expect(screen.getByRole("slider", { name: "ריווח אנכי" })).toHaveValue("1");
	fireEvent.change(screen.getByRole("slider", { name: "ריווח אופקי" }), {
		target: { value: "4" },
	});
	expect(
		document.documentElement.style.getPropertyValue("--perek-word-spacing"),
	).toBe("0.44em");
	fireEvent.change(screen.getByRole("slider", { name: "גודל גופן" }), {
		target: { value: "4" },
	});
	fireEvent.change(screen.getByRole("slider", { name: "ריווח אנכי" }), {
		target: { value: "2" },
	});
	expect(
		JSON.parse(localStorage.getItem(READER_SETTINGS_STORAGE_KEY) ?? "null"),
	).toEqual({
		aliyahCustom: "all",
		fontStep: 4,
		lineStep: 2,
		wordStep: 4,
		fontId: 0,
		tanahpediaPesukim: "all",
		tanahpediaArticles: "all",
		haftaraCustom: "all",
		taamim: "meshulav",
		v: READER_SETTINGS_VERSION,
	});
});

test("mount applies a cantillation choice stored by another tab", () => {
	localStorage.setItem(
		READER_SETTINGS_STORAGE_KEY,
		JSON.stringify({ taamim: "elyon", v: READER_SETTINGS_VERSION }),
	);
	render(<ReaderSettings />);
	expect(document.documentElement.dataset.taamim).toBe("elyon");
});

test.each([
	"/929/70",
	"/929/158",
	"/מסורה/150",
	"/masora/534",
	"/פרשה/יתרו",
	"/parasha/ואתחנן",
])(
	"taamim preference appears inside the applicable reading context %s",
	async (pathname) => {
		mockPathname(pathname);
		await openPanel();
		expect(screen.getByTestId("taamim-setting")).toBeInTheDocument();
	},
);

test.each([
	"/",
	"/929/71",
	"/929/157",
	"/מסורה/148",
	"/masora/544",
	"/פרשה/שמות",
	"/parasha/נצבים",
])(
	"taamim preference stays hidden outside the passage context %s",
	async (pathname) => {
		mockPathname(pathname);
		await openPanel();
		expect(screen.queryByTestId("taamim-setting")).toBeNull();
	},
);

test("taamim preference persists and the active sefer spread overrides the flat pathname", async () => {
	mockPathname("/929/70");
	setTaamimContext({ applicable: false, source: "sefer" });
	await openPanel();
	expect(screen.queryByTestId("taamim-setting")).toBeNull();

	act(() => setTaamimContext({ applicable: true, source: "sefer" }));
	fireEvent.change(
		screen.getByRole("combobox", { name: "מנהג חלוקת העליות" }),
		{ target: { value: 'חב"ד' } },
	);
	fireEvent.change(
		screen.getByRole("combobox", { name: "מנהג קריאת ההפטרה" }),
		{ target: { value: "temani" } },
	);
	const select = await screen.findByRole("combobox", {
		name: "טעמי עשרת הדברות",
	});
	fireEvent.change(select, { target: { value: "tachton" } });
	expect(
		JSON.parse(localStorage.getItem(READER_SETTINGS_STORAGE_KEY) ?? "null"),
	).toMatchObject({
		aliyahCustom: 'חב"ד',
		haftaraCustom: "temani",
		taamim: "tachton",
	});
	expect(document.documentElement.dataset.taamim).toBe("tachton");
});

test("independent aliyah and haftarah customs persist and expose an all-customs default", () => {
	render(<ReaderSettings />);
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));

	const aliyah = screen.getByRole("combobox", {
		name: "מנהג חלוקת העליות",
	});
	const haftara = screen.getByRole("combobox", {
		name: "מנהג קריאת ההפטרה",
	});
	expect(aliyah).toHaveValue("all");
	expect(haftara).toHaveValue("all");
	expect(within(aliyah).getByRole("option", { name: 'חב"ד' })).toBeDefined();
	expect(
		within(aliyah).getByRole("option", { name: "עדות המזרח" }),
	).toBeDefined();
	expect(within(aliyah).getByRole("option", { name: "אשכנז" })).toBeDefined();

	fireEvent.change(aliyah, { target: { value: 'חב"ד' } });
	fireEvent.change(haftara, { target: { value: "temani" } });

	expect(document.documentElement).toHaveAttribute(
		"data-aliyah-custom",
		'חב"ד',
	);
	expect(document.documentElement).toHaveAttribute(
		"data-haftara-custom",
		"temani",
	);
	expect(
		JSON.parse(localStorage.getItem(READER_SETTINGS_STORAGE_KEY) ?? "null"),
	).toEqual(
		expect.objectContaining({
			aliyahCustom: 'חב"ד',
			haftaraCustom: "temani",
			v: READER_SETTINGS_VERSION,
		}),
	);
	expect(aliyah).toHaveValue('חב"ד');
	expect(haftara).toHaveValue("temani");
});

test("display settings save pesukim and article link preferences independently", async () => {
	await openPanel();
	const display = within(screen.getByRole("region", { name: "תצוגה" }));
	const references = display.getByRole("button", { name: "הפניות" });
	expect(references).toHaveAttribute("aria-expanded", "false");
	fireEvent.click(references);

	const pesukim = display.getByRole("group", { name: "פסוקים" });
	const articles = display.getByRole("group", { name: "מאמרים" });
	for (const group of [pesukim, articles]) {
		expect(
			within(group).getByRole("radio", { name: "כל המופעים" }),
		).toBeChecked();
	}

	fireEvent.click(
		within(pesukim).getByRole("radio", { name: "מופע ראשון בלבד" }),
	);
	let stored = JSON.parse(
		localStorage.getItem(READER_SETTINGS_STORAGE_KEY) ?? "null",
	);
	expect(stored).toEqual(
		expect.objectContaining({
			tanahpediaPesukim: "first",
			tanahpediaArticles: "all",
		}),
	);

	fireEvent.click(within(articles).getByRole("radio", { name: "כבוי" }));
	stored = JSON.parse(
		localStorage.getItem(READER_SETTINGS_STORAGE_KEY) ?? "null",
	);
	expect(stored).toEqual(
		expect.objectContaining({
			tanahpediaPesukim: "first",
			tanahpediaArticles: "off",
		}),
	);
	expect(
		within(pesukim).getByRole("radio", { name: "מופע ראשון בלבד" }),
	).toBeChecked();
	expect(within(articles).getByRole("radio", { name: "כבוי" })).toBeChecked();
});

test("using the open panel does not close popovers underneath it", () => {
	render(<ReaderSettings />);
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
	const outside = jest.fn();
	document.addEventListener("mousedown", outside);
	fireEvent.mouseDown(screen.getByRole("slider", { name: "גודל גופן" }));
	expect(outside).not.toHaveBeenCalled();
	fireEvent.mouseDown(document.body);
	expect(outside).toHaveBeenCalledTimes(1);
	document.removeEventListener("mousedown", outside);
});
test("keydown inside the dialog stays out of document hotkeys without preventing native activation", () => {
	render(<ReaderSettings />);
	const opener = screen.getByRole("button", { name: "הגדרות קריאה" });
	fireEvent.click(opener);
	const hotkeys = jest.fn();
	document.addEventListener("keydown", hotkeys);
	try {
		const disclosure = screen.getByRole("button", { name: "ריווח" });
		expect(fireEvent.keyDown(disclosure, { key: " " })).toBe(true);
		fireEvent.keyDown(disclosure, { key: "ArrowRight" });
		expect(hotkeys).not.toHaveBeenCalled();

		fireEvent.keyDown(disclosure, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(hotkeys).not.toHaveBeenCalled();
		expect(opener).toHaveFocus();
	} finally {
		document.removeEventListener("keydown", hotkeys);
	}
});

test("expanding a disclosure re-measures the panel height instead of keeping the opening cap", () => {
	render(<ReaderSettings />);
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
	const dialog = screen.getByRole("dialog");
	let contentHeight = 400;
	Object.defineProperty(dialog, "scrollHeight", {
		configurable: true,
		get: () => contentHeight,
	});
	fireEvent(window, new Event("resize"));
	expect(dialog).toHaveStyle({ maxHeight: "400px" });

	contentHeight = 520;
	fireEvent.click(screen.getByRole("button", { name: "ריווח" }));
	expect(dialog).toHaveStyle({ maxHeight: "520px" });
});

test("a fresh reader selects spacing level 3 / 3 and vertical spacing reaches level 5", () => {
	render(<ReaderSettings />);
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
	expand("ריווח");
	const horizontal = screen.getByRole("slider", { name: "ריווח אופקי" });
	const vertical = screen.getByRole("slider", { name: "ריווח אנכי" });
	expect(horizontal).toHaveValue("2");
	expect(vertical).toHaveValue("2");
	expect(
		horizontal.closest("label")?.querySelector("output"),
	).toHaveTextContent("3");
	expect(vertical.closest("label")?.querySelector("output")).toHaveTextContent(
		"3",
	);
	expect(vertical).toHaveAttribute("max", "4");
	fireEvent.change(vertical, { target: { value: "4" } });
	expect(vertical.closest("label")?.querySelector("output")).toHaveTextContent(
		"5",
	);
	expect(
		document.documentElement.style.getPropertyValue("--perek-line-height"),
	).toBe("2.5");
	expect(
		JSON.parse(localStorage.getItem(READER_SETTINGS_STORAGE_KEY) ?? "null"),
	).toEqual(expect.objectContaining({ lineStep: 4, wordStep: 2 }));
});
test("גלילה מסונכרנת appears only in a capable Sefer view and persists independently", async () => {
	render(<ReaderSettings />);
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
	const syncName = "גלילה מסונכרנת של הפרק והפירושים";
	expect(screen.queryByRole("checkbox", { name: syncName })).toBeNull();

	// Parasha and Masora flipbooks use the generic scroll-lock marker but do
	// not mount the sync engine, so it alone must not expose a no-op toggle.
	act(() => {
		document.documentElement.setAttribute("data-sefer-view", "");
	});
	await act(async () => {});
	expect(screen.queryByRole("checkbox", { name: syncName })).toBeNull();

	act(() => {
		document.documentElement.setAttribute("data-sefer-scroll-sync-capable", "");
	});
	await act(async () => {});
	const toggle = screen.getByRole("checkbox", { name: syncName });
	expect(toggle).not.toBeChecked();

	fireEvent.click(toggle);
	expect(getSeferScrollSyncSettings()).toEqual({ enabled: true });
	expect(
		JSON.parse(localStorage.getItem(SEFER_SCROLL_SYNC_KEY) ?? "null"),
	).toEqual({ enabled: true });

	act(() => {
		localStorage.setItem(
			SEFER_SCROLL_SYNC_KEY,
			JSON.stringify({ enabled: false }),
		);
		window.dispatchEvent(storageEvent(SEFER_SCROLL_SYNC_KEY));
	});
	expect(screen.getByRole("checkbox", { name: syncName })).not.toBeChecked();
	fireEvent.click(screen.getByRole("checkbox", { name: syncName }));
	expect(getSeferScrollSyncSettings()).toEqual({ enabled: true });

	act(() => {
		document.documentElement.removeAttribute("data-sefer-scroll-sync-capable");
	});
	await act(async () => {});
	expect(screen.queryByRole("checkbox", { name: syncName })).toBeNull();
	// Hiding the control with Sefer must not discard the persisted choice.
	expect(getSeferScrollSyncSettings()).toEqual({ enabled: true });
});

test("recitation entry point shows only קריינות without tabs and never leaks into general preferences", () => {
	render(<ReaderSettings />);
	const general = screen.getByRole("button", { name: "הגדרות קריאה" });
	const opener = document.createElement("button");
	document.body.append(opener);
	const expectScoped = () => {
		expect(
			screen.getByRole("dialog", { name: "הגדרות קריינות" }),
		).toBeVisible();
		expect(screen.getByRole("slider", { name: "מהירות" })).toHaveFocus();
		expect(
			screen.queryByRole("navigation", { name: "קטגוריות הגדרות" }),
		).toBeNull();
		expect(screen.queryByRole("button", { name: "תצוגה" })).toBeNull();
		expect(screen.queryByRole("slider", { name: "גודל גופן" })).toBeNull();
		expect(screen.queryByRole("checkbox", { name: "הסתר שם השם" })).toBeNull();
	};
	const expectFull = () => {
		expect(screen.getByRole("dialog", { name: "הגדרות קריאה" })).toBeVisible();
		expect(
			screen.getByRole("navigation", { name: "קטגוריות הגדרות" }),
		).toBeVisible();
		expect(screen.getByRole("slider", { name: "גודל גופן" })).toHaveFocus();
		fireEvent.click(screen.getByRole("button", { name: "קריינות" }));
		expect(screen.getByRole("slider", { name: "מהירות" })).toBeVisible();
	};
	act(() => openReaderSettings("recitation", opener, true));
	expectScoped();
	fireEvent.change(screen.getByRole("slider", { name: "מהירות" }), {
		target: { value: "1.25" },
	});
	expect(getRecitationSettings().speed).toBe(1.25);
	fireEvent.click(screen.getByRole("button", { name: "סגירת הגדרות" }));
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(opener).toHaveFocus();
	fireEvent.click(general);
	expectFull();
	fireEvent.click(screen.getByRole("button", { name: "סגירת הגדרות" }));
	expect(general).toHaveFocus();
	act(() => openReaderSettings("recitation", opener, true));
	expectScoped();
	expect(screen.getByRole("slider", { name: "מהירות" })).toHaveValue("1.25");
	opener.remove();
});
test("perek shortcut opens the same modal focused on narration and returns focus on close", () => {
	render(<ReaderSettings />);
	const opener = document.createElement("button");
	document.body.append(opener);
	act(() => openReaderSettings("recitation", opener));
	expect(screen.getByRole("slider", { name: "מהירות" })).toHaveFocus();
	expect(screen.queryByRole("slider", { name: "גודל גופן" })).toBeNull();
	fireEvent.change(screen.getByRole("slider", { name: "מהירות" }), {
		target: { value: "1.5" },
	});
	fireEvent.change(screen.getByRole("slider", { name: "עוצמה" }), {
		target: { value: "0.4" },
	});
	const autoScroll = screen.getByRole("checkbox", {
		name: "גלילה אוטומטית בזמן הקריינות",
	});
	expect(autoScroll).toBeChecked();
	fireEvent.click(autoScroll);
	expect(getRecitationSettings().autoScroll).toBe(false);
	fireEvent.click(autoScroll);
	expect(getRecitationSettings().autoScroll).toBe(true);
	fireEvent.change(
		screen.getByRole("combobox", { name: "אורך הפסקה בין פסוקים" }),
		{ target: { value: "1000" } },
	);
	expect(getRecitationSettings()).toEqual({
		speed: 1.5,
		volume: 0.4,
		versePauseMs: 1000,
		autoScroll: true,
	});
	fireEvent.change(
		screen.getByRole("combobox", { name: "אורך הפסקה בין פסוקים" }),
		{ target: { value: "original" } },
	);
	expect(getRecitationSettings().versePauseMs).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "תצוגה" }));
	expect(screen.getByRole("slider", { name: "גודל גופן" })).toHaveFocus();
	fireEvent.click(screen.getByRole("button", { name: "סגירת הגדרות" }));
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(opener).toHaveFocus();
	opener.remove();
});
test("Escape closes the modal and cross-tab preferences update its controls", () => {
	render(<ReaderSettings />);
	const button = screen.getByRole("button", { name: "הגדרות קריאה" });
	fireEvent.click(button);
	act(() => {
		localStorage.setItem(
			READER_SETTINGS_STORAGE_KEY,
			JSON.stringify({ fontStep: 0, lineStep: 2, wordStep: 1 }),
		);
		// Unrelated keys must not refresh the panel; the owned key does.
		window.dispatchEvent(storageEvent("otherPref"));
		// A null key (e.g. localStorage.clear() in another tab) is ignored too.
		window.dispatchEvent(storageEvent(null));
		expect(screen.getByRole("slider", { name: "גודל גופן" })).toHaveValue("2");
		window.dispatchEvent(storageEvent(READER_SETTINGS_STORAGE_KEY));
	});
	expect(screen.getByRole("slider", { name: "גודל גופן" })).toHaveValue("0");
	fireEvent(
		screen.getByRole("dialog"),
		new Event("cancel", { bubbles: true, cancelable: true }),
	);
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(button).toHaveFocus();
});

test("fullscreen opener gets an upward in-surface popover, focus return, and exit cleanup", () => {
	const surface = document.createElement("div");
	const opener = document.createElement("button");
	surface.append(opener);
	document.body.append(surface);
	setFullscreenElement(surface);
	jest.spyOn(opener, "getBoundingClientRect").mockReturnValue({
		left: 24,
		top: 700,
		bottom: 740,
		right: 64,
		width: 40,
		height: 40,
		x: 24,
		y: 700,
		toJSON: () => ({}),
	});
	const widthSpy = jest
		.spyOn(HTMLElement.prototype, "offsetWidth", "get")
		.mockReturnValue(340);
	const heightSpy = jest
		.spyOn(HTMLElement.prototype, "offsetHeight", "get")
		.mockReturnValue(400);
	render(<ReaderSettings />);

	act(() => openReaderSettings("display", opener));
	const dialog = screen.getByRole("dialog", { name: "הגדרות קריאה" });
	expect(dialog.parentElement).toBe(surface);
	expect(dialog).toHaveStyle({ left: "24px", top: "292px" });

	fireEvent.click(screen.getByRole("button", { name: "סגירת הגדרות" }));
	expect(opener).toHaveFocus();

	act(() => openReaderSettings("display", opener));
	expect(screen.getByRole("dialog", { name: "הגדרות קריאה" })).toBeVisible();
	setFullscreenElement(null);
	fireEvent(document, new Event("fullscreenchange"));
	expect(screen.queryByRole("dialog")).toBeNull();

	widthSpy.mockRestore();
	heightSpy.mockRestore();
	surface.remove();
});

test("display section exposes הסתר שם השם toggle and per-name choices", () => {
	render(<ReaderSettings />);
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
	const toggle = screen.getByRole("checkbox", { name: "הסתר שם השם" });
	expand("כתיב השמות");
	// #2404: masking is on by default and אל defaults to א-ל.
	expect(toggle).toBeChecked();
	expect(screen.getByRole("radio", { name: "א-ל" })).toBeChecked();
	// The enable flag is independent of the per-name choices, which keep
	// their own stored values.
	expect(getDivineNameMaskingSettings()).toEqual(
		expect.objectContaining({
			enabled: true,
			elohim: "hyphen",
			yhwh: "heh",
			el: "hyphen",
		}),
	);
	fireEvent.click(screen.getByRole("radio", { name: "אלקים" }));
	expect(getDivineNameMaskingSettings().elohim).toBe("elokim");
	fireEvent.click(screen.getByRole("radio", { name: "ד'" }));
	expect(getDivineNameMaskingSettings().yhwh).toBe("dalet");
	// Custom text stays disabled until אחר is chosen for that name (אל has
	// no אחר option at all).
	const custom = screen.getByRole("textbox", {
		name: "כתיב חלופי עבור שדי",
	});
	expect(custom).toBeDisabled();
	fireEvent.click(
		within(screen.getByRole("group", { name: "אלהים" })).getByRole("radio", {
			name: "אחר",
		}),
	);
	expect(getDivineNameMaskingSettings().elohim).toBe("custom");
	fireEvent.click(
		within(screen.getByRole("group", { name: "שדי" })).getByRole("radio", {
			name: "אחר",
		}),
	);
	fireEvent.change(custom, { target: { value: "אל חי" } });
	expect(getDivineNameMaskingSettings()).toEqual(
		expect.objectContaining({ shaddai: "custom", shaddaiCustom: "אל חי" }),
	);
	fireEvent.click(toggle);
	expect(getDivineNameMaskingSettings()).toEqual(
		expect.objectContaining({ enabled: false, elohim: "custom" }),
	);
	expect(
		JSON.parse(localStorage.getItem(DIVINE_NAME_MASKING_KEY) ?? "null"),
	).toEqual(getDivineNameMaskingSettings());
});

test.each([
	[50, 150],
	[350, 150],
	[150, 50],
	[150, 350],
])(
	"backdrop click at (%i, %i) closes settings while clicks inside keep them open",
	(clientX, clientY) => {
		render(<ReaderSettings />);
		const button = screen.getByRole("button", { name: "הגדרות קריאה" });
		fireEvent.click(button);
		const dialog = screen.getByRole("dialog");
		jest.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
			left: 100,
			top: 100,
			right: 300,
			bottom: 300,
			width: 200,
			height: 200,
			x: 100,
			y: 100,
			toJSON: () => ({}),
		});
		fireEvent.click(dialog, { clientX: 150, clientY: 150 });
		expect(dialog).toBeVisible();
		fireEvent.click(dialog, { clientX, clientY });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(button).toHaveFocus();
	},
);

test("הסתר שם השם is one group whose sub-options are disabled while it is off", () => {
	localStorage.setItem(
		DIVINE_NAME_MASKING_KEY,
		JSON.stringify({
			enabled: false,
			elohim: "custom",
			elohimCustom: "אלוקים",
			shaddai: "asis",
		}),
	);
	render(<ReaderSettings />);
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
	const group = screen.getByRole("group", { name: "הסתר שם השם" });
	const toggle = within(group).getByRole("checkbox", { name: "הסתר שם השם" });
	expand("כתיב השמות");
	const radios = within(group).getAllByRole("radio");
	const elohimCustom = within(group).getByRole("textbox", {
		name: "כתיב חלופי עבור אלהים",
	});
	const shaddaiCustom = within(group).getByRole("textbox", {
		name: "כתיב חלופי עבור שדי",
	});
	expect(toggle).toBeEnabled();
	expect(toggle).not.toBeChecked();
	for (const radio of radios) expect(radio).toBeDisabled();
	expect(elohimCustom).toBeDisabled();
	expect(shaddaiCustom).toBeDisabled();
	const before = getDivineNameMaskingSettings();
	fireEvent.click(within(group).getByRole("radio", { name: "ד'" }));
	expect(getDivineNameMaskingSettings()).toEqual(before);

	fireEvent.click(toggle);
	expect(toggle).toBeChecked();
	for (const radio of radios) expect(radio).toBeEnabled();
	expect(
		within(screen.getByRole("group", { name: "אלהים" })).getByRole("radio", {
			name: "אחר",
		}),
	).toBeChecked();
	expect(elohimCustom).toBeEnabled();
	expect(elohimCustom).toHaveValue("אלוקים");
	expect(shaddaiCustom).toBeDisabled();
	fireEvent.click(within(group).getByRole("radio", { name: "ד'" }));
	expect(getDivineNameMaskingSettings().yhwh).toBe("dalet");

	fireEvent.click(toggle);
	for (const radio of radios) expect(radio).toBeDisabled();
	expect(elohimCustom).toBeDisabled();
	expect(getDivineNameMaskingSettings()).toEqual(
		expect.objectContaining({
			enabled: false,
			elohim: "custom",
			elohimCustom: "אלוקים",
			yhwh: "dalet",
		}),
	);
});
test("סימניות keeps only the visibility toggle and the קיבוע choice in Sefer view (#2974)", () => {
	document.documentElement.setAttribute("data-book-view", "");
	render(<ReaderSettings />);
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
	const group = screen.getByRole("group", { name: "סימניות פרקים" });
	const toggle = within(group).getByRole("checkbox", {
		name: "סימניות פרקים",
	});
	// The attachment select renders directly — no disclosure to expand,
	// and the retired placement/orientation/order/upcoming-only controls
	// are gone from the accessibility tree.
	const attachment = within(group).getByRole("combobox", {
		name: "קיבוע סימניות",
	});
	expect(toggle).toBeChecked();
	expect(attachment).toHaveValue("leaf");
	expect(
		within(group).queryByRole("combobox", { name: "מיקום סימניות" }),
	).toBeNull();
	expect(
		within(group).queryByRole("combobox", { name: "כיוון סימניות" }),
	).toBeNull();
	expect(
		within(group).queryByRole("combobox", { name: "סדר סימניות" }),
	).toBeNull();
	expect(
		within(group).queryByRole("checkbox", { name: "הצג רק פרקים הבאים" }),
	).toBeNull();

	fireEvent.change(attachment, { target: { value: "pinned" } });
	expect(getSeferBookmarkSettings()).toEqual({
		enabled: true,
		attachment: "pinned",
	});

	fireEvent.click(toggle);
	expect(getSeferBookmarkSettings().enabled).toBe(false);
	expect(attachment).toBeDisabled();
	// A disabled fieldset also guards the write path — matching the masking
	// group convention, programmatic edits while hidden must not persist.
	fireEvent.change(attachment, { target: { value: "leaf" } });
	expect(getSeferBookmarkSettings().attachment).toBe("pinned");
	fireEvent.click(toggle);
	expect(attachment).toBeEnabled();
});

test("perek bookmark settings follow the active reader mode", async () => {
	render(<ReaderSettings />);
	fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
	expect(screen.queryByRole("group", { name: "סימניות פרקים" })).toBeNull();

	act(() => {
		document.documentElement.setAttribute("data-book-view", "");
	});
	expect(
		await screen.findByRole("checkbox", { name: "סימניות פרקים" }),
	).toBeChecked();
	fireEvent.change(screen.getByRole("combobox", { name: "קיבוע סימניות" }), {
		target: { value: "pinned" },
	});
	fireEvent.click(screen.getByRole("checkbox", { name: "סימניות פרקים" }));

	act(() => {
		document.documentElement.removeAttribute("data-book-view");
	});
	await waitFor(() => {
		expect(screen.queryByRole("group", { name: "סימניות פרקים" })).toBeNull();
	});

	act(() => {
		document.documentElement.setAttribute("data-book-view", "");
	});
	const toggle = await screen.findByRole("checkbox", { name: "סימניות פרקים" });
	expect(toggle).not.toBeChecked();
	expect(screen.getByRole("combobox", { name: "קיבוע סימניות" })).toHaveValue(
		"pinned",
	);
});

for (const path of ["/parasha/1", "/masora/1"]) {
	test(`perek bookmark settings stay hidden in the ${path} book`, async () => {
		mockPathname(path);
		render(<ReaderSettings />);
		fireEvent.click(screen.getByRole("button", { name: "הגדרות קריאה" }));
		act(() => {
			document.documentElement.setAttribute("data-book-view", "");
		});
		// Flush the MutationObserver before asserting: a missing pathname
		// guard reveals the group only in that asynchronous delivery.
		await act(async () => {});
		// The shared book flag is up, but only the 929 Sefer view renders
		// Perek tabs — other divisions never show the group (#3873).
		expect(document.documentElement.hasAttribute("data-book-view")).toBe(true);
		expect(screen.queryByRole("group", { name: "סימניות פרקים" })).toBeNull();
	});
}

test("secondary display settings stay collapsed behind groups that keep their state across reopening", () => {
	document.documentElement.setAttribute("data-book-view", "");
	render(<ReaderSettings />);
	const opener = screen.getByRole("button", { name: "הגדרות קריאה" });
	fireEvent.click(opener);
	// Primary controls are always visible.
	expect(screen.getByRole("slider", { name: "גודל גופן" })).toBeVisible();
	expect(screen.getByRole("combobox", { name: "גופן פסוקים" })).toBeVisible();
	expect(screen.getByRole("checkbox", { name: "הסתר שם השם" })).toBeVisible();
	expect(screen.getByRole("checkbox", { name: "סימניות פרקים" })).toBeVisible();
	// קיבוע is a primary bookmark control now (#2974) — visible without
	// expanding any group.
	expect(screen.getByRole("combobox", { name: "קיבוע סימניות" })).toBeVisible();
	const groups = {
		ריווח: () => screen.queryByRole("slider", { name: "ריווח אופקי" }),
		"כתיב השמות": () => screen.queryByRole("radio", { name: "א-ל" }),
	};
	for (const [name, control] of Object.entries(groups)) {
		const header = screen.getByRole("button", { name });
		expect(header).toHaveAttribute("aria-expanded", "false");
		expect(control()).toBeNull();
		header.focus();
		fireEvent.click(header);
		expect(header).toHaveAttribute("aria-expanded", "true");
		expect(header).toHaveFocus();
		const body = document.getElementById(
			header.getAttribute("aria-controls") ?? "",
		);
		expect(body).toContainElement(control());
	}
	fireEvent.click(screen.getByRole("button", { name: "סגירת הגדרות" }));
	fireEvent.click(opener);
	for (const control of Object.values(groups)) expect(control()).toBeVisible();
	expand("ריווח");
	expect(screen.getByRole("button", { name: "ריווח" })).toHaveAttribute(
		"aria-expanded",
		"false",
	);
	expect(groups.ריווח()).toBeNull();
});

describe("התראה יומית בדפדפן (#3732)", () => {
	it("stays hidden when the deployment has push turned off", async () => {
		setupPush({ configured: false });
		await openPanel();
		await act(async () => {});
		expect(
			screen.queryByRole("checkbox", { name: "התראה יומית בדפדפן" }),
		).toBeNull();
	});

	it("subscribes directly when permission is already granted, without prompting", async () => {
		const { pushManager, requestPermissionMock } = setupPush({
			permission: "granted",
		});
		await openPanel();
		const checkbox = await reminderCheckbox();
		expect(checkbox).not.toBeChecked();
		await act(async () => {
			fireEvent.click(checkbox);
		});
		expect(requestPermissionMock).not.toHaveBeenCalled();
		expect(pushManager.subscribe).toHaveBeenCalled();
		expect(global.fetch).toHaveBeenLastCalledWith(
			"/api/push/subscription",
			expect.objectContaining({ method: "POST" }),
		);
		expect(checkbox).toBeChecked();
	});

	it("navigates to the dedicated section instead of prompting when permission is default", async () => {
		const { pushManager, requestPermissionMock } = setupPush({
			permission: "default",
		});
		await openPanel();
		const checkbox = await reminderCheckbox();
		await act(async () => {
			fireEvent.click(checkbox);
		});
		expect(requestPermissionMock).not.toHaveBeenCalled();
		expect(pushManager.subscribe).not.toHaveBeenCalled();
		expect(routerPush()).toHaveBeenCalledWith("/#bulletin-push");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("shows the on state and unsubscribes directly from the dropdown", async () => {
		const { existing } = setupPush({ subscribed: true });
		await openPanel();
		const checkbox = await reminderCheckbox();
		expect(checkbox).toBeChecked();
		await act(async () => {
			fireEvent.click(checkbox);
		});
		expect(global.fetch).toHaveBeenLastCalledWith(
			"/api/push/subscription",
			expect.objectContaining({ method: "DELETE" }),
		);
		expect(existing?.unsubscribe).toHaveBeenCalled();
		expect(checkbox).not.toBeChecked();
	});

	it("keeps the reminder checked and lets opt-out retry when the delete fails", async () => {
		const { existing } = setupPush({ subscribed: true });
		let deleteOk = false;
		(global.fetch as jest.Mock).mockImplementation(
			async (_url: string, init?: RequestInit) =>
				init
					? { ok: init.method === "POST" ? true : deleteOk }
					: {
							ok: true,
							json: async () => ({ publicKey: "AQID" }),
						},
		);
		await openPanel();
		const checkbox = await reminderCheckbox();
		expect(checkbox).toBeChecked();
		await act(async () => {
			fireEvent.click(checkbox);
		});
		// The subscription is still live — the checkbox must keep reflecting
		// "on" so unchecking retries the DELETE rather than offering opt-in.
		expect(existing?.unsubscribe).not.toHaveBeenCalled();
		expect(checkbox).toBeChecked();
		expect(
			screen.getByRole("group", { name: "התראה יומית בדפדפן" }),
		).toHaveTextContent("נסו שוב");

		deleteOk = true;
		await act(async () => {
			fireEvent.click(checkbox);
		});
		expect(global.fetch).toHaveBeenLastCalledWith(
			"/api/push/subscription",
			expect.objectContaining({ method: "DELETE" }),
		);
		expect(existing?.unsubscribe).toHaveBeenCalled();
		expect(checkbox).not.toBeChecked();
	});

	it("shows the blocked state with a disabled control", async () => {
		setupPush({ permission: "denied" });
		await openPanel();
		const checkbox = await reminderCheckbox();
		expect(checkbox).toBeDisabled();
		expect(checkbox).not.toBeChecked();
		expect(
			screen.getByRole("group", { name: "התראה יומית בדפדפן" }),
		).toHaveTextContent("ההתראות חסומות בדפדפן");
	});

	it("shows the unsupported state with a disabled control", async () => {
		setupPush({ supported: false });
		await openPanel();
		const checkbox = await reminderCheckbox();
		expect(checkbox).toBeDisabled();
		expect(
			screen.getByRole("group", { name: "התראה יומית בדפדפן" }),
		).toHaveTextContent("אינו תומך");
	});
});
