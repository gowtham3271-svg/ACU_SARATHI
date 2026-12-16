/**
 * Text normalisation shared by the indexer and the query side, so a word is
 * spelled the same way in both ("B.Pharm" → "bpharm", "Ph.D." → "phd").
 */

const STOPWORDS = new Set(
  `a an the and or but if of at by for with about against between into through during before after above below to from up down in out on off over under again further then once here there when where why how all any both each few more most other some such no nor not only own same so than too very s t can will just don should now is are was were be been being have has had having do does did doing i me my we our you your he him his she her it its they them their what which who whom this that these those am would could shall may might must tell know please give want like get let also kindly sir madam ma'am details detail information info regarding
   enu enide nimge nimige nanage namage tilidide gottu gottideya heli helu madi maadi swalpa ondu illi alli kelistideya`
    .split(/\s+/)
    .filter(Boolean)
);

/**
 * Query-side expansions: abbreviations and spoken forms → the words the
 * website actually uses. Keys are already-normalised tokens.
 */
export const QUERY_EXPANSIONS: Record<string, string> = {
  ece: "electronics communication engineering",
  ec: "electronics communication",
  eee: "electrical electronics engineering",
  cse: "computer science engineering",
  cs: "computer science",
  ise: "information science engineering",
  aiml: "artificial intelligence machine learning",
  ai: "artificial intelligence",
  ml: "machine learning",
  ds: "data science",
  mech: "mechanical engineering",
  civil: "civil engineering",
  robotics: "robotics artificial intelligence",
  bgsit: "bgs institute technology bgsit",
  bgsmch: "bgs medical college hospital bgsmch",
  aims: "adichunchanagiri institute medical sciences aims",
  sacp: "sri adichunchanagiri college pharmacy sacp",
  vips: "vips pharmacy",
  asns: "adichunchanagiri school natural sciences asns",
  asahs: "allied health sciences asahs",
  acn: "adichunchanagiri college nursing",
  ahrc: "adichunchanagiri hospital research centre",
  acu: "adichunchanagiri university acu",
  mbbs: "mbbs medicine surgery",
  md: "md postgraduate medical",
  ms: "ms postgraduate surgery",
  bpharm: "bpharm pharmacy",
  dpharm: "dpharm diploma pharmacy",
  pharmd: "pharmd doctor pharmacy",
  mpharm: "mpharm pharmacy postgraduate",
  bpt: "bpt physiotherapy",
  mpt: "mpt physiotherapy",
  bsc: "bsc",
  bca: "bca computer applications",
  bba: "bba business administration",
  bcom: "bcom commerce",
  mcom: "mcom commerce",
  mba: "mba management",
  mca: "mca computer applications",
  bed: "bed education teacher",
  itep: "itep integrated teacher education",
  phd: "phd doctoral research",
  vc: "vice chancellor",
  hod: "head department hod",
  neet: "neet entrance",
  kcet: "kcet cet entrance",
  cet: "cet kcet entrance",
  comedk: "comedk entrance",
  pgcet: "pgcet entrance",
  fee: "fee fees tuition",
  fees: "fee fees tuition",
  cost: "fee fees",
  hostel: "hostel accommodation",
  canteen: "canteen food mess",
  bus: "bus transport",
  placement: "placement placements recruiters",
  placements: "placement placements recruiters",
  intake: "intake seats",
  seat: "seats intake",
  seats: "seats intake",
  principal: "principal",
  chancellor: "chancellor",
  registrar: "registrar",
  address: "address location contact",
  location: "location address",
  phone: "phone contact number",
  email: "email contact",
  scholarship: "scholarship scholarships",
  library: "library",
  naac: "naac accreditation",
  nirf: "nirf ranking",
};

