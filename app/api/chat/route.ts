import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import {
  runSarathiGraph,
  getSafeFallbackResponse,
  type SourceItem,
} from "@/lib/sarathi-graph";

export const maxDuration = 60;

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
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn("Telemetry network error:", msg);
      }
    );
}

export async function POST(request: Request) {
  const startTime = Date.now();

  let body: { message?: unknown; language?: unknown };
  try {
    body = (await request.json()) as { message?: unknown; language?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  try {
    const rawMessage = typeof body?.message === "string" ? body.message.trim() : "";
    const requestedLanguage =
      body?.language === "en" || body?.language === "kn" ? body.language : "auto";

    if (!rawMessage) {
      return NextResponse.json(
        { error: "Message content is required." },
        { status: 400 }
      );
    }

    const result = await runSarathiGraph({
      message: rawMessage,
      language: requestedLanguage,
    });

    const latencyMs = Date.now() - startTime;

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
        maxSim: result.maxSim,
        maxFts: result.maxFts,
        matched_chunks: result.retrievedChunks.map((c) => ({
          id: c.doc_id,
          title: c.title,
          score: c.combined_score,
        })),
      },
    });

    return NextResponse.json({
      answer: result.answer,
      language: result.language,
      sources: result.sources,
      model_used: result.modelUsed,
      latency_ms: latencyMs,
    });
  } catch (error: unknown) {
    console.error("SARATHI Chat API Error:", error);
    const fallback = getSafeFallbackResponse(false);
    return NextResponse.json({
      answer: fallback,
      language: "en",
      sources: [
        {
          title: "Admissions Office",
          source: "https://acu.edu.in",
          category: "Admissions",
        },
      ],
      latency_ms: Date.now() - startTime,
    });
  }
}
