import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { checkDeployment, newerVersion } from "./check-deployment.mjs";
import { apiToken } from "./testflight-build.mjs";

const sha = "a".repeat(40);
const source = {
	id: 10,
	name: "Continuous Integration",
	event: "push",
	head_branch: "master",
	head_sha: sha,
	workflow_id: 5,
	run_attempt: 1,
};
const input = {
	repo: "test/repo",
	runId: "10",
	ref: sha,
	moduleName: "website",
	moduleDirectory: "web/bible-on-site",
	version: "1.0.10",
};
const published = {
	tag_name: "website-v1.0.10",
	draft: false,
	prerelease: false,
};
function request(overrides = {}) {
	return (endpoint) => {
		if (endpoint.endsWith("/actions/runs/10"))
			return overrides.source ?? source;
		if (endpoint.includes("/runs/10/jobs?"))
			return { jobs: [{ name: "Cross Module CI", conclusion: "success" }] };
		if (endpoint.includes("/compare/"))
			return { status: overrides.status ?? "identical" };
		if (endpoint.includes("/deployments?")) return [];
		if (endpoint.includes("/runs/10/artifacts?"))
			return {
				artifacts: [
					{
						id: 90,
						name: "perushim-data-sql",
						expired: false,
						digest: `sha256:${"a".repeat(64)}`,
						workflow_run: { id: 10, head_sha: sha },
					},
				],
			};
		if (endpoint.includes("/releases?"))
			return overrides.releases ?? [published];
		throw new Error(`Unexpected API call: ${endpoint}`);
	};
}

test("version ordering is numeric", () => {
	assert.equal(newerVersion("1.0.10", "1.0.9"), true);
	assert.equal(newerVersion("1.0.9", "1.0.10"), false);
	assert.equal(newerVersion("1.0.10", "1.0.10"), false);
});
test("latest release deploys from the artifact's exact commit", () => {
	assert.deepEqual(checkDeployment(input, request()), {
		deploy: true,
		ref: sha,
		version: "1.0.10",
		runAttempt: 1,
		// A legacy release without native provenance keeps the amd64 path.
		nativeAmd64: true,
	});
});
test("a late older dispatch cannot replace a newer release", () => {
	const result = checkDeployment(
		input,
		request({ releases: [published, { tag_name: "website-v1.0.11" }] }),
	);
	assert.equal(result.deploy, false);
});
test("drafts and other modules do not supersede a deployment", () => {
	assert.equal(
		checkDeployment(
			input,
			request({
				releases: [
					published,
					{ tag_name: "website-v2.0.0", draft: true },
					{ tag_name: "app-v9.0.0" },
				],
			}),
		).deploy,
		true,
	);
});
test("mismatched artifacts, unreleased tags and PR sources fail visibly", () => {
	assert.throws(
		() => checkDeployment({ ...input, ref: "master" }, request()),
		/does not match/,
	);
	assert.throws(
		() => checkDeployment(input, request({ status: "ahead" })),
		/commit differ/,
	);
	assert.throws(
		() => checkDeployment(input, request({ releases: [] })),
		/No published release/,
	);
	assert.throws(
		() =>
			checkDeployment(
				input,
				request({ source: { ...source, event: "pull_request" } }),
			),
		/master push CI/,
	);
});
test("manual iOS upload resolves its version and SHA from its source run", () => {
	const result = checkDeployment(
		{
			...input,
			ref: undefined,
			moduleName: "app",
			moduleDirectory: "app",
			version: undefined,
			artifactName: "app-ios-v5.0.118",
		},
		request({ releases: [{ tag_name: "app-v5.0.118" }] }),
	);
	assert.deepEqual(result, {
		deploy: true,
		ref: sha,
		version: "5.0.118",
		runAttempt: 1,
	});
});
test("release pagination finds a superseding release on later pages", () => {
	const mock = request();
	const result = checkDeployment(input, (endpoint) => {
		if (endpoint.includes("/releases?"))
			return endpoint.endsWith("page=1")
				? Array(100).fill(published)
				: [{ tag_name: "website-v2.0.0" }];
		return mock(endpoint);
	});
	assert.equal(result.deploy, false);
});
test("newer data dispatches supersede old SQL only after Release Data succeeds", () => {
	for (const conclusion of ["success", "failure", "skipped", null]) {
		const mock = request();
		const result = checkDeployment(
			{ ...input, moduleName: "data" },
			(endpoint) => {
				if (endpoint.includes("/actions/runs?"))
					return {
						workflow_runs: [
							{ ...source, id: 11, head_sha: "b".repeat(40) },
							source,
						],
					};
				if (endpoint.includes("/runs/11/jobs?"))
					return { jobs: [{ name: "Release Data", conclusion }] };
				if (endpoint.includes("/compare/")) return { status: "ahead" };
				return mock(endpoint);
			},
		);
		assert.equal(result.deploy, conclusion !== "success");
	}
});
test("API failures are never interpreted as permission to deploy", () => {
	assert.throws(
		() =>
			checkDeployment(input, () => {
				throw new Error("API unavailable");
			}),
		/API unavailable/,
	);
});

test("app deployment grants reusable workflows their declared permissions", () => {
	const readWorkflow = (file) =>
		parse(
			readFileSync(
				new URL(`../../../.github/workflows/${file}`, import.meta.url),
				"utf8",
			),
		);
	const workflow = readWorkflow("cd-app.yml");
	for (const [name, job] of Object.entries(workflow.jobs)) {
		const localWorkflow = job.uses?.match(/^\.\/\.github\/workflows\/(.+)$/);
		if (!localWorkflow) continue;
		const called = readWorkflow(localWorkflow[1]);
		assert.deepEqual(
			job.permissions ?? workflow.permissions,
			called.permissions,
			`${name} must allow the called workflow without granting extra permissions`,
		);
	}
});

