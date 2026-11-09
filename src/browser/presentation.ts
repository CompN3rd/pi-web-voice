import type { PluginCapability, StylesheetIntegrationCapabilityV1 } from "@jmfederico/pi-web/plugin-api";
import { messages, type MessageId } from "./ui-messages.js";

// Localization is an optional public activation field added after our API4
// minimum. Keep this structural subset until the minimum declarations expose it.
export interface OptionalLocalization {
  readonly direction: "ltr" | "rtl";
  registerMessages(namespace: string, definitions: typeof messages): { t(id: MessageId, values?: Record<string, string | number>): string };
  subscribe(listener: () => void): () => void;
}
export interface VoicePresentation {
  readonly styles: StylesheetIntegrationCapabilityV1;
  readonly direction: "ltr" | "rtl";
  t(id: MessageId, values?: Record<string, string | number>): string;
  subscribe(listener: () => void): () => void;
}

export const stylesheetIntegration: PluginCapability<StylesheetIntegrationCapabilityV1> = {
  pluginId: "pi-web", id: "stylesheet-integration", version: 1,
  parse(value) {
    if (!value || typeof value !== "object" || !("registerRoot" in value) || typeof value.registerRoot !== "function"
      || !("subscribe" in value) || typeof value.subscribe !== "function"
      || !("createController" in value) || typeof value.createController !== "function") {
      throw new Error("Voice requires PI WEB 1.202610.5+ stylesheet integration v1");
    }
    return value as StylesheetIntegrationCapabilityV1;
  },
};

export function english(id: MessageId, values: Record<string, string | number> = {}): string {
  return messages[id].message.replace(/\{(\w+)\}/g, (token, key: string) => Object.hasOwn(values, key) ? String(values[key]) : token);
}

export function createPresentation(styles: StylesheetIntegrationCapabilityV1, localization?: OptionalLocalization): VoicePresentation {
  const localized = localization?.registerMessages("desk", messages);
  return {
    styles,
    get direction() { return localization?.direction ?? "ltr"; },
    t: (id, values) => localized?.t(id, values) ?? english(id, values),
    subscribe: listener => localization?.subscribe(listener) ?? (() => {}),
  };
}
