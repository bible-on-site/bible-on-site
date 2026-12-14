import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";

const control = new Int32Array(workerData.control);
const results = [];
for (const file of workerData.files) {
  const content = createHash("sha256");
  for await (const chunk of createReadStream(file.path, { highWaterMark: 1024 * 1024 })) {
    if (Atomics.load(control, 0) !== 0) throw new Error("iOS bundle digest was cancelled.");
    content.update(chunk);
  }
  results.push([file.key, content.digest("hex")]);
}
parentPort.postMessage(results);
