/**
 * Intent and language detection for SARATHI.
 *
 * Spoken input arrives through speech-to-text, so it is often stuttered
 * ("can can you can you hear me"), repeated ("Hello. Hello.") or cut short.
 * Matching is therefore done on a cleaned, de-duplicated form of the text.
 */

export type DetectedLanguage = "en" | "kn";
export type QueryIntent = "greeting" | "identity" | "conversational" | "rag_query";
export type ConversationalKind = "mic_check" | "smalltalk" | "thanks" | "goodbye" | null;

export interface ProcessedQuery {
  original: string;
  detectedLanguage: DetectedLanguage;
  intent: QueryIntent;
  conversationalKind: ConversationalKind;
}

const ZERO_WIDTH = /[​-‍﻿]/g;

export function isKannadaScript(text: string): boolean {
  return /[ಀ-೿]/.test(text);
}

const TRANSLITERATED_KANNADA =
  /\b(yaaru|yaru|yavudhu|yavudu|yavuvu|eshtu|hege|hegide|hegidhe|bagge|thilisi|tilisi|heli|helu|beku|namaskara|kannadadalli|maadi|madi|idhe|ide|ideya|yelli|enu|enide|nimge|nimige|tilidide|gottu|kelistideya|sigutte|banni|swalpa)\b/i;

export function isCodeMixedKannada(text: string): boolean {
  return TRANSLITERATED_KANNADA.test(text);
}

/** "Hello. Hello." → "hello"; "can can you can you hear me" → "can you hear me". */
export function cleanSpoken(text: string): string {
  const words = text
    .replace(ZERO_WIDTH, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}ಀ-೿' ]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const w of words) if (out[out.length - 1] !== w) out.push(w);
  // Drop stutter restarts: a phrase that is a prefix of what follows it.
  let joined = out.join(" ");
  for (let changed = true; changed; ) {
    changed = false;
    const ws = joined.split(" ");
    for (let len = 1; len <= Math.floor(ws.length / 2); len++) {
      for (let i = 0; i + len < ws.length; i++) {
        const a = ws.slice(i, i + len).join(" ");
        const b = ws.slice(i + len, i + 2 * len).join(" ");
        if (a === b || (b.startsWith(a + " ") && len < 4)) {
          ws.splice(i, len);
          joined = ws.join(" ");
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }
  return joined.trim();
}

const NAME = "(?:sarathi|saarthi|sarthi|ಸಾರಥಿ)";

const GREETING = new RegExp(
  `^(?:(?:hello|hi|hey|hii+|heyy+|namaste|namaskara|namaskar|namaskaram|good morning|good afternoon|good evening|jai sh?ri gurudeva?|ನಮಸ್ಕಾರ|ನಮಸ್ತೆ|ಹಲೋ|ಹಾಯ್|ಜೈ ಶ್ರೀ ಗುರುದೇವ್?)\\s*)+(?:${NAME}|there|everyone|ji)?$`,
  "i"
);

const IDENTITY =
  /^(who are you|what is your name|what's your name|whats your name|what are you|what is sarathi|who is sarathi|tell me about yourself|introduce yourself|are you a robot|ನಿಮ್ಮ ಹೆಸರೇನು|ನಿಮ್ಮ ಹೆಸರು ಏನು|ನೀವು ಯಾರು|ಸಾರಥಿ ಯಾರು)$/i;

const MIC_CHECK_EN = /\b(can you hear|do you hear|are you hearing|are you listening|are you there|you there|hearing me|hear me|mic (test|check)|testing|audio test|sound check|is this working|are you working|talking correctly|am i audible)\b/i;
const MIC_CHECK_KN = /ಕೇಳಿಸ|ಕೇಳುತ್ತಿದ್ದೀರ|ಕೇಳ್ತಿದ್ದೀರ|ಮಾತು ಕೇಳ/;

const SMALLTALK =
  /^(?:(?:hey|hi|hello|ok|okay)\s+)?(how are you(?: doing)?|how do you do|what's up|whats up|can i ask (?:you )?a question|i have a (?:question|doubt)|are you ready|help me|can you help me|ಹೇಗಿದ್ದೀರಾ|ಹೇಗಿದ್ದೀರಿ|ಒಂದು ಪ್ರಶ್ನೆ ಕೇಳಬಹುದಾ)$/i;

const THANKS = /^(?:ok(?:ay)?\s+)?(thank you|thanks|thank u|thx|great thanks|very helpful|ಧನ್ಯವಾದ(?:ಗಳು)?|ಥ್ಯಾಂಕ್ಸ್|ಥ್ಯಾಂಕ್ ಯು)(?:\s+(?:so much|very much|a lot|sarathi|saarthi))*$/i;

const GOODBYE = /^(?:ok(?:ay)?\s+)?(bye|goodbye|bye bye|see you(?: later)?|good night|ಬೈ|ಹೋಗಿ ಬರುತ್ತೇನೆ|ಹೋಗ್ಬರ್ತೀನಿ)$/i;

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export function detectConversationalKind(cleaned: string): ConversationalKind {
  const short = wordCount(cleaned) <= 8;
  if (short && (MIC_CHECK_EN.test(cleaned) || MIC_CHECK_KN.test(cleaned))) return "mic_check";
  if (SMALLTALK.test(cleaned)) return "smalltalk";
  if (THANKS.test(cleaned)) return "thanks";
  if (GOODBYE.test(cleaned)) return "goodbye";
  return null;
}

export function processUserQuery(rawQuery: string, preferredLanguage?: "auto" | "en" | "kn"): ProcessedQuery {
  const original = rawQuery.replace(ZERO_WIDTH, "").trim();
  const cleaned = cleanSpoken(original);

  let detectedLanguage: DetectedLanguage = "en";
  if (preferredLanguage === "kn" || preferredLanguage === "en") detectedLanguage = preferredLanguage;
  else if (isKannadaScript(original) || isCodeMixedKannada(original)) detectedLanguage = "kn";

  const isGreeting = GREETING.test(cleaned);
  const isIdentity = !isGreeting && IDENTITY.test(cleaned);
  const conversationalKind = isGreeting || isIdentity ? null : detectConversationalKind(cleaned);

  const intent: QueryIntent = isGreeting
    ? "greeting"
    : isIdentity
    ? "identity"
    : conversationalKind
    ? "conversational"
    : "rag_query";

  return { original, detectedLanguage, intent, conversationalKind };
}
