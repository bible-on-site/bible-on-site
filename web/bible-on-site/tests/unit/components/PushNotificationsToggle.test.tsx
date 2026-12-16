/**
 * @jest-environment jsdom
 */
import { createHash } from "node:crypto";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
	detectBulletinBrowserTheme,
	PushNotificationsToggle,
} from "@/app/components/PushNotificationsToggle";
import {
	base64UrlToBytes,
	PUSH_SECTION_ID,
	PUSH_STATUS_EVENT,
	readPushState,
} from "@/lib/push-notifications";

const FCM = "https://fcm.googleapis.com/fcm/send/abc";

function pushSubscription() {
	return {
		endpoint: FCM,
		toJSON: () => ({ endpoint: FCM, keys: { p256dh: "p", auth: "a" } }),
		unsubscribe: jest.fn().mockResolvedValue(true),
	};
}

interface Env {
	configured?: boolean;
	supported?: boolean;
	permission?: NotificationPermission;
	requestPermission?: NotificationPermission;
	subscribed?: boolean;
	postOk?: boolean;
	deleteOk?: boolean;
}

function setup(env: Env = {}) {
	const {
		configured = true,
		supported = true,
		permission = "default",
		requestPermission = "granted",
		subscribed = false,
		postOk = true,
		deleteOk = true,
	} = env;
	const existing = subscribed ? pushSubscription() : null;
	const created = pushSubscription();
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
	const requestPermissionMock = jest.fn().mockResolvedValue(requestPermission);
	const fetchMock = jest.fn(async (_url: string, init?: RequestInit) => {
		if (!init) {
			return {
				ok: true,
				json: async () => ({ publicKey: configured ? "AQID" : null }),
			};
		}
		return { ok: init.method === "POST" ? postOk : deleteOk };
	});
	global.fetch = fetchMock as unknown as typeof fetch;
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
	return {
		fetchMock,
		serviceWorker,
		pushManager,
		existing,
		created,
		requestPermissionMock,
	};
}

const card = () => document.getElementById(PUSH_SECTION_ID);
const enableButton = () => screen.getByRole("button", { name: "הפעלת התראות" });
const disableButton = () =>
	screen.getByRole("button", { name: "ביטול התראות" });
const noDisableButton = () =>
	expect(
		screen.queryByRole("button", { name: "ביטול התראות" }),
	).not.toBeInTheDocument();
const noEnableButton = () =>
	expect(
		screen.queryByRole("button", { name: "הפעלת התראות" }),
	).not.toBeInTheDocument();

async function renderToggle() {
	await act(async () => {
		render(<PushNotificationsToggle />);
	});
}

async function click(name: string) {
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name }));
	});
}