for (const file of ["cd-app.yml", "testflight-distribution.yml"]) {
	test(`${file} exposes newly installed Fastlane in the current and next step`, {
		skip: process.platform === "win32",
	}, (t) => {
		const workflow = parse(readFileSync(new URL(`../../../.github/workflows/${file}`, import.meta.url), "utf8"));
		const install = Object.values(workflow.jobs).flatMap(job => job.steps ?? []).find(step => step.name === "Install Fastlane");
		assert.ok(install?.run);
		const directory = mkdtempSync(join(tmpdir(), "fastlane bootstrap "));
		t.after(() => rmSync(directory, { recursive: true, force: true }));
		const githubPath = join(directory, "github-path");
		const argumentsFile = join(directory, "gem-arguments");
		const fastlane = "#!/bin/sh\nprintf 'controlled-fastlane %s\\n' \"$1\"\n";
		const gem = `#!/bin/sh
printf '%s\\n' "$@" > "$INSTALL_ARGUMENTS"
if [ "$GEM_RESULT" != 0 ]; then exit "$GEM_RESULT"; fi
if [ "$GEM_OMIT_BIN" = 1 ]; then exit 0; fi
while [ "$#" -gt 0 ]; do
  if [ "$1" = --bindir ]; then shift; destination="$1"; fi
  shift
done
/bin/mkdir -p "$destination"
printf '%s' "$FASTLANE_FIXTURE" > "$destination/fastlane"
/bin/chmod +x "$destination/fastlane"
`;
		writeFileSync(join(directory, "gem"), gem);
		chmodSync(join(directory, "gem"), 0o755);
		const env = { ...process.env, PATH: directory, RUNNER_TEMP: directory, GITHUB_PATH: githubPath,
			INSTALL_ARGUMENTS: argumentsFile, FASTLANE_FIXTURE: fastlane, GEM_RESULT: "0", GEM_OMIT_BIN: "0" };
		const run = (overrides = {}) => spawnSync("/bin/bash", ["-e", "-c", install.run], { env: { ...env, ...overrides }, encoding: "utf8" });
		const installed = run();
		assert.equal(installed.status, 0, installed.stderr);
		assert.match(installed.stdout, /controlled-fastlane --version/);
		const bin = join(directory, "fastlane-bin");
		assert.equal(readFileSync(githubPath, "utf8"), `${bin}\n`);
		const argumentsList = readFileSync(argumentsFile, "utf8").trim().split("\n");
		assert.ok(argumentsList.includes("--user-install"));
		assert.equal(argumentsList[argumentsList.indexOf("--bindir") + 1], bin);
		const next = spawnSync("/bin/bash", ["-e", "-c", "fastlane --version"], { env: { ...env, PATH: `${bin}:${directory}` }, encoding: "utf8" });
		assert.equal(next.status, 0, next.stderr);
		assert.match(next.stdout, /controlled-fastlane --version/);

		writeFileSync(join(directory, "fastlane"), fastlane);
		chmodSync(join(directory, "fastlane"), 0o755);
		writeFileSync(githubPath, "");
		rmSync(argumentsFile);
		assert.equal(run({ GEM_RESULT: "23" }).status, 0, "a preinstalled tool must not invoke gem");
		assert.equal(existsSync(argumentsFile), false);
		assert.equal(readFileSync(githubPath, "utf8"), "");
		rmSync(join(directory, "fastlane"));
		rmSync(bin, { recursive: true });
		assert.equal(run({ GEM_RESULT: "23" }).status, 23, "installation errors must fail the step");
		assert.equal(readFileSync(githubPath, "utf8"), "");
		assert.equal(run({ GEM_OMIT_BIN: "1" }).status, 127, "a successful install without an executable must fail immediately");
	});
}

for (const file of [
	"cd-aws.yml",
	"cd-app.yml",
	"cd-bulletin.yml",
	"cd-data.yml",
	"testflight-distribution.yml",
]) {
	test(`${file} queues dispatches and gates every production step`, () => {
		const workflow = readFileSync(
			new URL(`../../../.github/workflows/${file}`, import.meta.url),
			"utf8",
		).replace(/\r/g, "");
		assert.match(workflow, /cancel-in-progress: false\n {2}queue: max/);
		for (const block of workflow.split("      - name: ").slice(1)) {
			const name = block.split("\n")[0];
			if (
				[
					"Checkout deployment automation",
					"Setup Node",
					"Check deployment source and freshness",
					"Record deployment result",
					"Record distribution result",
					// #2972: publish_app_store_notes is a separate metadata
					// phase, not binary delivery — it is needs-gated on the
					// deploy job instead of the deployment guard so reruns
					// can retry notes after the binary is already delivered.
					// #3679: its notes-only dispatch resolves the release
					// identity itself because the skipped deploy job has no
					// outputs — the step writes only GITHUB_ENV/GITHUB_OUTPUT.
					"Resolve the recovered release identity",
					"Preserve notes publication automation",
					"Checkout the released source",
					"Setup App Store Connect API Key",
					"Publish Hebrew What's New on the editable version record",
					// Credential cleanup is not a production write.
					"Cleanup",
				].includes(name)
			)
				continue;
			assert.match(block, /if:.*steps.guard.outputs.deploy == 'true'/, name);
		}
	});
}

test("cd-app.yml keeps Hebrew notes publication on Linux and every Apple-native phase on macOS", () => {
	const workflow = parse(
		readFileSync(
			new URL("../../../.github/workflows/cd-app.yml", import.meta.url),
			"utf8",
		),
	);
	const notes = workflow.jobs.publish_app_store_notes;
	assert.ok(notes, "publish_app_store_notes must exist");
	// #3679: hosted macOS capacity repeatedly cancelled the notes job before
	// its first step. Everything it runs — checkout, a POSIX credential
	// file, the Node publisher and a gh release attach — is Linux work, so
	// the job must never again request a macos-* runner.
	assert.match(notes["runs-on"], /^ubuntu/);
	assert.doesNotMatch(notes["runs-on"], /macos|windows/i);
	assert.equal(notes.needs, "deploy_app_store");
	assert.equal(
		notes.permissions?.deployments,
		undefined,
		"the notes phase must not move deployment records",
	);
	for (const step of notes.steps) {
		assert.equal(
			step.shell,
			undefined,
			`${step.name}: the Linux pool keeps the default bash shell`,
		);
		if (step.run)
			assert.doesNotMatch(
				step.run,
				/xcode-select|xcodebuild|xcrun|altool|\bfastlane\b|\bpilot\b|sudo\b/i,
				step.name,
			);
	}
	assert.equal(
		workflow.jobs.deploy_app_store["runs-on"],
		"macos-15",
		"the binary phase keeps Xcode tooling on macOS",
	);
});

