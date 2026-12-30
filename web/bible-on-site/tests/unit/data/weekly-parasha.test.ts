import { readFileSync } from "node:fs";
import path from "node:path";
import { getWeeklyParasha } from "@/data/parasha/weekly-parasha";
import { HebrewDate } from "@/util/hebdates-util";

/** The published schedule the app's SedraSchedule is pinned to. */
const published: Record<string, string> = JSON.parse(
	readFileSync(
		path.join(
			__dirname,
			"../../../../../app/BibleOnSite.Tests/Fixtures/sedra-schedule.json",
		),
		"utf8",
	),
).il;

const on = (iso: string) =>
	getWeeklyParasha(HebrewDate.fromGregorian(new Date(`${iso}T12:00:00`)));

const headings = (iso: string) => on(iso).units.map(({ heading }) => heading);

it("follows the published schedule on every Shabbat of 2020-2060", () => {
	// One published name stands for one place in the cycle, whatever the year.
	const orderByName = new Map<string, string>();
	const conflicts: string[] = [];
	for (const [iso, name] of Object.entries(published)) {
		const { shabbat, units } = on(iso);
		const order = units.map(({ unitId }) => unitId).join("+");
		const known = orderByName.get(name) ?? order;
		orderByName.set(name, known);
		const isSameDay =
			shabbat.deltaDays(
				HebrewDate.fromGregorian(new Date(`${iso}T12:00:00`)),
			) === 0;
		if (known !== order || !isSameDay) conflicts.push(`${iso} ${name}`);
	}
	expect(conflicts).toEqual([]);
	// 53 weekly parashot and the seven pairs; Israel never joins חקת-בלק.
	expect(new Set(orderByName.values()).size).toBe(orderByName.size);
	expect(orderByName.get("Bereshit")).toBe("1");
	expect(orderByName.get("Ha\u2019azinu")).toBe("53");
});

it.each([
	["a weekday", "2026-12-30", ["שמות"]],
	["a joined pair", "2020-03-18", ["ויקהל", "פקודי"]],
	["a festival week, for the parasha after it", "2020-04-09", ["שמיני"]],
	["the days of Sukkot", "2020-10-05", ["בראשית"]],
])("resolves %s", (_, iso, expected) => {
	expect(headings(iso)).toEqual(expected);
});
