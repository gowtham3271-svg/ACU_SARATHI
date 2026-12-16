import { editDistance, tokenize } from "./text";
import type { KnowledgeChunk } from "./corpus";

const K1 = 1.2;
const B = 0.75;

export interface Bm25Index {
  docs: KnowledgeChunk[];
  /** term → postings of [docIndex, termFrequency] */
  postings: Map<string, Array<[number, number]>>;
  docLen: Float32Array;
  avgLen: number;
  /** Vocabulary bucketed by first character, for typo correction. */
  vocabByInitial: Map<string, string[]>;
}

/** Title and section words count three times, category twice. */
function docTokens(doc: KnowledgeChunk): string[] {
  const head = tokenize(`${doc.title} ${doc.section}`);
  return [...head, ...head, ...head, ...tokenize(doc.category), ...tokenize(doc.category), ...tokenize(doc.content)];
}

export function buildIndex(docs: KnowledgeChunk[]): Bm25Index {
  const postings = new Map<string, Array<[number, number]>>();
  const docLen = new Float32Array(docs.length);
  let total = 0;
  docs.forEach((doc, i) => {
    const toks = docTokens(doc);
    docLen[i] = toks.length;
    total += toks.length;
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
    for (const [t, n] of tf) {
      let list = postings.get(t);
      if (!list) postings.set(t, (list = []));
      list.push([i, n]);
    }
  });
  const vocabByInitial = new Map<string, string[]>();
  for (const term of postings.keys()) {
    const k = term[0];
    let list = vocabByInitial.get(k);
    if (!list) vocabByInitial.set(k, (list = []));
    list.push(term);
  }
  return { docs, postings, docLen, avgLen: total / Math.max(1, docs.length), vocabByInitial };
}

/**
 * Map a word the index has never seen to the closest word it has, e.g. a
 * speech-to-text "eca" → "ece", "admision" → "admission". Returns null when
 * nothing is close enough.
 */
export function correctTerm(index: Bm25Index, term: string): string | null {
  if (index.postings.has(term) || term.length < 3 || /\d/.test(term)) return null;
  // Stemming can clip a misspelt word ("proces" → "proce"); restore the obvious ending first.
  for (const end of ["ss", "s", "e"]) if (index.postings.has(term + end)) return term + end;
  const max = term.length <= 8 ? 1 : 2;
  // Very short words are only corrected to other short words (acronyms: "eca" → "ece", "bjs" → "bgs").
  const maxLenDiff = term.length <= 4 ? 0 : max;
  let best: string | null = null;
  let bestScore = -Infinity;
  for (const cand of index.vocabByInitial.get(term[0]) || []) {
    if (Math.abs(cand.length - term.length) > maxLenDiff) continue;
    const d = editDistance(term, cand, max);
    if (d > max) continue;
    // Prefer closer, then more common words.
    const score = -d * 100 + Math.log1p(index.postings.get(cand)!.length);
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

/** BM25 over weighted query terms. Returns [docIndex, score] best-first. */
export function searchIndex(index: Bm25Index, weights: Map<string, number>, limit: number): Array<[number, number]> {
  const N = index.docs.length;
  const scores = new Map<number, number>();
  for (const [term, w] of weights) {
    const list = index.postings.get(term);
    if (!list) continue;
    const idf = Math.log(1 + (N - list.length + 0.5) / (list.length + 0.5));
    for (const [d, tf] of list) {
      const norm = tf * (K1 + 1) / (tf + K1 * (1 - B + (B * index.docLen[d]) / index.avgLen));
      scores.set(d, (scores.get(d) || 0) + w * idf * norm);
    }
  }
  return [...scores].sort((a, b) => b[1] - a[1]).slice(0, limit);
}
