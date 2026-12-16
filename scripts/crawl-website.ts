/**
 * Website → knowledge base crawler for SARATHI.
 *
 *   npx tsx scripts/crawl-website.ts            # crawl + build data/kb/website-chunks.json
 *   npx tsx scripts/crawl-website.ts --cached   # rebuild chunks from the last crawl only
 *
 * It reads the WordPress sitemap of every site in SITES, downloads each page,
 * strips menus/headers/footers, removes text that repeats across many pages
 * (navigation boilerplate), and splits each page into heading-scoped chunks
 * that the in-app retriever can search.
 */
import fs from "fs";
import path from "path";
import * as cheerio from "cheerio";

const SITES = [
  { origin: "https://acu.edu.in", sitemaps: ["/wp-sitemap-posts-page-1.xml"], newsSitemap: "/wp-sitemap-posts-post-1.xml" },
  // Adichunchanagiri Institute of Medical Sciences (AIMS), B.G. Nagara
  { origin: "https://bgsaims.edu.in", sitemaps: ["/page-sitemap.xml"], newsSitemap: undefined as string | undefined },
];

/** How many of the most recent news posts to include (older news ages badly). */
const MAX_NEWS_POSTS = 60;
const CONCURRENCY = 4;
const BOILERPLATE_SHARE = 0.12; // a line on more than 12% of pages is site chrome
const MAX_CHUNK_CHARS = 1100;
const MIN_PAGE_CHARS = 120;

const ROOT = process.cwd();
const CACHE_FILE = path.join(ROOT, "data", "kb", ".crawl-cache.json");
const OUT_FILE = path.join(ROOT, "data", "kb", "website-chunks.json");

/** Account pages, theme demo pages and duplicate homepage drafts. */
const SKIP_URL =
  /\/(my-account|checkout|cart|lp-profile[^/]*|instructors?-?\d*|sample|search|test[^/]*|wp-admin|feed|tag|author|home-?\d+|homepage[^/]*|finaldesign[^/]*|p-c\d+|t\d+|a\d+|[^/]*kingster[^/]*|acu_aims_newpages)\/?$/i;

/**
 * Pages SARATHI must not learn from: lists of individual students (names,
 * dates of birth, marks, ranks), raw post indexes, publication lists and drafts.
 */
const EXCLUDED_URL =
  /\/(admissions\/(ug|pg)-admissions\/[^/]+|aims-publications(\/.*)?|sa|n_\d+[^/]*|[^/]*_page_new[^/]*)\/?$/i;
const PERSONAL_DATA = /date of birth|\bmerit no\b|name of (the )?students?\b|\brank number\b|marks obtained/i;

/** Text that marks a page as theme demo content rather than real ACU information. */
const DEMO_TEXT = /kuuniver|kingster|lorem ipsum|\+1-2345/i;

/** Ticker lines (tenders, exam notices) that leak into many pages. */
const NOISE_LINE =
  /^((Extended\s+)?TN\s*[–-]\s*\d+|(Extension of )?Tender|Notification\s*:|(Revised )?Time ?table|Loading faculty directory|Read More|Learn More|View All|Apply Now|Know More)|\bTender\b|calendar of events|\bexaminations?\b.*\b(20\d\d)\b.*$/i;

type Block = { tag: "h" | "p"; level: number; text: string };
type CrawledPage = { url: string; title: string; blocks: Block[]; fetchedAt: string };

export type WebsiteChunk = {
  id: string;
  title: string;
  section: string;
  category: string;
  url: string;
  content: string;
};

