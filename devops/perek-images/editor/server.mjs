import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createStore, EditorError, readBible, hebrewNumber } from "./model.mjs";
import { deriveReadingImageUnits } from "./reading-units.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const types = {
	".html": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".avif": "image/avif",
};

export async function startEditor({
	root,
	from = 51,
	to = 70,
	port = 3151,
	bibleData,
	parashaData,
	chapters,
	readingUnits,
}) {
	if (
		!Number.isInteger(from) ||
		!Number.isInteger(to) ||
		from < 1 ||
		to > 929 ||
		from > to
	)
		throw new Error("Invalid chapter range");
	if (!chapters) {
		const bibleFile =
			bibleData ??
			resolve(
				here,
				"../../../web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json",
			);
		const books = JSON.parse(await readFile(bibleFile, "utf8"));
		const weekly = JSON.parse(
			await readFile(
				parashaData ??
					resolve(
						here,
						"../../../web/bible-on-site/src/data/parasha/parasha-division.json",
					),
				"utf8",
			),
		);
		chapters = await readBible(bibleFile, books);
		readingUnits = deriveReadingImageUnits(books, weekly, hebrewNumber);
	}
	const store = await createStore({ root, from, to, chapters, readingUnits });
	const server = createServer(async (request, response) => {
		response.setHeader("X-Content-Type-Options", "nosniff");
		response.setHeader("Cache-Control", "no-store");
		response.setHeader(
			"Content-Security-Policy",
			"default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
		);
		response.setHeader("Referrer-Policy", "no-referrer");
		const json = (status, body) => {
			response.writeHead(status, {
				"Content-Type": "application/json; charset=utf-8",
			});
			response.end(JSON.stringify(body));
		};
		try {
			const address = server.address();
			const hosts = [`127.0.0.1:${address.port}`, `localhost:${address.port}`];
			if (
				!hosts.includes(request.headers.host) ||
				(request.headers.origin &&
					!hosts.some((host) => request.headers.origin === `http://${host}`))
			)
				throw new EditorError(403, "הגישה לעורך מותרת רק מהמחשב המקומי");
			const url = new URL(request.url, "http://127.0.0.1");
			if (request.method === "GET" && url.pathname === "/api/catalog")
				return json(200, await store.catalog());
			if (
				request.method === "GET" &&
				/^\/api\/chapters\/\d+$/u.test(url.pathname)
			) {
				const chapter = chapters.get(Number(url.pathname.split("/").at(-1)));
				if (!chapter) throw new EditorError(404, "הפרק לא נמצא");
				return json(200, chapter);
			}
			if (
				request.method === "PUT" &&
				["/api/image", "/api/primary"].includes(url.pathname)
			) {
				if (
					request.headers["x-image-editor"] !== "1" ||
					!request.headers["content-type"]?.startsWith("application/json")
				)
					throw new EditorError(403, "בקשת השמירה אינה תקינה");
				let body = "";
				request.setEncoding("utf8");
				for await (const chunk of request) {
					body += chunk;
					if (Buffer.byteLength(body) > 131072)
						throw new EditorError(413, "בקשת השמירה גדולה מדי");
				}
				let data;
				try {
					data = JSON.parse(body);
				} catch {
					throw new EditorError(400, "נתוני השמירה אינם תקינים");
				}
				if (!data || typeof data !== "object" || Array.isArray(data))
					throw new EditorError(400, "נתוני השמירה אינם תקינים");
				if (url.pathname === "/api/primary")
					return json(200, await store.savePrimary(data));
				if (typeof data.id !== "string")
					throw new EditorError(400, "מזהה התמונה חסר");
				return json(
					200,
					await store.save(data.id, data.editorial, data.revision),
				);
			}
			if (request.method === "GET" && url.pathname.startsWith("/media/")) {
				const parts = url.pathname.slice(7).split("/").map(decodeURIComponent);
				if (parts.length !== 3) throw new EditorError(404, "הקובץ לא נמצא");
				const file = await store.media(`${parts[0]}/${parts[1]}`, parts[2]);
				const bytes = await readFile(file);
				response.writeHead(200, {
					"Content-Type": types[extname(file).toLowerCase()],
				});
				return response.end(bytes);
			}
			const assets = {
				"/": "index.html",
				"/app.js": "app.js",
				"/state.js": "state.js",
				"/primary.js": "primary.js",
				"/style.css": "style.css",
			};
			if (request.method === "GET" && Object.hasOwn(assets, url.pathname)) {
				const file = resolve(here, "public", assets[url.pathname]);
				const bytes = await readFile(file);
				response.writeHead(200, { "Content-Type": types[extname(file)] });
				return response.end(bytes);
			}
			throw new EditorError(404, "העמוד לא נמצא");
		} catch (error) {
			json(error.status ?? (error.code === "ENOENT" ? 404 : 500), {
				error: error.status
					? error.message
					: "לא ניתן להשלים את הפעולה. יש לבדוק שהקבצים זמינים ולנסות שוב",
			});
		}
	});
	await new Promise((done, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", done);
	});
	return server;
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	try {
		const options = {};
		const flags = {
			"--root": "root",
			"--from": "from",
			"--to": "to",
			"--port": "port",
			"--bible-data": "bibleData",
			"--parasha-data": "parashaData",
		};
		for (let index = 2; index < process.argv.length; index += 2) {
			const key = flags[process.argv[index]];
			if (!key || !process.argv[index + 1])
				throw new Error(
					"Usage: node server.mjs --root <perakim folder> [--from 51 --to 70 --port 3151 --bible-data <canonical JSON>]",
				);
			options[key] = ["from", "to", "port"].includes(key)
				? Number(process.argv[index + 1])
				: process.argv[index + 1];
		}
		if (!options.root)
			throw new Error(
				"--root is required; use the local tanah-s3/perakim folder",
			);
		const server = await startEditor(options);
		console.log(
			`Perek metadata editor: http://127.0.0.1:${server.address().port}`,
		);
		console.log(
			"Saves local manifests with backups. No S3 or database writes.",
		);
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
