import assert from "node:assert/strict";

export async function chatDictationChecks(page, reset) {
  const button = name => page.getByRole("button", { name, exact: true });
  const dlg = page.getByRole("dialog", { name: "Dictate into chat" });
  const prompt = page.getByLabel("Chat prompt");
  const fresh = async () => { await reset(); await page.evaluate(() => { fixture.unmount(); window.chat = fixture.mountChat(); }); };
  const open = async () => { await button("Dictate into chat").click(); await dlg.waitFor(); };
  const record = async () => { await button("Record question").click(); await button("Finish dictation").waitFor(); };
  const finish = async () => { await button("Finish dictation").click(); await dlg.waitFor({ state: "hidden" }); };
  let checks = 0;
  await fresh(); await prompt.fill("Context:"); await open();
  assert.equal(await page.evaluate(() => fixture.stats.captures + fixture.stats.preparations), 0);
  await record(); await finish();
  assert.equal(await prompt.inputValue(), "Context: Dictated instruction, never automatic approval");
  assert.deepEqual(await page.evaluate(() => [chat.sent.length, fixture.stats.instructions, fixture.stats.stops]), [0, 0, 1]);
  await button("Send").click(); assert.equal(await page.evaluate(() => chat.sent.length), 1);
  await open(); await record(); await finish();
  assert.equal(await page.evaluate(() => fixture.stats.preparations), 1); checks++;

  // Selection replacement is destructive; preserve it even on the first recording.
  await fresh(); await prompt.fill("Do not replace"); await prompt.evaluate(e => e.setSelectionRange(0, 3));
  await open(); await button("Record question").click(); await dlg.getByText(/Deselect the prompt/).waitFor();
  assert.equal(await page.evaluate(() => fixture.stats.captures), 0); checks++;

  for (const fence of ["hidden", "off", "aba", "route", "lifetime"]) {
    await fresh(); await open(); await page.evaluate(() => { fixture.stats.pendingTranscript = true; });
    await record(); await button("Finish dictation").click(); await page.waitForFunction(() => fixture.stats.transcriptions === 1);
    if (fence === "off") await dlg.getByRole("button", { name: "Cancel / voice off" }).click();
    else await page.evaluate(f => {
      if (f === "hidden") { fixture.setHidden(true); fixture.setHidden(false); }
      if (f === "aba") { chat.select("chat-b"); chat.select("chat-a"); }
      if (f === "route") history.pushState(null, "", "#other-view");
      if (f === "lifetime") chat.abort();
    }, fence);
    await page.evaluate(async () => { fixture.resolveTranscript(); await new Promise(requestAnimationFrame); });
    assert.equal(await prompt.inputValue(), ""); assert.equal(await dlg.count(), 0);
    assert.deepEqual(await page.evaluate(() => [chat.sent.length, fixture.stats.stops, fixture.stats.terminations]), [0, 1, 1]); checks++;
  }
  await fresh(); await open(); await page.evaluate(() => { fixture.stats.pendingPrepare = true; });
  await button("Record question").click(); await page.waitForFunction(() => fixture.stats.preparations === 1);
  await page.keyboard.press("Escape"); await dlg.waitFor({ state: "hidden" });
  await page.evaluate(async () => { fixture.resolvePrepare(); await new Promise(requestAnimationFrame); });
  assert.equal(await page.evaluate(() => fixture.stats.captures), 0); checks++;

  await fresh(); await prompt.fill("Before"); await open(); await record();
  await prompt.evaluate(e => { e.value = "Restored while recording"; });
  await button("Finish dictation").click(); await dlg.getByText(/Prompt changed/).waitFor();
  assert.equal(await prompt.inputValue(), "Restored while recording"); checks++;

  await fresh(); await open(); await record(); await page.evaluate(() => chat.unmountPrompt());
  await button("Finish dictation").click(); await dlg.getByText(/Could not confirm insertion/).waitFor();
  assert.equal(await dlg.locator("pre").innerText(), "Dictated instruction, never automatic approval"); checks++;

  await fresh(); await open(); await dlg.getByText("English microphone setup").click();
  const choosing = page.waitForEvent("filechooser"); await dlg.getByLabel("Recognition pack (.pivoice)").click();
  await page.evaluate(() => fixture.setHidden(true));
  await (await choosing).setFiles({ name: "fixture.pivoice", mimeType: "application/octet-stream", buffer: Buffer.from("PIVOICE1") });
  await page.evaluate(() => fixture.setHidden(false)); assert.deepEqual(await page.evaluate(() => fixture.stats.acquisitions), []);
  await button("Import recognition pack").click(); await dlg.getByText(/Local speech ready/).waitFor();
  assert.deepEqual(await page.evaluate(() => fixture.stats.acquisitions), [{ source: "import", bytes: 8 }]);
  assert.equal(await page.evaluate(() => fixture.stats.captures), 0); checks++;
  return checks;
}
