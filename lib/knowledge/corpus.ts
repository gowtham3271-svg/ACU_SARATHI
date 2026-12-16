import curated from "@/data/acu-knowledge.json";
import website from "@/data/kb/website-chunks.json";

export interface KnowledgeChunk {
  id: string;
  title: string;
  section: string;
  category: string;
  url: string;
  content: string;
  /** 1 = hand-verified fact sheet, 2 = crawled from the official website. */
  authority: 1 | 2;
}

type RawItem = {
  id?: unknown;
  title?: unknown;
  section?: unknown;
  category?: unknown;
  department?: unknown;
  content?: unknown;
  source?: unknown;
  url?: unknown;
};

function toChunk(item: RawItem, authority: 1 | 2): KnowledgeChunk | null {
  if (!item || typeof item !== "object") return null;
  const id = typeof item.id === "string" ? item.id : null;
  const title = typeof item.title === "string" ? item.title.trim() : "";
  const content = typeof item.content === "string" ? item.content.trim() : "";
  if (!id || !title || !content) return null;
  const category =
    (typeof item.category === "string" && item.category.trim()) ||
    (typeof item.department === "string" && item.department.trim()) ||
    "University";
  const url =
    (typeof item.url === "string" && item.url) ||
    (typeof item.source === "string" && item.source) ||
    "https://acu.edu.in";
  return {
    id: authority === 1 ? `kb-${id}` : id,
    title,
    section: typeof item.section === "string" ? item.section : "",
    category,
    url,
    content,
    authority,
  };
}

function flatten(node: unknown, out: RawItem[]): void {
  if (Array.isArray(node)) {
    for (const n of node) flatten(n, out);
  } else if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    if (obj.id && obj.title && obj.content) out.push(obj as RawItem);
    else for (const v of Object.values(obj)) flatten(v, out);
  }
}

let cached: KnowledgeChunk[] | null = null;

/** Every chunk SARATHI may quote from: curated facts first, then the website crawl. */
export function getCorpus(): KnowledgeChunk[] {
  if (cached) return cached;
  const curatedItems: RawItem[] = [];
  flatten(curated, curatedItems);
  const websiteItems = ((website as { chunks?: RawItem[] }).chunks || []) as RawItem[];

  const seen = new Set<string>();
  const chunks: KnowledgeChunk[] = [];
  for (const [items, authority] of [
    [curatedItems, 1],
    [websiteItems, 2],
  ] as const) {
    for (const item of items) {
      const chunk = toChunk(item, authority);
      if (!chunk || seen.has(chunk.id)) continue;
      seen.add(chunk.id);
      chunks.push(chunk);
    }
  }
  cached = chunks;
  return chunks;
}

export function getCorpusInfo() {
  const w = website as { generatedAt?: string; pageCount?: number };
  return { generatedAt: w.generatedAt ?? null, pageCount: w.pageCount ?? 0, chunkCount: getCorpus().length };
}
