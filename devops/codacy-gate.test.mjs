import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "codacy-gate.mjs");

let root;
before(() => {
	root = mkdtempSync(join(tmpdir(), "codacy-gate-"));
});
after(() => rmSync(root, { recursive: true, force: true }));

function runFixture(name, lines) {
	const file = join(root, name);
	writeFileSync(file, `${lines.join("\n")}\n`);
	return spawnSync(process.execPath, [SCRIPT, file], { encoding: "utf8" });
}

describe("codacy-gate child-process shell parity", () => {
	it("flags literal shell true on spawn", () => {
		const r = runFixture("literal-shell.mjs", [
			'import { spawn } from "node:child_process";',
			'spawn("ls", ["-l"], { shell: true });',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /child-process-shell/);
		assert.match(r.stderr, /literal-shell\.mjs:2/);
	});

	it("flags a dynamic truthy shell expression like the upgrade-harness finding", () => {
		const r = runFixture("dynamic-shell.mjs", [
			'import { spawn } from "node:child_process";',
			"const child = spawn(command, args, {",
			"\tcwd: options.cwd,",
			"\tshell: options.shell === true,",
			'\tstdio: ["pipe", "pipe", "pipe"],',
			"});",
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /child-process-shell/);
		assert.match(r.stderr, /dynamic-shell\.mjs:2/);
	});

	it("flags shell-enabled exec and execFile calls", () => {
		const r = runFixture("exec-shell.mjs", [
			'import { exec, execFile, execFileSync, execSync, spawnSync } from "node:child_process";',
			'exec("git --version", { shell: process.platform === "win32" });',
			'execFile("git", ["--version"], { shell: shellPath });',
			'execSync("git --version", { shell: true });',
			'execFileSync("git", ["--version"], { shell });',
			'spawnSync("git", ["--version"], { shell: "/bin/sh" });',
		]);
		assert.equal(r.status, 1);
		assert.equal((r.stderr.match(/child-process-shell/g) ?? []).length, 5);
		assert.match(r.stderr, /`exec`\/`execSync` already launch through a shell/);
	});

	it("matches quoted shell keys while still permitting quoted literal false", () => {
		const r = runFixture("quoted-shell.mjs", [
			'import { spawn, spawnSync } from "node:child_process";',
			'spawn("ls", ["-l"], { "shell": true });',
			"spawnSync('ls', ['-l'], { 'shell': false });",
		]);
		assert.equal(r.status, 1);
		assert.equal((r.stderr.match(/child-process-shell/g) ?? []).length, 1);
		assert.match(r.stderr, /quoted-shell\.mjs:2/);
	});

	it("passes omitted and literal-false shell options", () => {
		const r = runFixture("shell-clean.mjs", [
			'import { spawn, spawnSync } from "node:child_process";',
			'spawn("git", ["--version"], { stdio: "inherit" });',
			'spawnSync("git", ["--version"], { shell: false });',
			'// spawn("x", [], { shell: true }) in a comment is not code',
			'const text = "spawn(\\"x\\", [], { shell: true }) inside a literal";',
		]);
		assert.equal(r.status, 0, r.stderr);
	});

	it("honors an adjacent structured nosemgrep justification", () => {
		const r = runFixture("justified-shell.mjs", [
			'import { spawn } from "node:child_process";',
			"// nosemgrep: javascript.lang.security.audit.spawn-shell-true -- static wrapper command requires shell priority semantics",
			'const child = spawn(command, { shell: true });',
		]);
		assert.equal(r.status, 0, r.stderr);
	});

	it("does not treat a nested unrelated shell key as the process option", () => {
		const r = runFixture("nested-shell.mjs", [
			'import { spawn } from "node:child_process";',
			'spawn("git", ["--version"], {',
			"\tstdio: { shell: true },",
			"});",
		]);
		assert.equal(r.status, 0, r.stderr);
	});
});

describe("codacy-gate JavaScript regex literal masking", () => {
	it("masks regex literal contents before every JavaScript check", () => {
		const r = runFixture("regex-literal-contents.mjs", [
			"const re = /^spawn(cmd, [], { shell: true })|RegExp(x)|.replaceAll(y)$/;",
			'console.log(re.test("irrelevant"));',
		]);
		assert.equal(r.status, 0, r.stderr);
	});

	it("still flags a real replaceAll call", () => {
		const r = runFixture("real-replaceall.mjs", [
			'const normalized = input.replaceAll("a", "b");',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /real-replaceall\.mjs:1/);
	});

	it("does not mistake a division slash for a regex opener", () => {
		const r = runFixture("division-then-replaceall.mjs", [
			'const result = value / input.replaceAll("a", "b");',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /division-then-replaceall\.mjs:1/);
	});

	it("masks character classes and escaped slashes in regex literals", () => {
		const r = runFixture("regex-character-class.mjs", [
			"const re = /^[/x].replaceAll(x)?\\/end$/;",
			'console.log(re.test("/end"));',
		]);
		assert.equal(r.status, 0, r.stderr);
	});

	it("masks regex literals inside template interpolation without hiding real code", () => {
		const masked = runFixture("template-regex.mjs", [
			"const text = `${/}.replaceAll(x)/.test(value)}`;",
		]);
		assert.equal(masked.status, 0, masked.stderr);

		const realCall = runFixture("template-real-replaceall.mjs", [
			'const text = `${input.replaceAll("a", "b")}`;',
		]);
		assert.equal(realCall.status, 1);
		assert.match(realCall.stderr, /no-replaceall/);
	});

	it("does not let JSX closing tags mask later code", () => {
		const r = runFixture("jsx-closing-tag.tsx", [
			"const element = (",
			"\t<div>",
			"\t\ttext",
			"\t</div>",
			");",
			'input.replaceAll("a", "b");',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /jsx-closing-tag\.tsx:6/);
	});

	it("masks regex literals after control-flow conditions without hiding later code", () => {
		const r = runFixture("control-regex.mjs", [
			"if (ready) /a+.replaceAll(x)+/.test(value);",
			'input.replaceAll("a", "b");',
		]);
		assert.equal(r.status, 1);
		assert.equal((r.stderr.match(/no-replaceall/g) ?? []).length, 1, r.stderr);
		assert.doesNotMatch(r.stderr, /control-regex\.mjs:1/);
		assert.match(r.stderr, /control-regex\.mjs:2/);
	});

	it("masks regex literals after export default without hiding later code", () => {
		const r = runFixture("export-default-regex.mjs", [
			"export default /a+.replaceAll(x)+/;",
			'input.replaceAll("a", "b");',
		]);
		assert.equal(r.status, 1);
		assert.equal((r.stderr.match(/no-replaceall/g) ?? []).length, 1, r.stderr);
		assert.doesNotMatch(r.stderr, /export-default-regex\.mjs:1/);
		assert.match(r.stderr, /export-default-regex\.mjs:2/);
	});

	it("does not mistake TypeScript non-null assertion division for a regex", () => {
		const r = runFixture("nonnull-division.ts", [
			'const result = count! / input.replaceAll("a", "b");',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /nonnull-division\.ts:1/);
	});

	it("does not mistake object-literal division for a regex", () => {
		const r = runFixture("object-division.mjs", [
			'const result = {} / input.replaceAll("a", "b");',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /object-division\.mjs:1/);
	});

	it("masks a negated regex statement after a block", () => {
		const r = runFixture("block-negated-regex.mjs", [
			"if (ready) {",
			"\tprepare();",
			"}",
			'!/a+"x/.test(value);',
			'input.replaceAll("a", "b");',
		]);
		assert.equal(r.status, 1);
		assert.equal((r.stderr.match(/no-replaceall/g) ?? []).length, 1, r.stderr);
		assert.match(r.stderr, /block-negated-regex\.mjs:5/);
	});

	it("does not let JSX self-closing spread props mask later code", () => {
		const r = runFixture("jsx-spread-self-closing.tsx", [
			'const element = <div {...props} />; input.replaceAll("a", /x/.source);',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /jsx-spread-self-closing\.tsx:1/);
	});

	it("masks regex literals that start with a greater-than sign", () => {
		const r = runFixture("greater-than-regex.mjs", [
			'const re = />"x/.test(value); input.replaceAll("a", "b");',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /greater-than-regex\.mjs:1/);
	});

	it("does not let type-parameterized JSX self-closing tags mask later code", () => {
		const r = runFixture("jsx-type-arg-self-closing.tsx", [
			'const element = <div><Component<string> />{input.replaceAll("a", "b")}</div>;',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /jsx-type-arg-self-closing\.tsx:1/);
	});

	it("masks regex literals after greater-than comparisons", () => {
		const r = runFixture("comparison-greater-than-regex.mjs", [
			'const matches = value > />"x/.test(input); input.replaceAll("a", "b");',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /comparison-greater-than-regex\.mjs:1/);
	});

	it("does not let function-typed JSX type arguments mask later code", () => {
		const r = runFixture("jsx-function-type-arg.tsx", [
			'const element = <div><Component<() => void> />{input.replaceAll("a", "b")}</div>;',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /jsx-function-type-arg\.tsx:1/);
	});

	it("does not let JSX in plain .js files mask later code", () => {
		const r = runFixture("plain-js-jsx.js", [
			'const element = <div></div>; input.replaceAll("a", "b"); const re = /x/;',
		]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /no-replaceall/);
		assert.match(r.stderr, /plain-js-jsx\.js:1/);
	});
});
