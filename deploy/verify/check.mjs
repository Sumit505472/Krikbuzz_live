// Node 22. Run only against the local verification overlay, before switching to TLS.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";

const base = "http://127.0.0.1:8080";
const origin = "https://localhost:8443";
const match = "/api/matches/demo";
async function get(path, code = 200, options = {}) {
  const res = await fetch(base + path, { ...options, redirect: "error", signal: AbortSignal.timeout(10000) });
  assert.equal(res.status, code, path);
  return res;
}
async function json(path, code, options) {
  const response = await get(path, code, options);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  if (response.ok) assert.equal(response.headers.get("cache-control"), "no-store");
  return response.json();
}
function post(path, data, token, code, headers = {}) {
  return json(path, code, {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...headers,
      ...(token && { authorization: "Bearer " + token }) },
    body: JSON.stringify(data),
  });
}

assert.deepEqual(await json("/api/health"), { status: "ok" });
assert.equal((await json("/api/ready")).status, "ready");
const shell = await (await get("/")).text();
assert.equal(await (await get("/match/demo")).text(), shell);
assert.match((await get("/api/not-found", 404)).headers.get("content-type"), /json/);
await get("/assets/missing.js", 404);
await get("/ws/invalid", 404);
for (const path of ["/index.html", "/sw.js", "/manifest.webmanifest"]) {
  assert.equal((await get(path)).headers.get("cache-control"), "no-cache");
}
for (const path of ["/inter.woff2", "/stadium.webp", "/krikbuzz.svg"]) await get(path);
const js = shell.match(/src="(\/assets\/[^"]+\.js)"/)[1];
const bundle = await get(js);
assert.match(bundle.headers.get("cache-control"), /immutable/);
assert.equal(bundle.headers.get("content-encoding"), "gzip");
assert.doesNotMatch(await bundle.text(), /localhost:5000|127\.0\.0\.1:5000|offline-test-only/);

const credentials = { email: randomUUID() + "@example.invalid", password: randomUUID() };
const { user } = await post("/api/auth/signup", { ...credentials, name: "Stack check" }, null, 201);
const login = await post("/api/auth/login", credentials, null, 200);
assert.equal(login.user.id, user.id);
assert.equal(login.user.role, "fan");
const { token } = login;
await post(match + "/simulate", {}, token, 403);
const head = await json(match);
const socket = new WebSocket(base.replace("http:", "ws:") + "/ws?matchId=demo&since=" + head.currentSeq);
try {
  const received = new Set();
  const frames = [];
  socket.onmessage = event => {
    const data = JSON.parse(event.data);
    if (data.type === "ball") frames.push(data.seq);
    received.add(data.type);
  };
  await once(socket, "open", { signal: AbortSignal.timeout(5000) });
  for (let attempt = 0; attempt < 3; attempt++) {
    const { innings, over, isOpen } = await json(match + "/predictions/current");
    if (isOpen) {
      const { prediction } = await post(match + "/predictions", { innings, over, bucket: "6-10" }, token, 201);
      assert.equal(prediction.over, over);
      break;
    }
    if (attempt === 2) throw Error("No open over. Repeat after innings transition.");
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  await post(match + "/chat", { text: "Stack check " + head.currentSeq }, token, 201);
  await post(match + "/chat", { text: "reject-test" }, token, 422);
  await json(match + "/leaderboard");
  await json(match + "/analytics");
  assert((await json(match + "/scorecard")).innings.length);
  const answer = await post(match + "/ai/ask", { question: "Analyse the match situation" }, null, 200);
  assert.equal(answer.source, "DETERMINISTIC");
  assert.match(answer.answer, /temporarily unavailable/i);
  // A new forged forwarding chain on each request must still hit the same limit.
  for (let i = 1; i <= 10; i++) {
    const result = await post(match + "/ask", { question: "What is the current score?" }, null, i === 10 ? 429 : 200,
      { "x-forwarded-for": "192.0.2." + i, "x-real-ip": "192.0.2." + i });
    if (i < 10) assert.deepEqual(Object.keys(result), ["answer"]);
  }
  const deadline = Date.now() + 12000;
  while (frames.length < 3 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
  assert(frames.length >= 3 && received.has("chat_message"));
  assert.deepEqual(frames, frames.map((_, i) => head.currentSeq + i + 1));
  const { balls } = await json(match + "/balls?since=" + head.currentSeq);
  assert.deepEqual(balls.slice(0, frames.length).map(ball => ball.seq), frames);
  console.log("HTTP, static assets, auth, prediction, chat, fallback, IP limit, WS and replay passed", frames);
} finally {
  socket.close();
}
