import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseTopReport, startHostUtilization } from "./host-utilization.mjs";

// The shape of `top -l 1 -n 12 -o cpu -s 4 -stats pid,command,cpu` on macOS:
// one header block, then the fixed three-column process table.
function report({ user, sys, idle, rows = "" }) {
  return `Processes: 412 total, 2 running, 410 sleeping, 2103 threads
2026/12/29 15:30:00
Load Avg: 1.95, 2.10, 2.22
CPU usage: ${user}% user, ${sys}% sys, ${idle}% idle
SharedLibs: 456M resident, 78M data, 12M linkedit.
PhysMem: 14G used (2345M wired, 567M compressor), 1890M unused.

PID    COMMAND              %CPU
${rows}`;
}

test("parseTopReport keeps the interval sample rather than the since-boot first report", () => {
  const first = report({ user: "1.0", sys: "2.0", idle: "97.0", rows: "111 kernel_task 3.0\n" });
  const second = report({ user: "20.5", sys: "30.5", idle: "49.0", rows: "222 BibleOnSite 45.6\n" });
  const parsed = parseTopReport(`${first}\n\n${second}\n`);
  assert.equal(parsed.user, 20.5);
  assert.equal(parsed.sys, 30.5);
  assert.equal(parsed.idle, 49.0);
  assert.deepEqual(parsed.loadAvg, [1.95, 2.1, 2.22]);
  assert.deepEqual(parsed.processes, [{ pid: 222, name: "BibleOnSite", cpu: 45.6 }]);
});

test("parseTopReport reads several process rows and skips non-row lines", () => {
  const text = report({
    user: "5.0", sys: "5.0", idle: "90.0",
    rows: [
      "10 kernel_task 1.5",
      "20 SpringBoard 30.25",
      "30 WebDriverAgentRunner 12.0",
    ].join("\n") + "\n",
  });
  const parsed = parseTopReport(text);
  assert.deepEqual(parsed.processes.map(p => p.name), ["kernel_task", "SpringBoard", "WebDriverAgentRunner"]);
  assert.deepEqual(parsed.processes.map(p => p.cpu), [1.5, 30.25, 12.0]);
});

test("parseTopReport returns null when the report has no usage line", () => {
  assert.equal(parseTopReport("Processes: 1 total\nnothing else\n"), null);
});

test("the probe records hardware facts and samples through the injected exec", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "host-utilization-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const second = report({ user: "11.0", sys: "22.0", idle: "67.0", rows: "222 BibleOnSite 45.6\n" });
  const exec = async (file, args) => {
    if (file === "/usr/sbin/sysctl") {
      const values = { "hw.ncpu": "4", "hw.memsize": "17179869184", "hw.model": "Mac14,2" };
      return { stdout: `${values[args[1]]}\n`, stderr: "" };
    }
    return { stdout: second, stderr: "" };
  };
  const probe = startHostUtilization({ artifacts: home, intervalMs: 1000, gapMs: 10, exec });
  await new Promise(resolveWait => setTimeout(resolveWait, 150));
  await probe.stop();
  const entries = readFileSync(probe.stream, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const hardware = entries.find(entry => entry.kind === "hardware");
  assert.deepEqual(hardware, { kind: "hardware", at: hardware.at, cores: 4, memoryBytes: 17179869184, model: "Mac14,2" });
  const samples = entries.filter(entry => entry.kind === "sample");
  assert(samples.length >= 1, "at least one sample lands before stop");
  assert.equal(samples[0].idle, 67.0);
  assert.equal(samples[0].processes[0].name, "BibleOnSite");
});

test("a failing sampler records an error entry and the loop survives it", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "host-utilization-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  let tops = 0;
  const exec = async (file) => {
    if (file === "/usr/sbin/sysctl") return { stdout: "4\n", stderr: "" };
    tops += 1;
    throw new Error("top exploded");
  };
  const probe = startHostUtilization({ artifacts: home, intervalMs: 1000, gapMs: 10, exec });
  await new Promise(resolveWait => setTimeout(resolveWait, 150));
  await probe.stop();
  const entries = readFileSync(probe.stream, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const errors = entries.filter(entry => entry.kind === "sample-error");
  assert(errors.length >= 1, "the failure surfaces as an error entry");
  assert(errors[0].error.includes("top exploded"));
  assert(tops >= 1);
});