test("cd-app.yml notes-only recovery skips binary phases and binds the exact released version", () => {
	const workflow = parse(
		readFileSync(
			new URL("../../../.github/workflows/cd-app.yml", import.meta.url),
			"utf8",
		),
	);
	const input = workflow.on.workflow_dispatch.inputs.app_store_notes_only;
	assert.equal(input.type, "boolean");
	assert.equal(input.required, false);
	assert.equal(input.default, false);
	const deploy = workflow.jobs.deploy_app_store;
	assert.match(
		deploy.if,
		/!inputs\.app_store_notes_only/,
		"a notes-only recovery must skip the binary phase outright",
	);
	const notes = workflow.jobs.publish_app_store_notes;
	assert.match(notes.if, /needs\.deploy_app_store\.result == 'success'/);
	assert.match(
		notes.if,
		/inputs\.app_store_notes_only == true && needs\.deploy_app_store\.result == 'skipped'/,
		"the notes job runs when the input skipped its dependency",
	);
	assert.match(
		notes.if,
		/ios_artifact_name/,
		"notes-only recovery still requires the exact artifact name",
	);
	const resolve = notes.steps.find(
		(step) => step.id === "notes_identity",
	);
	assert.ok(resolve, "a step must resolve the release without deploy outputs");
	assert.match(resolve.if, /inputs\.app_store_notes_only/);
	assert.match(resolve.run, /app-ios-v/);
	assert.match(resolve.run, /exit 1/, "a non-release artifact name must fail");
	const checkout = notes.steps.find(
		(step) =>
			step.uses?.startsWith("actions/checkout") &&
			step.with?.ref?.includes("ARTIFACT_REF"),
	);
	assert.match(
		checkout.with.ref,
		/env\.ARTIFACT_REF \|\| steps\.notes_identity\.outputs\.ref/,
		"the released source stays bound to exact provenance",
	);
});

