import { execFile } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Host-utilization evidence for fleet-efficiency work: the xcode hosts are
// small and their CPU is contested, so every remediation that claims capacity
// back (indexing, logging, launch cost) proves it in this stream. The first
// profile already settled the in-runner parallelism question — zero idle
// across the whole suite means a second simulator cannot overlap one shard's
// Appium round trips on the same host. top's first sample is a since-boot
// average, so every iteration discards it and keeps only the interval sample
// (-l 2). Parsing is tolerant: a malformed report is skipped rather than
// killing the pilot's diagnostic stream.
const CPU_USAGE = /CPU usage: ([\d.]+)% user, ([\d.]+)% sys, ([\d.]+)% idle/g;
const LOAD_AVG = /Load Avg: ([\d.]+), ([\d.]+), ([\d.]+)/;
// Rows start with the numeric PID and their first three fields are pid,
// command, cpu in either column layout; trailing columns (or their absence
// when -stats pins only three) are irrelevant. The column header survives
// because PID is not numeric.
const PROCESS_ROW = /^(\d+)\s+(\S+)\s+([\d.]+)(?:\s|$)/;

export function parseTopReport(report) {
  const usageMatches = [...report.matchAll(CPU_USAGE)];
  if (usageMatches.length === 0) return null;
  const usage = usageMatches[usageMatches.length - 1];
  const loadMatch = report.match(LOAD_AVG);
  // The process table follows the last CPU-usage header block. -stats pins
  // the columns to PID COMMAND %CPU so a command with spaces cannot shift
  // the count, and -n keeps only the first rows regardless of system noise.
  const tail = report.slice(report.lastIndexOf(usage[0]));
  const processes = [];
  for (const line of tail.split("\n")) {
    const row = line.trim().match(PROCESS_ROW);
    if (row) {
      processes.push({ pid: Number(row[1]), name: row[2], cpu: Number(row[3]) });
    }
  }
  return {
    user: Number(usage[1]),
    sys: Number(usage[2]),
    idle: Number(usage[3]),
    loadAvg: loadMatch ? [Number(loadMatch[1]), Number(loadMatch[2]), Number(loadMatch[3])] : null,
    processes,
  };
}

async function hardwareFacts(exec) {
  const read = async (sysctlKey) => {
    try {
      const { stdout } = await exec("/usr/sbin/sysctl", ["-n", sysctlKey]);
      return stdout.trim();
    } catch {
      return null;
    }
  };
  const [cores, memoryBytes, model] = await Promise.all([
    read("hw.ncpu"), read("hw.memsize"), read("hw.model"),
  ]);
  return {
    cores: cores == null ? null : Number(cores),
    memoryBytes: memoryBytes == null ? null : Number(memoryBytes),
    model,
  };
}

// Samples host CPU for the whole pilot: boot, install, session and every
// scenario, so the per-phase utilization question is answerable from one
// artifact. Each iteration spans seconds of measurement (-s) and then idles
// for the gap, so the probe itself costs little of one core. The probe never
// fails the run: sampling errors land in the stream as entries and the loop
// continues.
export function startHostUtilization({ artifacts, intervalMs = 4000, gapMs = 6000, exec } = {}) {
  if (!artifacts) throw new Error("startHostUtilization requires the artifacts directory.");
  const stream = resolve(artifacts, "host-utilization.jsonl");
  const runExec = exec ?? ((file, args) =>
    new Promise((resolveExec, rejectExec) => {
      execFile(file, args, { timeout: intervalMs + 15000 }, (error, stdout, stderr) => {
        if (error) {
          rejectExec(Object.assign(error, { stderr }));
        } else {
          resolveExec({ stdout, stderr });
        }
      });
    }));
  writeFileSync(stream, "");
  let stopped = false;
  const record = (entry) => {
    try {
      appendFileSync(stream, `${JSON.stringify(entry)}\n`);
    } catch {
      // The artifact stream is diagnostic-only; a write failure must not
      // take the measurement loop down with it.
    }
  };
  const sampleSeconds = Math.max(1, Math.round(intervalMs / 1000));
  const loop = (async () => {
    record({ kind: "hardware", at: new Date().toISOString(), ...(await hardwareFacts(runExec)) });
    while (!stopped) {
      const at = new Date().toISOString();
      try {
        const { stdout } = await runExec("/usr/bin/top",
          ["-l", "2", "-n", "12", "-o", "cpu", "-s", String(sampleSeconds), "-stats", "pid,command,cpu"]);
        const parsed = parseTopReport(stdout);
        record(parsed == null
          ? { kind: "sample-error", at, error: "top report had no CPU usage line" }
          : { kind: "sample", at, ...parsed });
      } catch (error) {
        record({ kind: "sample-error", at, error: String(error?.message ?? error) });
      }
      if (stopped) break;
      await new Promise((resolveWait) => setTimeout(resolveWait, gapMs));
    }
  })();
  return {
    stream,
    stop: async () => {
      stopped = true;
      await loop.catch(() => {});
    },
  };
}
