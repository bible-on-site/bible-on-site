import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import type { WebsiteRevalidationQueueStatus } from "../../../shared/revalidate/index";
import {
	readWebsiteRevalidationFailure,
	retryWebsiteRevalidationDelivery,
} from "./website-revalidate";

export const WEBSITE_REVALIDATION_QUEUE_KEY = [
	"website-revalidation-queue",
] as const;

interface QueueView {
	queue: WebsiteRevalidationQueueStatus | null;
	deliveryFailed: boolean;
	unavailable: "unconfigured" | "unreachable" | null;
}

async function requestQueue(action: "status" | "run"): Promise<QueueView> {
	const base = process.env.VITE_WEBSITE_URL?.replace(/\/+$/, "");
	const secret = process.env.REVALIDATE_SECRET;
	const deliveryFailed = readWebsiteRevalidationFailure() !== null;
	if (!base || !secret)
		return { queue: null, deliveryFailed, unavailable: "unconfigured" };

	try {
		const response = await fetch(`${base}/api/revalidate?action=${action}`, {
			method: "POST",
			headers: { "x-revalidate-secret": secret },
			redirect: "error",
			signal: AbortSignal.timeout(action === "run" ? 45_000 : 5000),
		});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		return {
			queue: (await response.json()) as WebsiteRevalidationQueueStatus,
			deliveryFailed,
			unavailable: null,
		};
	} catch (error) {
		console.error(`Website revalidation queue ${action} failed`, error);
		return { queue: null, deliveryFailed, unavailable: "unreachable" };
	}
}

export const getWebsiteRevalidationQueue = createServerFn({
	method: "GET",
}).handler(() => {
	setResponseHeader("Cache-Control", "private, no-store");
	return requestQueue("status");
});

export const runWebsiteRevalidationQueue = createServerFn({
	method: "POST",
}).handler(async () => {
	if (readWebsiteRevalidationFailure())
		await retryWebsiteRevalidationDelivery();
	const view = await requestQueue("run");
	if (!view.queue)
		throw new Error("Website revalidation queue run unavailable");
	return view;
});
