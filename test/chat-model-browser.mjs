// Opt-in desktop measurement. Real built chat UI, workers, cache, worklet and Web Audio;
// only the host, microphone input and assistant text are fixtures. Never opens a device.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { externalPath, sha256 } from "../scripts/speech-assets.mjs";
import { normalizeTranscript } from "./transcript-comparison.ts";

const [recognition, tts, synthetic] = await Promise.all(["VOICE_RECOGNITION_PACK_FILE", "VOICE_TTS_PACK_FILE", "VOICE_SYNTHETIC_SPEECH_FILE"].map(key => externalPath(process.env[key])));
const bytes = await readFile(synthetic);
assert.equal(sha256(bytes), "d6b4ff9ada8651954334a46c0e14685f3e6a82a5887975cf8531e95e2fe0075f", "only the fixed non-user English fixture is accepted");
const { text, pcm, sampleRate } = JSON.parse(bytes);
const executablePath = process.env.VOICE_BROWSER_EXECUTABLE;
assert.ok(executablePath, "supply installed Chromium/Edge; nothing is downloaded");
const fixture = await build({ entryPoints: ["test/chat-browser-fixture.ts"], bundle: true, write: false, format: "esm", platform: "browser", target: "es2022",
  plugins: [{ name: "use-built-plugin", setup(b) { b.onResolve({ filter: /^\.\.\/src\/browser\/index\.ts$/ }, () => ({ path: "/index.js", external: true })); } }] });
const files = new Map([["/", '<!doctype html><link rel="icon" href="data:,"><script type="module" src="/mount.js"></script>'],
  ["/mount.js", 'import {mountChat} from "/fixture.js"; window.chat = mountChat();'], ["/fixture.js", fixture.outputFiles[0].text]]);
