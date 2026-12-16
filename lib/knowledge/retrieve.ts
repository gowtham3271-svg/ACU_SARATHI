import { getCorpus, type KnowledgeChunk } from "./corpus";
import { buildIndex, correctTerm, searchIndex, type Bm25Index } from "./bm25";
import { embedQuery, hasVectors, vectorSearch } from "./embeddings";
import { INDIC_CONCEPTS, QUERY_EXPANSIONS, hasKannada, normalize, tokenize } from "./text";

export interface RetrievedChunk extends KnowledgeChunk {
  score: number;
  keywordScore: number;
  vectorScore: number;
}

export interface RetrievalResult {
  chunks: RetrievedChunk[];
  /** How sure we are the chunks answer the question. */
  confidence: "high" | "medium" | "low" | "none";
  /** Words we fixed (speech-to-text slips, typos), for logging. */
  corrections: Record<string, string>;
  /** Text actually searched (question + context from the previous turn when it is a follow-up). */
  searchText: string;
  usedVectors: boolean;
  topKeywordScore: number;
  topVectorScore: number;
  /** Share of the question's words found in the best chunk (0–1). */
  topCoverage: number;
}

export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
}

declare global {
  var __sarathiIndex: Bm25Index | undefined;
}

function getIndex(): Bm25Index {
  if (!globalThis.__sarathiIndex) globalThis.__sarathiIndex = buildIndex(getCorpus());
  return globalThis.__sarathiIndex;
}

const FOLLOW_UP = /\b(it|its|that|this|those|these|there|they|them|their|same|above|also|what about|how about|and the|for that)\b|ಅದು|ಅದರ|ಅಲ್ಲಿ|ಅವರ|ಇದರ/i;

/** Is this question incomplete without the previous one? ("what's the fee for that?") */
export function isFollowUp(question: string, history: ConversationTurn[]): boolean {
  if (!history.some((t) => t.role === "user")) return false;
  const contentWords = tokenize(question).length;
  return contentWords <= 2 || (contentWords <= 6 && FOLLOW_UP.test(question));
}

function addTerms(weights: Map<string, number>, text: string, weight: number) {
  for (const t of tokenize(text)) weights.set(t, Math.max(weights.get(t) || 0, weight));
}

/** Expand Kannada words, transliterated Kannada and abbreviations into the site's English vocabulary. */
function expandQuery(text: string, weights: Map<string, number>, baseWeight: number) {
  const norm = normalize(text);
  if (hasKannada(text)) {
    for (const [kn, en] of Object.entries(INDIC_CONCEPTS)) {
      if (/[ಀ-೿]/.test(kn) && norm.includes(kn)) addTerms(weights, en, baseWeight);
    }
  }
  for (const raw of norm.split(" ")) {
    const translit = INDIC_CONCEPTS[raw];
    if (translit && !/[ಀ-೿]/.test(raw)) addTerms(weights, translit, baseWeight * 0.8);
    const exp = QUERY_EXPANSIONS[raw];
    if (exp) addTerms(weights, exp, baseWeight * 0.7);
  }
}

function buildQueryWeights(index: Bm25Index, text: string, weight: number, corrections: Record<string, string>) {
  const weights = new Map<string, number>();
  addTerms(weights, text, weight);
  expandQuery(text, weights, weight);
  // Fix words the knowledge base has never seen ("eca" → "ece").
  for (const term of [...weights.keys()]) {
    if (index.postings.has(term)) continue;
    const fixed = correctTerm(index, term);
    if (fixed) {
      corrections[term] = fixed;
      weights.set(fixed, Math.max(weights.get(fixed) || 0, (weights.get(term) || weight) * 0.9));
      const exp = QUERY_EXPANSIONS[fixed];
      if (exp) addTerms(weights, exp, weight * 0.6);
    }
  }
  return weights;
}

/**
 * Questions about fees, phone numbers or emails need chunks that actually
 * contain amounts, numbers or addresses, not just pages that mention the topic.
 */
const INTENT_BOOSTS: Array<{ ask: RegExp; has: RegExp; factor: number }> = [
  { ask: /\b(fee|fees|cost|tuition|charges?|how much|eshtu|price)\b|ಶುಲ್ಕ|ಫೀಸ್|ಎಷ್ಟು/i, has: /₹|\bINR\b|\brs\.?\s?\d|\b\d{1,2},\d{2},\d{3}\b|\b\d{2},\d{3}\b/i, factor: 1.7 },
  { ask: /\b(phone|call|contact|number|helpline|mobile)\b|ಸಂಪರ್ಕ|ಸಹಾಯವಾಣಿ|ಫೋನ್/i, has: /\+91|\b0\d{3,4}[- ]?\d{6,7}\b|\b[6-9]\d{4}\s?\d{5}\b/, factor: 1.5 },
  { ask: /\b(e-?mail|mail id)\b|ಇಮೇಲ್/i, has: /@[a-z0-9-]+\.(edu|ac|in|com)/i, factor: 1.5 },
  { ask: /\b(seats?|intake)\b|ಸೀಟು/i, has: /\b\d{2,3}\b/, factor: 1.2 },
];

/** Chunks that contain more of the question's own words beat chunks that repeat one word many times. */
function rewardCoverage(hits: Array<[number, number]>, terms: string[], index: Bm25Index): Array<[number, number]> {
  const known = terms.filter((t) => index.postings.has(t));
  if (known.length < 2) return hits;
  const sets = new Map(known.map((t) => [t, new Set(index.postings.get(t)!.map(([d]) => d))]));
  return hits
    .map(([d, s]): [number, number] => {
      let present = 0;
      for (const t of known) if (sets.get(t)!.has(d)) present++;
      const coverage = present / known.length;
      return [d, s * (0.55 + 0.45 * coverage * coverage)];
    })
    .sort((a, b) => b[1] - a[1]);
}

