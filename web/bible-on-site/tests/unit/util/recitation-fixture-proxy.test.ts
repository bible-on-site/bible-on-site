import {
	createServer,
	get as httpGet,
	type IncomingHttpHeaders,
	type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import {
	findPerekInSefer,
	type SpokenCanonicalWord,
} from "../../util/playwright/recitation-fixture";
import { startRecitationFixtureProxy } from "../../util/playwright/recitation-fixture-proxy";

async function closeServer(server: Server) {
	server.closeAllConnections();
	await new Promise<void>((resolve, reject) => {
		server.close((error) => (error ? reject(error) : resolve()));
	});
}

function get(url: string): Promise<{
	status: number;
	headers: IncomingHttpHeaders;
	body: Buffer;
}> {
	return new Promise((resolve, reject) => {
		const request = httpGet(url, (response) => {
			const chunks: Buffer[] = [];
			response.on("data", (chunk: Buffer) => chunks.push(chunk));
			response.on("end", () =>
				resolve({
					status: response.statusCode ?? 0,
					headers: response.headers,
					body: Buffer.concat(chunks),
				}),
			);
		});
		request.on("error", reject);
	});
}

describe("recitation fixture proxy", () => {
	it("serves the seeded manifest, availability payload and audio while forwarding other requests", async () => {
		const target = createServer((request, response) => {
			response.writeHead(418, { "content-type": "text/plain" });
			response.end(`forwarded ${request.url} host ${request.headers.host}`);
		});
		target.listen(0, "127.0.0.1");
		await new Promise<void>((resolve) => target.once("listening", resolve));
		const targetPort = (target.address() as AddressInfo).port;
		const proxy = await startRecitationFixtureProxy({
			targetOrigin: `http://127.0.0.1:${targetPort}`,
			perekId: 829,
		});
		try {
			const manifestResponse = await get(`${proxy.origin}/api/recitation/829`);
			expect(manifestResponse.status).toBe(200);
			const manifest = JSON.parse(manifestResponse.body.toString("utf8"));
			expect(manifest.audioUrl).toBe(
				`${proxy.origin}/recordings/829_record.mp3`,
			);
			expect(
				manifest.words.every(
					(word: SpokenCanonicalWord & { startMs: number }) =>
						typeof word.startMs === "number",
				),
			).toBe(true);

			const audioResponse = await get(
				`${proxy.origin}/recordings/829_record.mp3`,
			);
			expect(audioResponse.status).toBe(200);
			expect(audioResponse.headers["content-type"]).toBe("audio/mpeg");
			expect(Number(audioResponse.headers["content-length"])).toBe(
				proxy.fixture.audio.bytes.length,
			);
			expect(audioResponse.body.length).toBe(proxy.fixture.audio.bytes.length);

			const seferResponse = await get(
				`${proxy.origin}/generated/sefarim/${proxy.fixture.filename}`,
			);
			expect(seferResponse.status).toBe(200);
			const sefer = JSON.parse(seferResponse.body.toString("utf8"));
			expect(findPerekInSefer(sefer, 829)?.perek.recitation).toMatchObject({
				audioUrl: `${proxy.origin}/recordings/829_record.mp3`,
				alignmentStatus: "ready",
			});

			const forwarded = await get(`${proxy.origin}/search?type=perek`);
			expect(forwarded.status).toBe(418);
			expect(forwarded.body.toString("utf8")).toBe(
				`forwarded /search?type=perek host 127.0.0.1:${proxy.port}`,
			);
		} finally {
			await proxy.close();
			await closeServer(target);
		}
	});
});
