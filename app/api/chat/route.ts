import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import {
  runSarathiGraph,
  getSafeFallbackResponse,
  ADMISSIONS_CONTACT,
  type ConversationTurn,
  type SourceItem,
} from "@/lib/sarathi-graph";

export const maxDuration = 60;

const MAX_MESSAGE_CHARS = 1000;
const MAX_HISTORY = 6;

function logTelemetry(params: {
  question: string;
  reply: string;
  language: "en" | "kn";
  latencyMs: number;
  sources: SourceItem[];
  context: Record<string, unknown>;
}) {
  supabase
    .rpc("log_sarathi_question", {
      p_question: params.question,
      p_reply: params.reply,
      p_language: params.language,
      p_latency_ms: params.latencyMs,
      p_sources: params.sources,
      p_context: params.context,
    })
    .then(
      ({ error }) => {
        if (error) console.warn("Telemetry log warning:", error.message);
      },
      (err: unknown) => console.warn("Telemetry network error:", err instanceof Error ? err.message : String(err))
    );
}

function parseHistory(raw: unknown): ConversationTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (t): t is ConversationTurn =>
        !!t &&
        typeof t === "object" &&
        ((t as ConversationTurn).role === "user" || (t as ConversationTurn).role === "assistant") &&
        typeof (t as ConversationTurn).content === "string" &&
        (t as ConversationTurn).content.trim().length > 0
    )
    .slice(-MAX_HISTORY)
    .map((t) => ({ role: t.role, content: t.content.slice(0, MAX_MESSAGE_CHARS * 2) }));
}

export async function POST(request: Request) {
  const startTime = Date.now();

  let body: { message?: unknown; language?: unknown; history?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const rawMessage = typeof body?.message === "string" ? body.message.trim().slice(0, MAX_MESSAGE_CHARS) : "";
  const requestedLanguage = body?.language === "en" || body?.language === "kn" ? body.language : "auto";
  if (!rawMessage) {
    return NextResponse.json({ error: "Message content is required." }, { status: 400 });
  }

  try {
    const result = await runSarathiGraph({
      message: rawMessage,
      language: requestedLanguage,
      history: parseHistory(body.history),
    });
    const latencyMs = Date.now() - startTime;
    const r = result.retrieval;

    logTelemetry({
      question: rawMessage,
      reply: result.answer,
      language: result.language,
      latencyMs,
      sources: result.sources,
      context: {
        intent: result.intent,
        modelUsed: result.modelUsed,
        unverified: result.unverified,
        confidence: r?.confidence ?? null,
        corrections: r?.corrections ?? {},
        usedVectors: r?.usedVectors ?? false,
        topKeywordScore: r?.topKeywordScore ?? 0,
        topVectorScore: r?.topVectorScore ?? 0,
        searchText: r?.searchText ?? null,
        matched_chunks: (r?.chunks ?? []).map((c) => ({ id: c.id, title: c.title, score: Number(c.score.toFixed(4)) })),
      },
    });

    return NextResponse.json({
      answer: result.answer,
      language: result.language,
      sources: result.sources,
      model_used: result.modelUsed,
      confidence: r?.confidence ?? "fastpath",
      latency_ms: latencyMs,
    });
  } catch (error: unknown) {
    console.error("SARATHI Chat API Error:", error);
    return NextResponse.json({
      answer: getSafeFallbackResponse(false),
      language: "en",
      sources: [{ title: "Admissions Office", source: ADMISSIONS_CONTACT.website, category: "Admissions" }],
      model_used: "error-fallback",
      latency_ms: Date.now() - startTime,
    });
  }
}