/** Kannada words and transliterated Kannada → English search terms. */
export const INDIC_CONCEPTS: Record<string, string> = {
  "ಹಾಸ್ಟೆಲ್": "hostel accommodation",
  "ಹಾಸ್ಟೇಲ್": "hostel accommodation",
  "ವಸತಿ": "hostel accommodation",
  "ಊಟ": "food mess dining",
  "ಮೆಸ್": "mess dining food",
  "ಶುಲ್ಕ": "fee fees",
  "ಫೀಸ್": "fee fees",
  "ಫೀಸು": "fee fees",
  "ಪ್ರವೇಶ": "admission",
  "ದಾಖಲಾತಿ": "admission documents",
  "ಅಡ್ಮಿಷನ್": "admission",
  "ಅರ್ಹತೆ": "eligibility",
  "ದಾಖಲೆ": "documents required",
  "ಕೋರ್ಸ್": "courses programmes",
  "ಕೋರ್ಸು": "courses programmes",
  "ಕಾಲೇಜ": "college",
  "ವಿಶ್ವವಿದ್ಯಾಲಯ": "university",
  "ಇಂಜಿನಿಯರಿಂಗ್": "engineering bgsit",
  "ಎಂಜಿನಿಯರಿಂಗ್": "engineering bgsit",
  "ವೈದ್ಯಕೀಯ": "medical mbbs",
  "ಡಾಕ್ಟರ್": "medical mbbs doctor",
  "ಆಸ್ಪತ್ರೆ": "hospital",
  "ಫಾರ್ಮಸಿ": "pharmacy",
  "ನರ್ಸಿಂಗ್": "nursing",
  "ಕುಲಪತಿ": "chancellor",
  "ಉಪಕುಲಪತಿ": "vice chancellor",
  "ಕುಲಸಚಿವ": "registrar",
  "ಪ್ರಾಂಶುಪಾಲ": "principal",
  "ವಿಳಾಸ": "address location",
  "ಎಲ್ಲಿ": "where location address",
  "ಸಂಪರ್ಕ": "contact phone email",
  "ಸಹಾಯವಾಣಿ": "helpline contact phone",
  "ಗ್ರಂಥಾಲಯ": "library",
  "ಲೈಬ್ರರಿ": "library",
  "ಸಾರಿಗೆ": "transport bus",
  "ಬಸ್": "transport bus",
  "ವಿದ್ಯಾರ್ಥಿವೇತನ": "scholarship",
  "ಸ್ಕಾಲರ್": "scholarship",
  "ಸೌಲಭ್ಯ": "facilities",
  "ಸವಲಭ್ಯ": "facilities",
  "ಸೀಟು": "seats intake",
  "ಉದ್ಯೋಗ": "placement jobs",
  "ಪ್ಲೇಸ್ಮೆಂಟ್": "placement",
  "ಸಂಶೋಧನೆ": "research phd",
  "ಬಿಜಿಎಸ್": "bgs",
  "ಎಸಿಯು": "acu university",
  // Transliterated Kannada (matched as whole tokens)
  eshtu: "fee how much",
  yavudhu: "which programmes courses",
  yavudu: "which programmes courses",
  yava: "which",
  hege: "how process",
  hegide: "how facilities",
  beku: "required",
  yaaru: "who",
  yaru: "who",
  yelli: "where location",
  bagge: "about",
  sigutte: "available",
  ide: "available",
  idhe: "available",
};

const KANNADA_RE = /[ಀ-೿]/;

export function hasKannada(text: string): boolean {
  return KANNADA_RE.test(text);
}

/** Lowercase, join dotted abbreviations, drop punctuation. */
export function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[​-‍﻿]/g, "")
    .toLowerCase()
    // B.Pharm → bpharm, Ph.D. → phd, M.Tech → mtech, B.E. → be
    .replace(/\b([a-z]{1,2})\.(?=[a-z])/g, "$1")
    .replace(/\b([a-z])\.([a-z])\.?(?![a-z])/g, "$1$2")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}ಀ-೿]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stem(token: string): string {
  if (token.length <= 3 || /\d/.test(token) || KANNADA_RE.test(token)) return token;
  if (token.endsWith("ies") && token.length > 4) return token.slice(0, -3) + "y";
  if (token.endsWith("sses")) return token.slice(0, -2);
  if (token.endsWith("ss") || token.endsWith("us") || token.endsWith("is")) return token;
  if (token.endsWith("es") && /(ch|sh|x|z)es$/.test(token)) return token.slice(0, -2);
  if (token.endsWith("s")) return token.slice(0, -1);
  return token;
}

/** Tokens for indexing and matching (stopwords removed, light stemming). */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of normalize(text).split(" ")) {
    if (!raw || STOPWORDS.has(raw)) continue;
    if (raw.length === 1 && !/\d/.test(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

/** Damerau-free Levenshtein with an early exit once `max` is exceeded. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
