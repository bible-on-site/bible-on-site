/** @jest-environment jsdom */
import { act, render, screen } from "@testing-library/react";
import { isValidElement, type ReactNode } from "react";
import {
	renderPasukSegmentsWithEntityRefs,
	renderPasukWithEntityRefs,
	renderSegmentRange,
} from "@/app/929/[number]/components/pasuk-renderer";
import {
	TaamimVariantSpace,
	TaamimVariantText,
} from "@/app/929/[number]/components/TaamimSegmentText";
import type { Segment } from "@/data/db/tanah-view-types";
import { DEFAULT_DIVINE_NAME_MASKING } from "@/lib/divine-name-masking";
import {
	normalizeDivineNameMasking,
	saveDivineNameMaskingSettings,
	subscribeDivineNameMasking,
} from "@/lib/divine-name-settings";
import { buildEntityRefLookup } from "@/lib/tanahpedia/entity-ref-lookup";

jest.mock("@/lib/divine-name-settings", () => {
	const actual = jest.requireActual<
		typeof import("@/lib/divine-name-settings")
	>("@/lib/divine-name-settings");
	return {
		...actual,
		subscribeDivineNameMasking: jest.fn(actual.subscribeDivineNameMasking),
	};
});

const subscribe = jest.mocked(subscribeDivineNameMasking);
const qri = (value: string, ktivOffset?: number): Segment => ({
	type: "qri",
	value,
	recordingTimeFrame: { from: "00:00:00", to: "00:00:01" },
	...(ktivOffset === undefined ? {} : { ktivOffset }),
});

function Verse({ segments }: { segments: Segment[] }) {
	const { content } = renderSegmentRange(
		segments,
		0,
		segments.length - 1,
		0,
		() => <i data-testid="ptuha" />,
		() => <i data-testid="stuma" />,
		"qri",
	);
	return <p data-testid="verse">{content}</p>;
}

beforeEach(() => {
	localStorage.clear();
	saveDivineNameMaskingSettings(DEFAULT_DIVINE_NAME_MASKING);
	subscribe.mockClear();
});

it("renders ordinary and pointed non-name words without masking subscriptions", () => {
	const values = ["בְּרֵאשִׁית", "שְׂדֵי", "אֶל", "אֵלֶּה", "שמואל"];
	render(
		<Verse
			segments={[
				...values.map((value) => qri(value)),
				{ type: "ktiv", value: "ירושלם", qriOffset: 0 },
			]}
		/>,
	);
	expect(screen.getByTestId("verse")).toHaveTextContent(
		[...values, "ירושלם"].join(" "),
	);
	expect(subscribe).not.toHaveBeenCalled();
});

it("bounds a long recitation verse to one element per ordinary word", () => {
	const segments = Array.from({ length: 100 }, () => qri("בְּרֵאשִׁית"));
	const { content } = renderSegmentRange(
		segments,
		0,
		segments.length - 1,
		0,
		() => null,
		() => null,
		"qri",
		(pasuk, segment, text) => <b data-word={`${pasuk}:${segment}`}>{text}</b>,
	);
	const { container } = render(<p>{content}</p>);
	expect(container.textContent).toBe(segments.map(() => "בְּרֵאשִׁית").join(" "));
	expect(container.querySelectorAll("[data-word]")).toHaveLength(100);
	expect(container.querySelectorAll("*").length).toBeLessThanOrEqual(101);
});

