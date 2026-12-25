import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "../../../util/playwright/test-fixture";
import { setViewportHinge } from "../../../util/playwright/viewport-hinge";

/** Exercise the real OGG Opus decoder without an external audio download. */
const opusRecording = readFileSync(
	resolve(process.cwd(), "../../data/recitation/fixtures/silence-120s.ogg"),
);
/**
 * Exercise the real MP3 decoder without an external audio download. The clip
 * is a full two minutes while manifests describe the real recordings they
 * stand in for, so resume→end playback can be much longer than the aligned
 * tail — tests that wait for chapter completion must account for the gap.
 */
const recording = readFileSync(
	resolve(process.cwd(), "../../data/recitation/fixtures/silence-120s.mp3"),
);

async function seedRecording(
	page: Page,
	perekId: number,
	format: "mp3" | "ogg-opus" = "mp3",
) {
	const api = `/api/recitation/${perekId}`;
	const response = await page.request.get(api);
	expect(response.ok()).toBe(true);
	const manifest = await response.json();
	const audio = format === "ogg-opus" ? opusRecording : recording;
	const audioHash = createHash("sha256").update(audio).digest("hex");
	const mp3Path = `/recordings/${perekId}_record.mp3`;
	const opusPath = `/recordings/opus-24k/${audioHash}.ogg`;
	const origin = new URL(response.url()).origin;
	await page.route(`**${api}`, (route) =>
		route.fulfill({
			response,
			json: {
				...manifest,
				audioUrl: origin + mp3Path,
				audioSha256: audioHash,
				playback:
					format === "ogg-opus"
						? {
								format,
								bitrate: 24000,
								audioSha256: audioHash,
								audioUrl: origin + opusPath,
							}
						: undefined,
			},
		}),
	);
	await page.route(
		origin + (format === "ogg-opus" ? opusPath : mp3Path),
		(route) =>
			route.fulfill({
				body: audio,
				contentType: format === "ogg-opus" ? "audio/ogg" : "audio/mpeg",
				headers: { "content-length": String(audio.length) },
			}),
	);
	return manifest;
}

async function chapterReader(page: Page, perekId: number, chapter: string) {
	await page.goto(`/929/${perekId}?book`);
	const reader = page.locator(
		`.he-book .page.current-page[data-page-semantic-name="${chapter}"]`,
	);
	const toggle = reader.getByRole("button", { name: "מצב הקראה" });
	await expect(toggle).toBeVisible({ timeout: 60_000 });
	await page.evaluate(() => document.fonts.ready);
	return { toggle, reader, text: reader.locator("article").first() };
}

async function characterPositions(text: Locator) {
	return text.evaluate((element) => {
		const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
		const positions = [];
		let node = walker.nextNode();
		while (node) {
			const value = node.textContent ?? "";
			for (let i = 0; i < value.length; i++) {
				const range = document.createRange();
				range.setStart(node, i);
				range.setEnd(node, i + 1);
				const rect = range.getBoundingClientRect();
				positions.push({
					character: value[i],
					x: rect.x,
					y: rect.y,
					width: rect.width,
					height: rect.height,
				});
			}
			node = walker.nextNode();
		}
		return positions;
	});
}

