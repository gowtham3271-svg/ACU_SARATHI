/**
 * Query Preprocessor, Intent Classifier & Bilingual Normalizer for SARATHI
 * Handles:
 * - Language detection (English, Kannada script, transliterated Kannada / code-mixed)
 * - Fast conversational / mic-check / greeting / identity intent detection
 * - Indic-to-English institutional concept expansion (including spoken/STT inflections)
 */

export type DetectedLanguage = "en" | "kn";
export type QueryIntent = "greeting" | "identity" | "conversational" | "rag_query";
export type ConversationalKind = "mic_check" | "smalltalk" | "thanks" | "goodbye" | null;

export interface ProcessedQuery {
  original: string;
  normalized: string;
  searchQuery: string;
  detectedLanguage: DetectedLanguage;
  isCodeMixed: boolean;
  isGreeting: boolean;
  isIdentity: boolean;
  intent: QueryIntent;
  conversationalKind: ConversationalKind;
}

const INDIC_CONCEPT_MAP: Record<string, string> = {
  // Kannada Script mappings (written + common STT spoken/inflected forms)
  "ಹಾಸ್ಟೆಲ್": "hostel accommodation",
  "ಹಾಸ್ಟೇಲ್": "hostel accommodation",
  "ಹಾಸ್ಟಿಲ್": "hostel accommodation",
  "ವಸತಿ": "hostel accommodation residence rooms",
  "ಊಟ": "food mess dining cafeteria",
  "ಮೆಸ್": "mess dining food",
  "ಶುಲ್ಕ": "fee fees payment cost",
  "ಫೀಸ್": "fees fee payment",
  "ಫೀಸು": "fees fee payment",
  "ಫೀಜು": "fees fee payment",
  "ಪ್ರವೇಶ": "admission admission procedure entry",
  "ದಾಖಲಾತಿ": "admission application documents",
  "ಅಡ್ಮಿಷನ್": "admission",
  "ಅರ್ಹತೆ": "eligibility criteria qualification requirements",
  "ದಾಖಲೆಗಳು": "documents required certificates",
  "ಕೋರ್ಸ್": "courses programs degrees",
  "ಕೋರ್ಸ್ಗಳು": "courses programs degrees",
  "ಕೋರ್ಸ್ಕಳು": "courses programs degrees",
  "ಕೋರ್ಸುಗಳು": "courses programs degrees",
  "ಕಾಲೇಜು": "college constituent institutions",
  "ಕಾಲೇಜುಗಳು": "colleges constituent institutions",
  "ವಿಶ್ವವಿದ್ಯಾಲಯ": "university ACU Adichunchanagiri",
  "ಇಂಜಿನಿಯರಿಂಗ್": "engineering technology BGSIT",
  "ಎಂಜಿನಿಯರಿಂಗ್": "engineering technology BGSIT",
  "ವೈದ್ಯಕೀಯ": "medical MBBS AIMS doctor",
  "ಡಾಕ್ಟರ್": "medical MBBS AIMS doctor",
  "ಆಸ್ಪತ್ರೆ": "hospital AHRC clinical 1000 bed",
  "ಫಾರ್ಮಸಿ": "pharmacy SACP BPharm PharmD",
  "ನರ್ಸಿಂಗ್": "nursing ACN BSc Nursing",
  "ಅಲೈಡ್": "allied health sciences ASAHS physiotherapy BPT BMLS",
  "ಕುಲಪತಿ": "chancellor swamiji leadership",
  "ಉಪಕುಲಪತಿ": "vice chancellor vc leadership",
  "ಕುಲಸಚಿವರು": "registrar leadership",
  "ಪ್ರಾಂಶುಪಾಲರು": "principal leadership",
  "ಸ್ಥಳ": "location address campus BG Nagara Mandya",
  "ವಿಳಾಸ": "location address campus BG Nagara Mandya",
  "ಎಲ್ಲಿದೆ": "location address route reach map",
  "ಸಂಪರ್ಕ": "contact helpline phone email admission office",
  "ಸಹಾಯವಾಣಿ": "helpline contact phone",
  "ಗ್ರಂಥಾಲಯ": "central digital library books",
  "ಲೈಬ್ರರಿ": "central digital library books",
  "ಸಾರಿಗೆ": "transport bus connectivity",
  "ಬಸ್": "transport bus connectivity",
  "ಸ್ಕಾಲರ್ಶಿಪ್": "scholarship financial aid",
  "ವಿದ್ಯಾರ್ಥಿವೇತನ": "scholarship financial aid",
  "ಸೌಲಭ್ಯ": "facilities amenities",
  "ಸವಲಭ್ಯ": "facilities amenities",
  "ಸೀಟು": "seats intake admission",
  "ಬಿಜಿಎಸ್ಐಟಿ": "BGSIT engineering",
  "ಎಐಎಂಎಸ್": "AIMS medical MBBS",
  "ಎಸಿಯು": "ACU Adichunchanagiri University",

  // Kannada Transliteration / Code-Mixed Latin mappings (matched on word boundaries)
  "hostel": "hostel accommodation",
  "fees": "fees fee structure payment",
  "fee": "fees fee structure payment",
  "eshtu": "how much fee fees",
  "yavudhu": "which programs courses",
  "yavudu": "which programs courses",
  "yava": "which programs courses",
  "yavuvu": "which programs courses",
  "hege": "how procedure process",
  "hegide": "how procedure process",
  "hegidhe": "how procedure process",
  "beku": "required documents eligibility",
  "dhaakhalathi": "documents admission",
  "pravesha": "admission process",
  "yaaru": "who leadership chancellor vice chancellor",
  "yaru": "who leadership chancellor vice chancellor",
  "yelli": "where location address",
  "bagge": "about details",
  "thilisi": "explain details",
  "tilisi": "explain details",
  "heli": "tell explain details",
  "ideya": "available facilities",
  "enu": "what details",
  "enide": "what available",
};

