/** @jest-environment jsdom */
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { useContext } from "react";
import RecitationPlayer, {
	RecitationHeader,
	RecitationLink,
	RecitationPasukControl,
	RecitationTextContext,
	RecitationVerse,
	RecitationWordControl,
	stopRecitation,
	useRecitationEnabled,
} from "@/app/929/[number]/components/RecitationPlayer";
import { RecitationAudio } from "@/lib/recitation-audio";
import {
	RECITATION_SETTINGS_KEY,
	saveRecitationSettings,
} from "@/lib/recitation-settings";

jest.mock("@/lib/recitation-audio");
const clipPlay = jest.fn();
const chapterPlay = jest.fn();
const setOptions = jest.fn();
const playRanges = jest.fn();
let positionMs: number | null;
const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;
function frame(position: number) {
	positionMs = position;
	act(() => {
		const pending = [...frames.values()];
		frames.clear();
		pending.forEach((callback) => {
			callback(0);
		});
	});
}

// The playing status can render before the passive effect registers the first
// animation frame; wait for that registration before stepping playback time.
async function playbackFrame(position: number) {
	await waitFor(() => expect(frames.size).toBeGreaterThan(0));
	frame(position);
}
const prepare = jest.fn();
let downloadProgress: (percent: number | null) => void;
const clipStop = jest.fn();
const clipDispose = jest.fn();
const clipPause = jest.fn();
const clipResume = jest.fn();
let clipEnded: () => void;

import type { Pasuk } from "@/data/db/tanah-view-types";

const pesukim = [
	{
		segments: [
			{ type: "qri", value: "בְּרֵאשִׁית" },
			{ type: "qri", value: "בָּרָא" },
		],
	},
	{
		segments: [{ type: "qri", value: "שָׁמָּה" }],
	},
] as Pasuk[];
const manifest = {
	version: 1,
	audioSha256: "a".repeat(64),
	textSha256: "b".repeat(64),
	alignmentStatus: "ready",
	perekId: 1,
	audioUrl:
		"https://bible-on-site-assets.s3.il-central-1.amazonaws.com/recordings/1_record.mp3",
	durationMs: 10000,
	words: [
		{ pasuk: 1, segment: 1, text: "בְּרֵאשִׁית", startMs: 1200, endMs: 1800 },
		{ pasuk: 1, segment: 2, text: "בָּרָא", startMs: 1900, endMs: 2300 },
		{ pasuk: 2, segment: 1, text: "שָׁמָּה", startMs: 3000, endMs: 3800 },
	],
};

function deferred<T>() {
	let resolve: (value: T) => void = () => {};
	let reject: (reason: Error) => void = () => {};
	const promise = new Promise<T>((accept, decline) => {
		resolve = accept;
		reject = decline;
	});
	return { promise, resolve, reject };
}

beforeEach(() => {
	localStorage.clear();
	positionMs = null;
	frames.clear();
	jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
		frames.set(++frameId, callback);
		return frameId;
	});
	jest.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
		frames.delete(id);
	});
	chapterPlay.mockImplementation(async (ended) => {
		positionMs = 0;
		clipEnded = ended;
		return true;
	});
	prepare.mockReset().mockResolvedValue(undefined);
	playRanges.mockImplementation(async (_ranges, _pauseMs, ended) => {
		positionMs = _ranges[0]?.startMs ?? null;
		clipEnded = ended;
		return true;
	});
	clipPause.mockReturnValue(true);
	clipResume.mockResolvedValue(true);
	clipPlay.mockImplementation(async (_start, _end, ended) => {
		positionMs = _start;
		clipEnded = ended;
		return true;
	});
	(RecitationAudio as jest.Mock).mockImplementation((_url, _hash, progress) => {
		downloadProgress = progress;
		return {
			prepare,
			play: clipPlay,
			playChapter: chapterPlay,
			setOptions,
			playRanges,
			get positionMs() {
				return positionMs;
			},
			stop: clipStop,
			dispose: clipDispose,
			pause: clipPause,
			resume: clipResume,
		};
	});
	global.fetch = jest
		.fn()
		.mockResolvedValue({ ok: true, json: async () => manifest });
});
afterEach(() => {
	jest.restoreAllMocks();
});

function ModeAwareScripture({ onRender }: { onRender: () => void }) {
	const enabled = useRecitationEnabled();
	onRender();
	return enabled ? (
		<RecitationWordControl pasuk={1} segment={1}>
			בְּרֵאשִׁית
		</RecitationWordControl>
	) : (
		<>בְּרֵאשִׁית</>
	);
}

function TextStateRenderProbe({ onRender }: { onRender: () => void }) {
	useContext(RecitationTextContext);
	onRender();
	return null;
}

async function openPlayer() {
	const view = render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
			<RecitationPasukControl pasuk={1}>א</RecitationPasukControl>
			<RecitationLink link={<a href="/pedia/example">בראשית</a>}>
				<RecitationWordControl pasuk={1} segment={1}>
					בְּרֵאשִׁית
				</RecitationWordControl>
			</RecitationLink>
			<RecitationWordControl pasuk={1} segment={2}>
				בָּרָא
			</RecitationWordControl>
		</RecitationPlayer>,
	);
	expect(global.fetch).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await screen.findByRole("button", { name: "השמעת כל הפרק" });
	return view;
}

test("reader words can omit inactive wrappers while the default keeps them", () => {
	render(
		<>
			<div data-testid="reader-word">
				<RecitationWordControl pasuk={1} segment={1} plainWhenInactive>
					בְּרֵאשִׁית
				</RecitationWordControl>
			</div>
			<div data-testid="default-word">
				<RecitationWordControl pasuk={1} segment={1}>
					בְּרֵאשִׁית
				</RecitationWordControl>
			</div>
		</>,
	);
	const reader = screen.getByTestId("reader-word");
	expect(reader.textContent).toBe("בְּרֵאשִׁית");
	expect(reader.childElementCount).toBe(0);
	expect(screen.getByTestId("default-word").firstElementChild?.tagName).toBe(
		"SPAN",
	);
});

