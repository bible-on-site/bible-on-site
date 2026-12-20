import { createHash, randomUUID } from "node:crypto";
import {
	lstat,
	mkdir,
	open,
	readFile,
	realpath,
	rename,
	unlink,
	writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { imageMatchesReadingTarget } from "./reading-units.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const failure = (status, message) =>
	Object.assign(new Error(message), { status });
const absent = (error) => error.code === "ENOENT";

export function createPrimaryStore({ root, units, image }) {
	const file = join(root, "primary-image-selections.json");
	const lockFile = join(root, ".primary-image-selections.lock");
	const targets = new Map(
		units.map((unit) => [`${unit.division}:${unit.unitId}`, unit]),
	);
	let pending = Promise.resolve();
	async function withLibraryLock(action) {
		const lock = await open(lockFile, "wx").catch((error) => {
			if (error.code === "EEXIST")
				throw failure(409, "עורך אחר שומר בחירות בספרייה. יש לנסות שוב");
			throw error;
		});
		try {
			await lock.writeFile(JSON.stringify({ pid: process.pid }));
			return await action();
		} finally {
			await lock.close();
			await unlink(lockFile);
		}
	}
	async function raw() {
		try {
			if (!(await lstat(file)).isFile())
				throw failure(422, "קובץ הבחירות אינו קובץ רגיל");
			return await readFile(file, "utf8");
		} catch (error) {
			if (absent(error)) return null;
			throw error;
		}
	}
	function parse(text) {
		let data;
		try {
			data =
				text === null
					? { schema_version: 1, selections: [] }
					: JSON.parse(text.replace(/^\uFEFF/u, ""));
		} catch {
			throw failure(422, "קובץ בחירת התמונות הראשיות אינו JSON תקין");
		}
		if (data?.schema_version !== 1 || !Array.isArray(data.selections))
			throw failure(422, "מבנה קובץ הבחירות אינו תקין");
		const scopes = new Set();
		for (const choice of data.selections) {
			if (
				!["perek", "parasha", "masora"].includes(choice?.division) ||
				!Number.isInteger(choice.unit_id) ||
				choice.unit_id < 1 ||
				(choice.division === "perek" && choice.unit_id > 929) ||
				(choice.division === "parasha" && choice.unit_id > 54) ||
				(choice.image_id !== null &&
					(typeof choice.image_id !== "string" ||
						!/^\d+\/[^/\\:]+$/u.test(choice.image_id)))
			)
				throw failure(422, "בחירת תמונה ראשית אינה תקינה");
			const key = `${choice.division}:${choice.unit_id}`;
			if (scopes.has(key))
				throw failure(422, "יותר מתמונה ראשית אחת לאותה יחידת קריאה");
			scopes.add(key);
		}
		return data;
	}
	async function state() {
		const text = await raw();
		return { revision: hash(text ?? ""), selections: parse(text).selections };
	}
	async function save({ division, unit_id, image_id, revision }) {
		const operation = pending
			.catch(() => {})
			.then(() =>
				withLibraryLock(async () => {
					const text = await raw(),
						data = parse(text);
					if (typeof revision !== "string" || revision !== hash(text ?? ""))
						throw failure(
							409,
							"בחירת התמונות השתנתה. יש לרענן את הבחירות ולנסות שוב",
						);
					if (!Number.isInteger(unit_id))
						throw failure(422, "מזהה יחידת הקריאה אינו תקין");
					const target = targets.get(`${division}:${unit_id}`);
					if (!target) throw failure(422, "יחידת הקריאה אינה זמינה בעורך זה");
					if (image_id !== null) {
						if (typeof image_id !== "string")
							throw failure(422, "מזהה התמונה אינו תקין");
						const candidate = await image(image_id);
						if (
							!candidate.preview ||
							!imageMatchesReadingTarget(candidate, target)
						)
							throw failure(
								422,
								"פסוקי התמונה אינם שייכים ליחידת הקריאה שנבחרה",
							);
					}
					const same = (choice) =>
						choice.division === division && choice.unit_id === unit_id;
					const choices = data.selections.filter((choice) => !same(choice));
					// Retain explicit resets so publication can remove a previous DB choice.
					choices.push({
						...data.selections.find(same),
						division,
						unit_id,
						image_id,
					});
					choices.sort(
						(a, b) =>
							a.division.localeCompare(b.division) || a.unit_id - b.unit_id,
					);
					const backups = join(root, ".metadata-editor-backups");
					await mkdir(backups, { recursive: true });
					const backupRelative = relative(root, await realpath(backups));
					if (
						isAbsolute(backupRelative) ||
						backupRelative === ".." ||
						backupRelative.startsWith(`..${sep}`)
					)
						throw failure(422, "תיקיית הגיבוי נמצאת מחוץ לספרייה");
					if (text !== null)
						await writeFile(join(backups, `primary-${hash(text)}.json`), text, {
							flag: "wx",
						}).catch((error) => {
							if (error.code !== "EEXIST") throw error;
						});
					const temp = join(root, `.primary-${randomUUID()}.tmp`);
					try {
						await writeFile(
							temp,
							`${JSON.stringify({ ...data, selections: choices }, null, 2)}\n`,
							{ flag: "wx" },
						);
						if (hash((await raw()) ?? "") !== revision)
							throw failure(409, "בחירת התמונות השתנתה בזמן השמירה");
						await rename(temp, file);
					} finally {
						await unlink(temp).catch((error) => {
							if (!absent(error)) throw error;
						});
					}
					return state();
				}),
			);
		pending = operation;
		return operation;
	}
	return { state, save };
}
