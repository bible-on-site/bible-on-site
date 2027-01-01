import type { QriSegment, Sefarim } from "@/data/db/tanah-view-types";
import { getPerekByPerekId } from "@/data/perek-dto";
import {
	attachNiqqud,
	pointedSegment,
	segmentFlags,
} from "@/lib/tanach/niqqud";
import { pasukPlainText } from "@/lib/tanach/pasuk-plain-text";

function readFixture(token: string, value = "וְאָמַרְתָּ֣", version = 1) {
	const word: QriSegment = { type: "qri", value };
	const books: Sefarim = [
		{
			name: "ויקרא",
			helek: "תורה",
			tanachUsName: "Leviticus",
			pesukimCount: 1,
			perekFrom: 2,
			perekTo: 2,
			perakim: [
				{
					header: "",
					date: [],
					star_rise: [],
					pesukim: [{ segments: [{ type: "ptuha" }, word] }, { segments: [] }],
				},
			],
		},
	];
	attachNiqqud(books, { version, chapters: [[], [`.${token}`]] });
	return word;
}

it("keeps the source payload and coordinates, and handles additions and removals", () => {
	const word = readFixture("e3c11@BָֽD");
	expect(word.value).toBe("וְאָמַרְתָּ֣");
	expect(pointedSegment(word)).toBe("וְאָֽמַרתָּ֣");
	expect(segmentFlags(word)).toBe("1");
	expect(readFixture("e3c11", undefined, 2).niqqud).toBeUndefined();
	expect(readFixture("e3c11", "וְאָמַרְתָּ֣־").niqqud).toBeUndefined();
});

it.each([
	"",
	"e3c1",
	"bad01",
	"e3c18",
	"e3c14",
	"e3c144",
	"e3c144@Aְ֨",
	"e3c1111111",
	"e3c11@",
	"e3c11@A׃",
	"e3c11@Bָא",
	"e3c11@BָB",
	"e3c11@Zָ",
])("ignores a missing, stale or corrupt token %s", (token) => {
	const word = readFixture(token);
	expect(word.niqqud).toBeUndefined();
	expect(pointedSegment(word)).toBe(word.value);
});

it("preserves punctuation and spacing when correcting a Hebrew cluster", () => {
	expect(
		pointedSegment({ type: "qri", value: "כָּל־הָאָֽרֶץ׃ ׀", niqqud: "@Aׇּ" }),
	).toBe("כׇּל־הָאָֽרֶץ׃ ׀");
});

it("uses the same corrected Behar reading in the pasuk API and the reader", () => {
	const { pesukim } = getPerekByPerekId(115);
	expect(pesukim[1].segments[4]).toMatchObject({
		type: "qri",
		value: "וְאָמַרְתָּ֣",
		niqqud: "1@Bָֽ",
	});
	expect(pasukPlainText(pesukim[1])).toContain("וְאָֽמַרְתָּ֣");
	expect(pasukPlainText(pesukim[1])).toContain("וְשָֽׁבְתָ֣ה");
	expect(pasukPlainText(pesukim[2])).toContain("וְאָֽסַפְתָּ֖");
	for (const verse of [4, 20])
		expect(pasukPlainText(pesukim[verse - 1])).toContain("הַשְּׁבִיעִ");
	for (const verse of [10, 11])
		expect(pasukPlainText(pesukim[verse - 1])).toContain("הַֽחֲמִשִּׁ");
});
