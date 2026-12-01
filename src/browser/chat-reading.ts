import { normalizeTtsText } from "./tts-text.js";

// A listening section is one Speak job, not a model token budget. The worker
// still does its own lossless preflight; lexical acceptance isn't pronunciation.
export const CHAT_SECTION_LENGTH = 180;
const MAX_MESSAGE_LENGTH = 128 * 1024;
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

// Match complete backtick runs of the same length, even when a code span
// contains shorter runs. Unmatched delimiters remain technical text.
function omitCodeSpans(line: string): string {
  const runs = [...line.matchAll(/`+/g)];
  const next = new Map<number, number>();
  const closing: (number | undefined)[] = [];
  for (let i = runs.length - 1; i >= 0; i--) {
    const width = runs[i][0].length;
    closing[i] = next.get(width);
    next.set(width, i);
  }
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < runs.length; i++) {
    const end = closing[i];
    if (end === undefined) continue;
    parts.push(line.slice(start, runs[i].index), "(inline code omitted)");
    i = end;
    start = runs[i].index! + runs[i][0].length;
  }
  return parts.join("") + line.slice(start);
}

/** A bounded subset of common Markdown, not a renderer. Only paired emphasis
 * around prose and unambiguous layout marks are formatting. Don't strip arbitrary
 * punctuation from technical terms: e.g. C++, x_y and -3 are not C, xy and 3.
 * Nothing here resolves a URL, renders HTML or interprets a reply as a command.
 */
function inlineProse(line: string): string {
  return omitCodeSpans(line)
    .replace(/^ {0,3}(?:#{1,6}\s+|>\s+|[-*+]\s+(?!\s*\d))/, "")
    .replace(/~~([^~]+)~~/g, "(deleted text omitted)")
    .replace(/(!?)\[([^\[\]]*)\]\(([^()\s]+)\)/g, (_, image, label: string) =>
      image ? `${label} (image omitted)` : `${label} (link address omitted)`)
    .replace(/(?<![\w*])(\*{1,3})(?!\s)([^*]+?)(?<!\s)\1(?![\w*])/g, "$2")
    .replace(/(?<![\w_])(_{1,2})(?!\s)([^_]+?)(?<!\s)\1(?![\w_])/g, "$2");
}

const punctuationOnly = /^[;:,.!?()'"‘’“”…—–-]+$/;
function spokenWord(word: string): string {
  if (word.length <= CHAT_SECTION_LENGTH) {
    if (punctuationOnly.test(word)) {
      const punctuation = word.replace(/…/g, "...");
      if (punctuation.length <= CHAT_SECTION_LENGTH) return punctuation;
    } else {
      try {
        const normalized = normalizeTtsText(word);
        if (normalized.length <= CHAT_SECTION_LENGTH) return normalized;
      } catch { /* Explain this omission in the speech itself. */ }
    }
  }
  const suffix = word.match(/[.,:;!?]$/)?.[0] ?? "";
  const label = /^(?:https?:\/\/|www\.)/i.test(word) ? "link address" :
    /^(?:\S+[\\/]|[\\/])/.test(word) ? "path or technical text" : "text";
  return `(${label} omitted)${suffix}`;
}

function speakableLine(line: string): string {
  const words = inlineProse(line).match(/\S+/gu) ?? [];
  const parts: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const start = i;
    // Do not turn a separated minus/sign/range into a harmless pause before
    // a positive number (including across a later listening-section split).
    while (i + 1 < words.length &&
      ((/[-–—−+]$/.test(words[i]) && /^\d/.test(words[i + 1])) || (/\d$/.test(words[i]) && /^[-–—−+]/.test(words[i + 1])))) i++;
    parts.push(spokenWord(start === i ? words[i] : words.slice(start, i + 1).join(" ")));
  }
  return parts.join(" ");
}

/** Produce the complete, ordered exact spoken previews for an assistant entry.
 * Pass sections[i] unchanged to the playback controller; i+1 is Continue, never
 * replay from a guessed text offset. No prefix cut or hidden summary. The full
 * source remains in the host message. Refuse exceptional sizes before parsing.
 */
export function chatReadingSections(message: string): string[] {
  if (message.length > MAX_MESSAGE_LENGTH) throw new Error("This reply is too long to prepare for reading. Use the original chat text.");
  const sections: string[] = [];
  let fence: string | undefined;
  function emit(section: string) {
    if (!section) return;
    if (punctuationOnly.test(section.replaceAll(" ", ""))) sections.push("Punctuation omitted.");
    else sections.push(normalizeTtsText(section));
  }
  for (const line of message.split(/\r\n?|\n/)) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (delimiter && delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length && !delimiter[2].trim()) fence = undefined;
      continue;
    }
    if (delimiter) { sections.push("Code block omitted. See the message."); fence = delimiter[1]; continue; }
    for (const { segment } of sentences.segment(speakableLine(line))) {
      let section = "";
      // Omission phrases stay together so Continue never starts mid-notice.
      for (const [word] of segment.matchAll(/\((?:inline code|deleted text|image|link address|path or technical text|text) omitted\)[.,:;!?]?|\S+/g)) {
        if (section && section.length + 1 + word.length > CHAT_SECTION_LENGTH) { emit(section); section = ""; }
        section = section ? `${section} ${word}` : word;
      }
      emit(section);
    }
  }
  return sections;
}
