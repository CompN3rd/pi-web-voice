import test from "node:test";
import assert from "node:assert/strict";
import { createPresentation, english, stylesheetIntegration, type OptionalLocalization } from "../src/browser/presentation.ts";
import { messages, type MessageId } from "../src/browser/ui-messages.ts";
import type { StylesheetIntegrationCapabilityV1 } from "@jmfederico/pi-web/plugin-api";

const styles: StylesheetIntegrationCapabilityV1 = {
  registerRoot: () => () => {}, subscribe: () => () => {}, createController: () => {},
};
test("presentation requires the public stylesheet v1 contract", () => {
  assert.equal(stylesheetIntegration.pluginId, "pi-web");
  assert.equal(stylesheetIntegration.id, "stylesheet-integration");
  assert.equal(stylesheetIntegration.version, 1);
  assert.equal(stylesheetIntegration.parse(styles), styles);
  for (const value of [null, {}, { registerRoot() {} }, { ...styles, subscribe: 1 }]) {
    assert.throws(() => stylesheetIntegration.parse(value));
  }
});
test("minimum-host presentation has explicit English fallback and inert substitutions", () => {
  const ui = createPresentation(styles);
  assert.equal(ui.direction, "ltr");
  assert.equal(ui.t("approve"), "Approve exact instruction");
  assert.equal(ui.t("replyHeading", { number: 2 }), "Reply to worker 2");
  assert.equal(ui.t("selectedRecognition", { name: "<script>bad</script>{bytes}", bytes: 7 }), "Selected <script>bad</script>{bytes} (7 bytes). Selecting a file has not imported it.");
  assert.equal(ui.styles, styles);
  ui.subscribe(() => assert.fail("No locale events on the minimum host"))();
  for (const id of Object.keys(messages) as MessageId[]) {
    assert.ok(english(id).length > 0);
    assert.ok(messages[id].description.length > 0);
  }
});
test("localization registers source messages, updates live, and releases observers", () => {
  let locale = "en", released = 0;
  const listeners = new Set<() => void>();
  const localization: OptionalLocalization = {
    get direction() { return locale === "ar" ? "rtl" : "ltr"; },
    registerMessages(namespace, definitions) {
      assert.equal(namespace, "desk"); assert.equal(definitions, messages);
      return { t: (id, values) => locale === "ar" && id === "approve" ? "موافقة" : english(id, values) };
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); released++; }; },
  };
  const ui = createPresentation(styles, localization);
  let changes = 0;
  const unsubscribe = ui.subscribe(() => changes++);
  locale = "ar"; for (const listener of listeners) listener();
  assert.equal(ui.direction, "rtl"); assert.equal(changes, 1);
  assert.equal(ui.t("approve"), "موافقة");
  assert.equal(ui.t("replyHeading", { number: 3 }), "Reply to worker 3");
  unsubscribe(); assert.equal(listeners.size, 0); assert.equal(released, 1);
});