test.describe("Recitation in the book reader", () => {
	test.beforeEach(({ skipOnNotWideEnough }) => {
		void skipOnNotWideEnough;
	});

	for (const { perekId, chapter } of [
		{ perekId: 829, chapter: "י" },
		{ perekId: 203, chapter: "טז" },
	]) {
		test(`chapter ${perekId}: toggling preserves scripture layout and hovering a verse letter highlights the full verse`, async ({
			page,
		}) => {
			test.setTimeout(90_000);
			// Prepare the real canonical manifest before measuring the interaction;
			// a cold development route compilation can outlast the UI assertion.
			const manifest = await seedRecording(page, perekId);
			expect(manifest.durationMs).toBeLessThanOrEqual(120000);
			const { toggle, reader, text } = await chapterReader(
				page,
				perekId,
				chapter,
			);
			const original = await characterPositions(text);
			expect(original.length).toBeGreaterThan(100);
			await toggle.click();
			await expect(toggle).toHaveAttribute("aria-pressed", "true");
			const enabled = await characterPositions(text);
			expect(enabled.map((p) => p.character)).toEqual(
				original.map((p) => p.character),
			);
			for (let i = 0; i < original.length; i++) {
				for (const metric of ["x", "y", "width", "height"] as const) {
					expect(
						Math.abs(enabled[i][metric] - original[i][metric]),
						`Character ${i} (${original[i].character}): ${metric}`,
					).toBeLessThan(0.05);
				}
			}
			const letter = reader.getByRole("button", { name: "השמעת פסוק א" });
			const verse = letter.locator("..");
			await expect(verse).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
			await letter.hover();
			await expect(verse).toHaveCSS("background-color", "rgb(233, 239, 248)");
			await expect(letter).toHaveCSS("background-color", "rgb(233, 239, 248)");
			await page.keyboard.press("Tab");
			await letter.focus();
			await toggle.hover();
			await expect(verse).toHaveCSS("background-color", "rgb(233, 239, 248)");
			await toggle.click();
			await expect(toggle).toHaveAttribute("aria-pressed", "false");
			expect(await characterPositions(text)).toEqual(original);
		});
	}

	for (const format of ["mp3", "ogg-opus"] as const) {
		test(`${format}: spoken words advance with real decoded audio, retain hover styling and never reflow scripture`, async ({
			page,
		}) => {
			// Worst case the completion wait is half the 120s fixture plus margin.
			test.setTimeout(120_000);
			const manifest = await seedRecording(page, 829, format);
			// 2× playback: the 120s fixture stretches resume→end playback far past
			// the manifest's aligned tail; doubling speed halves the completion wait.
			await page.addInitScript(() =>
				localStorage.setItem(
					"perekRecitationSettings",
					JSON.stringify({ speed: 2, volume: 1, versePauseMs: null }),
				),
			);
			const { toggle, reader, text } = await chapterReader(page, 829, "י");
			await toggle.click();
			await expect(toggle).toHaveAttribute("aria-pressed", "true");
			const original = await characterPositions(text);
			const first = reader.getByRole("button", {
				name: `השמעת המילה ${manifest.words[0].text}`,
				exact: true,
			});
			const highlightLabels = [0, 1].map(
				(index) => `השמעת המילה ${manifest.words[index].text}`,
			);
			// At 2x speed a real word can be highlighted between Playwright polls.
			// Observe the rendered transitions and styles without slowing playback.
			await text.evaluate((element, labels) => {
				const seen = new Map<string, string>();
				element.setAttribute("data-observed-highlights", "[]");
				const observer = new MutationObserver(() => {
					for (const active of element.querySelectorAll(
						'[aria-current="true"]',
					)) {
						const label = active.getAttribute("aria-label");
						if (label && labels.includes(label)) {
							seen.set(label, getComputedStyle(active).backgroundColor);
						}
					}
					element.setAttribute(
						"data-observed-highlights",
						JSON.stringify([...seen]),
					);
					if (labels.every((label) => seen.has(label))) observer.disconnect();
				});
				observer.observe(element, {
					subtree: true,
					attributes: true,
					attributeFilter: ["aria-current"],
				});
			}, highlightLabels);
			await reader
				.getByRole("button", { name: "השמעת פסוק א", exact: true })
				.click();
			await expect
				.poll(async () =>
					JSON.parse(
						(await text.getAttribute("data-observed-highlights")) ?? "[]",
					),
				)
				.toEqual(highlightLabels.map((label) => [label, "rgb(233, 239, 248)"]));
			await expect(first).not.toHaveAttribute("aria-current", "true");
			// A pasuk preview bookmarks where continuous playback resumes. Preview
			// the final pasuk so the continuous tail stays inside the test window —
			// the fixture recording is a full two minutes.
			const lastPasuk = manifest.words.at(-1).pasuk;
			const starts = (
				manifest.words as { pasuk: number; startMs: number | null }[]
			)
				.filter((w) => w.pasuk === lastPasuk)
				.map((w) => w.startMs)
				.filter((s): s is number => s !== null);
			const lastPasukStart = starts.length ? Math.min(...starts) : 0;
			await reader
				.getByRole("button", { name: /^השמעת פסוק / })
				.last()
				.click();
			// During a pasuk preview the toggle is a chapter-Play button; it starts
			// continuous playback at the preview's bookmark before it can pause.
			await reader.getByRole("button", { name: "השמעת כל הפרק" }).click();
			await expect(
				reader.getByRole("button", { name: "השהיית ההקראה" }),
			).toBeVisible();
			await reader.getByRole("button", { name: "השהיית ההקראה" }).click();
			const paused = await text
				.locator('[data-recitation-active="true"]')
				.allTextContents();
			// A pause can land in recorded silence; freeze that empty state too.
			await page.waitForTimeout(250);
			expect(
				await text.locator('[data-recitation-active="true"]').allTextContents(),
			).toEqual(paused);
			const highlighted = await characterPositions(text);
			for (let i = 0; i < original.length; i++) {
				for (const metric of ["x", "y", "width", "height"] as const) {
					expect(
						Math.abs(highlighted[i][metric] - original[i][metric]),
					).toBeLessThan(0.05);
				}
			}
			await reader.getByRole("button", { name: "המשך ההקראה" }).click();
			// Continuous playback resumed at the last pasuk's bookmark and plays to
			// the decoded buffer's end — the 120s fixture, not the manifest's
			// duration; at 2× speed that tail is halved.
			await expect(
				reader.getByRole("button", { name: "השמעת כל הפרק" }),
			).toBeVisible({ timeout: (120_000 - lastPasukStart) / 2 + 15_000 });
			await expect(text.locator('[data-recitation-active="true"]')).toHaveCount(
				0,
				{ timeout: 12_000 },
			);
			await toggle.click();
			expect(await characterPositions(text)).toEqual(original);
		});
	}

	test("a chapter without a recording is gray, explains availability on hover and never requests audio", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		const requests: string[] = [];
		page.on("request", (request) => {
			if (/\/api\/recitation\/|\/recordings\//.test(request.url()))
				requests.push(request.url());
		});
		const { toggle } = await chapterReader(page, 142, "כה");
		await expect(toggle).toBeDisabled();
		await toggle.hover();
		await expect(toggle).toHaveAttribute("title", "אין הקלטה לפרק זה");
		expect(
			Number(await toggle.evaluate((el) => getComputedStyle(el).opacity)),
		).toBeLessThan(0.5);
		await toggle.evaluate((el) => (el as HTMLButtonElement).click());
		await expect(toggle).toHaveAttribute("aria-pressed", "false");
		expect(requests).toEqual([]);
	});
});

