import { NextResponse } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

export const maxDuration = 60;

function detectIsKannada(text: string, lang?: string): boolean {
  if (lang === "kn") return true;
  if (lang === "en") return false;
  const knChars = (text.match(/[\u0C80-\u0CFF]/g) || []).length;
  const enChars = (text.match(/[a-zA-Z]/g) || []).length;
  return knChars > enChars;
}

// Clean text for natural speech synthesis and strict SSML XML compliance
function prepareTextForSpeech(raw: string, isKannada: boolean): string {
  let cleaned = raw
    // Escape XML special characters safely without breaking contractions like "don't"
    .replace(/&/g, isKannada ? " ಮತ್ತು " : " and ")
    .replace(/[<>"]/g, " ")
    // Strip emojis
    .replace(/[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/gu, "")
    // Strip markdown link targets and URLs
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
    .replace(/\(https?:\/\/[^\)]+\)/g, "")
    .replace(/https?:\/\/\S+/g, "")
    // Strip markdown formatting symbols (keep apostrophes intact!)
    .replace(/[*#_`•\[\]|~]/g, " ")
    .replace(/\s+-\s+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!isKannada) {
    cleaned = cleaned.replace(/\s*\([\u0C80-\u0CFF\s]+\)\s*/g, " ");
    cleaned = cleaned.replace(/[\u0C80-\u0CFF]+/g, "");
  }

  return cleaned
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .trim();
}

// Ensure speech ends cleanly on a sentence boundary instead of cutting off mid-word
function getOptimalSpeechChunk(text: string, maxLen = 1200): string {
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, maxLen);
  const lastSentenceBreak = Math.max(
    slice.lastIndexOf(". "),
    slice.lastIndexOf(".\n"),
    slice.lastIndexOf("? "),
    slice.lastIndexOf("!\n"),
    slice.lastIndexOf("! "),
    slice.lastIndexOf("। ")
  );
  if (lastSentenceBreak > 350) {
    return slice.slice(0, lastSentenceBreak + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace > 350) {
    return slice.slice(0, lastSpace).trim() + ".";
  }
  return slice.trim();
}

async function synthesizeWithEdgeTTS(
  textChunk: string,
  voice: string,
  locale: string
): Promise<Buffer> {
  const tts = new MsEdgeTTS();
  try {
    const synthesisPromise = (async () => {
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
        voiceLocale: locale,
      });

      const { audioStream } = tts.toStream(textChunk);
      const chunks: Buffer[] = [];
      try {
        for await (const chunk of audioStream) {
          chunks.push(Buffer.from(chunk));
        }
      } catch (streamErr: unknown) {
        if (chunks.length > 0) {
          console.warn(
            `TTS stream closed early (${chunks.length} chunks). Delivering collected audio.`
          );
        } else {
          throw streamErr;
        }
      }

      if (chunks.length === 0) {
        throw new Error("No audio chunks received from Edge TTS");
      }

      return Buffer.concat(chunks);
    })();

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Edge TTS timed out after 12s")), 12000)
    );

    return await Promise.race([synthesisPromise, timeoutPromise]);
  } finally {
    try {
      tts.close();
    } catch {
      // Ignore close cleanup errors
    }
  }
}

function splitForFallbackTTS(text: string, maxChunkLen = 180): string[] {
  const plain = text.replace(/&amp;/g, "and").replace(/&lt;|&gt;/g, " ");
  const words = plain.split(/\s+/);
  const parts: string[] = [];
  let current = "";
  for (const word of words) {
    if ((current + " " + word).trim().length > maxChunkLen) {
      if (current) parts.push(current.trim());
      current = word;
    } else {
      current = (current + " " + word).trim();
    }
  }
  if (current) parts.push(current.trim());
  return parts.slice(0, 6);
}

async function synthesizeWithGoogleFallback(textChunk: string, isKannada: boolean): Promise<Buffer> {
  const tl = isKannada ? "kn" : "en-IN";
  const segments = splitForFallbackTTS(textChunk, 180);
  const buffers: Buffer[] = [];

  for (const seg of segments) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(seg)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`Fallback TTS failed with status ${res.status}`);
    }
    buffers.push(Buffer.from(await res.arrayBuffer()));
  }

  if (buffers.length === 0) {
    throw new Error("Fallback TTS produced empty audio");
  }

  return Buffer.concat(buffers);
}

export async function POST(request: Request) {
  let body: { text?: unknown; language?: unknown; voice?: unknown };
  try {
    body = (await request.json()) as { text?: unknown; language?: unknown; voice?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  try {
    const rawText = typeof body?.text === "string" ? body.text.trim() : "";
    const requestedLang = typeof body?.language === "string" ? body.language : "auto";
    const requestedVoice = typeof body?.voice === "string" ? body.voice : undefined;

    if (!rawText) {
      return NextResponse.json({ error: "Text is required" }, { status: 400 });
    }

    const isKannada = detectIsKannada(rawText, requestedLang);
    const cleanText = prepareTextForSpeech(rawText, isKannada);

    if (!cleanText) {
      return NextResponse.json({ error: "No speakable content" }, { status: 400 });
    }

    let voice = isKannada ? "kn-IN-SapnaNeural" : "en-IN-NeerjaNeural";
    let locale = isKannada ? "kn-IN" : "en-IN";

    if (requestedVoice && (requestedVoice.startsWith("kn-") || requestedVoice.startsWith("en-"))) {
      voice = requestedVoice;
      locale = requestedVoice.slice(0, 5);
    }

    const textChunk = getOptimalSpeechChunk(cleanText, 1200);

    let audioBuffer: Buffer;
    try {
      audioBuffer = await synthesizeWithEdgeTTS(textChunk, voice, locale);
    } catch (edgeErr: unknown) {
      console.warn(
        "Edge TTS failed, falling back to Google TTS:",
        edgeErr instanceof Error ? edgeErr.message : edgeErr
      );
      audioBuffer = await synthesizeWithGoogleFallback(textChunk, isKannada);
    }

    return new NextResponse(new Uint8Array(audioBuffer), {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Length": audioBuffer.length.toString(),
        "Cache-Control": "no-store",
      },
    });
  } catch (error: unknown) {
    const details = error instanceof Error ? error.message : String(error);
    console.error("Neural TTS API error:", details);
    return NextResponse.json(
      { error: "Failed to synthesize speech", details },
      { status: 500 }
    );
  }
}
