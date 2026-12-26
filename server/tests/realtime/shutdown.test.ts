import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const run = promisify(execFile);

// Vitest isolates test files and can mask a dangling socket. A child process
// has to close its own event loop before execFile resolves.
it.each(["fanout", "reconnect"])("drains %s smoke resources and exits naturally", async (script) => {
  const { stdout } = await run(process.execPath, [
    "--import", "tsx", "--input-type=module", "--eval", `
      await import("./tests/setup.ts");
      const { getCommentaryQueue } = await import("./src/queue/commentary.queue.ts");
      const { getSummaryQueue } = await import("./src/queue/summary.queue.ts");
      await Promise.all([getCommentaryQueue().waitUntilReady(), getSummaryQueue().waitUntilReady()]);
      await import("./tests/realtime/${script}.smoke.ts");
    `,
  ], { timeout: 30_000, windowsHide: true });
  expect(stdout).toContain(script === "fanout" ? '"receivedEvents": 500' : '"receivedUnique": 1500');
}, 35_000);
