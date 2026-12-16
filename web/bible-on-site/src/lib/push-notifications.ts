/**
 * Browser push subscription for the daily perek reminder (#1096, #3732).
 *
 * Shared by the dedicated bulletin card (homepage) and the reader settings
 * dropdown so both surfaces read the same browser state and run the same
 * subscribe/unsubscribe operations.
 *
 * Permission policy (#3732): `Notification.requestPermission()` runs only
 * inside `requestAndSubscribe`, which is called exclusively from a direct
 * user click on the dedicated section's enable control. Everywhere else —
 * page load, reload, navigation, opening the reader dropdown, focusing the
 * section — reading state can refresh existing keys, but only an explicit
 * opt-in can create a subscription.
 */

export const SUBSCRIPTION_API = "/api/push/subscription";
export const SERVICE_WORKER_URL = "/sw.js";

/** Anchor of the dedicated reminder card inside the bulletin section. */
export const PUSH_SECTION_ID = "bulletin-push";
/** Navigation target that scrolls to — and focuses — that card. */
export const PUSH_SECTION_HREF = `/#${PUSH_SECTION_ID}`;

/**
 * Same-tab broadcast of a status change so every mounted surface reflects
 * the action immediately; a reload re-reads the browser state anyway.
 */
export const PUSH_STATUS_EVENT = "push-subscription-changed";

export type PushStatus =
	| "loading"
	| "hidden"
	| "unsupported"
	| "denied"
	| "off"
	| "on"
	| "error";

/**
 * Same-tab sync payload. `status` is always the ground truth — a failed
 * operation leaves it unchanged (a failed opt-out still reports "on"
 * because the subscription is still live), while `failed` carries the
 * error so every surface can show the retry hint and keep its opt-in /
 * opt-out controls wired to the real state.
 */
export type PushSync = { status: PushStatus; failed: boolean };

export const PUSH_MESSAGES: Partial<Record<PushStatus, string>> = {
	unsupported: "הדפדפן הזה אינו תומך בהתראות.",
	denied:
		"ההתראות חסומות בדפדפן. כדי לקבל אותן יש לאפשר התראות לאתר בהגדרות הדפדפן.",
	on: "ההתראה היומית פעילה. אפשר לבטל אותה כאן בכל עת.",
	error: "לא הצלחנו לעדכן את ההתראות. נסו שוב.",
};

export type PushState = {
	status: PushStatus;
	/** VAPID key — present only when the deployment has push configured. */
	publicKey: string | null;
};

/** `applicationServerKey` as bytes: Safari rejects the base64url string form. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
	const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
	const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
	return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function isPushSupported(): boolean {
	return (
		"serviceWorker" in navigator &&
		"PushManager" in window &&
		"Notification" in window
	);
}

async function currentSubscription(): Promise<PushSubscription | null> {
	const registration =
		await navigator.serviceWorker.getRegistration(SERVICE_WORKER_URL);
	return (await registration?.pushManager.getSubscription()) ?? null;
}

const REFRESH_STAMP = "daily-perek-key-refresh";

/**
 * A browser can keep its push endpoint while changing the keys needed to
 * decrypt reminders. Reconcile once per tab and again if either key changes.
 * Keep only a digest in session storage, never the subscription itself.
 */
async function refreshKeys(): Promise<void> {
	// Read inside the cross-tab lock. A queued tab's earlier snapshot may
	// already have been superseded, or the reader may have opted out.
	const subscription = await currentSubscription();
	if (!subscription || Notification.permission !== "granted") return;
	const body = JSON.stringify(subscription.toJSON());
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(body),
	);
	const stamp = btoa(String.fromCharCode(...new Uint8Array(digest)));
	try {
		if (sessionStorage.getItem(REFRESH_STAMP) === stamp) return;
	} catch {
		// Storage can be disabled even when push is allowed.
	}
	const response = await fetch(SUBSCRIPTION_API, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body,
	});
	if (response.ok) sessionStorage.setItem(REFRESH_STAMP, stamp);
}

/**
 * Reads the deployment configuration, this browser's permission and the
 * live service-worker subscription. Never prompts for permission.
 */
export async function readPushState(): Promise<PushState> {
	const response = await fetch(SUBSCRIPTION_API);
	if (!response.ok) return { status: "hidden", publicKey: null };
	const { publicKey } = (await response.json()) as {
		publicKey: string | null;
	};
	if (!publicKey) return { status: "hidden", publicKey: null };
	// iPhone/iPad ordinary tabs land here too: Apple limits iOS Web Push
	// to Home Screen apps, and the product decision is to report
	// "unsupported" rather than funnel readers into installing (#2936).
	if (!isPushSupported()) return { status: "unsupported", publicKey: null };
	if (Notification.permission === "denied")
		return { status: "denied", publicKey };
	const subscription = await currentSubscription();
	if (subscription && Notification.permission === "granted") {
		// A failed refresh can retry on the next check. Keep opt-out available
		// even when the network or session storage is unavailable.
		void navigator.locks?.request(REFRESH_STAMP, refreshKeys).catch(() => {});
	}
	return { status: subscription ? "on" : "off", publicKey };
}

/**
 * Subscribes the browser under an already-granted notification permission
 * and registers it server-side. Does NOT call requestPermission — callers
 * that need a prompt go through `requestAndSubscribe` from a direct click
 * on the dedicated section's enable control.
 */
export async function subscribePush(publicKey: string): Promise<PushStatus> {
	const registration = await navigator.serviceWorker.register(
		SERVICE_WORKER_URL,
		{ scope: "/", updateViaCache: "none" },
	);
	await navigator.serviceWorker.ready;
	const subscription = await registration.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: base64UrlToBytes(publicKey),
	});
	const response = await fetch(SUBSCRIPTION_API, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(subscription.toJSON()),
	});
	if (!response.ok) {
		await subscription.unsubscribe();
		return "error";
	}
	return "on";
}

/**
 * Section-enable path: asks the browser for notification permission and
 * subscribes on grant. May only be invoked from a direct user click on the
 * dedicated section's enable control (#3732).
 */
export async function requestAndSubscribePush(
	publicKey: string,
): Promise<PushStatus> {
	const permission = await Notification.requestPermission();
	if (permission !== "granted")
		return permission === "denied" ? "denied" : "off";
	return subscribePush(publicKey);
}

/** Removes the server registration and unsubscribes the browser. */
export async function unsubscribePush(): Promise<PushStatus> {
	const subscription = await currentSubscription();
	if (subscription) {
		const response = await fetch(SUBSCRIPTION_API, {
			method: "DELETE",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ endpoint: subscription.endpoint }),
		});
		if (!response.ok) return "error";
		await subscription.unsubscribe();
	}
	return "off";
}