describe("PushNotificationsToggle", () => {
	afterEach(() => {
		Reflect.deleteProperty(navigator, "serviceWorker");
		Reflect.deleteProperty(navigator, "userAgentData");
		Reflect.deleteProperty(window, "PushManager");
		Reflect.deleteProperty(window, "Notification");
		window.location.hash = "";
		jest.restoreAllMocks();
	});

	describe("when push is turned off on the server", () => {
		it("renders nothing", async () => {
			setup({ configured: false });
			await renderToggle();
			expect(card()).toBeNull();
			expect(screen.queryByRole("status")).not.toBeInTheDocument();
		});
	});

	it("renders nothing when the status check returns an error", async () => {
		setup();
		global.fetch = jest.fn().mockResolvedValue({ ok: false });
		await renderToggle();
		expect(card()).toBeNull();
	});

	it("renders nothing when the status check fails", async () => {
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		setup();
		global.fetch = jest.fn().mockRejectedValue(new Error("offline"));
		await renderToggle();
		expect(card()).toBeNull();
		expect(warn).toHaveBeenCalled();
	});

	it("explains unsupported browsers without action controls", async () => {
		setup({ supported: false });
		await renderToggle();
		expect(card()).not.toBeNull();
		expect(screen.getByRole("status")).toHaveTextContent("אינו תומך");
		expect(
			screen.queryByRole("button", { name: "הפעלת התראות" }),
		).not.toBeInTheDocument();
	});

	it("ignores a status check that resolves after unmount", async () => {
		setup();
		const { unmount } = render(<PushNotificationsToggle />);
		unmount();
		await act(async () => {});
		expect(card()).toBeNull();
	});

	it("explains blocked notifications without action controls", async () => {
		setup({ permission: "denied" });
		await renderToggle();
		expect(screen.getByRole("status")).toHaveTextContent("חסומות");
		expect(
			screen.queryByRole("button", { name: "הפעלת התראות" }),
		).not.toBeInTheDocument();
	});

	it("never requests permission on load", async () => {
		const { requestPermissionMock } = setup();
		await renderToggle();
		expect(requestPermissionMock).not.toHaveBeenCalled();
	});

	it("anchors the card for the dropdown's navigation target", async () => {
		setup();
		await renderToggle();
		expect(card()?.id).toBe(PUSH_SECTION_ID);
		expect(card()).toHaveAttribute("tabIndex", "-1");
		expect(screen.getByRole("heading", { name: "דפדפן" })).toBeInTheDocument();
	});

	it("focuses the card when navigated to via its hash", async () => {
		setup();
		window.location.hash = `#${PUSH_SECTION_ID}`;
		await renderToggle();
		expect(card()).toHaveFocus();
	});

	it.each([
		[["Google Chrome"], "cardPushChrome"],
		[["Microsoft Edge"], "cardPushEdge"],
		[["Firefox"], "cardPushFirefox"],
	] as const)("applies the %s card palette after hydration", async (brands, themeClass) => {
		setup();
		Object.defineProperty(navigator, "userAgentData", {
			configurable: true,
			value: { brands: brands.map((brand) => ({ brand })) },
		});
		await renderToggle();
		expect(card()).toHaveClass("cardPush");
		expect(card()).toHaveClass(themeClass);
	});

	it("keeps the fallback card palette for an unidentified browser", async () => {
		setup();
		await renderToggle();
		expect(card()).toHaveClass("cardPush");
		expect(card()).not.toHaveClass("cardPushChrome");
		expect(card()).not.toHaveClass("cardPushEdge");
		expect(card()).not.toHaveClass("cardPushFirefox");
	});

	describe("when not subscribed", () => {
		it("shows the off state through a single enable control", async () => {
			setup();
			await renderToggle();
			expect(enableButton()).toBeEnabled();
			noDisableButton();
		});

		it("keeps the empty feedback live region before the bottom action", async () => {
			setup();
			await renderToggle();
			const status = screen.getByRole("status");
			expect(status).toBeEmptyDOMElement();
			expect(
				status.compareDocumentPosition(enableButton()) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		});

		it("requests permission once from the enable click and subscribes", async () => {
			const { fetchMock, serviceWorker, pushManager, requestPermissionMock } =
				setup();
			await renderToggle();
			await click("הפעלת התראות");
			expect(requestPermissionMock).toHaveBeenCalledTimes(1);
			expect(serviceWorker.register).toHaveBeenCalledWith("/sw.js", {
				scope: "/",
				updateViaCache: "none",
			});
			expect(pushManager.subscribe).toHaveBeenCalledWith({
				userVisibleOnly: true,
				applicationServerKey: Uint8Array.from([1, 2, 3]),
			});
			expect(fetchMock).toHaveBeenLastCalledWith(
				"/api/push/subscription",
				expect.objectContaining({ method: "POST" }),
			);
			const status = screen.getByRole("status");
			expect(status).toHaveTextContent("פעילה");
			expect(
				status.compareDocumentPosition(disableButton()) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
			expect(disableButton()).toBeEnabled();
			noEnableButton();
		});

		it.each([
			["default", false],
			["denied", true],
		] as const)("stays off when permission is %s", async (answer, blocked) => {
			const { serviceWorker } = setup({ requestPermission: answer });
			await renderToggle();
			await click("הפעלת התראות");
			expect(serviceWorker.register).not.toHaveBeenCalled();
			if (blocked) {
				expect(screen.getByRole("status")).toHaveTextContent("חסומות");
				expect(
					screen.queryByRole("button", { name: "הפעלת התראות" }),
				).not.toBeInTheDocument();
			} else {
				expect(enableButton()).toBeEnabled();
			}
		});

		it("rolls back the browser subscription when the server rejects it", async () => {
			const { created } = setup({ postOk: false });
			await renderToggle();
			await click("הפעלת התראות");
			expect(created.unsubscribe).toHaveBeenCalled();
			expect(screen.getByRole("status")).toHaveTextContent("נסו שוב");
			// Nothing was stored — the toggle keeps offering opt-in.
			expect(enableButton()).toBeEnabled();
			noDisableButton();
		});

		it("reports an error when subscribing throws", async () => {
			const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
			const { pushManager } = setup();
			pushManager.subscribe.mockRejectedValue(new Error("AbortError"));
			await renderToggle();
			await click("הפעלת התראות");
			expect(screen.getByRole("status")).toHaveTextContent("נסו שוב");
			expect(enableButton()).toBeEnabled();
			expect(warn).toHaveBeenCalled();
		});
	});

	describe("existing subscriptions with granted permission", () => {
		beforeEach(() => {
			let queue = Promise.resolve();
			Object.defineProperty(navigator, "locks", {
				configurable: true,
				value: {
					request: jest.fn((_name: string, task: () => Promise<void>) => {
						const next = queue.then(task);
						queue = next.catch(() => {});
						return next;
					}),
				},
			});
			Object.defineProperty(crypto, "subtle", {
				configurable: true,
				value: {
					digest: async (_algorithm: string, bytes: Uint8Array) =>
						createHash("sha256").update(bytes).digest(),
				},
			});
		});
		afterEach(() => {
			Reflect.deleteProperty(navigator, "locks");
			Reflect.deleteProperty(crypto, "subtle");
			sessionStorage.clear();
		});

		it("refreshes once, then sends rotated keys for the same endpoint without another opt-in", async () => {
			const { existing, fetchMock, pushManager, requestPermissionMock } = setup(
				{ subscribed: true, permission: "granted" },
			);
			await renderToggle();
			expect(disableButton()).toBeEnabled();
			const patches = () =>
				fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
			expect(patches()).toHaveLength(1);
			const stored = JSON.stringify(sessionStorage);
			expect(stored).not.toContain(FCM);
			expect(stored).not.toContain("p256dh");
			await act(async () => {
				await readPushState();
			});
			expect(patches()).toHaveLength(1);
			const rotated = {
				endpoint: FCM,
				keys: { p256dh: "new-key", auth: "new-auth" },
			};
			pushManager.getSubscription.mockResolvedValue({
				...existing,
				toJSON: () => rotated,
			});
			await act(async () => {
				await readPushState();
			});
			expect(patches()).toHaveLength(2);
			expect(patches()[1][1]?.body).toBe(JSON.stringify(rotated));
			expect(requestPermissionMock).not.toHaveBeenCalled();
			expect(pushManager.subscribe).not.toHaveBeenCalled();
			expect(existing?.unsubscribe).not.toHaveBeenCalled();
		});

		it("re-reads keys inside the lock when a second tab queues before rotation", async () => {
			const { fetchMock, pushManager } = setup({
				subscribed: true,
				permission: "granted",
			});
			const first = Promise.withResolvers<void>();
			const stored: string[] = [];
			fetchMock.mockImplementation(async (_url, init) => {
				if (!init)
					return { ok: true, json: async () => ({ publicKey: "AQID" }) };
				const { keys } = JSON.parse(String(init.body));
				if (keys.p256dh === "p") await first.promise;
				stored.push(keys.p256dh);
				return { ok: true };
			});
			await renderToggle();
			await act(async () => {
				await readPushState();
			});
			expect(navigator.locks.request).toHaveBeenCalledTimes(2);
			expect(pushManager.getSubscription).toHaveBeenCalledTimes(3);
			pushManager.getSubscription.mockResolvedValue({
				toJSON: () => ({
					endpoint: FCM,
					keys: { p256dh: "rotated", auth: "updated" },
				}),
			});
			await act(async () => {
				first.resolve();
			});
			expect(stored).toEqual(["p", "rotated"]);
		});

		it("skips a refresh when opt-out wins the lock", async () => {
			const { fetchMock, pushManager, existing } = setup({
				subscribed: true,
				permission: "granted",
			});
			pushManager.getSubscription
				.mockResolvedValueOnce(existing)
				.mockResolvedValue(null);
			await renderToggle();
			expect(fetchMock).toHaveBeenCalledTimes(1);
		});

		it("keeps opt-out available and retries a failed refresh even without storage", async () => {
			const { fetchMock, existing } = setup({
				subscribed: true,
				permission: "granted",
			});
			fetchMock.mockImplementation(async (_url, init) => {
				if (!init)
					return { ok: true, json: async () => ({ publicKey: "AQID" }) };
				return { ok: false };
			});
			await renderToggle();
			expect(disableButton()).toBeEnabled();
			expect(sessionStorage.length).toBe(0);
			jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
				throw new Error("disabled");
			});
			fetchMock.mockImplementation(async (_url, init) => {
				if (!init)
					return { ok: true, json: async () => ({ publicKey: "AQID" }) };
				throw new Error("offline");
			});
			await act(async () => {
				expect((await readPushState()).status).toBe("on");
			});
			expect(
				fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH"),
			).toHaveLength(2);
			expect(existing?.unsubscribe).not.toHaveBeenCalled();
		});
	});

	describe("when subscribed", () => {
		it("shows the on state through a single disable control", async () => {
			setup({ subscribed: true });
			await renderToggle();
			expect(screen.getByRole("status")).toHaveTextContent("פעילה");
			expect(disableButton()).toBeEnabled();
			noEnableButton();
		});

		it("deletes and unsubscribes on opt-out without a permission call", async () => {
			const { fetchMock, existing, requestPermissionMock } = setup({
				subscribed: true,
			});
			await renderToggle();
			await click("ביטול התראות");
			expect(requestPermissionMock).not.toHaveBeenCalled();
			expect(fetchMock).toHaveBeenLastCalledWith(
				"/api/push/subscription",
				expect.objectContaining({
					method: "DELETE",
					body: JSON.stringify({ endpoint: FCM }),
				}),
			);
			expect(existing?.unsubscribe).toHaveBeenCalled();
			expect(enableButton()).toBeEnabled();
		});

		it("keeps the subscription and lets opt-out retry when the server delete fails", async () => {
			const { existing, fetchMock } = setup({
				subscribed: true,
				deleteOk: false,
			});
			const events: { status: string; failed: boolean }[] = [];
			window.addEventListener(PUSH_STATUS_EVENT, (event) =>
				events.push(
					(
						event as CustomEvent<{
							status: string;
							failed: boolean;
						}>
					).detail,
				),
			);
			await renderToggle();
			await click("ביטול התראות");
			expect(existing?.unsubscribe).not.toHaveBeenCalled();
			expect(screen.getByRole("status")).toHaveTextContent("נסו שוב");
			// The subscription is still live: opt-out stays retryable and the
			// broadcast keeps reporting "on" rather than a bogus "off".
			expect(disableButton()).toBeEnabled();
			noEnableButton();
			expect(events).toEqual([{ status: "on", failed: true }]);

			fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
				init
					? { ok: true }
					: {
							ok: true,
							json: async () => ({ publicKey: "AQID" }),
						},
			);
			await click("ביטול התראות");
			expect(fetchMock).toHaveBeenLastCalledWith(
				"/api/push/subscription",
				expect.objectContaining({ method: "DELETE" }),
			);
			expect(existing?.unsubscribe).toHaveBeenCalled();
			expect(enableButton()).toBeEnabled();
			expect(screen.getByRole("status")).not.toHaveTextContent("נסו שוב");
		});
	});

	it("turns off without a request when the subscription is already gone", async () => {
		const { fetchMock, serviceWorker } = setup({ subscribed: true });
		await renderToggle();
		serviceWorker.getRegistration.mockResolvedValue(undefined);
		await click("ביטול התראות");
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(enableButton()).toBeEnabled();
	});

	it("broadcasts status changes so other mounted surfaces stay in sync", async () => {
		setup();
		const events: { status: string; failed: boolean }[] = [];
		window.addEventListener(PUSH_STATUS_EVENT, (event) =>
			events.push(
				(
					event as CustomEvent<{
						status: string;
						failed: boolean;
					}>
				).detail,
			),
		);
		await renderToggle();
		await click("הפעלת התראות");
		expect(events).toEqual([{ status: "on", failed: false }]);
	});
});

