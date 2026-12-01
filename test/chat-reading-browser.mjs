import assert from "node:assert/strict";

// Real action/controller, fake host/editor/model/audio. Source starts are not audible onset timings.
export async function chatReadingChecks(page, reset) {
  const button = name => page.getByRole("button", { name, exact: true });
  const fresh = async () => { await reset(); await page.evaluate(() => { fixture.unmount(); window.chat = fixture.mountChat(); }); };
  const dialog = page.getByRole("dialog", { name: "Read reply aloud" });
  const dictation = page.getByRole("dialog", { name: "Dictate into chat" });
  const open = async () => { await button("Read reply aloud").click(); await dialog.waitFor(); };
  const preview = dialog.getByLabel("Spoken preview");
  let checks = 0;
  await fresh();
  for (const role of ["user", "tool", "system", "skill", "bash"]) {
    assert.equal(await page.evaluate(role => { chat.message.role = role; return chat.visible(); }, role), false);
  }
  await page.evaluate(async () => {
    chat.message.role = "assistant";
    await chat.invokeRead({ session: { id: "chat-b", pending: false, archived: false } });
    await chat.invokeRead({ workspace: { id: "other-workspace", projectId: "project" } });
    await chat.invokeRead({ machine: { id: "not-local" } });
  });
  assert.equal(await dialog.count(), 0); checks++;

  await open(); assert.equal(await page.evaluate(() => fixture.stats.ttsPreparations + fixture.stats.audioContexts), 0);
  const expected = ["Warning: check your backup.", "Code block omitted. See the message.", "Did the check pass?"];
  for (let i = 0; i < expected.length; i++) {
    assert.equal(await preview.innerText(), expected[i]);
    await button(i ? "Continue reading" : "Read section").click();
    await page.waitForFunction(count => fixture.stats.spoken.length === count, i + 1);
    assert.equal(await button("Stop / close").isVisible(), true);
    assert.equal(await preview.innerText(), expected[i]);
    await page.evaluate(() => fixture.endSpeech());
  }
  await dialog.getByText("End of reply.").waitFor();
  assert.deepEqual(await page.evaluate(() => fixture.stats.ttsPlans), expected);
  assert.deepEqual(await page.evaluate(() => [fixture.stats.ttsPreparations, ...fixture.stats.resumedInGesture]), [1, true, true, true]); checks++;

  // Recognition → text Send → local reading → interrupt → reply into the same prompt.
  await fresh(); await button("Dictate into chat").click(); await button("Record question").click(); await button("Finish dictation").click();
  await button("Send").click(); await open(); await button("Read section").click();
  await page.waitForFunction(() => fixture.stats.spoken.length === 1);
  await page.evaluate(() => { fixture.stats.pendingClose = true; }); await button("Stop and dictate reply").click();
  assert.deepEqual(await page.evaluate(() => [fixture.stats.speechCancels, fixture.stats.terminations, fixture.stats.ttsTerminations, fixture.stats.captures]), [1, 1, 1, 1]);
  assert.equal(await dictation.count(), 0);
  await page.evaluate(() => fixture.resolveClose()); await dictation.waitFor();
  assert.equal(await page.evaluate(() => fixture.stats.captures), 1);
  await button("Record question").click(); await button("Finish dictation").click(); await dictation.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => [chat.sent.length, fixture.stats.preparations, fixture.stats.instructions]), [1, 2, 0]);
  assert.equal(await page.getByLabel("Chat prompt").inputValue(), "Dictated instruction, never automatic approval"); checks++;

  for (const [phase, fence] of [["TtsPrepare", "off"], ["TtsPrepare", "hidden"], ["Chunk", "aba"], ["Chunk", "route"], ["Plan", "lifetime"], ["Chunk", "replacement"]]) {
    await fresh(); await open(); await page.evaluate(phase => { fixture.stats[`pending${phase}`] = true; }, phase);
    await button("Read section").click(); await page.waitForFunction(phase => phase === "TtsPrepare" ? fixture.stats.ttsPreparations : phase === "Chunk" ? fixture.stats.ttsChunks : fixture.stats.ttsPlans.length, phase);
    if (fence === "off") await button("Stop / close").click();
    else await page.evaluate(async fence => {
      if (fence === "hidden") { fixture.setHidden(true); fixture.setHidden(false); }
      if (fence === "aba") { chat.select("chat-b"); chat.select("chat-a"); }
      if (fence === "route") history.pushState(null, "", "#other-view");
      if (fence === "lifetime") chat.abort();
      if (fence === "replacement") { chat.message.entryId = "entry-2"; chat.message.text = "Second message."; await chat.invokeRead(); }
    }, fence);
    await page.evaluate(async phase => { fixture[`resolve${phase}`](); await new Promise(requestAnimationFrame); }, phase);
    if (fence === "replacement") assert.equal(await preview.innerText(), "Second message.");
    else assert.equal(await dialog.count(), 0);
    assert.deepEqual(await page.evaluate(() => [fixture.stats.spoken.length, fixture.stats.audioCloses, fixture.stats.ttsTerminations]), [0, 1, 1]); checks++;
  }
  await fresh(); await open(); await button("Read section").click(); await page.waitForFunction(() => fixture.stats.spoken.length);
  await page.evaluate(() => { fixture.stats.pendingClose = true; }); await button("Stop and dictate reply").click();
  await page.evaluate(async () => { chat.select("chat-b"); chat.select("chat-a"); fixture.resolveClose(); await new Promise(requestAnimationFrame); });
  assert.equal(await dictation.count(), 0); assert.equal(await page.evaluate(() => fixture.stats.captures), 0); checks++;

  await fresh(); await open(); await dialog.getByText("English playback setup").click();
  const choosing = page.waitForEvent("filechooser"); await dialog.getByLabel("Playback pack (.pivoice)").click();
  await page.evaluate(() => fixture.setHidden(true));
  await (await choosing).setFiles({ name: "fixture.pivoice", mimeType: "application/octet-stream", buffer: Buffer.from("PIVOICE1") });
  await page.evaluate(() => fixture.setHidden(false)); assert.deepEqual(await page.evaluate(() => fixture.stats.ttsAcquisitions), []);
  await button("Import playback pack").click(); await dialog.getByText(/Playback pack ready/).waitFor();
  assert.deepEqual(await page.evaluate(() => fixture.stats.ttsAcquisitions), [{ source: "import", bytes: 8 }]);
  assert.equal(await page.evaluate(() => fixture.stats.audioContexts), 0); checks++;
  return checks;
}