test("scripture mode consumers stay stable through progress and playback frames", async () => {
	let bodyRenders = 0;
	const pending = deferred<void>();
	prepare.mockReturnValueOnce(pending.promise);
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
			<ModeAwareScripture onRender={() => bodyRenders++} />
		</RecitationPlayer>,
	);
	const initialRenders = bodyRenders;
	const toggle = screen.getByRole("button", { name: "מצב הקראה" });
	fireEvent.click(toggle);
	await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
	act(() => downloadProgress(42));
	expect(bodyRenders).toBe(initialRenders);
	await act(async () => pending.resolve());
	const word = screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" });
	const enabledRenders = bodyRenders;
	expect(enabledRenders).toBeGreaterThan(initialRenders);
	fireEvent.click(word);
	await screen.findByText("משמיע…");
	await playbackFrame(1300);
	expect(word).toHaveAttribute("aria-pressed", "true");
	expect(bodyRenders).toBe(enabledRenders);
	fireEvent.click(toggle);
	expect(bodyRenders).toBeGreaterThan(enabledRenders);
	expect(
		screen.queryByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" }),
	).toBeNull();
});

test("resume loading keeps scripture text consumers stable", async () => {
	let textRenders = 0;
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
			<TextStateRenderProbe onRender={() => textRenders++} />
			<RecitationWordControl pasuk={1} segment={1}>
				בְּרֵאשִׁית
			</RecitationWordControl>
		</RecitationPlayer>,
	);
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	fireEvent.click(await screen.findByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	fireEvent.click(screen.getByRole("button", { name: "השהיית ההקראה" }));
	await screen.findByText("מושהה");

	const pausedRenders = textRenders;
	fireEvent.click(screen.getByRole("button", { name: "המשך ההקראה" }));
	await screen.findByText("משמיע…");
	// Paused and resume-loading both mean "not advancing"; only the final
	// transition back to playing may invalidate scripture text consumers.
	expect(textRenders - pausedRenders).toBe(1);
});

test("plain reader words regain playback controls only when listening is ready", async () => {
	const pending = deferred<void>();
	prepare.mockReturnValueOnce(pending.promise);
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
			<div data-testid="reader-word">
				<RecitationWordControl pasuk={1} segment={1} plainWhenInactive>
					בְּרֵאשִׁית
				</RecitationWordControl>
			</div>
		</RecitationPlayer>,
	);
	const reader = screen.getByTestId("reader-word");
	expect(reader.childElementCount).toBe(0);
	const toggle = screen.getByRole("button", { name: "מצב הקראה" });
	fireEvent.click(toggle);
	await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
	expect(reader.childElementCount).toBe(0);
	await act(async () => pending.resolve());
	const word = screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" });
	expect(word).toHaveAttribute("tabindex", "0");
	fireEvent.keyDown(word, { key: "Enter" });
	await waitFor(() =>
		expect(clipPlay).toHaveBeenCalledWith(1200, 1800, expect.any(Function)),
	);
	fireEvent.click(toggle);
	expect(reader.childElementCount).toBe(0);
	expect(reader.textContent).toBe("בְּרֵאשִׁית");
});

test("pasuk control navigates to the open perush instead of playing", async () => {
	const navigate = jest.fn();
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
			<RecitationPasukControl pasuk={1} onNavigate={navigate}>
				א
			</RecitationPasukControl>
		</RecitationPlayer>,
	);
	fireEvent.click(
		screen.getByRole("button", { name: "מעבר לפירוש על פסוק א" }),
	);
	expect(navigate).toHaveBeenCalledTimes(1);
	expect(clipPlay).not.toHaveBeenCalled();
	// Navigation still wins while listening mode is on.
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await screen.findByRole("button", { name: "השמעת כל הפרק" });
	fireEvent.click(
		screen.getByRole("button", { name: "מעבר לפירוש על פסוק א" }),
	);
	expect(navigate).toHaveBeenCalledTimes(2);
	expect(clipPlay).not.toHaveBeenCalled();
});

test("plays chapter, verse and word from the same precise decoded audio", async () => {
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await waitFor(() => expect(chapterPlay).toHaveBeenCalledTimes(1));
	fireEvent.click(screen.getByRole("button", { name: "השמעת פסוק א" }));
	expect(clipPlay).toHaveBeenLastCalledWith(1200, 2300, expect.any(Function));
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	expect(clipPlay).toHaveBeenLastCalledWith(1900, 2300, expect.any(Function));
	await screen.findByText("משמיע…");
	await act(async () => {
		clipEnded();
	});
	expect(screen.queryByRole("button", { name: "השהיית ההקראה" })).toBeNull();
});

test("a tapped word resumes chapter playback from its position instead of the start", async () => {
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("משמיע…");
	expect(clipPlay).toHaveBeenLastCalledWith(1900, 2300, expect.any(Function));
	await act(async () => {
		clipEnded();
	});
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	// The resumed chapter starts at the tapped word, not at time zero.
	expect(clipPlay).toHaveBeenLastCalledWith(
		1900,
		undefined,
		expect.any(Function),
	);
	expect(chapterPlay).not.toHaveBeenCalled();
	await act(async () => {
		clipEnded();
	});
	// Once the perek played through, the next Play starts over from the top.
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await waitFor(() => expect(chapterPlay).toHaveBeenCalledTimes(1));
});

test("chapter Play during a word preview starts continuous playback at the bookmark", async () => {
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("משמיע…");
	expect(clipPlay).toHaveBeenLastCalledWith(1900, 2300, expect.any(Function));
	// While a preview plays, the toggle stays a chapter-Play button.
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	expect(clipStop).toHaveBeenCalled();
	expect(clipPlay).toHaveBeenLastCalledWith(
		1900,
		undefined,
		expect.any(Function),
	);
});

test("verse pauses resume mid-pasuk and continue through the rest of the perek", async () => {
	saveRecitationSettings({
		speed: 1,
		volume: 1,
		versePauseMs: 1000,
		autoScroll: true,
	});
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("משמיע…");
	await act(async () => {
		clipEnded();
	});
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	expect(playRanges).toHaveBeenCalledWith(
		[
			{ startMs: 1900, endMs: 2300 },
			{ startMs: 3000, endMs: 3800 },
		],
		1000,
		expect.any(Function),
	);
	expect(chapterPlay).not.toHaveBeenCalled();
});

