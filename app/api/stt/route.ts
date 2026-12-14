import { NextResponse } from "next/server";
import { getSecret } from "@/lib/supabase";

export const maxDuration = 60;

type RequestedLanguage = "auto" | "en" | "kn";

interface WhisperSegment {
  text?: string;
  avg_logprob?: number;
  no_speech_prob?: number;
}

interface WhisperVerboseResponse {
  text?: string;
  language?: string;
  duration?: number;
  segments?: WhisperSegment[];
}

const WHISPER_MODEL = "whisper-large-v3";

const EN_PROMPT =
  "Adichunchanagiri University, ACU, SARATHI, BGSIT, AIMS, SACP, ACN, ASAHS, AHRC, BG Nagara, Mandya, KCET, COMEDK, NEET, MBBS, B.E., B.Pharm, hostel, fees, Vice-Chancellor.";
const KN_PROMPT =
  "ಆದಿಚುಂಚನಗಿರಿ ವಿಶ್ವವಿದ್ಯಾಲಯ, ಸಾರಥಿ, ಬಿಜಿಎಸ್ಐಟಿ, ಹಾಸ್ಟೆಲ್, ಸೌಲಭ್ಯ, ಶುಲ್ಕ, ಪ್ರವೇಶ, ಕೋರ್ಸ್‌ಗಳು, ಎಂಜಿನಿಯರಿಂಗ್, ವೈದ್ಯಕೀಯ, ಫಾರ್ಮಸಿ, ನರ್ಸಿಂಗ್, ಉಪಕುಲಪತಿಗಳು.";
const BILINGUAL_PROMPT =
  "ACU, SARATHI, BGSIT, AIMS, ಸಾರಥಿ, ಹಾಸ್ಟೆಲ್, ವಿಶ್ವವಿದ್ಯಾಲಯ.";

const UNCONDITIONAL_HALLUCINATIONS = new Set([
  "thank you for watching",
  "thanks for watching",
  "thanks for listening",
  "thank you for listening",
  "please subscribe",
  "like and subscribe",
  "subtitles by",
  "amara org",
  "amara.org",
  "mbc",
  "mbc news",
]);

const SILENCE_LIKELY_PHRASES = new Set([
  "you",
  "thank you",
  "thanks",
  "bye",
  "goodbye",
  "okay",
  "ok",
  "hmm",
  "uh",
  "um",
]);

function getExtensionFromMime(mimeType: string, fallbackName?: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("webm")) return "webm";
  if (lower.includes("mp4") || lower.includes("m4a") || lower.includes("aac")) return "mp4";
  if (lower.includes("ogg") || lower.includes("opus")) return "ogg";
  if (lower.includes("wav")) return "wav";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  if (lower.includes("flac")) return "flac";
  if (fallbackName && fallbackName.includes(".")) {
    const ext = fallbackName.split(".").pop()?.toLowerCase();
    if (ext && /^[a-z0-9]{2,5}$/.test(ext)) return ext;
  }
  return "webm";
}

function getSegmentStats(segments?: WhisperSegment[]) {
  if (!segments || segments.length === 0) {
    return { avgLogprob: -0.5, maxNoSpeechProb: 0.2, meanNoSpeechProb: 0.2 };
  }
  let logprobSum = 0;
  let noSpeechSum = 0;
  let maxNoSpeech = 0;
  for (const s of segments) {
    logprobSum += typeof s.avg_logprob === "number" ? s.avg_logprob : -0.5;
    const nsp = typeof s.no_speech_prob === "number" ? s.no_speech_prob : 0;
    noSpeechSum += nsp;
    if (nsp > maxNoSpeech) maxNoSpeech = nsp;
  }
  return {
    avgLogprob: logprobSum / segments.length,
    meanNoSpeechProb: noSpeechSum / segments.length,
    maxNoSpeechProb: maxNoSpeech,
  };
}

function isLikelySilenceHallucination(
  text: string,
  segments?: WhisperSegment[],
  duration?: number
): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const cleaned = trimmed
    .toLowerCase()
    .replace(/^[^\w\u0C80-\u0CFF]+|[^\w\u0C80-\u0CFF]+$/g, "")
    .replace(/\s+/g, " ");
  if (!cleaned && !/[\u0C80-\u0CFF]/.test(trimmed)) return true;

  if (UNCONDITIONAL_HALLUCINATIONS.has(cleaned) || /^(subtitles|captioned)\s+by\b/i.test(cleaned)) {
    return true;
  }

  const { avgLogprob, meanNoSpeechProb, maxNoSpeechProb } = getSegmentStats(segments);
  if (meanNoSpeechProb >= 0.72 && avgLogprob < -0.55) return true;
  if (avgLogprob <= -1.1) return true;

  if (
    SILENCE_LIKELY_PHRASES.has(cleaned) &&
    (meanNoSpeechProb >= 0.15 ||
      maxNoSpeechProb >= 0.25 ||
      avgLogprob < -0.3 ||
      (typeof duration === "number" && duration <= 1.5))
  ) {
    return true;
  }
  return false;
}