async function fetchText(url: string, attempt = 1): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; SarathiKnowledgeBot/1.0; +https://acu.edu.in)" },
      signal: AbortSignal.timeout(45000),
    });
    if (res.status === 404 || res.status === 410) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (err) {
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      return fetchText(url, attempt + 1);
    }
    console.warn(`  ✗ ${url}: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

async function readSitemap(url: string): Promise<{ loc: string; lastmod?: string }[]> {
  const xml = await fetchText(url);
  if (!xml) return [];
  const $ = cheerio.load(xml, { xmlMode: true });
  return $("url")
    .map((_, el) => ({ loc: $(el).find("loc").text().trim(), lastmod: $(el).find("lastmod").text().trim() || undefined }))
    .get()
    .filter((u) => u.loc);
}

const clean = (s: string) => s.replace(/ /g, " ").replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, " ").trim();

function extractPage(html: string, url: string): CrawledPage {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, iframe, form, nav, header, footer, .menu, .sub-menu, [role=navigation], .breadcrumb, .breadcrumbs, #wpadminbar, .screen-reader-text").remove();

  const rawTitle = clean($("h1").first().text()) || clean($("title").text()).replace(/\s*[–|-]\s*Adichunchanagiri University\s*$/i, "");
  const blocks: Block[] = [];
  const seen = new Set<string>();

  // Tables become one line per row ("BE — CSE | UG | ₹ 2,40,000") so values stay with their labels.
  $("table").each((_, table) => {
    const rows = $(table)
      .find("tr")
      .map((_, tr) =>
        $(tr)
          .find("th, td")
          .map((_, cell) => clean($(cell).text()))
          .get()
          .filter(Boolean)
          .join(" | ")
      )
      .get()
      .filter(Boolean);
    $(table).replaceWith(`<p data-table-rows="1">${rows.map((r) => r.replace(/</g, "&lt;")).join("\n")}</p>`);
  });

  // Leaf-ish text containers, in document order.
  $("body")
    .find("h1, h2, h3, h4, h5, h6, p, li, dt, dd, blockquote, figcaption, .elementor-icon-box-description, .elementor-image-box-description")
    .each((_, el) => {
      const node = $(el);
      if (node.attr("data-table-rows")) {
        for (const row of node.text().split("\n")) if (row.trim()) blocks.push({ tag: "p", level: 0, text: row.trim() });
        return;
      }
      // Skip containers whose text is already captured by a nested block element.
      if (node.find("p, li, h1, h2, h3, h4, h5, h6").length > 0 && !/^h[1-6]$/i.test(el.tagName)) return;
      const text = clean(node.text());
      if (!text || text.length < 2) return;
      const isHeading = /^h[1-6]$/i.test(el.tagName);
      const key = `${isHeading ? "h" : "p"}:${text}`;
      if (seen.has(key)) return;
      seen.add(key);
      blocks.push({ tag: isHeading ? "h" : "p", level: isHeading ? Number(el.tagName[1]) : 0, text });
    });

  return { url, title: rawTitle || url, blocks, fetchedAt: new Date().toISOString() };
}

async function crawl(): Promise<CrawledPage[]> {
  const targets: string[] = [];
  for (const site of SITES) {
    for (const sm of site.sitemaps) {
      const urls = await readSitemap(site.origin + sm);
      targets.push(...urls.map((u) => u.loc));
    }
    if (site.newsSitemap) {
      const posts = await readSitemap(site.origin + site.newsSitemap);
      posts.sort((a, b) => (b.lastmod || "").localeCompare(a.lastmod || ""));
      targets.push(...posts.slice(0, MAX_NEWS_POSTS).map((u) => u.loc));
    }
  }
  const unique = [...new Set(targets)].filter((u) => !SKIP_URL.test(new URL(u).pathname));
  console.log(`Crawling ${unique.length} pages…`);

  const pages: CrawledPage[] = [];
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < unique.length) {
      const url = unique[next++];
      const html = await fetchText(url);
      done++;
      if (html) pages.push(extractPage(html, url));
      if (done % 25 === 0) console.log(`  ${done}/${unique.length}`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  pages.sort((a, b) => a.url.localeCompare(b.url));
  return pages;
}

/** Human-readable owner of a page, from its URL path. */
function categoryFor(url: string): string {
  const u = new URL(url);
  if (u.hostname.endsWith("bgsaims.edu.in")) return "Adichunchanagiri Institute of Medical Sciences (AIMS)";
  const p = u.pathname.toLowerCase();
  const rules: [RegExp, string][] = [
    [/\/fmahs\/bgsmch/, "BGS Medical College & Hospital (Bengaluru)"],
    [/\/fmahs\/aims|\/aims/, "Adichunchanagiri Institute of Medical Sciences (AIMS)"],
    [/\/fmahs\/asahs|allied|asahs|physiotherapy|vipt/, "Allied Health Sciences"],
    [/\/fmahs/, "Faculty of Medical & Allied Health Sciences"],
    [/\/pharmacy\/vips/, "Pharmacy (VIPS)"],
    [/\/pharmacy\/sacp|\/pharmacy/, "Pharmacy"],
    [/nursing/, "Nursing"],
    [/bgsit|\/fet\/|engineering|^\/engmt/, "Engineering & Technology (BGSIT)"],
    [/bgs-mch|bgsmch/, "BGS Medical College & Hospital (Bengaluru)"],
    [/natural-sciences|asns|^\/ns\//, "Natural Sciences (ASNS)"],
    [/education|bgscoe|itep|b-ed/, "Education"],
    [/fhss|first-grade|bgsfgc|commerce|management/, "Humanities, Commerce & Management"],
    [/admission|eligibility|scholarship|undergraduate|postgraduate|listofprograms|ugp|programs?\b/, "Admissions & Programmes"],
    [/placement|careers/, "Placements & Careers"],
    [/grievance|student-support|alumni|campus/, "Student Life & Support"],
    [/mous|collaboration/, "Collaborations"],
    [/hostel/, "Hostel"],
    [/transport/, "Transport"],
    [/library/, "Library"],
    [/research|phd|cormil/, "Research & Ph.D."],
    [/naac|nirf|iqac|sdg|ranking/, "Accreditation & Rankings"],
    [/about|vision|leadership|chancellor|registrar|trust/, "About the University"],
    [/news|event|\d{4}\/\d{2}/, "News & Events"],
    [/contact/, "Contact"],
  ];
  for (const [re, label] of rules) if (re.test(p)) return label;
  return "University";
}

function buildChunks(pages: CrawledPage[]): WebsiteChunk[] {
  // 1. Find boilerplate lines: text that repeats across many pages.
  // Counted per site, because each site has its own menus and footer.
  const freq = new Map<string, number>();
  const pagesPerSite = new Map<string, number>();
  const site = (url: string) => new URL(url).hostname;
  for (const page of pages) {
    const host = site(page.url);
    pagesPerSite.set(host, (pagesPerSite.get(host) || 0) + 1);
    for (const t of new Set(page.blocks.map((b) => b.text))) freq.set(`${host}\u0000${t}`, (freq.get(`${host}\u0000${t}`) || 0) + 1);
  }
  let currentHost = "";
  const count = (t: string) => freq.get(`${currentHost}\u0000${t}`) || 0;
  const isBoilerplate = (t: string) =>
    count(t) > Math.max(4, Math.floor((pagesPerSite.get(currentHost) || 0) * BOILERPLATE_SHARE));
  // Short label-like lines ("Student Support", "Placements") repeated on several pages are menu items.
  const isMenuLine = (t: string) => t.split(/\s+/).length <= 4 && !/\d/.test(t) && count(t) >= 6;
  const seenContent = new Set<string>();

  const chunks: WebsiteChunk[] = [];
  for (const page of pages) {
    if (SKIP_URL.test(new URL(page.url).pathname) || EXCLUDED_URL.test(new URL(page.url).pathname)) continue;
    if (page.blocks.some((b) => PERSONAL_DATA.test(b.text))) continue;
    currentHost = site(page.url);
    if (DEMO_TEXT.test(page.blocks.map((b) => b.text).join(" "))) continue;
    const blocks = page.blocks.filter(
      (b) => !isBoilerplate(b.text) && !NOISE_LINE.test(b.text) && !(b.tag === "p" && isMenuLine(b.text))
    );
    const bodyChars = blocks.filter((b) => b.tag === "p").reduce((n, b) => n + b.text.length, 0);
    if (bodyChars < MIN_PAGE_CHARS) continue;

    const category = categoryFor(page.url);
    const slugPrefix = currentHost.includes("bgsaims") ? "aims-" : "";
    const slug = slugPrefix + new URL(page.url).pathname.replace(/^\/|\/$/g, "").replace(/[^a-z0-9]+/gi, "-") || "home";
    let section = "";
    let buf: string[] = [];
    let part = 0;

    const flush = () => {
      const content = buf.join("\n").trim();
      buf = [];
      if (content.length < 60 || seenContent.has(content)) return;
      seenContent.add(content);
      chunks.push({
        id: `web-${slug}-${part++}`,
        title: page.title,
        section,
        category,
        url: page.url,
        content,
      });
    };

    let tableHeader = "";
    let prevWasRow = false;
    for (const b of blocks) {
      const isRow = b.tag === "p" && b.text.includes(" | ");
      if (isRow && !prevWasRow) tableHeader = b.text;
      if (!isRow) tableHeader = "";
      prevWasRow = isRow;
      if (b.tag === "h") {
        // Short stat-like "headings" (e.g. "250") read better inline.
        if (b.text.length <= 12 && /\d/.test(b.text)) {
          buf.push(b.text);
          continue;
        }
        if (b.level <= 3 && buf.join("\n").length > 250) flush();
        if (b.level <= 3) section = b.text === page.title ? "" : b.text;
        else buf.push(`${b.text}:`);
        continue;
      }
      if (buf.join("\n").length + b.text.length > MAX_CHUNK_CHARS) {
        flush();
        // Keep a table readable on its own: repeat its header row.
        if (isRow && tableHeader && tableHeader !== b.text) buf.push(tableHeader);
      }
      buf.push(b.text);
    }
    flush();
  }
  return chunks;
}

async function main() {
  const cachedOnly = process.argv.includes("--cached");
  let pages: CrawledPage[];
  if (cachedOnly && fs.existsSync(CACHE_FILE)) {
    pages = JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8"));
  } else {
    pages = await crawl();
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(pages));
  }

  const chunks = buildChunks(pages);
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(
    OUT_FILE,
    JSON.stringify({ generatedAt: new Date().toISOString(), pageCount: pages.length, chunks }, null, 1)
  );
  const byCat = new Map<string, number>();
  for (const c of chunks) byCat.set(c.category, (byCat.get(c.category) || 0) + 1);
  console.log(`\n${pages.length} pages → ${chunks.length} chunks → ${path.relative(ROOT, OUT_FILE)}`);
  console.table(Object.fromEntries([...byCat].sort((a, b) => b[1] - a[1])));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
