import { createRemoteJWKSet, jwtVerify } from "jose";
import { after } from "next/server";
import { acknowledgeRevalidationThrough } from "@/lib/revalidate/queue";
import { collectSubmissionPaths, submitIndexNow } from "@/lib/seo/indexnow";
import packageJson from "../../../../../package.json";

const issuer = "https://token.actions.githubusercontent.com";
const githubKeys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks`));
const releaseRef = "refs/heads/master";
const repository = "bible-on-site/bible-on-site";

async function isWebsiteDeployment(request: Request): Promise<boolean> {
	const token = request.headers
		.get("authorization")
		?.match(/^Bearer (\S+)$/i)?.[1];
	if (!token) return false;
	try {
		const { payload } = await jwtVerify(token, githubKeys, {
			algorithms: ["RS256"],
			audience: "bible-on-site-website-isr-deployment",
			issuer,
			requiredClaims: ["exp"],
			subject: `repo:${repository}:ref:${releaseRef}`,
		});
		return (
			payload.repository_id === "810119373" &&
			payload.ref === releaseRef &&
			payload.workflow_ref ===
				`${repository}/.github/workflows/cd-aws.yml@${releaseRef}` &&
			payload.event_name === "repository_dispatch"
		);
	} catch {
		return false;
	}
}

export async function POST(request: Request) {
	if (!(await isWebsiteDeployment(request))) {
		return new Response(null, { status: 401 });
	}
	if (
		new URL(request.url).searchParams.get("version") !== packageJson.version
	) {
		return new Response(null, { status: 409 });
	}

	// Use the checkpoint in the serving image even when restarting or
	// recovering an older release. A caller cannot choose what to remove.
	const checkpoint = process.env.WEBSITE_ISR_CHECKPOINT;
	if (
		!checkpoint ||
		!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(checkpoint)
	) {
		console.error("The deployed website has no valid ISR snapshot boundary");
		return new Response(null, { status: 503 });
	}

	const urls = await acknowledgeRevalidationThrough(
		checkpoint.replace("T", " ").slice(0, -1),
	);
	if (urls.length > 0)
		after(() => submitIndexNow(collectSubmissionPaths(urls)));
	return new Response(null, { status: 204 });
}