it("keeps ordinary word boundaries without allocating React elements", () => {
	const values = Array.from({ length: 100 }, () => "בְּרֵאשִׁית");
	values[0] = "אֶת־";
	values[1] = "הָעָם";
	const { content } = renderSegmentRange(
		values.map((value) => qri(value)),
		0,
		values.length - 1,
		0,
		() => null,
		() => null,
		"qri",
	);
	// Element allocations also create React bookkeeping for every plain word.
	// Keep that cost at zero while preserving the text-node shaping boundaries.
	expect(content.filter(isValidElement)).toHaveLength(0);
	const { container } = render(<p>{content}</p>);
	const paragraph = container.querySelector("p");
	const nodes = Array.from(paragraph?.childNodes ?? []);
	expect(nodes).toHaveLength(198);
	expect(nodes.every((node) => node.nodeType === Node.TEXT_NODE)).toBe(true);
	expect(nodes.slice(0, 4).map((node) => node.textContent)).toEqual([
		"אֶת־",
		"הָעָם",
		" ",
		"בְּרֵאשִׁית",
	]);
	expect(paragraph).toHaveTextContent(`אֶת־הָעָם ${values.slice(2).join(" ")}`);
});

it.each([false, true])(
	"keeps names reactive from unmasked choices (enabled: %s)",
	(enabled) => {
		saveDivineNameMaskingSettings(
			normalizeDivineNameMasking({ enabled, elohim: "asis", shaddai: "asis" }),
		);
		const ordinary = "בְּרֵאשִׁית";
		const elohim = "אֱלֹהִים";
		const shaddai = "שַׁדַּי";
		render(<Verse segments={[qri(ordinary), qri(elohim), qri(shaddai)]} />);
		const verse = screen.getByTestId("verse");
		expect(verse).toHaveTextContent(`${ordinary} ${elohim} ${shaddai}`);
		expect(subscribe).toHaveBeenCalledTimes(2);
		act(() =>
			saveDivineNameMaskingSettings(
				normalizeDivineNameMasking({
					enabled: true,
					elohim: "custom",
					elohimCustom: "שם",
					shaddai: "hyphen",
				}),
			),
		);
		expect(screen.getByTestId("verse")).toBe(verse);
		// Custom text replaces the stem; the canonical final mem suffix remains.
		expect(verse).toHaveTextContent(`${ordinary} שםם שַׁדַּ-י`);
		expect(subscribe).toHaveBeenCalledTimes(2);
	},
);

it("preserves multi-word qri, maqaf spacing, ktiv and recitation wrapper coordinates", () => {
	const segments: Segment[] = [
		qri("בָּא־"),
		{ type: "ktiv", value: "אלהים", qriOffset: 1 },
		qri("אֱלֹהִים יְהוָה", -1),
		{ type: "ptuha" },
		{ type: "stuma" },
	];
	const wrapped = jest.fn((pasuk: number, segment: number, text: ReactNode) => (
		<b data-word={`${pasuk}:${segment}`}>{text}</b>
	));
	const { content } = renderSegmentRange(
		segments,
		0,
		segments.length - 1,
		4,
		() => <i data-testid="ptuha" />,
		() => <i data-testid="stuma" />,
		"qri",
		wrapped,
	);
	const { container } = render(<p>{content}</p>);
	expect(container.textContent).toBe("בָּא־א-להים (אֱ-לֹהִים ה')  ");
	expect(container.querySelector(".qri")).toHaveTextContent("(אֱ-לֹהִים ה')");
	expect(container.querySelector(".qri [data-qri-label]")).toBeInTheDocument();
	expect(container.querySelector("label")).toBeNull();
	expect(
		wrapped.mock.calls.map(([pasuk, segment]) => [pasuk, segment]),
	).toEqual([
		[5, 1],
		[5, 3],
	]);
	expect(container.querySelector('[data-word="5:3"]')).toHaveTextContent(
		"אֱ-לֹהִים ה'",
	);
	expect(screen.getByTestId("ptuha")).toBeInTheDocument();
	expect(screen.getByTestId("stuma")).toBeInTheDocument();
	expect(subscribe).toHaveBeenCalledTimes(2);
});

