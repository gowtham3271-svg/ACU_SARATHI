/**
 * Precompute Gemini embeddings for every knowledge chunk.
 *
 *   GEMINI_API_KEY=… npx tsx scripts/build-embeddings.ts
 *
 * Only chunks that are new or changed are sent to the API; the rest are kept.
 * Output: data/kb/embeddings.json (int8-quantised, ~0.4 KB per chunk).
 */
import fs from "fs";
import path from "path";
import { getCorpus } from "../lib/knowledge/corpus";
import { EMBEDDING_DIMS, EMBEDDING_MODEL, contentHash, embedDocuments, embeddingText, quantize } from "../lib/knowledge/embeddings";

const OUT = path.join(process.cwd(), "data", "kb", "embeddings.json");
const BATCH = 50;

type Store = { model: string | null; dims: number; generatedAt: string | null; vectors: Record<string, { h: string; v: string }> };

async function main() {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    console.log("No GEMINI_API_KEY set — skipping embeddings (keyword search still works).");
    return;
  }
  const corpus = getCorpus();
  const old: Store = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf-8")) : { model: null, dims: 0, generatedAt: null, vectors: {} };
  const reuse = old.model === EMBEDDING_MODEL && old.dims === EMBEDDING_DIMS;
  const vectors: Store["vectors"] = {};
  const todo: { id: string; text: string; h: string }[] = [];

  for (const c of corpus) {
    const text = embeddingText(c);
    const h = contentHash(text);
    const prev = reuse ? old.vectors[c.id] : undefined;
    if (prev && prev.h === h) vectors[c.id] = prev;
    else todo.push({ id: c.id, text, h });
  }
  console.log(`${corpus.length} chunks: ${corpus.length - todo.length} unchanged, ${todo.length} to embed with ${EMBEDDING_MODEL}.`);

  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    let attempt = 0;
    for (;;) {
      try {
        const embs = await embedDocuments(batch.map((b) => b.text), apiKey);
        embs.forEach((values, k) => (vectors[batch[k].id] = { h: batch[k].h, v: quantize(values) }));
        break;
      } catch (err) {
        if (++attempt >= 5) throw err;
        const wait = 4000 * attempt;
        console.warn(`  batch ${i / BATCH + 1} failed (${err instanceof Error ? err.message.slice(0, 120) : err}); retrying in ${wait / 1000}s`);
        await new Promise((r) => setTimeout(r, wait));
      }
    }
    process.stdout.write(`  ${Math.min(i + BATCH, todo.length)}/${todo.length}\r`);
  }

  const store: Store = { model: EMBEDDING_MODEL, dims: EMBEDDING_DIMS, generatedAt: new Date().toISOString(), vectors };
  fs.writeFileSync(OUT, JSON.stringify(store));
  console.log(`\nWrote ${Object.keys(vectors).length} vectors → ${path.relative(process.cwd(), OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
