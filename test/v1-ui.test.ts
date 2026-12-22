import assert from "node:assert/strict";
import test from "node:test";
import type { PluginPromptEditor } from "@jmfederico/pi-web/plugin-api";
import { insertTranscript } from "../src/v1/browser.ts";

function editor(initial: string, cursor = initial.length) {
  let value = initial;
  const prompt: PluginPromptEditor = {
    getText: () => value,
    getSelection: () => null,
    insertText: text => { value = value.slice(0, cursor) + text + value.slice(cursor); },
  };
  return prompt;
}

test("insertTranscript accepts a single insertion at the host cursor, including repeated text", () => {
  for (const [before, cursor, text, expected] of [
    ["", 0, "Hello", "Hello"],
    ["Hello", 5, "world", "Helloworld"],
    ["Hello ", 6, "there", "Hello there"],
    ["Hi  Bob", 3, "again", "Hi again Bob"],
    ["Hi Bob", 3, "again ", "Hi again Bob"],
    ["go go go", 2, " go", "go go go go"],
  ] as const) {
    const prompt = editor(before, cursor);
    assert.equal(insertTranscript(prompt, before, text), "inserted");
    assert.equal(prompt.getText(), expected);
  }
});

test("insertTranscript does not edit a changed draft or replace a selection", () => {
  const prompt = editor("restored");
  assert.equal(insertTranscript(prompt, "old", "speech"), "changed");
  prompt.getSelection = () => ({ start: 0, end: 4, text: "rest" });
  assert.equal(insertTranscript(prompt, "restored", "speech"), "changed");
  assert.equal(prompt.getText(), "restored");
});

test("insertTranscript treats missing editor, unrelated edits and post-write exceptions as uncertain without retry", () => {
  for (const mode of ["unmounted", "mutation", "throw"]) {
    const before = mode === "unmounted" ? "" : "A";
    const prompt = editor(before);
    let writes = 0;
    const insert = prompt.insertText;
    prompt.insertText = text => {
      writes++;
      if (mode === "unmounted") return;
      insert(text);
      if (mode === "throw") throw new Error("post-write failure");
      prompt.getText = () => `B${text}`;
    };
    assert.equal(insertTranscript(prompt, before, "speech"), "uncertain");
    assert.equal(writes, 1);
  }
});