test("each new tapped word replaces the resume position", async () => {
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("משמיע…");
	await act(async () => {
		clipEnded();
	});
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" }));
	await screen.findByText("משמיע…");
	await act(async () => {
		clipEnded();
	});
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	expect(clipPlay).toHaveBeenLastCalledWith(
		1200,
		undefined,
		expect.any(Function),
	);
});

test("navigating to another perek drops the resume position", async () => {
	const view = await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("משמיע…");
	await act(async () => {
		clipEnded();
	});
	(global.fetch as jest.Mock).mockImplementation(async (url: string) =>
		url.endsWith("/2")
			? {
					ok: true,
					json: async () => ({
						...manifest,
						perekId: 2,
						audioUrl:
							"https://bible-on-site-assets.s3.il-central-1.amazonaws.com/recordings/2_record.mp3",
					}),
				}
			: { ok: true, json: async () => manifest },
	);
	view.rerender(
		<RecitationPlayer hasRecording perekId={2} pesukim={pesukim}>
			<RecitationHeader title="פרק שני" />
		</RecitationPlayer>,
	);
	fireEvent.click(await screen.findByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	expect(chapterPlay).toHaveBeenCalledTimes(1);
	expect(clipPlay).not.toHaveBeenCalledWith(
		1900,
		undefined,
		expect.any(Function),
	);
});

test("unmount stops audio and pending playback callbacks", async () => {
	const view = await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" }));
	await screen.findByText("משמיע…");
	const before = clipStop.mock.calls.length;
	view.unmount();
	expect(clipStop.mock.calls.length).toBeGreaterThan(before);
	expect(clipDispose).toHaveBeenCalled();
});

test("inline scripture controls support Enter and Space without scrolling", async () => {
	await openPlayer();
	const word = screen.getByRole("button", { name: "השמעת המילה בָּרָא" });
	expect(word).toHaveAttribute("tabindex", "0");
	fireEvent.keyDown(word, { key: "Enter" });
	await screen.findByText("משמיע…");
	expect(clipPlay).toHaveBeenLastCalledWith(1900, 2300, expect.any(Function));
	clipPlay.mockClear();
	const letter = screen.getByRole("button", { name: "השמעת פסוק א" });
	expect(fireEvent.keyDown(letter, { key: " " })).toBe(false);
	expect(clipPlay).not.toHaveBeenCalled();
	fireEvent.keyUp(letter, { key: " " });
	await screen.findByText("משמיע…");
	expect(clipPlay).toHaveBeenLastCalledWith(1200, 2300, expect.any(Function));
	clipPlay.mockClear();
	fireEvent.keyDown(word, { key: "ArrowRight" });
	expect(clipPlay).not.toHaveBeenCalled();
});

test("media errors are shown and playback can be retried", async () => {
	(global.fetch as jest.Mock).mockResolvedValue({
		ok: true,
		json: async () => ({ ...manifest, alignmentStatus: "needs_review" }),
	});
	chapterPlay.mockRejectedValueOnce(new Error("network"));
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("ההקלטה לא נטענה. נסו שוב.");
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
});

test("missing recording shows availability instead of a broken audio control", async () => {
	(global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 404 });
	const view = render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
			<RecitationPasukControl pasuk={1}>א</RecitationPasukControl>
			<RecitationLink link={<a href="/pedia/example">בראשית</a>}>
				<RecitationWordControl pasuk={1} segment={1}>
					בְּרֵאשִׁית
				</RecitationWordControl>
			</RecitationLink>
			<RecitationWordControl pasuk={1} segment={2}>
				בָּרָא
			</RecitationWordControl>
		</RecitationPlayer>,
	);
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await screen.findByText("עדיין אין הקלטה לפרק זה.");
	expect(view.container.querySelector("audio")).toBeNull();
});

test("chapters without recording metadata are disabled before any request", () => {
	const view = render(
		<RecitationPlayer perekId={1} pesukim={pesukim} hasRecording={false}>
			<RecitationHeader title="בריאת העולם" />
			<RecitationPasukControl pasuk={1}>א</RecitationPasukControl>
		</RecitationPlayer>,
	);
	const toggle = screen.getByRole("button", { name: "מצב הקראה" });
	expect(toggle).toBeDisabled();
	expect(toggle).toHaveAttribute("title", "אין הקלטה לפרק זה");
	fireEvent.click(toggle);
	expect(toggle).toHaveAttribute("aria-pressed", "false");
	expect(global.fetch).not.toHaveBeenCalled();
	expect(prepare).not.toHaveBeenCalled();
	expect(view.container.querySelector("audio")).toBeNull();
});

test("changing to a chapter without a recording cancels preparation and closes mode", async () => {
	const pending = deferred<void>();
	prepare.mockReturnValueOnce(pending.promise);
	const view = render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
		</RecitationPlayer>,
	);
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await waitFor(() => expect(prepare).toHaveBeenCalled());
	view.rerender(
		<RecitationPlayer hasRecording={false} perekId={142} pesukim={pesukim}>
			<RecitationHeader title="פרק ללא הקלטה" />
		</RecitationPlayer>,
	);
	await act(async () => pending.resolve());
	const toggle = screen.getByRole("button", { name: "מצב הקראה" });
	expect(toggle).toBeDisabled();
	expect(toggle).toHaveAttribute("aria-pressed", "false");
	expect(toggle).toHaveAttribute("aria-busy", "false");
	expect(screen.queryByRole("progressbar")).toBeNull();
	expect(screen.queryByRole("status")).toBeNull();
	expect(view.container.querySelector("audio")).toBeNull();
	expect(clipDispose).toHaveBeenCalled();
	expect(global.fetch).toHaveBeenCalledTimes(1);
});