declare global {
	interface Window {
		recitationPlayback?: { starts: number; position: () => number };
	}
}

for (const { transition, start, resized } of [
	{
		transition: "split-window resize",
		start: { width: 1024, height: 800 },
		resized: { width: 600, height: 800 },
	},
	{
		transition: "landscape to portrait tablet rotation",
		start: { width: 1024, height: 768 },
		resized: { width: 768, height: 1024 },
	},
	{
		transition: "folding and unfolding",
		start: { width: 1000, height: 800 },
		resized: null,
	},
]) {
	test(`keeps chapter audio playing through ${transition}`, async ({
		page,
	}) => {
		await page.setViewportSize(start);
		await page.addInitScript(() => {
			const start = AudioBufferSourceNode.prototype.start;
			AudioBufferSourceNode.prototype.start = function (...args) {
				start.apply(this, args);
				const context = this.context;
				const begins = Math.max(args[0] ?? 0, context.currentTime);
				const playback = {
					starts: (window.recitationPlayback?.starts ?? 0) + 1,
					position: () => context.currentTime - begins,
				};
				this.addEventListener("ended", () => {
					playback.position = () => -1;
				});
				window.recitationPlayback = playback;
			};
		});
		await seedRecording(page, 829);
		const { toggle, reader } = await chapterReader(page, 829, "י");
		await toggle.click();
		await reader.getByRole("button", { name: "השמעת כל הפרק" }).click();
		const pause = reader.getByRole("button", { name: "השהיית ההקראה" });
		await expect(pause).toBeVisible();

		const position = () =>
			page.evaluate(() => {
				const playback = window.recitationPlayback;
				return playback?.starts === 1 ? playback.position() : -1;
			});
		const expectPlaybackAdvances = async () => {
			const before = await position();
			expect(before).toBeGreaterThanOrEqual(0);
			await expect.poll(position).toBeGreaterThan(before + 0.1);
			await expect(reader.locator("[data-chapter-play]")).toHaveAttribute(
				"aria-label",
				"השהיית ההקראה",
			);
		};
		await expectPlaybackAdvances();

		if (resized) {
			await page.setViewportSize(resized);
			if (resized.width === 600) {
				const overlay = page.locator('[data-narrow-fallback="true"]');
				await expect(overlay).toHaveCount(1);
				await expect(overlay).toBeHidden();
				await expect(overlay.locator(".he-book")).toHaveCount(1);
				await expect(page.locator("main.seo-content")).toBeVisible();
			} else {
				await expect
					.poll(() =>
						page.evaluate(() => matchMedia("(orientation: portrait)").matches),
					)
					.toBe(true);
				await pause.click({ trial: true });
			}
			await expectPlaybackAdvances();
			await page.setViewportSize(start);
		} else {
			const client = await page.context().newCDPSession(page);
			await setViewportHinge(page, client, start, {
				offset: 480,
				maskLength: 40,
			});
			await expectPlaybackAdvances();
			await setViewportHinge(page, client, start);
		}

		await expect(pause).toBeVisible();
		await expectPlaybackAdvances();
		await pause.click();
		await expect(
			reader.getByRole("button", { name: "המשך ההקראה" }),
		).toBeVisible();
	});
}

