import { chromium } from "playwright-core";
import { build } from "esbuild";
import assert from "node:assert/strict";
import { resolve } from "node:path";

// Exercise the packaged UI, real worklet and Chromium's synthetic microphone.
// This fixture deliberately provides no model, credential, network or Send API.
const lit = await build({ stdin: { contents: 'export {html, svg, render} from "lit";', resolveDir: process.cwd() },
  bundle: true, format: "esm", write: false });
const browser = await chromium.launch({ executablePath: process.env.VOICE_BROWSER_EXECUTABLE || chromium.executablePath(),
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  const errors = [], outside = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === "http://localhost") {
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<textarea aria-label="Draft"></textarea><button id="open">Dictate reply</button><main></main>' });
      if (url.pathname === "/plugin.js") return route.fulfill({ path: resolve("dist/browser/index.js"), contentType: "text/javascript" });
      if (url.pathname === "/lit.js") return route.fulfill({ body: lit.outputFiles[0].text, contentType: "text/javascript" });
    }
    outside.push(url.origin); return route.abort();
  });
  await page.goto("http://localhost/");
  await page.evaluate(async () => {
    const { default: plugin } = await import("/plugin.js");
    const { html, svg, render } = await import("/lit.js");
    const machine = { id: "remote", name: "Aura", kind: "remote" };
    const workspace = { id: "w", projectId: "p", path: "/test", isMain: true, label: "Test" };
    const session = { id: "s", archived: false, pending: false, busy: false, cwd: "/test" };
    const state = { mainView: "chat", selectedMachine: machine, selectedWorkspace: workspace, selectedSession: session };
    const listeners = new Set(), lifetime = new AbortController();
    const api = plugin.activate({ html, svg, apiVersion: 4, pluginId: "voice", runtimePluginId: "voice",
      signal: new AbortController().signal, lifetimeSignal: lifetime.signal,
      selection: { getSnapshot: () => structuredClone(state), subscribe: f => { listeners.add(f); return () => listeners.delete(f); } } });
    const input = document.querySelector("textarea");
    const test = window.test = { opens: 0, inserts: 0, calls: 0, tracks: [], packets: 0, finishes: 0, closed: 0, mode: "ok", errors: [] };
    const media = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      test.calls++;
      if (test.mode === "denied") throw new Error("private");
      const stream = await media(constraints); test.tracks.push(...stream.getTracks()); return stream;
    };
    const prompt = { getText: () => input.isConnected ? input.value : "", getSelection: () => input.isConnected && input.selectionStart !== input.selectionEnd ? { start: 0, end: 1, text: "x" } : null,
      insertText(text) { if (!input.isConnected) return; test.inserts++; input.setRangeText(text, input.selectionStart, input.selectionEnd, "end"); input.focus(); } };
    const peer = { async openChannel(op, data, { signal, onData }) {
      test.opens++;
      if (op !== "dictate" || JSON.stringify(data) !== JSON.stringify({ sessionId: session.id })) test.errors.push("wrong target");
      let seq = 0, complete;
      const closed = new Promise(resolve => { complete = resolve; });
      signal.addEventListener("abort", () => { test.closed++; complete({}); });
      return { closed, close() { complete({}); }, send(event) {
        if (signal.aborted) test.errors.push("late send");
        if (event.type === "start") {
          test.ready = () => onData({ type: "ready" });
          if (test.mode !== "slow") queueMicrotask(test.ready);
          return;
        }
        if (event.seq !== seq) test.errors.push("order");
        if (event.type === "audio") {
          const bytes = atob(event.pcm).length;
          if (!bytes || bytes % 2 || bytes > 12000) test.errors.push("audio size");
          test.packets++; seq++; return;
        }
        if (event.type !== "finish" || !seq) test.errors.push("invalid commit");
        test.finishes++;
        test.complete = () => onData({ type: "result", text: "Hello from Aura" });
        if (test.mode !== "hold") queueMicrotask(test.complete);
      } };
    } };
    const context = { prompt, peer, session, machine, workspace, message: { role: "assistant", entryId: "e", text: "Private message" } };
    const action = api.contributions.messageActions[0];
    if (!action.visible(context)) throw Error("Missing action");
    document.querySelector("#open").onclick = () => action.run(context);
    test.navigate = () => { session.id = "another"; for (const f of listeners) f(structuredClone(state)); };
    test.chips = [];
    test.enableChips = () => { prompt.setChip = chip => { test.chips.push(chip); if (test.mode === "uncertain") throw Error("private"); }; };
    test.mount = value => { if (value) document.body.prepend(input); else input.remove(); };
    test.panel = () => {
      const panel = api.contributions.workspacePanels[0];
      const palette = api.contributions.actions[0];
      palette.run({ state, selectWorkspaceTool(value) { test.tool = value; } });
      render(panel.render({ prompt, peer, machine, workspace, state, host: { requestRender() {} } }), document.querySelector("main"));
    };
    test.dispose = () => lifetime.abort();
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const draft = page.getByLabel("Draft", { exact: true });
  const open = async () => { await page.locator("#open").click(); await dialog.waitFor(); };
  const record = async () => {
    const packets = await page.evaluate(() => test.packets);
    await button("Record").click();
    await page.waitForFunction(count => test.packets > count, packets, { timeout: 5000 }).catch(async e => {
      throw Error(`${e.message}: ${await dialog.innerText()}`);
    });
  };
  const counts = () => page.evaluate(() => ({
    calls: test.calls, opens: test.opens, closed: test.closed, finishes: test.finishes,
    inserts: test.inserts, liveTracks: test.tracks.filter(t => t.readyState === "live").length,
  }));
  const expectDelta = async (before, expected) => {
    const after = await counts();
    for (const [key, delta] of Object.entries(expected)) assert.equal(after[key] - before[key], delta, key);
    assert.equal(after.liveTracks, 0, "microphone released");
  };
  let baseline = await counts();
  await draft.fill("Before "); await open();
  assert.match(await dialog.innerText(), /OpenAI/);
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  assert.equal(await page.evaluate(() => test.calls), 0);
  await record(); await button("Finish").click(); await dialog.waitFor({ state: "hidden" });
  assert.equal(await draft.inputValue(), "Before Hello from Aura");
  await expectDelta(baseline, { calls: 1, opens: 1, closed: 1, finishes: 1, inserts: 1 });
  baseline = await counts();
  await open(); await record(); await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
  await expectDelta(baseline, { opens: 1, closed: 1, finishes: 0, inserts: 0 });
  baseline = await counts();
  await page.evaluate(() => { test.mode = "denied"; }); await open(); await button("Record").click();
  await page.getByText(/Microphone unavailable/).waitFor();
  await button("Cancel").click();
  await expectDelta(baseline, { calls: 1, opens: 0, finishes: 0, inserts: 0 });
  await page.evaluate(() => { test.mode = "hold"; }); await open(); await record(); await button("Finish").click();
  await page.evaluate(() => { document.querySelector("textarea").value = "Changed"; test.complete(); });
  await button("Copy transcript").waitFor(); assert.equal(await draft.inputValue(), "Changed"); await button("Cancel").click();
  await page.evaluate(() => { test.panel(); test.mount(false); test.mode = "ok"; });
  assert.match(await page.evaluate(() => test.tool), /dictation/);
  await button("Dictate into chat").click(); await dialog.waitFor();
  assert.match(await dialog.innerText(), /copy the transcript/);
  await record(); await button("Finish").click(); await button("Copy transcript").waitFor();
  assert.equal(await page.getByLabel("Transcript", { exact: true }).inputValue(), "Hello from Aura");
  await button("Cancel").click(); await page.evaluate(() => test.mount(true));
  assert.equal(await draft.inputValue(), "Changed");
  await open(); await record(); await page.evaluate(() => window.dispatchEvent(new Event("pagehide"))); await dialog.waitFor({ state: "hidden" });
  // Simulate pushState without a navigation callback. Release pre-roll in
  // the same JS turn, before even a 1 ms polling fence could run.
  const before = await page.evaluate(() => {
    Object.defineProperty(window, "navigation", { value: undefined, configurable: true });
    test.mode = "slow"; test.ready = undefined; return test.packets;
  });
  await open(); await button("Record").click();
  await page.waitForFunction(() => !!test.ready);
  await page.getByText("0:01", { exact: true }).waitFor();
  await page.evaluate(() => { history.pushState({}, "", "?view=workspace"); test.ready(); test.mode = "hold"; });
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => test.packets), before);
  await page.evaluate(() => { test.enableChips(); test.mode = "ok"; test.mount(false); });
  await button("Dictate into chat").click(); await dialog.waitFor();
  assert.ok(await page.getByLabel("Attach to prompt").isChecked());
  await record(); await button("Finish").click(); await button("Attach transcript").waitFor();
  assert.deepEqual(await page.evaluate(() => test.chips), []);
  await button("Attach transcript").click(); await dialog.waitFor({ state: "hidden" });
  await page.evaluate(() => { test.mount(true); test.mode = "uncertain"; });
  await open(); await record(); await button("Finish").click(); await button("Attach transcript").click();
  await button("Copy transcript").waitFor(); await button("Cancel").click();
  const chips = await page.evaluate(() => test.chips);
  assert.equal(chips.length, 2); assert.notEqual(chips[0].id, chips[1].id);
  assert.equal(chips[0].text, "Hello from Aura"); assert.equal(chips[0].label, "Voice transcript");
  baseline = await counts();
  await page.evaluate(() => { test.mode = "hold"; });
  await open(); await page.getByLabel("Attach to prompt").uncheck(); await record(); await button("Finish").click();
  await page.evaluate(() => { test.navigate(); test.complete(); });
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await draft.inputValue(), "Changed");
  await expectDelta(baseline, { opens: 1, closed: 1, finishes: 1, inserts: 0 });
  baseline = await counts();
  await open(); await record(); await page.evaluate(() => test.dispose());
  await dialog.waitFor({ state: "hidden" });
  await expectDelta(baseline, { opens: 1, closed: 1, finishes: 0, inserts: 0 });
  assert.deepEqual(await page.evaluate(() => test.errors), []);
  assert.deepEqual(errors, []); assert.deepEqual(outside, []);
  console.log("Browser passed: packaged dialog, worklet, synthetic mic, editable draft, denial, cancellation, panel, stale result");
} finally { await browser.close(); }
