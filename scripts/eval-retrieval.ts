/**
 * Retrieval test set. Each case passes when the expected fact appears in the
 * top chunks SARATHI would hand to the language model.
 *
 *   npx tsx scripts/eval-retrieval.ts          # keyword search only (no API key needed)
 *   GEMINI_API_KEY=… npx tsx scripts/eval-retrieval.ts   # hybrid (keyword + Gemini embeddings)
 *
 * Questions marked "log" are real questions from the robot's usage logs.
 */
import { retrieve, type ConversationTurn } from "../lib/knowledge/retrieve";

type Case = { q: string; expect: RegExp; history?: string[]; note?: string };

const CASES: Case[] = [
  // --- from real usage logs ---
  { q: "What engineering courses are offered at BGSIT?", expect: /computer science|electronics|information science/i, note: "log" },
  { q: "Who is the Vice-Chancellor of ACU?", expect: /vice[- ]chancellor/i, note: "log" },
  { q: "Colleges under ACU", expect: /BGS Institute of Technology|constituent|institutions/i, note: "log" },
  { q: "Can I know about the electronics and communication engineering?", expect: /electronics (and|&) communication/i, note: "log" },
  { q: "The fee structure of ECA", expect: /Electronics (and|&) Communication Engineering \| UG \| ₹? ?2,00,000/i, history: ["Can I know about the electronics and communication engineering?"], note: "log: STT heard ECE as ECA" },
  { q: "About BGS Insta Technology.", expect: /BGS Institute of Technology/i, note: "log: STT slip" },
  { q: "about BJS Institute of Technology.", expect: /BGS Institute of Technology/i, note: "log: STT slip" },
  { q: "ಆದಿಚುಂಚನಗಿರಿ ವಿಶ್ವವಿದ್ಯಾಲಯದ ಹಾಸ್ಟೆಲ್ ಸೌಲಭ್ಯಗಳು ಹೇಗಿವೆ?", expect: /hostel/i, note: "log: Kannada" },
  { q: "ಆದಿಚಂ ಚಿನಗಿರಿ ವಿಶ್ವವಿದ್ಯಾಲೆಯದ ಹಾಸ್ಟೆಲ್ ಸವ್ಲಬ್ಬಿಗಳು ಹೇಗಿವೆ.", expect: /hostel/i, note: "log: Kannada with STT slips" },
  { q: "nimige college bagge enu tilidide", expect: /university|college/i, note: "log: transliterated Kannada" },
  // --- admissions desk essentials ---
  { q: "What is the fee for computer science engineering?", expect: /Computer Science Engineering \| UG \| ₹? ?2,40,000/i },
  { q: "BE civil engineering fees", expect: /Civil Engineering \| UG \| ₹? ?1,00,000/i },
  { q: "hostel fee for engineering students", expect: /Hostel\s*[—-]\s*\d Sharing|hostel.*₹/i },
  { q: "How many MBBS seats are there?", expect: /\b(150|250)\b.*seats|seats.*\b(150|250)\b|MBBS Seats/i },
  { q: "Is NEET required for MBBS?", expect: /NEET/i },
  { q: "What documents are required for admission?", expect: /documents?|certificate|marks card/i },
  { q: "How do I apply for admission?", expect: /apply|application/i },
  { q: "Admission office phone number", expect: /\d{4,5}[- ]?\d{5,6}|\+91/i },
  { q: "What is the email for admissions?", expect: /admissions?@acu\.edu\.in/i },
  { q: "Where is the university located?", expect: /B\.?\s?G\.?\s?Nagara|Mandya/i },
  { q: "What pharmacy courses are available?", expect: /B\.?\s?Pharm|Pharm\.?\s?D|D\.?\s?Pharm/i },
  { q: "Tell me about nursing programmes", expect: /B\.?\s?Sc\.? Nursing|nursing/i },
  { q: "Do you have physiotherapy?", expect: /physiotherapy|BPT/i },
  { q: "What M.Tech programmes are offered?", expect: /M\.?\s?Tech/i },
  { q: "Is there an MBA programme?", expect: /\bMBA\b/i },
  { q: "PhD admission eligibility", expect: /Ph\.?\s?D/i },
  { q: "Scholarships available for students", expect: /scholarship/i },
  { q: "Placements at BGSIT", expect: /placement|recruit/i },
  { q: "Is the university NAAC accredited?", expect: /NAAC/i },
  { q: "Bus transport facility", expect: /transport|bus/i },
  { q: "B.Sc programmes in natural sciences", expect: /B\.?\s?Sc/i },
  { q: "BCA admission eligibility", expect: /BCA/i },
  { q: "B.Ed course details", expect: /B\.?\s?Ed/i },
  { q: "How big is the hospital?", expect: /\b\d{3,4}\b.*bed|bed/i },
  { q: "Who is the principal of BGSIT?", expect: /principal/i },
  // --- follow-ups ---
  { q: "what about the hostel fee?", expect: /Hostel/i, history: ["Fee for BE CSE at BGSIT"] },
  { q: "and the lateral entry fee?", expect: /Lateral/i, history: ["What is the fee for ECE?"] },
  // --- Kannada ---
  { q: "ಬಿಜಿಎಸ್ಐಟಿ ಎಂಜಿನಿಯರಿಂಗ್ ಕೋರ್ಸ್ ಶುಲ್ಕ ಎಷ್ಟು?", expect: /fee|₹|2,40,000|2,00,000/i },
  { q: "ಪ್ರವೇಶಕ್ಕೆ ಯಾವ ದಾಖಲೆಗಳು ಬೇಕು?", expect: /documents?|certificate/i },
  { q: "ವಿಶ್ವವಿದ್ಯಾಲಯ ಎಲ್ಲಿದೆ?", expect: /Nagara|Mandya|location/i },
];

async function main() {
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || undefined;
  let pass = 0;
  const started = Date.now();
  for (const c of CASES) {
    const history: ConversationTurn[] = (c.history || []).map((content) => ({ role: "user", content }));
    const r = await retrieve({ question: c.q, history, geminiKey, limit: 6 });
    const hit = r.chunks.findIndex((ch) => c.expect.test(`${ch.title}\n${ch.section}\n${ch.content}`));
    const ok = hit >= 0;
    if (ok) pass++;
    const fixes = Object.entries(r.corrections).map(([a, b]) => `${a}→${b}`).join(", ");
    console.log(
      `${ok ? "✓" : "✗"} [${r.confidence.padEnd(6)}] ${c.q.slice(0, 64).padEnd(64)} ${ok ? `#${hit + 1}` : "  "} ${fixes ? `(${fixes})` : ""}`
    );
    if (!ok) console.log(`     top: ${r.chunks.slice(0, 3).map((ch) => `${ch.title} › ${ch.section || "-"}`).join(" | ")}`);
  }
  const ms = Date.now() - started;
  console.log(`\n${pass}/${CASES.length} passed (${Math.round((100 * pass) / CASES.length)}%) — mode: ${geminiKey ? "hybrid" : "keyword-only"} — ${Math.round(ms / CASES.length)} ms/question`);
  if (pass / CASES.length < 0.85) process.exitCode = 1;
}

main();
