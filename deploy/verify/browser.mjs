// Use an isolated browser profile. The local certificate is self-signed.
import { createRequire } from "node:module";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
const { chromium, request } = createRequire(new URL("../local/package.json", import.meta.url))("playwright-core");
const origin = "https://localhost:8443";
const profile = await mkdtemp("deploy/local/chromium-");
const cert = new X509Certificate(await readFile("deploy/local/certs/live/localhost/fullchain.pem"));
const pin = createHash("sha256").update(cert.publicKey.export({ type: "spki", format: "der" })).digest("base64");
let context, page;
const frames = [], sockets = [];
async function open(offline) {
  context = await chromium.launchPersistentContext(profile, {
    args: ["--ignore-certificate-errors-spki-list=" + pin], headless: true,
    ...(process.env.BROWSER_CHANNEL && { channel: process.env.BROWSER_CHANNEL }),
  });
  await context.setOffline(offline);
  page = context.pages()[0];
  page.setDefaultTimeout(15000);
  page.on("websocket", ws => {
    sockets.push(ws.url());
    ws.on("framereceived", ({ payload }) => {
      const frame = JSON.parse(payload);
      if (frame.type === "ball") frames.push(frame.seq);
    });
  });
  await page.goto(origin, { waitUntil: "domcontentloaded" });
}
const visible = text => page.getByText(text, { exact: true }).first().waitFor();
const offline = () => visible("You're offline — showing the last saved scorecard.");
const tables = () => page.locator("#match-panel table").nth(1).waitFor();
async function saved(minimum = 0) {
  for (let i = 0; i < 100; i++) {
    const record = await page.evaluate(async () => {
      if (!(await indexedDB.databases()).some(db => db.name === "krikbuzz-public")) return null;
      return new Promise((resolve, reject) => {
        const open = indexedDB.open("krikbuzz-public");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const row = db.transaction("scorecards").objectStore("scorecards").get("demo");
          row.onerror = () => reject(row.error);
          row.onsuccess = () => resolve(row.result);
          db.close();
        };
      });
    });
    if (record && record.lastProcessedSeq >= minimum) return record;
    await wait(100);
  }
  throw Error("No synchronized scorecard");
}
try {
  await open(false);
  await visible("Connected");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const first = await saved();
  assert.equal(sockets.length, 1);
  const assets = await page.evaluate(async () => {
    const list = [];
    for (const key of await caches.keys()) {
      for (const req of await (await caches.open(key)).keys()) list.push(new URL(req.url).pathname);
    }
    return list;
  });
  assert(assets.includes("/index.html") && assets.includes("/stadium.webp"));
  assert(!assets.some(path => /^\/(api|ws)/.test(path)));
  assert(!/token|password|email|userId/.test(JSON.stringify(first)));
  await context.setOffline(true);
  await offline();
  await page.getByRole("tab", { name: "Scorecard", exact: true }).click();
  await tables();
  await page.reload({ waitUntil: "domcontentloaded" });
  await offline();
  await tables();
  const before = await saved();
  await context.close();
  frames.length = sockets.length = 0;
  await open(true);
  await offline();
  await tables();
  assert.deepEqual(await saved(), before);
  // APIRequestContext stays independent of page connectivity.
  const probe = await request.newContext({ ignoreHTTPSErrors: true });
  const api = async path => (await probe.get(origin + "/api/matches/demo" + path)).json();
  try {
    const seq = before.lastProcessedSeq;
    const deadline = Date.now() + 25000;
    while ((await api("")).currentSeq < seq + 4) {
      if (Date.now() > deadline) throw Error("Simulator stalled");
      await wait(250);
    }
    await context.setOffline(false);
    await visible("Connected");
    await tables();
    assert.deepEqual(sockets, ["wss://localhost:8443/ws?matchId=demo&since=" + seq]);
    assert(frames.length >= 4);
    assert.deepEqual(frames, frames.map((_, i) => seq + i + 1));
    // Compare at a stable sequence while the real simulator continues to advance.
    let compared = false;
    for (let i = 0; i < 10; i++) {
      const target = (await api("")).currentSeq;
      const latest = await saved(target);
      const card = await api("/scorecard");
      if (latest.lastProcessedSeq !== (await api("")).currentSeq) continue;
      assert.deepEqual(latest.card, card);
      compared = true;
      console.log({ assets: assets.length, before: seq, after: latest.lastProcessedSeq, sockets, frames });
      break;
    }
    assert(compared, "No stable scorecard boundary");
    assert.equal(sockets.length, 1);
  } finally { await probe.dispose(); }
} finally { await context?.close(); }