async function callGroqWhisper(
  apiKey: string,
  audioBuffer: ArrayBuffer,
  mimeType: string,
  ext: string,
  language?: "en" | "kn",
  prompt?: string
): Promise<{ ok: boolean; status: number; data?: WhisperVerboseResponse; errorText?: string }> {
  const form = new FormData();
  form.append("file", new Blob([audioBuffer], { type: mimeType || "audio/webm" }), `speech.${ext}`);
  form.append("model", WHISPER_MODEL);
  form.append("response_format", "verbose_json");
  form.append("temperature", "0");
  if (language) {
    form.append("language", language);
  }
  if (prompt) {
    form.append("prompt", prompt);
  }

  const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
    signal: AbortSignal.timeout(25000),
  });

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    return { ok: false, status: res.status, errorText };
  }

  const data = (await res.json()) as WhisperVerboseResponse;
  return { ok: true, status: res.status, data };
}

const GEMINI_STT_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "gemini-flash-lite-latest",
];

async function transcribeWithGeminiFallback(
  apiKey: string,
  audioBuffer: ArrayBuffer,
  mimeType: string,
  requestedLang: RequestedLanguage
): Promise<{ transcript: string; detectedLanguage: "en" | "kn" } | null> {
  const base64Audio = Buffer.from(audioBuffer).toString("base64");
  const normalizedMime = (mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
  const langInstruction =
    requestedLang === "kn"
      ? "Transcribe the spoken audio strictly in Kannada script (ಕನ್ನಡ) if Kannada is spoken, or preserve proper acronyms like ACU/BGSIT/AIMS."
      : requestedLang === "en"
      ? "Transcribe the spoken audio strictly in English."
      : "Transcribe the spoken audio verbatim in its spoken language (English or Kannada script ಕನ್ನಡ).";

  for (const modelName of GEMINI_STT_MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
          apiKey
        )}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: `${langInstruction} Output ONLY the exact spoken transcript with no commentary. If there is only silence or background noise with no clear words, output EMPTY.`,
                  },
                  {
                    inlineData: {
                      mimeType: normalizedMime,
                      data: base64Audio,
                    },
                  },
                ],
              },
            ],
            generationConfig: { temperature: 0, maxOutputTokens: 256 },
          }),
          signal: AbortSignal.timeout(10000),
        }
      );

      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (json.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "").trim();
      if (!text || /^EMPTY\.?$/i.test(text)) {
        return { transcript: "", detectedLanguage: requestedLang === "kn" ? "kn" : "en" };
      }
      const detectedLanguage: "en" | "kn" = /[\u0C80-\u0CFF]/.test(text) ? "kn" : "en";
      return { transcript: text, detectedLanguage };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`Gemini STT (${modelName}) failed: ${msg}`);
    }
  }
  return null;
}

