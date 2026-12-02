import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { it } from "node:test";

it("initializes the bulletin worker on production boot without an HTTP request", {
	timeout: 10_000,
}, async (test) => {
	const server = spawn(process.execPath, [".output/server/index.mjs"], {
		env: {
			NODE_ENV: "production",
			NITRO_HOST: "127.0.0.1",
			NITRO_PORT: "0",
			COGNITO_USER_POOL_ID: "il-central-1_Fixture",
			COGNITO_CLIENT_ID: "fixture",
			COGNITO_CLIENT_SECRET: "fixture",
			COGNITO_DOMAIN: "example.invalid",
			BULLETIN_EMAIL_WORKER_ENABLED: "true",
			BULLETIN_SES_FROM: "bulletin@example.invalid",
			BULLETIN_SES_CONTACT_LIST: "fixture",
			BULLETIN_SES_CONFIGURATION_SET: "fixture",
			BULLETIN_SES_ACCOUNT_ID: "123456789012",
			// Invalid by design so initialization stops before contacting AWS or MySQL.
			BULLETIN_EMAIL_QUEUE_URL: "https://example.invalid/fixture",
		},
		stdio: ["ignore", "ignore", "pipe"],
		windowsHide: true,
	});
	test.after(async () => {
		if (!server.pid || server.exitCode !== null || server.signalCode !== null)
			return;
		const exited = once(server, "exit");
		server.kill();
		await exited;
	});

	const output = createInterface({ input: server.stderr });
	try {
		for await (const line of output) {
			if (line === "Daily bulletin email worker stopped unexpectedly") return;
		}
		assert.fail("Built admin exited without initializing the bulletin worker");
	} finally {
		output.close();
	}
});