const LATIN_KEY_REGEX = /^[a-z]+$/i;
const ZERO_WIDTH_REGEX = /[\u200B-\u200D\uFEFF]/g;

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeForIntent(text: string): string {
  return text
    .replace(ZERO_WIDTH_REGEX, "")
    .toLowerCase()
    .trim()
    .replace(/^[^\w\u0C80-\u0CFF]+|[^\w\u0C80-\u0CFF]+$/g, "")
    .replace(/\s+/g, " ");
}

export function isKannadaScript(text: string): boolean {
  return /[\u0C80-\u0CFF]/.test(text);
}

export function isCodeMixedKannada(text: string): boolean {
  return /\b(yaaru|yaru|yavudhu|yavudu|yavuvu|yava|eshtu|hege|hegidhe|heg\s*ide|bagge|thilisi|tilisi|heli|kodi|beku|namaskara|kannada|kannadadalli|maadabeku|maadi|idhe|ide|yavagalu|collegegalu|coursagalu|vidyarthi|dhaakhalathi|pravesha|yelli|enu|enide|kelistideya|kelisuttideya)\b/i.test(
    text
  );
}

export function isGreetingQuery(text: string): boolean {
  const clean = normalizeForIntent(text);
  return /^(hello|hi|hey|hii+|heyy+|namaste|namaskara|namaskar|namaskaram|good\s+morning|good\s+afternoon|good\s+evening|jai\s+sh?ri\s+gurudev|jai\s+sri\s+gurudeva?|ನಮಸ್ಕಾರ|ನಮಸ್ತೆ|ಹಲೋ|ಹಾಯ್|ಜೈ\s+ಶ್ರೀ\s+ಗುರುದೇವ್)(\s+(sarathi|saarthi|ಸಾರಥಿ|there))?$/i.test(
    clean
  );
}

export function isIdentityQuery(text: string): boolean {
  const clean = normalizeForIntent(text);
  return /^(who\s+are\s+you|what\s+is\s+your\s+name|what\s+are\s+you|what\s+is\s+sarathi|tell\s+me\s+about\s+yourself|introduce\s+yourself|ನಿಮ್ಮ\s*ಹೆಸರೇನು|ನೀವು\s*ಯಾರು|ಸಾರಥಿ\s*ಯಾರು)$/i.test(
    clean
  );
}

