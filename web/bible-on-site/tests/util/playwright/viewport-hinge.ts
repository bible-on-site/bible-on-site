import { type CDPSession, expect, type Page } from "@playwright/test";

export async function setViewportHinge(
	page: Page,
	client: CDPSession,
	viewport: { width: number; height: number },
	hinge?: { offset: number; maskLength: number },
) {
	// The standalone display-features override does not update renderer
	// media queries in this headless setup; the legacy metrics field does.
	await client.send("Emulation.setDeviceMetricsOverride", {
		...viewport,
		deviceScaleFactor: 1,
		mobile: false,
		...(hinge && { displayFeature: { orientation: "vertical", ...hinge } }),
	});
	await expect
		.poll(() =>
			page.evaluate(
				() => matchMedia("(horizontal-viewport-segments: 2)").matches,
			),
		)
		.toBe(Boolean(hinge));
}