it("preserves linked segment ranges and word coordinates across preference changes", () => {
	const content = renderPasukWithEntityRefs(
		[qri("בָּא־"), qri("יְהוָה"), qri("שָׁם")],
		2,
		buildEntityRefLookup([
			{
				entityId: "place",
				entityName: "מקום",
				entityType: "PLACE",
				entryUniqueName: "test-place",
				pasukNumber: 3,
				segmentStart: 0,
				segmentEnd: 1,
			},
		]),
		() => null,
		() => null,
		"qri",
		(entry, children, key) => (
			<a key={key} href={`/pedia/${entry}`}>
				{children}
			</a>
		),
		(pasuk, segment, text) => <b data-word={`${pasuk}:${segment}`}>{text}</b>,
	);
	const { container } = render(<p>{content}</p>);
	const link = screen.getByRole("link");
	expect(link).toHaveAttribute("href", "/pedia/test-place");
	expect(link).toHaveTextContent("בָּא־ה'");
	expect(container.textContent).toBe("בָּא־ה' שָׁם");
	expect(
		[...container.querySelectorAll("[data-word]")].map((word) =>
			word.getAttribute("data-word"),
		),
	).toEqual(["3:1", "3:2", "3:3"]);
	expect(subscribe).toHaveBeenCalledTimes(1);
	act(() =>
		saveDivineNameMaskingSettings(
			normalizeDivineNameMasking({ enabled: false }),
		),
	);
	expect(screen.getByRole("link")).toBe(link);
	expect(link).toHaveTextContent("בָּא־יְהוָה");
	expect(container.textContent).toBe("בָּא־יְהוָה שָׁם");
	expect(subscribe).toHaveBeenCalledTimes(1);
});

it("keeps matching dagesh/sheva variants together and splits mixed marks by whole clusters", () => {
	const { container } = render(
		<Verse
			segments={[
				{ type: "qri", value: "הַשְּׁבִיעִ֗ת", niqqud: "03" },
				{ type: "qri", value: "וְאָמַרְתָּ֣", niqqud: "1@Bָֽ" },
				{ type: "qri", value: "וַיַּבְדֵּ֣ל", niqqud: "02" },
			]}
		/>,
	);
	expect(container.textContent).toBe("הַשְּׁבִיעִ֗ת וְאָֽמַרְתָּ֣ וַיַּבְדֵּ֣ל");
	expect(
		[...container.querySelectorAll("[data-niqqud]")].map((el) => [
			el.getAttribute("data-niqqud"),
			el.textContent,
		]),
	).toEqual([
		["3", "הַשְּׁבִיעִ֗ת"],
		["1", "וְ"],
		["2", "יַּ"],
	]);
	expect(subscribe).not.toHaveBeenCalled();
});

it("keeps intact pashta pairs contextual and marks both halves only when split", () => {
	const { container } = render(
		<Verse
			segments={[
				qri("אַתָּ֨ה"),
				qri("אַתָּה֙"),
				{ type: "qri", value: "תֹ֙הוּ֙", niqqud: "404@Aֹ֨" },
				{ type: "qri", value: "וְשֶׁמְאֵ֙בֶר֙", niqqud: "100404@Dֵ֨" },
			]}
		/>,
	);
	expect(container.textContent).toBe("אַתָּ֨ה אַתָּה֙ תֹ֨הוּ֙ וְשֶׁמְאֵ֨בֶר֙");
	expect(
		[...container.querySelectorAll('[data-niqqud="4"]')].map(
			(el) => el.textContent,
		),
	).toEqual(["אֵ֨", "ר֙"]);
});

it("never applies reading features to a masked replacement", () => {
	const { container } = render(
		<Verse segments={[{ type: "qri", value: "יְהוָה", niqqud: "1" }]} />,
	);
	expect(container.textContent).toBe("ה'");
	expect(container.querySelector("[data-niqqud]")).toBeNull();
	act(() =>
		saveDivineNameMaskingSettings({
			...DEFAULT_DIVINE_NAME_MASKING,
			enabled: false,
		}),
	);
	expect(container.querySelector('[data-niqqud="1"]')).toHaveTextContent(
		"יְהוָה",
	);
});