test("chapter settings shortcut focuses narration and schedules exact verses with chosen speed and pauses", async ({
	page,
}) => {
	await page.addInitScript(() => {
		const starts: {
			when: number;
			offset: number;
			duration: number;
			rate: number;
		}[] = [];
		Object.assign(window, { recitationStarts: starts });
		const create = AudioContext.prototype.createBufferSource;
		AudioContext.prototype.createBufferSource = function () {
			const source = create.call(this);
			const start = source.start.bind(source);
			source.start = (when = 0, offset = 0, duration = 0) => {
				starts.push({
					when,
					offset,
					duration,
					rate: source.playbackRate.value,
				});
				start(when, offset, duration);
			};
			return source;
		};
	});
	const response = await page.request.get("/api/recitation/829");
	expect(response.ok()).toBe(true);
	const manifest = await response.json();
	await page.route("**/api/recitation/829", (route) =>
		route.fulfill({
			response,
			json: {
				...manifest,
				playback: undefined,
				audioSha256: createHash("sha256").update(recording).digest("hex"),
			},
		}),
	);
	await page.route("**/recordings/829_record.mp3", (route) =>
		route.fulfill({
			body: recording,
			contentType: "audio/mpeg",
			headers: { "content-length": String(recording.length) },
		}),
	);
	const { toggle, reader } = await chapterReader(page, 829, "י");
	await expect(
		reader.getByRole("button", { name: "הגדרות קריינות" }),
	).toHaveCount(0);
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	const settings = reader.getByRole("button", { name: "הגדרות קריינות" });
	const play = reader.getByRole("button", { name: "השמעת כל הפרק" });
	const boxes = await Promise.all([
		toggle.boundingBox(),
		settings.boundingBox(),
		play.boundingBox(),
	]);
	expect(
		boxes[0] &&
			boxes[1] &&
			boxes[2] &&
			boxes[0].x < boxes[1].x &&
			boxes[1].x < boxes[2].x,
	).toBe(true);
	await settings.click();
	const settingsBox = await settings.boundingBox();
	const panel = page.getByRole("dialog", { name: "הגדרות קריינות" });
	await expect(
		panel.getByRole("navigation", { name: "קטגוריות הגדרות" }),
	).toHaveCount(0);
	await expect(panel.getByRole("slider", { name: "גודל גופן" })).toHaveCount(0);
	const panelBox = await panel.boundingBox();
	expect(
		settingsBox && panelBox && Math.abs(panelBox.x - settingsBox.x) < 1,
	).toBe(true);
	await expect(page.getByRole("slider", { name: "מהירות" })).toBeFocused();
	await page.getByRole("slider", { name: "מהירות" }).fill("2");
	await page.getByRole("slider", { name: "עוצמה" }).fill("0.4");
	await page
		.getByRole("combobox", { name: "אורך הפסקה בין פסוקים" })
		.selectOption("1000");
	await page.keyboard.press("Escape");
	await expect(settings).toBeFocused();
	await play.click();
	await expect(
		reader.getByRole("button", { name: "השהיית ההקראה" }),
	).toBeVisible();
	const scheduled = await page.evaluate(
		() =>
			(
				window as unknown as {
					recitationStarts: {
						when: number;
						offset: number;
						duration: number;
						rate: number;
					}[];
				}
			).recitationStarts,
	);
	expect(scheduled).toHaveLength(3);
	const words = manifest.words as {
		pasuk: number;
		startMs: number;
		endMs: number;
	}[];
	for (let i = 0; i < scheduled.length; i++) {
		const verse = words.filter((w) => w.pasuk === i + 1);
		expect(scheduled[i].offset).toBe(verse[0].startMs / 1000);
		expect(scheduled[i].duration).toBe(
			(verse[verse.length - 1].endMs - verse[0].startMs) / 1000,
		);
		expect(scheduled[i].rate).toBe(2);
	}
	expect(
		scheduled[2].when - scheduled[1].when - scheduled[1].duration / 2,
	).toBeCloseTo(1, 5);
	await expect(
		reader.locator('[data-recitation-active="true"]').first(),
	).toBeVisible();
	await reader.getByRole("button", { name: "השהיית ההקראה" }).click();
	await expect(
		reader.getByRole("button", { name: "המשך ההקראה" }),
	).toBeVisible();
});