for (const name of ["index", "recognition-worker", "recognition-worklet", "tts-bootstrap", "tts-worker"]) files.set(`/${name}.js`, await readFile(`dist/browser/${name}.js`));
const denied = [];
const server = createServer((req, res) => {
  if (!files.has(req.url) || req.method !== "GET") { denied.push(req.url); res.writeHead(404); res.end(); return; }
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src data:; style-src 'self' 'unsafe-inline'");
  res.setHeader("Content-Type", req.url === "/" ? "text/html" : "text/javascript"); res.end(files.get(req.url));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser, page;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: [], serviceWorkers: "block" });
  await context.route("**/*", route => {
    const u = new URL(route.request().url());
    if (u.origin === origin && files.has(u.pathname) && !u.search && route.request().method() === "GET") return route.continue();
    denied.push(u.href); return route.abort();
  });
  page = await context.newPage(); page.setDefaultTimeout(150_000);
  await page.goto(origin);
  await page.evaluate(({ pcm, sampleRate }) => {
    const marks = window.marks = [];
    const mark = (name, value) => marks.push({ name, time: performance.now(), value });
    document.addEventListener("click", e => { const target = e.composedPath()[0]; if (target instanceof HTMLButtonElement) mark(target.textContent.trim()); }, true);
    const replace = HTMLTextAreaElement.prototype.setRangeText;
    HTMLTextAreaElement.prototype.setRangeText = function (...args) { const result = replace.apply(this, args); mark("draft"); return result; };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) { if (args[0]?.type === "chunk") mark("request PCM"); return post.apply(this, args); };
    const start = AudioBufferSourceNode.prototype.start, stop = AudioBufferSourceNode.prototype.stop;
    let input, dest;
    AudioBufferSourceNode.prototype.start = function (...args) { const r = start.apply(this, args); if (this.context !== input) mark("playback start", this.buffer.duration); return r; };
    AudioBufferSourceNode.prototype.stop = function (...args) { const r = stop.apply(this, args); if (this.context !== input) mark("playback stop"); return r; };
    navigator.mediaDevices.getUserMedia = async () => {
      mark("synthetic capture"); input ??= new AudioContext(); await input.resume(); dest = input.createMediaStreamDestination(); return dest.stream;
    };
    window.emitSentence = async () => {
      const s = input.createBufferSource(); s.buffer = input.createBuffer(1, pcm.length, sampleRate); s.buffer.copyToChannel(Float32Array.from(pcm), 0);
      s.connect(dest); const ended = new Promise(resolve => { s.onended = resolve; }); s.start(); await ended; s.disconnect();
    };
  }, { pcm, sampleRate });
  const button = name => page.getByRole("button", { name, exact: true });
  const times = {};
  const sinceClick = async label => Math.round(await page.evaluate(label => performance.now() - marks.findLast(m => m.name === label).time, label));
  for (const [action, setup, label, file, submit, ready, close] of [
    ["Read reply aloud", "English playback setup", "Playback", tts, "Import playback pack", /Playback pack ready/, "Stop / close"],
    ["Dictate into chat", "English microphone setup", "Recognition", recognition, "Import recognition pack", /Local speech ready/, null],
  ]) {
    await button(action).click(); await page.getByText(setup, { exact: true }).click();
    await page.getByLabel(`${label} pack (.pivoice)`).setInputFiles(file); await button(submit).click();
    await page.getByRole("status").filter({ hasText: ready }).waitFor(); times[`${label} cold import to ready (ms)`] = await sinceClick(submit);
    if (close) await button(close).click();
  }
  const dictate = async turn => {
    await button("Record question").click(); await button("Finish dictation").waitFor();
    times[`${turn} Record to Finish control visible (ms)`] = await sinceClick("Record question");
    await page.evaluate(() => emitSentence()); await button("Finish dictation").click();
    await page.waitForFunction(() => document.querySelector("textarea").value.length > 0);
    const transcript = await page.getByLabel("Chat prompt").inputValue();
    assert.equal(normalizeTranscript(transcript), normalizeTranscript(text));
    times[`${turn} Finish to editable draft (ms)`] = Math.round(await page.evaluate(() => marks.findLast(m => m.name === "draft").time - marks.findLast(m => m.name === "Finish dictation").time));
  };
  await dictate("initial"); assert.equal(await page.evaluate(() => chat.sent.length), 0); await button("Send").click();
  await button("Read reply aloud").click(); assert.equal(await page.getByLabel("Spoken preview").innerText(), "Warning: check your backup.");
  await button("Read section").click(); await page.waitForFunction(() => marks.some(m => m.name === "playback start"));
  await button("Stop and dictate reply").click(); await button("Record question").waitFor();
  times["Interrupt to Record control visible (ms)"] = await sinceClick("Stop and dictate reply");
  assert.equal(await page.evaluate(() => marks.filter(m => m.name === "synthetic capture").length), 1, "interrupt never opens microphone");
  await dictate("post-interrupt"); assert.equal(await page.evaluate(() => chat.sent.length), 1);
  const marks = await page.evaluate(() => window.marks);
  const event = name => { const found = marks.filter(m => m.name === name); assert.equal(found.length, 1, name); return found[0]; };
  const started = event("playback start");
  times["Read after recognition to source.start (ms)"] = Math.round(started.time - event("Read section").time);
  times["Read to first chunk request incl. cache init/plan (ms)"] = Math.round(event("request PCM").time - event("Read section").time);
  times["Chunk request to source.start (ms)"] = Math.round(started.time - event("request PCM").time);
  times["First chunk audio (seconds)"] = started.value;
  times["Interrupt to source.stop (ms)"] = Math.round(event("playback stop").time - event("Stop and dictate reply").time);
  assert.deepEqual(denied, []);
  console.log(`PASS Chromium ${browser.version()}; desktop synthetic loop, not listening/device acceptance.\n${JSON.stringify(times, null, 2)}`);
} catch (error) {
  if (page) console.error(await page.getByRole("status").allTextContents(), "denied paths:", denied);
  throw error;
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