it("pre-renders עשרת הדברות variants with mode-dependent maqaf spaces", () => {
	const { container } = render(
		<p>
			{
				renderSegmentRange(
					[qri("לֹֽ֣א"), qri("יִהְיֶֽה־"), qri("לְךָ֛֩")],
					0,
					2,
					2,
					() => null,
					() => null,
					"qri",
					undefined,
					70,
				).content
			}
		</p>,
	);
	expect(
		container.querySelector('[data-taamim-variant="meshulav"]'),
	).toHaveTextContent("לֹֽ֣א");
	expect(
		container.querySelector('[data-taamim-variant="tachton"]'),
	).toHaveTextContent("לֹֽא־");
	expect(
		container.querySelector('[data-taamim-variant="elyon"]'),
	).toHaveTextContent("לֹ֣א");
	// The first space exists only in the upper/combined forms; the second is
	// absent in those forms but exists in טעם תחתון.
	expect(container.textContent).toContain("לְךָ֛֩");
	expect(container.querySelectorAll("[data-taamim-variant]")).toHaveLength(12);
});

it("keeps עשרת הדברות coordinates aligned across parasha-marker segments", () => {
	const { container } = render(
		<p>
			{
				renderSegmentRange(
					[qri("לֹ֥֖א"), qri("תִּֿרְצָֽ֖ח׃"), { type: "stuma" }, qri("לֹ֣֖א"), qri("תִּֿנְאָֽ֑ף׃")],
					0,
					4,
					12,
					() => null,
					() => null,
					"qri",
					undefined,
					70,
				).content
			}
		</p>,
	);
	const words = [
		...container.querySelectorAll('[data-taamim-variant="elyon"]'),
	].map((el) => el.textContent);
	expect(words).toEqual(["לֹ֖א", "תִּרְצָֽח׃", "לֹ֖א", "תִּנְאָֽף׃"]);
});

it("masks divine names inside every pre-rendered cantillation variant", () => {
	const { container } = render(
		<TaamimVariantText perekId={71} pasuk={1} segmentIndex={1} value="יְהוָה" />,
	);

	expect(container.querySelectorAll("[data-taamim-variant]")).toHaveLength(3);
	expect(container.textContent).toBe("ה'ה'ה'");
});

it("keeps uniform maqaf spacing as one plain decision outside variant spans", () => {
	const withoutMaqaf = render(
		<TaamimVariantSpace perekId={71} pasuk={1} segmentIndex={1} value="כֹּל" />,
	);
	expect(withoutMaqaf.container.textContent).toBe(" ");

	const withMaqaf = render(
		<TaamimVariantSpace perekId={71} pasuk={1} segmentIndex={1} value="כֹּל־" />,
	);
	expect(withMaqaf.container.textContent).toBe("");
});

it("uses the neutral perek default when clipping entity-ref runs outside cantillation passages", () => {
	const content = renderPasukSegmentsWithEntityRefs(
		[qri("א")],
		0,
		0,
		0,
		buildEntityRefLookup([]),
		() => null,
		() => null,
		"qri",
		(entry, children, key) => (
			<a key={key} href={`/pedia/${entry}`}>
				{children}
			</a>
		),
	);
	const { container } = render(<p>{content}</p>);

	expect(container.textContent).toBe("א");
});

it("returns empty content when a non-linked clipped range is empty and preserves trailing space on partial ranges", () => {
	const empty = renderPasukSegmentsWithEntityRefs(
		[qri("א"), qri("ב")],
		0,
		2,
		1,
		buildEntityRefLookup([]),
		() => null,
		() => null,
		"qri",
		(entry, children, key) => (
			<a key={key} href={`/pedia/${entry}`}>
				{children}
			</a>
		),
	);
	expect(empty).toEqual([]);

	const partial = renderPasukSegmentsWithEntityRefs(
		[qri("א"), qri("ב")],
		0,
		0,
		0,
		buildEntityRefLookup([]),
		() => null,
		() => null,
		"qri",
		(entry, children, key) => (
			<a key={key} href={`/pedia/${entry}`}>
				{children}
			</a>
		),
	);
	const { container } = render(<p>{partial}</p>);
	expect(container.textContent).toBe("א ");
});
