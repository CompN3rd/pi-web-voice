import assert from "node:assert/strict";
import test from "node:test";
import { CHAT_SECTION_LENGTH, chatReadingSections } from "../src/browser/chat-reading.js";
import { normalizeTtsText, planTtsText } from "../src/browser/tts-text.js";

test("a coding reply keeps the warning, failure and question around audible omissions", async () => {
  const sections = chatReadingSections([
    "**Warning:** Do **not** overwrite `src/x.ts`. Keep the old copy.",
    "", "```typescript", "throw new Error('not spoken');", "```", "",
    "Error: see logs/build.txt. Shall I retry?",
  ].join("\n"));
  assert.deepEqual(sections, ["Warning: Do not overwrite (inline code omitted).", "Keep the old copy.",
    "Code block omitted. See the message.", "Error: see (path or technical text omitted).", "Shall I retry?"]);
  for (const section of sections) {
    // Feed the exact preview through the real lexical/chunk planner; this is a
    // fake encoder, not inference, device latency or a listening assertion.
    const chunks = await planTtsText(section, async s => [0, ...Array.from(s, c => c.codePointAt(0)!), 0]);
    assert.equal(chunks.map(c => c.text).join(""), section);
  }
});

test("a larger fence can contain another fence; a missing closer never turns code into instructions", () => {
  assert.deepEqual(chatReadingSections("````md\r\n```\r\nRun this now.\r\n```\r\n````\r\nWhat next?"),
    ["Code block omitted. See the message.", "What next?"]);
  assert.deepEqual(chatReadingSections("Before.\n~~~sh\nsecret\n```"), ["Before.", "Code block omitted. See the message."]);
  assert.deepEqual(chatReadingSections("Read ``some ` nested ` code`` first."), ["Read (inline code omitted) first."]);
});

test("known Markdown retains prose; link destinations, images and deleted content are identified", () => {
  assert.deepEqual(chatReadingSections("# Results\n- Read the [build guide](https://site.test/x).\n> It’s __safe__ to _test_.\nDon’t ~~delete~~ **change** anything.\n![graph](./chart.png)"),
    ["Results", "Read the build guide (link address omitted).", "It's safe to test.", "Don't (deleted text omitted) change anything.", "graph (image omitted)"]);
  assert.deepEqual(chatReadingSections("Read https://site.test/x! What about C++?"),
    ["Read (link address omitted)!", "What about (text omitted)?"]);
});

test("do not hide unqualified signs, ranges, symbols or unsupported scripts to obtain pronounceable text", () => {
  for (const unsupported of ["+3", "-3", "- 3", "+ 3", "3-5", "3 – 5", "3 -5", "3- 5", "文", "😀", "a_b", "1.2.3", "9".repeat(16)]) {
    assert.deepEqual(chatReadingSections(`Warning: do not use ${unsupported}.`), ["Warning: do not use (text omitted)."], unsupported);
  }
  assert.deepEqual(chatReadingSections("Use 3.14 at 10:30. Is 1,234 enough?"), ["Use 3.14 at 10:30.", "Is 1,234 enough?"]);
  assert.deepEqual(chatReadingSections("Try 2 * 3 * 4."), ["Try 2 (text omitted) 3 (text omitted) 4."]);
});

test("Continue can reach the last sentence of a long reply; no prefix truncation or huge word-sized jobs", () => {
  const long = `${"Do not run it yet. ".repeat(90)}\n${"carefully ".repeat(50)}now.\n${"a.".repeat(510)}\nWhat do you think?`;
  const sections = chatReadingSections(long);
  assert.deepEqual(sections.slice(0, 90), Array(90).fill("Do not run it yet."));
  assert.equal(sections.slice(90, -2).join(" "), `${"carefully ".repeat(50)}now.`);
  assert.deepEqual(sections.slice(-2), ["(text omitted).", "What do you think?"]);
  assert.ok(sections.every(s => s.length <= CHAT_SECTION_LENGTH && s === normalizeTtsText(s)));
  assert.deepEqual(chatReadingSections("  \r\n "), []);
  assert.throws(() => chatReadingSections("x".repeat(131073)), /too long/);
});