export async function GET() {
  const groqApiKey = await getSecret("GROQ_API_KEY");
  const geminiApiKey =
    (await getSecret("GEMINI_API_KEY")) || (await getSecret("GOOGLE_API_KEY"));
  return NextResponse.json(
    { cloudSttAvailable: Boolean(groqApiKey || geminiApiKey) },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  const startTime = Date.now();

  try {
    const formData = await request.formData();
    const audioEntry = formData.get("audio");
    const rawLang = formData.get("language");
    const requestedLang: RequestedLanguage =
      rawLang === "en" || rawLang === "kn" ? rawLang : "auto";

    if (!(audioEntry instanceof Blob) || audioEntry.size === 0) {
      return NextResponse.json(
        { error: "INVALID_AUDIO", message: "No audio payload received." },
        { status: 400 }
      );
    }

    if (audioEntry.size > 15 * 1024 * 1024) {
      return NextResponse.json(
        { error: "AUDIO_TOO_LARGE", message: "Audio recording exceeds 15MB limit." },
        { status: 413 }
      );
    }

    const groqApiKey = await getSecret("GROQ_API_KEY");
    const geminiApiKey =
      (await getSecret("GEMINI_API_KEY")) || (await getSecret("GOOGLE_API_KEY"));

    if (!groqApiKey && !geminiApiKey) {
      return NextResponse.json(
        { error: "STT_UNAVAILABLE", message: "Speech transcription service is not configured." },
        { status: 503 }
      );
    }

    const audioBuffer = await audioEntry.arrayBuffer();
    const mimeType = audioEntry.type || "audio/webm";
    const fileName = "name" in audioEntry && typeof audioEntry.name === "string" ? audioEntry.name : undefined;
    const ext = getExtensionFromMime(mimeType, fileName);

    if (!groqApiKey && geminiApiKey) {
      const gemResult = await transcribeWithGeminiFallback(
        geminiApiKey,
        audioBuffer,
        mimeType,
        requestedLang
      );
      if (!gemResult) {
        return NextResponse.json(
          { error: "STT_FAILED", message: "Could not transcribe audio right now." },
          { status: 502 }
        );
      }
      return NextResponse.json({
        transcript: gemResult.transcript,
        emptyReason: gemResult.transcript ? undefined : "no-speech",
        detectedLanguage: gemResult.detectedLanguage,
        latency_ms: Date.now() - startTime,
      });
    }

    let chosenData: WhisperVerboseResponse | undefined;

    if (requestedLang === "en" || requestedLang === "kn") {
      const result = await callGroqWhisper(
        groqApiKey,
        audioBuffer,
        mimeType,
        ext,
        requestedLang,
        requestedLang === "kn" ? KN_PROMPT : EN_PROMPT
      );

      if (!result.ok || !result.data) {
        if (geminiApiKey) {
          const gemResult = await transcribeWithGeminiFallback(
            geminiApiKey,
            audioBuffer,
            mimeType,
            requestedLang
          );
          if (gemResult) {
            return NextResponse.json({
              transcript: gemResult.transcript,
              emptyReason: gemResult.transcript ? undefined : "no-speech",
              detectedLanguage: gemResult.detectedLanguage,
              latency_ms: Date.now() - startTime,
            });
          }
        }
        console.error(`Groq STT (${requestedLang}) failed [${result.status}]:`, result.errorText);
        return NextResponse.json(
          { error: "STT_FAILED", message: "Could not transcribe audio right now." },
          { status: 502 }
        );
      }
      chosenData = result.data;
    } else {
      // Auto mode: Run auto-detect first, then re-verify with Kannada if Whisper guesses another Indic language or low-confidence text
      const autoResult = await callGroqWhisper(
        groqApiKey,
        audioBuffer,
        mimeType,
        ext,
        undefined,
        BILINGUAL_PROMPT
      );

      if (!autoResult.ok || !autoResult.data) {
        if (geminiApiKey) {
          const gemResult = await transcribeWithGeminiFallback(
            geminiApiKey,
            audioBuffer,
            mimeType,
            requestedLang
          );
          if (gemResult) {
            return NextResponse.json({
              transcript: gemResult.transcript,
              emptyReason: gemResult.transcript ? undefined : "no-speech",
              detectedLanguage: gemResult.detectedLanguage,
              latency_ms: Date.now() - startTime,
            });
          }
        }
        console.error(`Groq STT (auto) failed [${autoResult.status}]:`, autoResult.errorText);
        return NextResponse.json(
          { error: "STT_FAILED", message: "Could not transcribe audio right now." },
          { status: 502 }
        );
      }

      chosenData = autoResult.data;
      const detectedLower = (chosenData.language || "").toLowerCase();
      const autoStats = getSegmentStats(chosenData.segments);
      const hasNonEnKnScript = /[\u0900-\u0C7F\u0D00-\u0D7F]/.test(chosenData.text || "");

      const shouldTryKannada =
        detectedLower !== "kannada" &&
        (detectedLower !== "english" || hasNonEnKnScript || autoStats.avgLogprob < -0.45);

      if (
        shouldTryKannada &&
        !isLikelySilenceHallucination(
          chosenData.text || "",
          chosenData.segments,
          chosenData.duration
        )
      ) {
        const knResult = await callGroqWhisper(
          groqApiKey,
          audioBuffer,
          mimeType,
          ext,
          "kn",
          KN_PROMPT
        );

        if (knResult.ok && knResult.data && (knResult.data.text || "").trim()) {
          const knStats = getSegmentStats(knResult.data.segments);
          if (hasNonEnKnScript || knStats.avgLogprob > autoStats.avgLogprob + 0.05) {
            chosenData = knResult.data;
          }
        }
      }
    }

    const rawText = (chosenData?.text || "").trim();
    if (isLikelySilenceHallucination(rawText, chosenData?.segments, chosenData?.duration)) {
      return NextResponse.json({
        transcript: "",
        emptyReason: "no-speech",
        detectedLanguage: requestedLang === "kn" ? "kn" : "en",
        latency_ms: Date.now() - startTime,
      });
    }

    const detectedLang: "en" | "kn" =
      (chosenData?.language || "").toLowerCase() === "kannada" || /[\u0C80-\u0CFF]/.test(rawText)
        ? "kn"
        : "en";

    return NextResponse.json({
      transcript: rawText,
      detectedLanguage: detectedLang,
      latency_ms: Date.now() - startTime,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("STT API Error:", message);
    return NextResponse.json(
      { error: "STT_ERROR", message: "Failed to process voice recording." },
      { status: 500 }
    );
  }
}