test("the notes-only identity step resolves only an exact release artifact name", { skip: process.platform === "win32" }, (t) => {
	const workflow = parse(
		readFileSync(
			new URL("../../../.github/workflows/cd-app.yml", import.meta.url),
			"utf8",
		),
	);
	const resolve = workflow.jobs.publish_app_store_notes.steps.find(
		(step) => step.id === "notes_identity",
	);
	assert.ok(resolve?.run);
	const directory = mkdtempSync(join(tmpdir(), "notes-identity-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const run = (artifact) => {
		const githubEnv = join(directory, "github-env");
		const githubOutput = join(directory, "github-output");
		const result = spawnSync("/bin/bash", ["-e", "-c", resolve.run], {
			env: {
				PATH: process.env.PATH,
				IOS_ARTIFACT: artifact,
				GITHUB_ENV: githubEnv,
				GITHUB_OUTPUT: githubOutput,
			},
			encoding: "utf8",
		});
		return {
			result,
			env: existsSync(githubEnv) ? readFileSync(githubEnv, "utf8") : "",
			output: existsSync(githubOutput)
				? readFileSync(githubOutput, "utf8")
				: "",
		};
	};
	for (const artifact of ["app-ios-v5.1.33", "app-ios-v0.0.1"]) {
		const version = artifact.slice("app-ios-v".length);
		const { result, env, output } = run(artifact);
		assert.equal(result.status, 0, `${artifact}: ${result.stderr}`);
		assert.equal(env, `MODULE_VERSION=${version}\n`);
		assert.equal(output, `ref=app-v${version}\n`);
		rmSync(join(directory, "github-env"));
		rmSync(join(directory, "github-output"));
	}
	for (const artifact of [
		"",
		"app-ios-v5.1.33-beta",
		"app-android-v5.1.33",
		"5.1.33",
		"app-ios-v5.1",
		"app-ios-v5.1.33;rm -rf /",
	]) {
		const { result, env, output } = run(artifact);
		assert.notEqual(result.status, 0, artifact || "(empty)");
		assert.match(result.stdout, /app-ios-vX\.Y\.Z/);
		assert.equal(env, "", artifact);
		assert.equal(output, "", artifact);
	}
});

test("the notes job's App Store Connect key step produces credentials the publisher can sign with on the Linux shell", { skip: process.platform === "win32" }, (t) => {
	const workflow = parse(
		readFileSync(
			new URL("../../../.github/workflows/cd-app.yml", import.meta.url),
			"utf8",
		),
	);
	const setup = workflow.jobs.publish_app_store_notes.steps.find(
		(step) => step.name === "Setup App Store Connect API Key",
	);
	assert.ok(setup?.run);
	const deploySetup = workflow.jobs.deploy_app_store.steps.find(
		(step) => step.name === "Setup App Store Connect API Key",
	);
	assert.equal(
		setup.run,
		deploySetup?.run,
		"the credential step stays identical between the binary and notes jobs",
	);
	const directory = mkdtempSync(join(tmpdir(), "apple-key-setup-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const home = join(directory, "runner-home");
	const githubEnv = join(directory, "github-env");
	const { privateKey } = generateKeyPairSync("ec", {
		namedCurve: "prime256v1",
	});
	const pem = privateKey.export({ type: "pkcs8", format: "pem" });
	const result = spawnSync("/bin/bash", ["-e", "-c", setup.run], {
		env: {
			PATH: process.env.PATH,
			HOME: home,
			API_KEY_BASE64: Buffer.from(pem).toString("base64"),
			API_KEY_ID: "synthetic-key-id",
			API_ISSUER_ID: "synthetic-issuer",
			GITHUB_ENV: githubEnv,
		},
		encoding: "utf8",
	});
	assert.equal(result.status, 0, result.stderr);
	const keys = join(home, "private_keys");
	assert.equal(
		readFileSync(join(keys, "AuthKey_synthetic-key-id.p8"), "utf8"),
		pem,
		"the .p8 must decode to the exact secret bytes",
	);
	const credentials = JSON.parse(
		readFileSync(join(keys, "api_key.json"), "utf8"),
	);
	assert.equal(credentials.key_id, "synthetic-key-id");
	assert.equal(credentials.issuer_id, "synthetic-issuer");
	assert.equal(credentials.in_house, false);
	assert.equal(
		credentials.key,
		pem.trimEnd(),
		"the JSON key must round-trip to the exact PEM",
	);
	assert.equal(
		readFileSync(githubEnv, "utf8"),
		`API_KEY_PATH=${join(home, "private_keys", "api_key.json")}\n`,
	);
	const token = apiToken(credentials);
	const [header] = token.split(".");
	assert.deepEqual(
		JSON.parse(Buffer.from(header, "base64url").toString("utf8")),
		{ alg: "ES256", kid: "synthetic-key-id", typ: "JWT" },
		"the written credential file must sign App Store Connect JWTs",
	);
	assert.equal(token.split(".").length, 3);
});

test("unverified source CI cannot write to production", () => {
	const mock = request();
	assert.throws(
		() =>
			checkDeployment(input, (endpoint) =>
				endpoint.includes("/runs/10/jobs?")
					? { jobs: [{ name: "Cross Module CI", conclusion: "failure" }] }
					: mock(endpoint),
			),
		/has not passed/,
	);
});

test("AWS release replays retain current automation and isolate immutable artifact source", () => {
	const workflow = readFileSync(
		new URL("../../../.github/workflows/cd-aws.yml", import.meta.url),
		"utf8",
	).replace(/\r/g, "");
	const steps = workflow.split("      - name: ").slice(1);
	const automation = steps.find((block) =>
		block.startsWith("Checkout deployment automation\n"),
	);
	const artifact = steps.find((block) =>
		block.startsWith("Checkout artifact source\n"),
	);
	assert.match(automation, /ref: \$\{\{ github.sha \}\}/);
	assert.doesNotMatch(automation, /path:/);
	assert.match(
		artifact,
		/ref: \$\{\{ steps.guard.outputs.ref \}\}\n +path: release-source/,
	);
	const verify = steps.find((block) =>
		block.startsWith("Verify website recitation after ECS rollout\n"),
	);
	assert.match(verify, /working-directory: release-source/);
	assert.match(verify, /NODE_PATH="\$GITHUB_WORKSPACE\/devops\/node_modules"/);
	assert.match(
		workflow,
		/import\('\$GITHUB_WORKSPACE\/release-source\/web\/bible-on-site\/scripts\/verify-public-content.mjs'\)/,
	);
	const deploy = steps.find((block) => block.startsWith("Deploy to ECR\n"));
	assert.match(deploy, /working-directory: \$\{\{ env.DEVOPS_DIRECTORY \}\}/);
	assert.match(deploy, /--source-ref "\$RELEASE_SOURCE"/);
	assert.match(
		workflow,
		/run-name: Deploy \$\{\{ github.event.client_payload.module_name \}\}/,
	);
	assert.match(
		workflow,
		/name: api-handover-\$\{\{ github.run_id \}\}-\$\{\{ github.run_attempt \}\}/,
	);
});

test("website deployments acknowledge the snapshot after content verification and ECS stability", () => {
	const workflow = readFileSync(
		new URL("../../../.github/workflows/cd-aws.yml", import.meta.url),
		"utf8",
	).replace(/\r/g, "");
	const steps = workflow.split("      - name: ").slice(1);
	const verifyIndex = steps.findIndex((step) =>
		step.startsWith("Verify website recitation after ECS rollout\n"),
	);
	const acknowledgeIndex = steps.findIndex((step) =>
		step.startsWith(
			"Acknowledge ISR edits covered by the deployed website snapshot\n",
		),
	);
	assert.ok(verifyIndex >= 0 && acknowledgeIndex > verifyIndex);
	const acknowledge = steps[acknowledgeIndex];
	assert.match(
		acknowledge,
		/steps\.guard\.outputs\.deploy == 'true' && env\.MODULE_NAME == 'website'/,
	);
	assert.match(
		acknowledge,
		/release-source\/web\/bible-on-site\/src\/app\/api\/revalidate\/deployment\/route\.ts/,
	);
	assert.match(
		acknowledge,
		/aws ecs wait services-stable[\s\S]*\.rolloutState == "COMPLETED"[\s\S]*acknowledge-website-isr\.mjs/,
	);
});

test("only the API EventBridge trigger is disabled for coordinated publication", () => {
	const template = readFileSync(
		new URL(
			"../../../docs/aws/cloudformation/ecr-ecs-auto-deploy.yaml",
			import.meta.url,
		),
		"utf8",
	);
	for (const [resource, state] of [
		["Api", "DISABLED"],
		["Website", "ENABLED"],
		["Admin", "ENABLED"],
	]) {
		const block = template
			.split(`  ECRPushRule${resource}:`)[1]
			.split(/^ {2}[A-Za-z]/m)[0];
		assert.ok(block.includes(`State: ${state}`));
	}
});

test("the master deploy role preserves the scoped website ISR acknowledgment grant", () => {
	const template = parse(
		readFileSync(
			new URL(
				"../../../docs/aws/cloudformation/github-oidc.yaml",
				import.meta.url,
			),
			"utf8",
		),
		{ logLevel: "silent" },
	);
	const role = template.Resources.GitHubActionsECRDeployRole;
	const trust = role.Properties.AssumeRolePolicyDocument;
	assert.deepEqual(trust.Statement, [
		{
			Effect: "Allow",
			Principal: {
				Federated: "GitHubOIDCProvider.Arn",
			},
			Action: "sts:AssumeRoleWithWebIdentity",
			Condition: {
				StringEquals: {
					"token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
					"token.actions.githubusercontent.com:sub":
						"repo:${GitHubOrg}/${GitHubRepo}:ref:refs/heads/master",
				},
			},
		},
	]);
	const policy = role.Properties.Policies.find(
		(entry) => entry.PolicyName === "GitHubActionsWebsiteISRDescribeService",
	);
	assert.deepEqual(policy?.PolicyDocument.Statement, [
		{
			Sid: "WebsiteISRDescribeService",
			Effect: "Allow",
			Action: "ecs:DescribeServices",
			Resource:
				"arn:${AWS::Partition}:ecs:${AWS::Region}:${AWS::AccountId}:service/bible-on-site-cluster/bible-on-site-website",
			Condition: {
				StringEquals: {
					"aws:RequestedRegion": "AWS::Region",
				},
			},
		},
	]);
});

test("only master API releases assume the dedicated role with API-only image access", () => {
	const template = readFileSync(
		new URL(
			"../../../docs/aws/cloudformation/github-oidc.yaml",
			import.meta.url,
		),
		"utf8",
	).replace(/\r/g, "");
	const resource = (name) =>
		template.split(`  ${name}:\n`)[1].split(/^ {2}(?:[A-Za-z]|#)/m)[0];
	assert.match(
		resource("GitHubActionsAPIDeployRole"),
		/DependsOn: GitHubOIDCProvider/,
	);
	const trust = JSON.parse(
		resource("GitHubActionsAPIDeployRole")
			.split("        Fn::Sub: |\n")[1]
			.split("      Tags:")[0]
			.trim(),
	);
	assert.deepEqual(trust.Statement, [
		{
			Effect: "Allow",
			Principal: {
				Federated:
					"arn:${AWS::Partition}:iam::${AWS::AccountId}:oidc-provider/token.actions.githubusercontent.com",
			},
			Action: "sts:AssumeRoleWithWebIdentity",
			Condition: {
				StringEquals: {
					"token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
					"token.actions.githubusercontent.com:sub":
						"repo:${GitHubOrg}/${GitHubRepo}:ref:refs/heads/master",
				},
			},
		},
	]);
	assert.doesNotMatch(
		resource("GitHubActionsAPIDeployRole"),
		/ManagedPolicyArns/,
	);
	const publishBlock = resource("GitHubActionsAPIPublishPolicy"),
		publish = JSON.parse(publishBlock.split("        Fn::Sub: |\n")[1].trim());
	assert.match(publishBlock, /Roles: \[!Ref GitHubActionsAPIDeployRole\]/);
	assert.equal(publish.Statement[0].Action, "ecr:GetAuthorizationToken");
	assert.equal(publish.Statement[0].Resource, "*");
	assert.equal(
		publish.Statement[1].Resource,
		"arn:${AWS::Partition}:ecr:${AWS::Region}:${AWS::AccountId}:repository/bible-on-site-api",
	);
	assert.ok(publish.Statement[1].Action.includes("ecr:PutImage"));
	assert.ok(
		publish.Statement.every(
			(row) =>
				row.Condition.StringEquals["aws:RequestedRegion"] === "il-central-1",
		),
	);
	assert.doesNotMatch(
		JSON.stringify(publish),
		/CreateRepository|Delete|ssm:|iam:|s3:|lambda:/,
	);
	const workflow = readFileSync(
		new URL("../../../.github/workflows/cd-aws.yml", import.meta.url),
		"utf8",
	);
	assert.match(
		workflow,
		/role-to-assume: \$\{\{ env\.MODULE_NAME == 'api' && format\('arn:aws:iam::\{0\}:role\/GitHubActionsAPIDeployRole', env\.AWS_ACCOUNT_ID\) \|\| secrets\.AWS_DEPLOY_ROLE_ARN \}\}/,
	);
});

test("the handover policy limits service writes, role passing, size and lease tags", () => {
	const template = readFileSync(
		new URL(
			"../../../docs/aws/cloudformation/github-oidc.yaml",
			import.meta.url,
		),
		"utf8",
	).replace(/\r/g, "");
	const block = template
		.split("  GitHubActionsAPIHandoverPolicy:\n")[1]
		.split("Outputs:\n")[0];
	const json = block.split("        Fn::Sub: |\n")[1].trim();
	const policy = JSON.parse(json),
		statements = Object.fromEntries(
			policy.Statement.map((row) => [row.Sid, row]),
		);
	assert.equal(
		statements.APIServiceUpdate.Resource.endsWith(
			"service/bible-on-site-cluster/bible-on-site-api",
		),
		true,
	);
	assert.equal(
		statements.APIRegisterExistingSize.Condition.NumericEquals["ecs:task-cpu"],
		"256",
	);
	assert.equal(
		statements.APIRegisterExistingSize.Condition.NumericEquals[
			"ecs:task-memory"
		],
		"512",
	);
	assert.deepEqual(
		statements.OwnedLeaseMarkersOnly.Condition["ForAllValues:StringLike"][
			"aws:TagKeys"
		],
		["tanahpedia:api-handover:*"],
	);
	assert.equal(
		statements.PassExistingExecutionRoleOnly.Resource.endsWith(
			"role/ecsTaskExecutionRole",
		),
		true,
	);
	assert.equal(statements.APIRuleStateRead.Action, "events:DescribeRule");
	assert.match(block, /Roles: \[!Ref GitHubActionsAPIDeployRole\]/);
	assert.doesNotMatch(json, /token\.actions\.githubusercontent\.com/);
	for (const statement of policy.Statement.filter(
		(row) => row.Action !== "iam:PassRole",
	))
		assert.equal(
			statement.Condition.StringEquals["aws:RequestedRegion"],
			"il-central-1",
		);
	assert.ok(
		policy.Statement.every(
			(row) =>
				!JSON.stringify(row.Action).includes("iam:Put") &&
				!JSON.stringify(row.Action).includes("servicediscovery:Update"),
		),
	);
});

for (const file of [
	"cd-aws.yml",
	"cd-bulletin.yml",
	"cd-app.yml",
	"testflight-distribution.yml",
]) {
	test(`${file} deploys published binaries instead of mutable rerun artifacts`, () => {
		const workflow = readFileSync(
			new URL(`../../../.github/workflows/${file}`, import.meta.url),
			"utf8",
		);
		assert.match(workflow, /gh release download/);
		assert.doesNotMatch(workflow, /actions\/download-artifact/);
		assert.match(workflow, /deployments: write/);
		assert.match(workflow, /DEPLOYMENT_RESULT: \$\{\{ job.status \}\}/);
	});
}

test("successful newer data stays protected after its CI rerun fails", () => {
	const mock = request();
	for (const newerSha of [sha, "b".repeat(40)]) {
		const result = checkDeployment(
			{ ...input, moduleName: "data" },
			(endpoint) => {
				if (endpoint.includes("/deployments?"))
					return [{ id: 22, sha: newerSha, payload: { ci_run_id: "20" } }];
				if (endpoint.includes("/deployments/22/statuses"))
					return [{ state: "success" }];
				if (endpoint.includes("/compare/")) return { status: "ahead" };
				return mock(endpoint);
			},
		);
		assert.equal(result.deploy, false);
	}
});

test("an unfinished newer data attempt does not block recovery", () => {
	const mock = request();
	const result = checkDeployment(
		{ ...input, moduleName: "data" },
		(endpoint) => {
			if (endpoint.includes("/deployments?"))
				return [{ id: 22, sha: "b".repeat(40), payload: { ci_run_id: "20" } }];
			if (endpoint.includes("/deployments/22/statuses"))
				return [{ state: "failure" }];
			if (endpoint.includes("/compare/")) return { status: "ahead" };
			if (endpoint.includes("/actions/runs?")) return { workflow_runs: [] };
			return mock(endpoint);
		},
	);
	assert.equal(result.deploy, true);
});

// Deployment 7846191320's SHA predates the 2026-11-16 history rewrite: real
// object, disjoint lineage, so the compare API answers 404 "No common
// ancestor" instead of an ancestry status (#3640).
const rewrittenHistorySha = "b7c7fafc876e4d13920582c08d387bb6c92ed941";
const noCommonAncestor = (head) =>
	new Error(`gh: No common ancestor between ${sha} and ${head}. (HTTP 404)`);

test("only a proven-ahead historical deployment supersedes a data dispatch", () => {
	for (const [status, deploy] of [
		["ahead", false],
		["behind", true],
		["identical", true],
		["diverged", true],
	]) {
		const mock = request();
		const result = checkDeployment(
			{ ...input, moduleName: "data" },
			(endpoint) => {
				if (endpoint.includes("/deployments?"))
					return [
						{
							id: 22,
							sha: rewrittenHistorySha,
							payload: { ci_run_id: "20" },
						},
					];
				if (endpoint.includes("/deployments/22/statuses"))
					return [{ state: "success" }];
				if (endpoint.includes("/compare/")) return { status };
				if (endpoint.includes("/actions/runs?")) return { workflow_runs: [] };
				return mock(endpoint);
			},
		);
		assert.equal(result.deploy, deploy, status);
	}
});

test("a successful deployment on unrelated history cannot supersede", () => {
	const mock = request();
	const result = checkDeployment(
		{ ...input, moduleName: "data" },
		(endpoint) => {
			if (endpoint.includes("/deployments?"))
				return [
					{ id: 22, sha: rewrittenHistorySha, payload: { ci_run_id: "5" } },
				];
			if (endpoint.includes("/compare/"))
				throw noCommonAncestor(rewrittenHistorySha);
			if (endpoint.includes("/deployments/22/statuses"))
				throw new Error("an unrelated record cannot prove supersession");
			if (endpoint.includes("/actions/runs?")) return { workflow_runs: [] };
			return mock(endpoint);
		},
	);
	assert.equal(result.deploy, true);
});

test("unproven deployment ancestry fails the guard instead of approving", () => {
	for (const failure of [
		"gh: Not Found (HTTP 404)",
		"gh: Forbidden (HTTP 403)",
		"gh: HTTP 502 Bad Gateway",
		"socket hang up",
	]) {
		const mock = request();
		assert.throws(
			() =>
				checkDeployment({ ...input, moduleName: "data" }, (endpoint) => {
					if (endpoint.includes("/deployments?"))
						return [
							{
								id: 22,
								sha: rewrittenHistorySha,
								payload: { ci_run_id: "5" },
							},
						];
					if (endpoint.includes("/compare/")) throw new Error(failure);
					return mock(endpoint);
				}),
			(error) =>
				error.message.includes(
					`Cannot verify deployment freshness: compare ${sha}...${rewrittenHistorySha} failed`,
				) && error.message.includes(failure),
			failure,
		);
	}
});

test("unrelated history later in paginated deployments cannot supersede", () => {
	const mock = request();
	const older = {
		id: 21,
		sha,
		payload: { ci_run_id: "5" },
	};
	const result = checkDeployment(
		{ ...input, moduleName: "data" },
		(endpoint) => {
			if (endpoint.includes("/deployments?"))
				return endpoint.endsWith("page=1")
					? Array(100).fill(older)
					: [
							{
								id: 22,
								sha: rewrittenHistorySha,
								payload: { ci_run_id: "5" },
							},
						];
			if (endpoint.includes("/compare/"))
				throw noCommonAncestor(rewrittenHistorySha);
			if (endpoint.includes("/actions/runs?")) return { workflow_runs: [] };
			return mock(endpoint);
		},
	);
	assert.equal(result.deploy, true);
});

test("delivered SQL stays a no-op next to unrelated history", () => {
	const mock = request();
	const result = checkDeployment(
		{ ...input, moduleName: "data", artifactId: "90" },
		(endpoint) => {
			if (endpoint.includes("/deployments?"))
				return [
					{ id: 23, sha: rewrittenHistorySha, payload: { ci_run_id: "5" } },
					{
						id: 22,
						sha,
						payload: { ci_run_id: "10", sql_artifact_id: "90" },
					},
				];
			if (endpoint.includes("/compare/"))
				throw noCommonAncestor(rewrittenHistorySha);
			if (endpoint.includes("/deployments/22/statuses"))
				return [{ state: "success" }];
			return mock(endpoint);
		},
	);
	assert.equal(result.deploy, false);
	assert.match(result.reason, /already deployed/);
});

test("a newer Release Data dispatch on unrelated history does not supersede", () => {
	const mock = request();
	const result = checkDeployment(
		{ ...input, moduleName: "data" },
		(endpoint) => {
			if (endpoint.includes("/actions/runs?"))
				return {
					workflow_runs: [
						{ ...source, id: 11, head_sha: rewrittenHistorySha },
						source,
					],
				};
			if (endpoint.includes("/runs/11/jobs?"))
				return { jobs: [{ name: "Release Data", conclusion: "success" }] };
			if (endpoint.includes("/compare/"))
				throw noCommonAncestor(rewrittenHistorySha);
			return mock(endpoint);
		},
	);
	assert.equal(result.deploy, true);
});

test("unproven Release Data ancestry fails the guard instead of approving", () => {
	const mock = request();
	assert.throws(
		() =>
			checkDeployment({ ...input, moduleName: "data" }, (endpoint) => {
				if (endpoint.includes("/actions/runs?"))
					return {
						workflow_runs: [
							{ ...source, id: 11, head_sha: rewrittenHistorySha },
							source,
						],
					};
				if (endpoint.includes("/runs/11/jobs?"))
					return { jobs: [{ name: "Release Data", conclusion: "success" }] };
				if (endpoint.includes("/compare/"))
					throw new Error("gh: Not Found (HTTP 404)");
				return mock(endpoint);
			}),
		/Cannot verify deployment freshness/,
	);
});

const metadata = (attempt = 1, extra = {}) => ({
	...published,
	body: `<!-- release-delivery:${JSON.stringify({ ref: sha, ci_run_id: "10", ci_run_attempt: attempt, module_name: "website", module_version: "1.0.10", ...extra })} -->`,
});

function historyRequest(jobs, attempt = 2, release = metadata()) {
	const mock = request({
		source: { ...source, run_attempt: attempt },
		releases: [release],
	});
	return (url) => (url.includes("/runs/10/jobs?") ? { jobs } : mock(url));
}

test("published assets retain original passing CI despite a later failed full rerun", () => {
	const result = checkDeployment(
		input,
		historyRequest([
			{ name: "Cross Module CI", run_attempt: 2, conclusion: "failure" },
			{ name: "Cross Module CI", run_attempt: 1, conclusion: "success" },
		]),
	);
	assert.equal(result.deploy, true);
	assert.equal(result.runAttempt, 1);
});

test("a failed-jobs-only release rerun can reuse its unchanged successful quality gate", () => {
	const result = checkDeployment(
		input,
		historyRequest(
			[{ name: "Cross Module CI", run_attempt: 1, conclusion: "success" }],
			2,
			metadata(2),
		),
	);
	assert.equal(result.deploy, true);
	assert.equal(result.runAttempt, 2);
});

test("a failed newer quality gate cannot inherit an older passing result", () => {
	assert.throws(
		() =>
			checkDeployment(
				input,
				historyRequest(
					[
						{ name: "Cross Module CI", run_attempt: 1, conclusion: "success" },
						{ name: "Cross Module CI", run_attempt: 2, conclusion: "failure" },
					],
					2,
					metadata(2),
				),
			),
		/has not passed/,
	);
});

test("original quality evidence can occur on later job-history pages", () => {
	const mock = historyRequest([], 2);
	const result = checkDeployment(input, (url) => {
		if (!url.includes("/runs/10/jobs?")) return mock(url);
		assert.match(url, /filter=all/);
		return {
			jobs: url.endsWith("page=1")
				? Array(100).fill({ name: "Other" })
				: [{ name: "Cross Module CI", run_attempt: 1, conclusion: "success" }],
		};
	});
	assert.equal(result.deploy, true);
});

test("published provenance must match the deployment source CI", () => {
	for (const extra of [
		{ ci_run_id: "11" },
		{ ref: "b".repeat(40) },
		{ ci_run_attempt: 3 },
	]) {
		assert.throws(
			() => checkDeployment(input, historyRequest([], 2, metadata(1, extra))),
			/source|exceeds/,
		);
	}
});

test("legacy SQL dispatch binds the master branch ref to its validated CI commit", () => {
	const mock = request();
	const api = (url) =>
		url.includes("/actions/runs?") ? { workflow_runs: [] } : mock(url);
	const legacy = { ...input, moduleName: "data", ref: "refs/heads/master" };
	const result = checkDeployment(legacy, api);
	assert.equal(result.deploy, true);
	assert.equal(result.ref, sha);
	assert.equal(result.artifactId, "90");
	assert.throws(
		() => checkDeployment({ ...legacy, ref: "refs/heads/dev" }, api),
		/does not match/,
	);
	assert.throws(
		() => checkDeployment({ ...input, ref: "refs/heads/master" }, api),
		/does not match/,
	);
	assert.throws(
		() =>
			checkDeployment(
				legacy,
				request({ source: { ...source, head_branch: "dev" } }),
			),
		/master push CI/,
	);
	assert.throws(
		() =>
			checkDeployment(legacy, (url) =>
				url.endsWith("/actions/runs/10")
					? { ...source, run_attempt: 2 }
					: api(url),
			),
		/Legacy SQL dispatch/,
	);
});

test("legacy SQL dispatch refuses to select replacement data after a rerun", () => {
	const mock = request({ source: { ...source, run_attempt: 2 } });
	assert.throws(
		() =>
			checkDeployment({ ...input, moduleName: "data" }, (url) =>
				url.includes("/actions/runs?") ? { workflow_runs: [] } : mock(url),
			),
		/Legacy SQL dispatch/,
	);
});

test("legacy SQL binding detects a CI rerun during artifact resolution", () => {
	const mock = request();
	let reads = 0;
	assert.throws(
		() =>
			checkDeployment({ ...input, moduleName: "data" }, (url) => {
				if (url.endsWith("/actions/runs/10"))
					return { ...source, run_attempt: ++reads };
				if (url.includes("/actions/runs?")) return { workflow_runs: [] };
				return mock(url);
			}),
		/CI changed/,
	);
});

test("a successful later SQL attempt stays protected after its CI fails", () => {
	const mock = request({ source: { ...source, run_attempt: 3 } });
	const result = checkDeployment(
		{ ...input, moduleName: "data", runAttempt: 1 },
		(url) => {
			if (url.includes("/deployments?"))
				return [
					{ id: 22, sha, payload: { ci_run_id: "10", ci_run_attempt: "2" } },
				];
			if (url.includes("/deployments/22/statuses"))
				return [{ state: "success" }];
			return mock(url);
		},
	);
	assert.equal(result.deploy, false);
});

test("pinned SQL keeps its original passing attempt when a later rebuild fails", () => {
	const mock = historyRequest([
		{ name: "Cross Module CI", run_attempt: 1, conclusion: "success" },
		{ name: "Cross Module CI", run_attempt: 2, conclusion: "failure" },
	]);
	const result = checkDeployment(
		{
			...input,
			moduleName: "data",
			runAttempt: 1,
			artifactId: "90",
			artifactDigest: `sha256:${"a".repeat(64)}`,
		},
		(url) => {
			if (url.includes("/actions/runs?")) return { workflow_runs: [] };
			if (url.endsWith("/artifacts/90"))
				return {
					id: 90,
					name: "perushim-data-sql",
					expired: false,
					digest: `sha256:${"a".repeat(64)}`,
					workflow_run: { id: 10, head_sha: sha },
				};
			return mock(url);
		},
	);
	assert.equal(result.deploy, true);
	assert.equal(result.artifactId, "90");
	assert.equal(result.runAttempt, 1);
});

const baselineSha = "d".repeat(40);
const baselineArtifact = {
	id: 80,
	name: "perushim-data-sql.master",
	expired: false,
	digest: `sha256:${"a".repeat(64)}`,
	workflow_run: {
		id: 7,
		head_sha: baselineSha,
		head_branch: "master",
		repository_id: 1,
		head_repository_id: 1,
	},
};
const producingRun = {
	name: "Continuous Integration",
	event: "push",
	head_branch: "master",
	head_sha: baselineSha,
};
const baselineInput = {
	...input,
	moduleName: "data",
	artifactId: "80",
	artifactDigest: `sha256:${"a".repeat(64)}`,
	sourceRunId: "7",
	sourceRef: baselineSha,
};
function baselineRequest(overrides = {}) {
	const mock = request();
	return (url) => {
		if (url.includes("/actions/runs?")) return { workflow_runs: [] };
		if (url.endsWith("/artifacts/80"))
			return overrides.artifact ?? baselineArtifact;
		if (url.endsWith("/actions/runs/7"))
			return overrides.producingRun ?? producingRun;
		if (url.includes("/contents/"))
			return (
				overrides.contents?.(url) ?? [
					{ name: "perushim-view", sha: "e".repeat(40) },
					{
						name: "sefaria-dump-5784-sivan-4.tanah_view.sqlite",
						sha: "e".repeat(40),
					},
				]
			);
		return mock(url);
	};
}

test("a reused master SQL baseline deploys with its producing run bound", () => {
	const result = checkDeployment(baselineInput, baselineRequest());
	assert.equal(result.deploy, true);
	assert.equal(result.artifactId, "80");
	assert.equal(result.artifactDigest, `sha256:${"a".repeat(64)}`);
});

test("a reused baseline keeps failing closed on source, trust and input drift", () => {
	// Declared source disagrees with the archive record.
	assert.throws(
		() =>
			checkDeployment(
				{ ...baselineInput, sourceRunId: "8" },
				baselineRequest(),
			),
		/not by run 8/,
	);
	// A producing run that is not master push CI cannot be trusted.
	assert.throws(
		() =>
			checkDeployment(
				baselineInput,
				baselineRequest({
					producingRun: { ...producingRun, event: "pull_request" },
				}),
			),
		/untrusted run/,
	);
	// SQL inputs changed between the producing and delivered revisions.
	assert.throws(
		() =>
			checkDeployment(
				baselineInput,
				baselineRequest({
					contents: (url) =>
						url.includes(`ref=${baselineSha}`)
							? [
									{ name: "perushim-view", sha: "f".repeat(40) },
									{
										name: "sefaria-dump-5784-sivan-4.tanah_view.sqlite",
										sha: "e".repeat(40),
									},
								]
							: [
									{ name: "perushim-view", sha: "e".repeat(40) },
									{
										name: "sefaria-dump-5784-sivan-4.tanah_view.sqlite",
										sha: "e".repeat(40),
									},
								],
				}),
			),
		/differs between/,
	);
});

test("a completed SQL dispatch is a no-op even after its archive expires", () => {
	const result = checkDeployment(
		{ ...input, moduleName: "data", artifactId: "90" },
		(url) => {
			if (url.endsWith("/actions/runs/10")) return source;
			if (url.includes("/deployments?"))
				return [
					{ id: 22, sha, payload: { ci_run_id: "10", sql_artifact_id: "90" } },
				];
			if (url.includes("/deployments/22/statuses"))
				return [{ state: "success" }];
			throw new Error(
				"An expired completed artifact must not be downloaded or checked again",
			);
		},
	);
	assert.equal(result.deploy, false);
	assert.match(result.reason, /already deployed/);
});

test("API platform selection comes from published provenance rather than dispatch flags", () => {
	const payload = {
		ref: sha,
		ci_run_id: 10,
		module_name: "api",
		module_version: "1.0.10",
		released_artifact_name: "bible-on-site-api-docker-10",
		released_arm64_artifact_name: "bible-on-site-api-docker-10-arm64",
	};
	const release = {
		...published,
		tag_name: "api-v1.0.10",
		body: `<!-- release-delivery:${JSON.stringify(payload)} -->`,
	};
	const api = { ...input, moduleName: "api", moduleDirectory: "web/api" };
	assert.equal(
		checkDeployment(api, request({ releases: [release] })).apiArm64,
		true,
	);
	const legacy = { ...release, body: "legacy single-platform release" };
	assert.equal(
		checkDeployment({ ...api, apiArm64: true }, request({ releases: [legacy] }))
			.apiArm64,
		undefined,
	);
	const wrong = {
		...release,
		body: `<!-- release-delivery:${JSON.stringify({ ...payload, released_arm64_artifact_name: "other-run" })} -->`,
	};
	assert.throws(
		() => checkDeployment(api, request({ releases: [wrong] })),
		/published CI provenance/,
	);
});

test("website platform selection requires its own immutable published artifact pair", () => {
	const payload = {
		ref: sha,
		ci_run_id: 10,
		module_name: "website",
		module_version: "1.0.10",
		released_artifact_name: "bible-on-site-docker-10",
		released_arm64_artifact_name: "bible-on-site-docker-10-arm64",
	};
	const release = {
		...published,
		body: `<!-- release-delivery:${JSON.stringify(payload)} -->`,
	};
	assert.equal(
		checkDeployment(input, request({ releases: [release] })).websiteArm64,
		true,
	);
	assert.equal(
		checkDeployment(input, request({ releases: [release] })).apiArm64,
		undefined,
	);
	assert.equal(
		checkDeployment({ ...input, websiteArm64: true }, request()).websiteArm64,
		undefined,
	);
	for (const changed of [
		{ released_arm64_artifact_name: "bible-on-site-api-docker-10-arm64" },
		{ released_artifact_name: "bible-on-site-docker-9" },
	]) {
		const wrong = {
			...release,
			body: `<!-- release-delivery:${JSON.stringify({ ...payload, ...changed })} -->`,
		};
		assert.throws(
			() => checkDeployment(input, request({ releases: [wrong] })),
			/published CI provenance/,
		);
	}
});

test("admin platform selection requires its own immutable published artifact pair", () => {
	const payload = {
		ref: sha,
		ci_run_id: 10,
		module_name: "admin",
		module_version: "1.0.10",
		released_artifact_name: "bible-on-site-admin-docker-10",
		released_arm64_artifact_name: "bible-on-site-admin-docker-10-arm64",
	};
	const release = {
		tag_name: "admin-v1.0.10",
		draft: false,
		prerelease: false,
		body: `<!-- release-delivery:${JSON.stringify(payload)} -->`,
	};
	const admin = {
		...input,
		moduleName: "admin",
		moduleDirectory: "web/admin",
	};
	assert.equal(
		checkDeployment(admin, request({ releases: [release] })).adminArm64,
		true,
	);
	assert.equal(
		checkDeployment(admin, request({ releases: [release] })).apiArm64,
		undefined,
	);
	assert.equal(
		checkDeployment(admin, request({ releases: [release] })).websiteArm64,
		undefined,
	);
	const legacy = { ...release, body: "legacy single-platform release" };
	assert.equal(
		checkDeployment(admin, request({ releases: [legacy] })).adminArm64,
		undefined,
	);
	for (const changed of [
		{ released_arm64_artifact_name: "bible-on-site-api-docker-10-arm64" },
		{ released_artifact_name: "bible-on-site-admin-docker-9" },
		{ module_name: "website" },
	]) {
		const wrong = {
			...release,
			body: `<!-- release-delivery:${JSON.stringify({ ...payload, ...changed })} -->`,
		};
		assert.throws(
			() => checkDeployment(admin, request({ releases: [wrong] })),
			/published CI provenance|tag\/source/,
		);
	}
});

test("ARM64-only payloads deploy the single native archive", () => {
	for (const [moduleName, moduleDirectory, flag, image] of [
		["website", "web/bible-on-site", "websiteArm64", "bible-on-site"],
		["admin", "web/admin", "adminArm64", "bible-on-site-admin"],
		["api", "web/api", "apiArm64", "bible-on-site-api"],
	]) {
		const payload = {
			ref: sha,
			ci_run_id: 10,
			module_name: moduleName,
			module_version: "1.0.10",
			released_arm64_artifact_name: `${image}-docker-10-arm64`,
		};
		const release = {
			...published,
			tag_name: `${moduleName}-v1.0.10`,
			body: `<!-- release-delivery:${JSON.stringify(payload)} -->`,
		};
		const result = checkDeployment(
			{ ...input, moduleName, moduleDirectory },
			request({ releases: [release] }),
		);
		assert.equal(result[flag], true);
		assert.equal(result.nativeAmd64, false);
		const wrong = {
			...release,
			body: `<!-- release-delivery:${JSON.stringify({ ...payload, released_arm64_artifact_name: `${image}-docker-11-arm64` })} -->`,
		};
		assert.throws(
			() =>
				checkDeployment(
					{ ...input, moduleName, moduleDirectory },
					request({ releases: [wrong] }),
				),
			/published CI provenance/,
		);
	}
});
