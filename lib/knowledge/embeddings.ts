/**
 * Optional semantic search with Gemini embeddings.
 *
 * Chunk vectors are precomputed by `npm run kb:embed` into
 * data/kb/embeddings.json (int8-quantised, base64). At question time we embed
 * only the question (one small API call). Anything missing or failing simply
 * leaves keyword search to do the work.
 */
import store from "@/data/kb/embeddings.json";
import type { KnowledgeChunk } from "./corpus";

export const EMBEDDING_MODEL = process.env.SARATHI_EMBEDDING_MODEL || "gemini-embedding-001";
export const EMBEDDING_DIMS = 256;
const API = "https://generativelanguage.googleapis.com/v1beta";

type Store = { model: string | null; dims: number; vectors: Record<string, { h: string; v: string }> };

/** FNV-1a: cheap content fingerprint so stale vectors are never used. */
export function contentHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function embeddingText(c: Pick<KnowledgeChunk, "title" | "section" | "category" | "content">): string {
  return `${c.title}${c.section ? ` — ${c.section}` : ""} (${c.category})\n${c.content}`.slice(0, 6000);
}

export function quantize(vec: number[]): string {
  let norm = 0;
  for (const x of vec) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  const bytes = new Int8Array(vec.length);
  for (let i = 0; i < vec.length; i++) bytes[i] = Math.max(-127, Math.min(127, Math.round((vec[i] / norm) * 127)));
  return Buffer.from(bytes.buffer).toString("base64");
}

function dequantize(b64: string): Float32Array {
  const bytes = new Int8Array(Buffer.from(b64, "base64"));
  const out = new Float32Array(bytes.length);
  let norm = 0;
  for (let i = 0; i < bytes.length; i++) {
    out[i] = bytes[i] / 127;
    norm += out[i] * out[i];
  }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

let matrix: { ids: number[]; vecs: Float32Array[] } | null = null;

/** Vectors aligned to corpus positions, skipping chunks whose text changed since embedding. */
function getMatrix(corpus: KnowledgeChunk[]) {
  if (matrix) return matrix;
  const s = store as Store;
  const ids: number[] = [];
  const vecs: Float32Array[] = [];
  if (s.model === EMBEDDING_MODEL && s.vectors) {
    corpus.forEach((c, i) => {
      const entry = s.vectors[c.id];
      if (entry && entry.h === contentHash(embeddingText(c))) {
        ids.push(i);
        vecs.push(dequantize(entry.v));
      }
    });
  }
  matrix = { ids, vecs };
  return matrix;
}

export function hasVectors(corpus: KnowledgeChunk[]): boolean {
  return getMatrix(corpus).ids.length > 0;
}

export async function embedQuery(text: string, apiKey: string, timeoutMs = 2500): Promise<Float32Array | null> {
  try {
    const res = await fetch(`${API}/models/${EMBEDDING_MODEL}:embedContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        content: { parts: [{ text: text.slice(0, 2000) }] },
        taskType: "RETRIEVAL_QUERY",
        outputDimensionality: EMBEDDING_DIMS,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const data = (await res.json()) as { embedding?: { values?: number[] } };
    const values = data.embedding?.values;
    if (!values?.length) return null;
    return dequantize(quantize(values));
  } catch (err) {
    console.warn("Query embedding unavailable, using keyword search only:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** [corpusIndex, cosine] best-first. */
export function vectorSearch(corpus: KnowledgeChunk[], query: Float32Array, limit: number): Array<[number, number]> {
  const { ids, vecs } = getMatrix(corpus);
  const scored: Array<[number, number]> = [];
  for (let k = 0; k < ids.length; k++) {
    const v = vecs[k];
    if (v.length !== query.length) continue;
    let dot = 0;
    for (let i = 0; i < v.length; i++) dot += v[i] * query[i];
    scored.push([ids[k], dot]);
  }
  return scored.sort((a, b) => b[1] - a[1]).slice(0, limit);
}

/** Batch-embed documents (used by the build script). */
export async function embedDocuments(texts: string[], apiKey: string): Promise<number[][]> {
  const res = await fetch(`${API}/models/${EMBEDDING_MODEL}:batchEmbedContents`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      requests: texts.map((text) => ({
        model: `models/${EMBEDDING_MODEL}`,
        content: { parts: [{ text }] },
        taskType: "RETRIEVAL_DOCUMENT",
        outputDimensionality: EMBEDDING_DIMS,
      })),
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { embeddings?: { values: number[] }[] };
  return (data.embeddings || []).map((e) => e.values);
}