test("unapproved candidates never expose verse or word playback", async () => {
	(global.fetch as jest.Mock).mockResolvedValue({
		ok: true,
		json: async () => ({ ...manifest, alignmentStatus: "needs_review" }),
	});
	await openPlayer();
	expect(
		screen.queryByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" }),
	).toBeNull();
	expect(screen.queryByRole("button", { name: "השמעת פסוק א" })).toBeNull();
	expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
});

test("stopping while a clip loads prevents stale playback state", async () => {
	let resolve: (value: boolean) => void = () => {};
	clipPlay.mockImplementationOnce(
		() =>
			new Promise<boolean>((done) => {
				resolve = done;
			}),
	);
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("טעינה על הפרק...");
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await act(async () => {
		resolve(true);
	});
	expect(screen.queryByText("משמיע…")).toBeNull();
	expect(screen.queryByRole("button", { name: "השהיית ההקראה" })).toBeNull();
});

test("clip download errors allow a retry", async () => {
	clipPlay.mockRejectedValueOnce(new Error("download"));
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("ההקלטה לא נטענה. נסו שוב.");
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("משמיע…");
});

test("listening mode uses original words and restores entity links when disabled", async () => {
	await openPlayer();
	expect(screen.queryByRole("link", { name: "בראשית" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("משמיע…");
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	expect(screen.queryByRole("button", { name: "השמעת המילה בָּרָא" })).toBeNull();
	expect(screen.queryByRole("button", { name: "השמעת פסוק א" })).toBeNull();
	expect(screen.getByRole("link", { name: "בראשית" })).toHaveAttribute(
		"href",
		"/pedia/example",
	);
	expect(clipDispose).toHaveBeenCalled();
});

test("the chapter heading plays the same chapter as its adjacent play icon", async () => {
	await openPlayer();
	fireEvent.click(
		screen.getByRole("button", { name: "הקראת הפרק: בריאת העולם" }),
	);
	await screen.findByText("משמיע…");
	expect(chapterPlay).toHaveBeenCalledTimes(1);
	const toggle = screen.getByRole("button", { name: "מצב הקראה" });
	const controls = toggle.parentElement;
	expect(controls?.querySelectorAll("button")[2]).toBe(toggle);
});

test("one button pauses and resumes the selected clip without restarting it", async () => {
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	fireEvent.click(screen.getByRole("button", { name: "השהיית ההקראה" }));
	await screen.findByText("מושהה");
	expect(clipPause).toHaveBeenCalledTimes(1);
	fireEvent.click(screen.getByRole("button", { name: "המשך ההקראה" }));
	await screen.findByText("משמיע…");
	expect(clipResume).toHaveBeenCalledTimes(1);
	expect(chapterPlay).toHaveBeenCalledTimes(1);
});

test("chapter-only recordings use the same volume, speed and resumable audio engine", async () => {
	(global.fetch as jest.Mock).mockResolvedValue({
		ok: true,
		json: async () => ({ ...manifest, alignmentStatus: "needs_review" }),
	});
	saveRecitationSettings({
		speed: 1.5,
		volume: 0.4,
		versePauseMs: 1000,
		autoScroll: true,
	});
	const view = await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	expect(setOptions).toHaveBeenLastCalledWith(1.5, 0.4);
	expect(playRanges).not.toHaveBeenCalled();
	expect(clipPlay).not.toHaveBeenCalled();
	expect(screen.queryByRole("button", { name: "השמעת פסוק א" })).toBeNull();
	expect(view.container.querySelector("audio")).toBeNull();
	positionMs = 4200;
	fireEvent.click(screen.getByRole("button", { name: "השהיית ההקראה" }));
	fireEvent.click(screen.getByRole("button", { name: "המשך ההקראה" }));
	await screen.findByText("משמיע…");
	expect(positionMs).toBe(4200);
	expect(clipPause).toHaveBeenCalledTimes(1);
	expect(clipResume).toHaveBeenCalledTimes(1);
	expect(chapterPlay).toHaveBeenCalledTimes(1);
	act(() =>
		saveRecitationSettings({
			speed: 0.75,
			volume: 0.6,
			versePauseMs: 1000,
			autoScroll: true,
		}),
	);
	expect(setOptions).toHaveBeenLastCalledWith(0.75, 0.6);
	localStorage.setItem(
		RECITATION_SETTINGS_KEY,
		JSON.stringify({ speed: 2, volume: 0.2, versePauseMs: 1000, autoScroll: true }),
	);
	fireEvent(window, new Event("storage"));
	expect(setOptions).toHaveBeenLastCalledWith(2, 0.2);
	expect(chapterPlay).toHaveBeenCalledTimes(1);
});

test("a finished clip cannot be paused or resumed", async () => {
	clipPause.mockReturnValueOnce(false);
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	fireEvent.click(screen.getByRole("button", { name: "השהיית ההקראה" }));
	expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
	expect(screen.queryByText("מושהה")).toBeNull();
	expect(clipResume).not.toHaveBeenCalled();
});

test("resume returning false resets the clip controls", async () => {
	clipResume.mockResolvedValueOnce(false);
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	fireEvent.click(screen.getByRole("button", { name: "השהיית ההקראה" }));
	fireEvent.click(screen.getByRole("button", { name: "המשך ההקראה" }));
	await screen.findByText("בחרו אות פסוק או מילה להקראה");
	expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
	expect(
		screen.getByRole("button", { name: "השמעת המילה בָּרָא" }),
	).toHaveAttribute("aria-pressed", "false");
});

test("a rejected resume reports an error and permits fresh playback", async () => {
	clipResume.mockRejectedValueOnce(new Error("resume failed"));
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	fireEvent.click(screen.getByRole("button", { name: "השהיית ההקראה" }));
	fireEvent.click(screen.getByRole("button", { name: "המשך ההקראה" }));
	await screen.findByText("ההקלטה לא נטענה. נסו שוב.");
	fireEvent.click(screen.getByRole("button", { name: "השמעת פסוק א" }));
	await screen.findByText("משמיע…");
	expect(clipPlay).toHaveBeenCalledTimes(1);
});

test("chapter-only playback completion and errors update the controls", async () => {
	(global.fetch as jest.Mock).mockResolvedValue({
		ok: true,
		json: async () => ({ ...manifest, alignmentStatus: "needs_review" }),
	});
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	act(() => clipEnded());
	expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
	chapterPlay.mockRejectedValueOnce(new Error("playback failed"));
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	expect(await screen.findByText("ההקלטה לא נטענה. נסו שוב.")).toBeVisible();
});

test("hiding the page stops and releases its selected clip", async () => {
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("משמיע…");
	jest.spyOn(document, "hidden", "get").mockReturnValue(true);
	fireEvent(document, new Event("visibilitychange"));
	expect(clipDispose).toHaveBeenCalledTimes(1);
	expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
	expect(
		screen.getByRole("button", { name: "השמעת המילה בָּרָא" }),
	).toHaveAttribute("aria-pressed", "false");
});

test("visibility events keep a visible page's clip playing", async () => {
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת פסוק א" }));
	await screen.findByText("משמיע…");
	jest.spyOn(document, "hidden", "get").mockReturnValue(false);
	fireEvent(document, new Event("visibilitychange"));
	expect(clipDispose).not.toHaveBeenCalled();
	expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
});

test("a chapter play rejection arriving after navigation cannot display an error", async () => {
	(global.fetch as jest.Mock).mockResolvedValue({
		ok: true,
		json: async () => ({ ...manifest, alignmentStatus: "needs_review" }),
	});
	const pending = deferred<boolean>();
	chapterPlay.mockReturnValueOnce(pending.promise);
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	act(() => stopRecitation());
	await act(async () => pending.reject(new Error("cancelled chapter")));
	expect(screen.queryByText("ההקלטה לא נטענה. נסו שוב.")).toBeNull();
	expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
});

test("failed manifest loads can be retried by reopening listening mode", async () => {
	(global.fetch as jest.Mock).mockResolvedValueOnce({ ok: false, status: 503 });
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
		</RecitationPlayer>,
	);
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await screen.findByText("לא ניתן לטעון את ההקלטה. נסו לפתוח שוב.");
	expect(screen.queryByRole("button", { name: "השמעת כל הפרק" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await screen.findByRole("button", { name: "השמעת כל הפרק" });
	expect(global.fetch).toHaveBeenCalledTimes(2);
});

test("navigation stops playback through the shared recitation stop event", async () => {
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת פסוק א" }));
	await screen.findByText("משמיע…");
	act(() => stopRecitation());
	expect(clipDispose).toHaveBeenCalledTimes(1);
	expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
});

test("closing listening mode aborts the manifest request and ignores its late response", async () => {
	const pending = deferred<Partial<Response>>();
	(global.fetch as jest.Mock).mockReturnValueOnce(pending.promise);
	const view = render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
		</RecitationPlayer>,
	);
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	const signal = (global.fetch as jest.Mock).mock.calls[0][1]
		.signal as AbortSignal;
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	expect(signal.aborted).toBe(true);
	const json = jest.fn().mockResolvedValue(manifest);
	await act(async () => pending.resolve({ ok: true, json }));
	expect(json).not.toHaveBeenCalled();
	expect(view.container.querySelector("audio")).toBeNull();
});

test("changing chapters while manifest JSON loads cannot display the old recording", async () => {
	const pending = deferred<typeof manifest>();
	(global.fetch as jest.Mock).mockResolvedValueOnce({
		ok: true,
		json: () => pending.promise,
	});
	const view = render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
		</RecitationPlayer>,
	);
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await act(async () => {});
	(global.fetch as jest.Mock).mockResolvedValueOnce({ ok: false, status: 404 });
	view.rerender(
		<RecitationPlayer hasRecording perekId={2} pesukim={pesukim}>
			<RecitationHeader title="פרק חדש" />
		</RecitationPlayer>,
	);
	await screen.findByText("עדיין אין הקלטה לפרק זה.");
	await act(async () => pending.resolve(manifest));
	expect(view.container.querySelector("audio")).toBeNull();
	expect(screen.getByText("עדיין אין הקלטה לפרק זה.")).toBeVisible();
});

test("aborting a manifest request does not replace a newer chapter's status with an error", async () => {
	const pending = deferred<Response>();
	(global.fetch as jest.Mock).mockReturnValueOnce(pending.promise);
	const view = render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="פרק" />
		</RecitationPlayer>,
	);
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	(global.fetch as jest.Mock).mockResolvedValueOnce({ ok: false, status: 404 });
	view.rerender(
		<RecitationPlayer hasRecording perekId={2} pesukim={pesukim}>
			<RecitationHeader title="פרק" />
		</RecitationPlayer>,
	);
	await screen.findByText("עדיין אין הקלטה לפרק זה.");
	await act(async () => pending.reject(new Error("aborted")));
	expect(
		screen.queryByText("לא ניתן לטעון את ההקלטה. נסו לפתוח שוב."),
	).toBeNull();
});

test("the heading cannot start another chapter while audio is loading", async () => {
	const pending = deferred<boolean>();
	chapterPlay.mockReturnValueOnce(pending.promise);
	await openPlayer();
	const heading = screen.getByRole("button", {
		name: "הקראת הפרק: בריאת העולם",
	});
	fireEvent.click(heading);
	fireEvent.click(heading);
	expect(chapterPlay).toHaveBeenCalledTimes(1);
	await act(async () => pending.resolve(true));
	expect(screen.getByText("משמיע…")).toBeInTheDocument();
});

test.each([false, true])(
	"a clip that finishes loading after navigation cannot change playback state (%s)",
	async (started) => {
		const pending = deferred<boolean>();
		clipPlay.mockReturnValueOnce(pending.promise);
		await openPlayer();
		fireEvent.click(screen.getByRole("button", { name: "השמעת פסוק א" }));
		act(() => stopRecitation());
		await act(async () => pending.resolve(started));
		expect(screen.queryByText("משמיע…")).toBeNull();
		expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
	},
);

test.each(["resolve", "reject", "started"] as const)(
	"a pending resume cannot overwrite a navigation stop when it later %s s",
	async (outcome) => {
		const pending = deferred<boolean>();
		clipResume.mockReturnValueOnce(pending.promise);
		await openPlayer();
		fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
		await screen.findByText("משמיע…");
		fireEvent.click(screen.getByRole("button", { name: "השהיית ההקראה" }));
		fireEvent.click(screen.getByRole("button", { name: "המשך ההקראה" }));
		act(() => stopRecitation());
		await act(async () =>
			outcome === "reject"
				? pending.reject(new Error("cancelled resume"))
				: pending.resolve(outcome === "started"),
		);
		expect(screen.queryByText("משמיע…")).toBeNull();
		expect(screen.queryByText("ההקלטה לא נטענה. נסו שוב.")).toBeNull();
		expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
	},
);

test("a stale completion cannot stop playback started after navigation", async () => {
	await openPlayer();
	fireEvent.click(screen.getByRole("button", { name: "השמעת פסוק א" }));
	await screen.findByText("משמיע…");
	const staleEnded = clipEnded;
	act(() => stopRecitation());
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	await screen.findByText("משמיע…");
	act(() => staleEnded());
	expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
});

test("download progress surrounds the inactive toggle and activates mode once audio is prepared", async () => {
	const pending = deferred<void>();
	prepare.mockReturnValueOnce(pending.promise);
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="בריאת העולם" />
			<RecitationWordControl pasuk={1} segment={1}>
				בְּרֵאשִׁית
			</RecitationWordControl>
		</RecitationPlayer>,
	);
	const toggle = screen.getByRole("button", { name: "מצב הקראה" });
	fireEvent.click(toggle);
	await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
	expect(toggle).toHaveAttribute("aria-pressed", "false");
	expect(toggle).toHaveAttribute("aria-busy", "true");
	expect(screen.getByText("טעינה על הפרק...")).toBeVisible();
	const progress = screen.getByRole("progressbar", {
		name: "טעינה על הפרק...",
	});
	expect(progress).not.toHaveAttribute("aria-valuenow");
	act(() => downloadProgress(42));
	expect(progress).toHaveAttribute("aria-valuenow", "42");
	expect(
		screen.queryByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" }),
	).toBeNull();
	act(() => downloadProgress(100));
	expect(toggle).toHaveAttribute("aria-pressed", "false");
	await act(async () => pending.resolve());
	expect(toggle).toHaveAttribute("aria-pressed", "true");
	expect(toggle).toHaveAttribute("aria-busy", "false");
	expect(screen.queryByRole("progressbar")).toBeNull();
	expect(screen.queryByText("טעינה על הפרק...")).toBeNull();
	expect(
		screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" }),
	).toBeEnabled();
	expect(chapterPlay).not.toHaveBeenCalled();
	expect(clipPlay).not.toHaveBeenCalled();
});

test.each(["toggle", "navigation", "hidden"])(
	"cancelling preparation by %s prevents late automatic activation",
	async (reason) => {
		const pending = deferred<void>();
		prepare.mockReturnValueOnce(pending.promise);
		render(
			<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
				<RecitationHeader title="פרק" />
			</RecitationPlayer>,
		);
		const toggle = screen.getByRole("button", { name: "מצב הקראה" });
		fireEvent.click(toggle);
		await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
		if (reason === "toggle") fireEvent.click(toggle);
		else if (reason === "navigation") act(() => stopRecitation());
		else {
			jest.spyOn(document, "hidden", "get").mockReturnValue(true);
			fireEvent(document, new Event("visibilitychange"));
		}
		expect(clipDispose).toHaveBeenCalledTimes(1);
		act(() => downloadProgress(75));
		await act(async () => pending.resolve());
		expect(toggle).toHaveAttribute("aria-pressed", "false");
		expect(screen.queryByRole("progressbar")).toBeNull();
		expect(screen.queryByRole("button", { name: "השמעת כל הפרק" })).toBeNull();
	},
);

test("preparation errors stay off and allow a fresh attempt", async () => {
	prepare.mockRejectedValueOnce(new Error("download failed"));
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="פרק" />
		</RecitationPlayer>,
	);
	const toggle = screen.getByRole("button", { name: "מצב הקראה" });
	fireEvent.click(toggle);
	await screen.findByText("לא ניתן לטעון את ההקלטה. נסו לפתוח שוב.");
	expect(toggle).toHaveAttribute("aria-pressed", "false");
	expect(screen.queryByRole("progressbar")).toBeNull();
	fireEvent.click(toggle);
	fireEvent.click(toggle);
	await screen.findByRole("button", { name: "השמעת כל הפרק" });
	expect(toggle).toHaveAttribute("aria-pressed", "true");
	expect(prepare).toHaveBeenCalledTimes(2);
});