test("chapter-only recordings honor volume and speed through Web Audio, retaining original pauses", async ({
	page,
}) => {
	await page.addInitScript(() => {
		localStorage.setItem(
			"perekRecitationSettings",
			JSON.stringify({ speed: 1.5, volume: 0.4, versePauseMs: 1000 }),
		);
		const sources: AudioBufferSourceNode[] = [];
		const gains: GainNode[] = [];
		Object.assign(window, { chapterSources: sources, chapterGains: gains });
		const createSource = AudioContext.prototype.createBufferSource;
		AudioContext.prototype.createBufferSource = function () {
			const source = createSource.call(this);
			sources.push(source);
			return source;
		};
		const createGain = AudioContext.prototype.createGain;
		AudioContext.prototype.createGain = function () {
			const gain = createGain.call(this);
			gains.push(gain);
			return gain;
		};
	});
	const response = await page.request.get("/api/recitation/829");
	expect(response.ok()).toBe(true);
	const manifest = await response.json();
	await page.route("**/api/recitation/829", (route) =>
		route.fulfill({
			response,
			json: {
				...manifest,
				playback: undefined,
				alignmentStatus: "pending",
				words: manifest.words.map((word: Record<string, unknown>) => ({
					...word,
					startMs: null,
					endMs: null,
				})),
				audioSha256: createHash("sha256").update(recording).digest("hex"),
			},
		}),
	);
	await page.route("**/recordings/829_record.mp3", (route) =>
		route.fulfill({
			body: recording,
			contentType: "audio/mpeg",
			headers: { "content-length": String(recording.length) },
		}),
	);
	const { toggle, reader } = await chapterReader(page, 829, "י");
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await reader.getByRole("button", { name: "השמעת כל הפרק" }).click();
	await expect(
		reader.getByRole("button", { name: "השהיית ההקראה" }),
	).toBeVisible();
	const playback = await page.evaluate(() => {
		const state = window as unknown as {
			chapterSources: AudioBufferSourceNode[];
			chapterGains: GainNode[];
		};
		return {
			count: state.chapterSources.length,
			rate: state.chapterSources[0].playbackRate.value,
			volume: state.chapterGains[0].gain.value,
		};
	});
	expect(playback.count).toBe(1);
	expect(playback.rate).toBe(1.5);
	expect(playback.volume).toBeCloseTo(0.4, 6);
	await expect(reader.getByRole("button", { name: /^השמעת פסוק/ })).toHaveCount(
		0,
	);
	await expect(reader.locator("audio")).toHaveCount(0);
	await expect(reader.locator('[data-recitation-active="true"]')).toHaveCount(
		0,
	);
	await reader.getByRole("button", { name: "השהיית ההקראה" }).click();
	await reader.getByRole("button", { name: "המשך ההקראה" }).click();
	await expect(
		reader.getByRole("button", { name: "השהיית ההקראה" }),
	).toBeVisible();
});