describe("detectBulletinBrowserTheme", () => {
	const chromeUA =
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

	it("prefers Edge when client hints also list Chrome", () => {
		expect(
			detectBulletinBrowserTheme({
				userAgentData: {
					brands: [
						{ brand: "Chromium" },
						{ brand: "Google Chrome" },
						{ brand: "Microsoft Edge" },
					],
				},
			}),
		).toBe("edge");
	});

	it.each([
		["Google Chrome", "chrome"],
		["Microsoft Edge", "edge"],
		["Firefox", "firefox"],
	] as const)("identifies the %s client hint", (brand, expected) => {
		expect(
			detectBulletinBrowserTheme({
				userAgentData: { brands: [{ brand }, { brand: "Chromium" }] },
			}),
		).toBe(expected);
	});

	it("keeps generic Chromium on the fallback even when its UA is Chrome-compatible", () => {
		expect(
			detectBulletinBrowserTheme({
				userAgent: chromeUA,
				userAgentData: {
					brands: [{ brand: "Chromium" }, { brand: 42 }],
				},
			}),
		).toBe("fallback");
	});

	it("uses the user-agent when client hints are empty", () => {
		expect(
			detectBulletinBrowserTheme({
				userAgent: chromeUA,
				userAgentData: { brands: [] },
			}),
		).toBe("chrome");
	});

	it("keeps the fallback when neither client hints nor a user agent exist", () => {
		expect(detectBulletinBrowserTheme({})).toBe("fallback");
	});

	it.each([
		[
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0",
			"edge",
		],
		[
			"Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36 EdgA/142.0.0.0",
			"edge",
		],
		[
			"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/142.0.0.0 Mobile/15E148 Safari/605.1.15",
			"edge",
		],
		[chromeUA, "chrome"],
		[
			"Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36",
			"chrome",
		],
		[
			"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0.0.0 Mobile/15E148 Safari/605.1.15",
			"chrome",
		],
		[
			"Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0.0.0 Mobile Safari/537.36",
			"fallback",
		],
		[
			"Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36",
			"fallback",
		],
		[
			"Mozilla/5.0 (Linux; Android 4.4; Nexus 5 Build/BuildID) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/30.0.0.0 Mobile Safari/537.36",
			"fallback",
		],
		[
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0",
			"firefox",
		],
		[
			"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/145.0 Mobile/15E148 Safari/605.1.15",
			"firefox",
		],
		[
			"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/142.0.0.0 Safari/537.36",
			"fallback",
		],
		[
			"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/142.0.0.0 Safari/537.36",
			"fallback",
		],
		["Mozilla/5.0 (compatible; ExampleBot/1.0)", "fallback"],
	] as const)("detects the user-agent fallback %#", (userAgent, expected) => {
		expect(detectBulletinBrowserTheme({ userAgent })).toBe(expected);
	});
});

describe("base64UrlToBytes", () => {
	it("decodes unpadded base64url", () => {
		expect(base64UrlToBytes("-_8")).toEqual(Uint8Array.from([251, 255]));
	});
});
