const fixturePortraitKey = "authors/high-res/1.jpg";

function requiredEnv(env, name) {
	const value = env[name];
	if (!value) {
		throw new Error(`Performance fixture verification requires ${name}`);
	}
	return value;
}

export function imageFixtureVerificationRequired(env = process.env) {
	return env.PERF_REQUIRE_IMAGE_FIXTURE === "1";
}

export function fixtureImageOptimizerUrl(baseURL, env = process.env) {
	if (!baseURL) {
		throw new Error("Performance fixture verification requires a baseURL");
	}
	const endpoint = requiredEnv(env, "S3_ENDPOINT").replace(/\/+$/, "");
	const bucket = requiredEnv(env, "S3_BUCKET");
	const sourceUrl = `${endpoint}/${bucket}/${fixturePortraitKey}`;
	return `${baseURL.replace(/\/+$/, "")}/_next/image?url=${encodeURIComponent(sourceUrl)}&w=128&q=75`;
}

export async function verifyOptimizedFixtureImage(
	baseURL,
	env = process.env,
	fetcher = fetch,
) {
	const url = fixtureImageOptimizerUrl(baseURL, env);
	const response = await fetcher(url, { cache: "no-store" });
	const body = await response.arrayBuffer();
	if (!response.ok) {
		throw new Error(
			`Optimized fixture image returned HTTP ${response.status}: ${url}`,
		);
	}
	const contentType = response.headers.get("content-type") ?? "";
	if (!contentType.startsWith("image/")) {
		throw new Error(
			`Optimized fixture image returned ${contentType || "no content type"}: ${url}`,
		);
	}
	if (body.byteLength === 0) {
		throw new Error(`Optimized fixture image returned an empty body: ${url}`);
	}
	return { url, contentType, byteLength: body.byteLength };
}