function boostByIntent(hits: Array<[number, number]>, corpus: KnowledgeChunk[], question: string): Array<[number, number]> {
  const active = INTENT_BOOSTS.filter((b) => b.ask.test(question));
  if (active.length === 0) return hits;
  return hits
    .map(([d, s]): [number, number] => {
      let f = 1;
      for (const b of active) if (b.has.test(corpus[d].content)) f *= b.factor;
      return [d, s * f];
    })
    .sort((a, b) => b[1] - a[1]);
}

export async function retrieve(options: {
  question: string;
  history?: ConversationTurn[];
  geminiKey?: string;
  limit?: number;
}): Promise<RetrievalResult> {
  const { question, history = [], geminiKey, limit = 6 } = options;
  const corpus = getCorpus();
  const index = getIndex();
  const corrections: Record<string, string> = {};

  const weights = buildQueryWeights(index, question, 1, corrections);
  let searchText = question;
  if (isFollowUp(question, history)) {
    const prev = [...history].reverse().find((t) => t.role === "user")?.content || "";
    if (prev) {
      for (const [t, w] of buildQueryWeights(index, prev, 0.55, corrections)) {
        weights.set(t, Math.max(weights.get(t) || 0, w));
      }
      searchText = `${prev} — ${question}`;
    }
  }

  const coreTerms = [...new Set(tokenize(question).map((t) => (index.postings.has(t) ? t : corrections[t] || t)))];
  const keywordHits = boostByIntent(
    rewardCoverage(searchIndex(index, weights, 80), coreTerms, index),
    corpus,
    `${searchText} ${normalize(searchText)}`
  ).slice(0, 40);

  let vectorHits: Array<[number, number]> = [];
  let usedVectors = false;
  if (geminiKey && hasVectors(corpus)) {
    const qv = await embedQuery(searchText, geminiKey);
    if (qv) {
      vectorHits = vectorSearch(corpus, qv, 40);
      usedVectors = vectorHits.length > 0;
    }
  }

  // Reciprocal-rank fusion: robust to the two scores living on different scales.
  const fused = new Map<number, { score: number; kw: number; vec: number }>();
  keywordHits.forEach(([d, s], rank) => {
    const e = fused.get(d) || { score: 0, kw: 0, vec: 0 };
    e.score += 1 / (60 + rank);
    e.kw = s;
    fused.set(d, e);
  });
  vectorHits.forEach(([d, s], rank) => {
    // Weak semantic matches should not outvote exact keyword matches.
    if (s < 0.45) return;
    const e = fused.get(d) || { score: 0, kw: 0, vec: 0 };
    e.score += 1 / (60 + rank);
    e.vec = s;
    fused.set(d, e);
  });
  for (const [d, e] of fused) if (corpus[d].authority === 1) e.score += 0.002;

  const ranked = [...fused].sort((a, b) => b[1].score - a[1].score);

  // At most 3 chunks per page, so one long page cannot crowd out the rest.
  const perUrl = new Map<string, number>();
  const picked: number[] = [];
  for (const [d] of ranked) {
    const url = corpus[d].url;
    if ((perUrl.get(url) || 0) >= 3) continue;
    perUrl.set(url, (perUrl.get(url) || 0) + 1);
    picked.push(d);
    if (picked.length >= limit) break;
  }

  // Pull in the continuation of the best page (e.g. the second half of a fee table).
  const top = picked[0];
  if (top !== undefined && corpus[top + 1]?.url === corpus[top].url && !picked.includes(top + 1)) {
    picked.splice(1, 0, top + 1);
    if (picked.length > limit + 1) picked.pop();
  }

  const chunks: RetrievedChunk[] = picked.map((d) => {
    const e = fused.get(d) || { score: 0, kw: 0, vec: 0 };
    return { ...corpus[d], score: e.score, keywordScore: e.kw, vectorScore: e.vec };
  });

  const topKeywordScore = keywordHits[0]?.[1] ?? 0;
  const topVectorScore = vectorHits[0]?.[1] ?? 0;
  let confidence: RetrievalResult["confidence"] =
    chunks.length === 0
      ? "none"
      : topKeywordScore >= 9 || topVectorScore >= 0.72
      ? "high"
      : topKeywordScore >= 4 || topVectorScore >= 0.62
      ? "medium"
      : "low";

  // A specific word the knowledge base has never heard of ("Harvard", "aerospace fee") means
  // the matches are probably about something else, however well the other words match.
  const unknownTerms = coreTerms.filter((t) => t.length >= 4 && !hasKannada(t) && !index.postings.has(t));
  const best = chunks[0] ? tokenize(`${chunks[0].title} ${chunks[0].section} ${chunks[0].content}`) : [];
  const bestSet = new Set(best);
  const knownCore = coreTerms.filter((t) => index.postings.has(t));
  const topCoverage = knownCore.length ? knownCore.filter((t) => bestSet.has(t)).length / knownCore.length : 0;
  if (confidence !== "none" && !usedVectors) {
    if (unknownTerms.length > 0) confidence = "low";
    else if (topCoverage < 0.5 && confidence === "high") confidence = "medium";
  }

  return { chunks, confidence, corrections, searchText, usedVectors, topKeywordScore, topVectorScore, topCoverage };
}