export function detectConversationalKind(text: string): ConversationalKind {
  const clean = normalizeForIntent(text).replace(/[,!?.'"]/g, "").replace(/\s+/g, " ");

  if (
    /^((hey|hi|hello|sarathi|saarthi)\s+)?(can\s+you\s+hear\s+me|do\s+you\s+hear\s+me|are\s+you\s+hearing\s+me|are\s+you\s+listening|are\s+you\s+there|are\s+you\s+awake|you\s+there|mic\s+test|mic\s+check|audio\s+test|voice\s+test|testing(\s+\d+)*|check(\s+check)*|hello\s+testing|ನನ್ನ\s*(ಮಾತು|ಧ್ವನಿ)\s*(ಕೇಳಿಸುತ್ತಿದೆಯಾ|ಕೇಳಿಸ್ತಾ\s*ಇದೆಯಾ)|ಕೇಳಿಸುತ್ತಿದೆಯಾ|ಕೇಳಿಸ್ತಾ\s*ಇದೆಯಾ|ನೀವು\s*ಕೇಳುತ್ತಿದ್ದೀರಾ)$/i.test(
      clean
    )
  ) {
    return "mic_check";
  }

  if (
    /^((hey|hi|hello|sarathi|saarthi)\s+)?(how\s+are\s+you(\s+doing)?|how\s+do\s+you\s+do|what'?s\s+up|can\s+i\s+ask\s+(you\s+)?a\s+question|i\s+have\s+a\s+question|are\s+you\s+ready|help\s+me|ಹೇಗಿದ್ದೀರಾ|ನೀವು\s*ಹೇಗಿದ್ದೀರಿ|ಒಂದು\s*ಪ್ರಶ್ನೆ\s*ಕೇಳಬಹುದಾ)$/i.test(
      clean
    )
  ) {
    return "smalltalk";
  }

  if (
    /^(thank\s+you(\s+so\s+much|\s+very\s+much|\s+sarathi|\s+saarthi)?|thanks(\s+a\s+lot|\s+sarathi|\s+saarthi)?|okay\s+thank\s+you|ok\s+thanks|ಧನ್ಯವಾದ|ಧನ್ಯವಾದಗಳು|ಥ್ಯಾಂಕ್ಸ್)$/i.test(
      clean
    )
  ) {
    return "thanks";
  }

  if (/^(bye|goodbye|see\s+you(\s+later)?|good\s+night|ಬೈ|ಹೋಗಿ\s*ಬರುತ್ತೇನೆ)$/i.test(clean)) {
    return "goodbye";
  }

  return null;
}

export function processUserQuery(
  rawQuery: string,
  preferredLanguage?: "auto" | "en" | "kn"
): ProcessedQuery {
  const original = rawQuery.replace(ZERO_WIDTH_REGEX, "").trim();
  const lower = original.toLowerCase();

  const hasScript = isKannadaScript(original);
  const hasTranslit = isCodeMixedKannada(lower);

  let detectedLanguage: DetectedLanguage = "en";
  if (preferredLanguage === "kn") {
    detectedLanguage = "kn";
  } else if (preferredLanguage === "en") {
    detectedLanguage = "en";
  } else if (hasScript || hasTranslit) {
    detectedLanguage = "kn";
  }

  const isGreeting = isGreetingQuery(original);
  const isIdentity = isIdentityQuery(original);
  const conversationalKind = !isGreeting && !isIdentity ? detectConversationalKind(original) : null;

  const intent: QueryIntent = isGreeting
    ? "greeting"
    : isIdentity
    ? "identity"
    : conversationalKind
    ? "conversational"
    : "rag_query";

  const sortedKeys = Object.keys(INDIC_CONCEPT_MAP).sort((a, b) => b.length - a.length);
  let workingOriginal = original;
  let workingLower = lower;
  const expansions: string[] = [];

  for (const key of sortedKeys) {
    if (LATIN_KEY_REGEX.test(key)) {
      const wordRegex = new RegExp(`\\b${escapeRegex(key)}\\b`, "gi");
      if (wordRegex.test(workingLower)) {
        expansions.push(INDIC_CONCEPT_MAP[key]);
        workingOriginal = workingOriginal.replace(wordRegex, " ");
        workingLower = workingLower.replace(wordRegex, " ");
      }
    } else if (workingOriginal.includes(key) || workingLower.includes(key)) {
      expansions.push(INDIC_CONCEPT_MAP[key]);
      workingOriginal = workingOriginal.split(key).join(" ");
      workingLower = workingLower.split(key).join(" ");
    }
  }

  let combinedSearch: string;
  if (hasScript) {
    const latinTokens = original.match(/[a-zA-Z0-9]+/g) || [];
    const expansionTokens = expansions.flatMap((e) => e.split(/\s+/)).filter(Boolean);
    const searchTerms = Array.from(new Set([...latinTokens, ...expansionTokens]));
    combinedSearch = searchTerms.join(" ").trim() || original;
  } else {
    const cleanedOriginal = original
      .replace(/(\w+)-(\w+)/g, "$1 $2")
      .replace(/\b(enu|enide)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const expansionTokens = expansions.flatMap((e) => e.split(/\s+/)).filter(Boolean);
    const baseWords = new Set(cleanedOriginal.toLowerCase().split(/\s+/));
    const uniqueExpansions = expansionTokens.filter((t) => !baseWords.has(t.toLowerCase()));
    combinedSearch =
      uniqueExpansions.length > 0
        ? `${cleanedOriginal} ${Array.from(new Set(uniqueExpansions)).join(" ")}`.trim()
        : cleanedOriginal;
  }

  return {
    original,
    normalized: lower,
    searchQuery: combinedSearch,
    detectedLanguage,
    isCodeMixed: hasTranslit && !hasScript,
    isGreeting,
    isIdentity,
    intent,
    conversationalKind,
  };
}