test("chapter-only recordings show no persistent availability notice", async () => {
	(global.fetch as jest.Mock).mockResolvedValue({
		ok: true,
		json: async () => ({ ...manifest, alignmentStatus: "pending" }),
	});
	await openPlayer();
	expect(screen.getByRole("button", { name: "מצב הקראה" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	expect(screen.queryByText("זמינה הקראת הפרק המלא")).toBeNull();
	expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

test("reloading precise audio after its context was released reports current download progress", async () => {
	await openPlayer();
	jest.spyOn(document, "hidden", "get").mockReturnValue(true);
	fireEvent(document, new Event("visibilitychange"));
	const pending = deferred<boolean>();
	clipPlay.mockReturnValueOnce(pending.promise);
	fireEvent.click(screen.getByRole("button", { name: "השמעת המילה בָּרָא" }));
	act(() => downloadProgress(60));
	expect(
		screen.getByRole("progressbar", { name: "טעינה על הפרק..." }),
	).toHaveAttribute("aria-valuenow", "60");
	await act(async () => pending.resolve(true));
	expect(screen.queryByRole("progressbar")).toBeNull();
	expect(screen.getByRole("button", { name: "השמעת כל הפרק" })).toBeEnabled();
});

test("chapter highlights follow the audio clock, clear in gaps, freeze on pause and clear on completion", async () => {
	await openPlayer();
	const first = screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" });
	const second = screen.getByRole("button", { name: "השמעת המילה בָּרָא" });
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	await playbackFrame(1200);
	expect(first).toHaveAttribute("data-recitation-active", "true");
	expect(first).toHaveAttribute("aria-current", "true");
	frame(1800);
	expect(first).not.toHaveAttribute("data-recitation-active");
	frame(1900);
	expect(second).toHaveAttribute("aria-current", "true");
	fireEvent.click(screen.getByRole("button", { name: "השהיית ההקראה" }));
	frame(9999);
	expect(second).toHaveAttribute("aria-current", "true");
	expect(frames.size).toBe(0);
	fireEvent.click(screen.getByRole("button", { name: "המשך ההקראה" }));
	await screen.findByText("משמיע…");
	await playbackFrame(2300);
	expect(second).not.toHaveAttribute("aria-current");
	frame(1900);
	await act(async () => clipEnded());
	expect(second).not.toHaveAttribute("aria-current");
	expect(frames.size).toBe(0);
});

test("scripture controls render inertly without a provider and on the server", async () => {
	render(
		<>
			<RecitationWordControl pasuk={1} segment={1}>
				בְּרֵאשִׁית
			</RecitationWordControl>
			<RecitationPasukControl pasuk={1}>א</RecitationPasukControl>
			<RecitationVerse pasuk={1}>בראשית א</RecitationVerse>
			<RecitationLink
				perek={1}
				link={<a href="/pedia/example">בראשית</a>}
			>
				בְּרֵאשִׁית
			</RecitationLink>
		</>,
	);
	expect(screen.queryByRole("button")).toBeNull();
	// No provider at all — the link always keeps its anchor.
	expect(screen.getByRole("link", { name: "בראשית" })).toBeTruthy();
	expect(screen.getByText("בראשית א")).toHaveAttribute(
		"data-sefer-pasuk",
		"1",
	);
	const { renderToString } = await import("react-dom/server");
	expect(
		renderToString(
			<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
				<RecitationWordControl pasuk={1} segment={1}>
					בְּרֵאשִׁית
				</RecitationWordControl>
			</RecitationPlayer>,
		),
	).toContain("בְּרֵאשִׁית");
});

test("controls for pesukim without aligned words stay inert while listening", async () => {
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="פרק" />
			<RecitationPasukControl pasuk={3}>ג</RecitationPasukControl>
			<RecitationWordControl pasuk={3} segment={1}>
				אין
			</RecitationWordControl>
		</RecitationPlayer>,
	);
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await screen.findByRole("button", { name: "השמעת כל הפרק" });
	expect(screen.queryByRole("button", { name: "השמעת פסוק ג" })).toBeNull();
	expect(screen.queryByRole("button", { name: "השמעת המילה אין" })).toBeNull();
});

test("verse highlights advance beyond the clicked control and stop cancels the animation", async () => {
	const view = await openPlayer();
	const first = screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" });
	const second = screen.getByRole("button", { name: "השמעת המילה בָּרָא" });
	fireEvent.click(screen.getByRole("button", { name: "השמעת פסוק א" }));
	await screen.findByText("משמיע…");
	await playbackFrame(1250);
	expect(first).toHaveAttribute("aria-current", "true");
	frame(2000);
	expect(first).not.toHaveAttribute("aria-current");
	expect(second).toHaveAttribute("aria-current", "true");
	act(() => stopRecitation());
	expect(second).not.toHaveAttribute("aria-current");
	expect(frames.size).toBe(0);
	view.unmount();
	expect(frames.size).toBe(0);
});

test("perek-scoped controls resolve against the chapter player's pasuk keys", async () => {
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="פרק" />
			<RecitationPasukControl pasuk={1} perek={7}>
				א
			</RecitationPasukControl>
			<RecitationLink
				perek={1}
				link={<a href="/pedia/example">בראשית</a>}
			>
				<RecitationWordControl pasuk={1} segment={1}>
					בְּרֵאשִׁית
				</RecitationWordControl>
			</RecitationLink>
		</RecitationPlayer>,
	);
	// Listening is off — the perek-scoped link keeps its anchor (the
	// chapter context has no per-perek `enabledFor`, so `enabled` rules).
	expect(screen.getByRole("link", { name: "בראשית" })).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await screen.findByRole("button", { name: "השמעת כל הפרק" });
	expect(screen.queryByRole("link", { name: "בראשית" })).toBeNull();
	// "7:1" has no manifest range — the pasuk control stays inert even
	// though listening mode is on.
	expect(screen.queryByRole("button", { name: "השמעת פסוק א" })).toBeNull();
});

const belowFoldRect = {
	top: 2000,
	bottom: 2016,
	left: 0,
	right: 40,
	width: 40,
	height: 16,
	x: 0,
	y: 2000,
	toJSON: () => ({}),
} as DOMRect;
const inViewRect = {
	top: 40,
	bottom: 56,
	left: 0,
	right: 40,
	width: 40,
	height: 16,
	x: 0,
	y: 40,
	toJSON: () => ({}),
} as DOMRect;

test("playback scrolls the spoken word into view when it sits below the fold", async () => {
	await openPlayer();
	const scrollIntoView = jest.fn();
	Element.prototype.scrollIntoView = scrollIntoView;
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	const word = screen.getByRole("button", { name: "השמעת המילה בָּרָא" });
	jest.spyOn(word, "getBoundingClientRect").mockReturnValue(belowFoldRect);
	await playbackFrame(2000);
	expect(word).toHaveAttribute("aria-pressed", "true");
	expect(scrollIntoView).toHaveBeenCalledWith({
		behavior: "instant",
		block: "nearest",
	});
});

test("auto-scroll applies to active playback immediately without restarting it", async () => {
	await openPlayer();
	const scrollIntoView = jest.fn();
	Element.prototype.scrollIntoView = scrollIntoView;
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	const first = screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" });
	const second = screen.getByRole("button", { name: "השמעת המילה בָּרָא" });
	jest.spyOn(first, "getBoundingClientRect").mockReturnValue(belowFoldRect);
	jest.spyOn(second, "getBoundingClientRect").mockReturnValue(belowFoldRect);
	act(() =>
		saveRecitationSettings({
			speed: 1,
			volume: 1,
			versePauseMs: null,
			autoScroll: false,
		}),
	);
	await playbackFrame(1250);
	expect(first).toHaveAttribute("aria-pressed", "true");
	expect(scrollIntoView).not.toHaveBeenCalled();
	// Re-enabling mid-word follows the still-active off-screen word at once.
	act(() =>
		saveRecitationSettings({
			speed: 1,
			volume: 1,
			versePauseMs: null,
			autoScroll: true,
		}),
	);
	expect(first).toHaveAttribute("aria-pressed", "true");
	expect(scrollIntoView).toHaveBeenCalledWith({
		behavior: "instant",
		block: "nearest",
	});
	frame(2000);
	expect(second).toHaveAttribute("aria-pressed", "true");
});

test("auto-scroll does not follow a frozen highlight while playback is paused", async () => {
	await openPlayer();
	const scrollIntoView = jest.fn();
	Element.prototype.scrollIntoView = scrollIntoView;
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	const word = screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" });
	jest.spyOn(word, "getBoundingClientRect").mockReturnValue(belowFoldRect);
	await playbackFrame(1250);
	expect(word).toHaveAttribute("aria-pressed", "true");
	expect(scrollIntoView).toHaveBeenCalledTimes(1);
	scrollIntoView.mockClear();

	fireEvent.click(screen.getByRole("button", { name: "השהיית ההקראה" }));
	await screen.findByText("מושהה");
	act(() =>
		saveRecitationSettings({
			speed: 1,
			volume: 1,
			versePauseMs: null,
			autoScroll: false,
		}),
	);
	act(() =>
		saveRecitationSettings({
			speed: 1,
			volume: 1,
			versePauseMs: null,
			autoScroll: true,
		}),
	);

	expect(word).toHaveAttribute("aria-pressed", "true");
	expect(scrollIntoView).not.toHaveBeenCalled();
});

test("playback leaves the scroll alone while the spoken word is already visible", async () => {
	await openPlayer();
	const scrollIntoView = jest.fn();
	Element.prototype.scrollIntoView = scrollIntoView;
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	const word = screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" });
	jest.spyOn(word, "getBoundingClientRect").mockReturnValue(inViewRect);
	await playbackFrame(1250);
	expect(word).toHaveAttribute("aria-pressed", "true");
	expect(scrollIntoView).not.toHaveBeenCalled();
});

test("playback follows the spoken word inside its own scrollable pane", async () => {
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="פרק" />
			<div data-testid="pane" style={{ overflowY: "auto" }}>
				<RecitationWordControl pasuk={1} segment={1}>
					בְּרֵאשִׁית
				</RecitationWordControl>
			</div>
		</RecitationPlayer>,
	);
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await screen.findByRole("button", { name: "השמעת כל הפרק" });
	const scrollIntoView = jest.fn();
	Element.prototype.scrollIntoView = scrollIntoView;
	const pane = screen.getByTestId("pane");
	Object.defineProperty(pane, "scrollHeight", {
		value: 2000,
		configurable: true,
	});
	Object.defineProperty(pane, "clientHeight", {
		value: 200,
		configurable: true,
	});
	jest.spyOn(pane, "getBoundingClientRect").mockReturnValue({
		top: 0,
		bottom: 200,
		left: 0,
		right: 400,
		width: 400,
		height: 200,
		x: 0,
		y: 0,
		toJSON: () => ({}),
	} as DOMRect);
	const word = screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" });
	// The word renders inside the pane's own bounds but past its scroll
	// window — clipped words count as not visible.
	jest.spyOn(word, "getBoundingClientRect").mockReturnValue({
		...inViewRect,
		top: 260,
		bottom: 276,
		y: 260,
	} as DOMRect);
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	await playbackFrame(1250);
	expect(word).toHaveAttribute("aria-pressed", "true");
	expect(scrollIntoView).toHaveBeenCalledWith({
		behavior: "instant",
		block: "nearest",
	});
});

test("playback follows the spoken word when the page scrolls the document", async () => {
	render(
		<RecitationPlayer hasRecording perekId={1} pesukim={pesukim}>
			<RecitationHeader title="פרק" />
			<div data-testid="root" style={{ overflowY: "auto" }}>
				<RecitationWordControl pasuk={1} segment={1}>
					בְּרֵאשִׁית
				</RecitationWordControl>
			</div>
		</RecitationPlayer>,
	);
	fireEvent.click(screen.getByRole("button", { name: "מצב הקראה" }));
	await screen.findByRole("button", { name: "השמעת כל הפרק" });
	const scrollIntoView = jest.fn();
	Element.prototype.scrollIntoView = scrollIntoView;
	const root = screen.getByTestId("root");
	Object.defineProperty(root, "scrollHeight", {
		value: 5000,
		configurable: true,
	});
	Object.defineProperty(root, "clientHeight", {
		value: 768,
		configurable: true,
	});
	// Document-level scrolling (globals.css sets html/body overflow-x
	// hidden, so the root's overflow-y computes to "auto"): the ancestor's
	// bounds span the whole document, not the viewport.
	jest.spyOn(root, "getBoundingClientRect").mockReturnValue({
		top: -1200,
		bottom: 3800,
		left: 0,
		right: 400,
		width: 400,
		height: 5000,
		x: 0,
		y: -1200,
		toJSON: () => ({}),
	} as DOMRect);
	const word = screen.getByRole("button", { name: "השמעת המילה בְּרֵאשִׁית" });
	jest.spyOn(word, "getBoundingClientRect").mockReturnValue(belowFoldRect);
	fireEvent.click(screen.getByRole("button", { name: "השמעת כל הפרק" }));
	await screen.findByText("משמיע…");
	await playbackFrame(1250);
	expect(word).toHaveAttribute("aria-pressed", "true");
	expect(scrollIntoView).toHaveBeenCalledWith({
		behavior: "instant",
		block: "nearest",
	});
});
