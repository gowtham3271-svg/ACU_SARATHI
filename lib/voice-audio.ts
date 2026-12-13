/**
 * Manages HTMLAudioElement playback, autoplay priming, request cancellation,
 * and browser SpeechSynthesis fallback outside React render state.
 */

export function detectIsKannadaText(text: string, lang?: "en" | "kn"): boolean {
  if (lang === "kn") return true;
  if (lang === "en") return false;
  const knChars = (text.match(/[\u0C80-\u0CFF]/g) || []).length;
  const enChars = (text.match(/[a-zA-Z]/g) || []).length;
  return knChars > enChars;
}

const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

export class VoiceOutputController {
  private audioEl: HTMLAudioElement | null = null;
  private currentBlobUrl: string | null = null;
  private activeController: AbortController | null = null;
  private generation = 0;
  private voices: SpeechSynthesisVoice[] = [];
  private onSpeakingChange: (speaking: boolean) => void;

  constructor(onSpeakingChange: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange;
  }

  public refreshVoices() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const list = window.speechSynthesis.getVoices();
      if (list.length > 0) {
        this.voices = list;
      }
    }
  }

  private clearElementHandlers(audio: HTMLAudioElement) {
    audio.onplay = null;
    audio.onended = null;
    audio.onerror = null;
  }

  private revokeCurrentBlobUrl() {
    if (this.currentBlobUrl) {
      URL.revokeObjectURL(this.currentBlobUrl);
      this.currentBlobUrl = null;
    }
  }

  /**
   * Unlocks the reusable HTMLAudioElement synchronously inside a user gesture
   * so delayed async TTS responses can play on strict mobile/desktop browsers.
   */
  public prime() {
    if (typeof window === "undefined") return;
    try {
      if (!this.audioEl) {
        this.audioEl = new Audio();
      }
      const audio = this.audioEl;
      const genAtPrime = this.generation;
      this.clearElementHandlers(audio);
      audio.muted = true;
      audio.src = SILENT_WAV_DATA_URI;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise
          .then(() => {
            // Only pause/reset if speak() hasn't already taken over this element
            if (this.generation === genAtPrime) {
              audio.pause();
              audio.currentTime = 0;
              audio.muted = false;
            }
          })
          .catch(() => {
            if (this.generation === genAtPrime) {
              audio.muted = false;
            }
          });
      } else {
        audio.muted = false;
      }
    } catch {
      // Ignore priming errors on restricted platforms
    }
  }

  public stop() {
    this.generation += 1;

    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }

    if (this.audioEl) {
      this.clearElementHandlers(this.audioEl);
      try {
        this.audioEl.pause();
        this.audioEl.currentTime = 0;
      } catch {
        // Ignore pause errors
      }
      this.audioEl.muted = false;
    }

    this.revokeCurrentBlobUrl();

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speechSynthesis cancel errors
      }
    }

    this.onSpeakingChange(false);
  }

  public speakFallbackWebSpeech(text: string, lang?: "en" | "kn", expectedGen?: number) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      this.onSpeakingChange(false);
      return;
    }
    if (expectedGen !== undefined && expectedGen !== this.generation) {
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const isKannada = detectIsKannadaText(text, lang);
      let cleanText = text
        .replace(/[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/gu, "")
        .replace(/https?:\/\/\S+/g, "")
        .replace(/[*#_`•\-]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      if (!isKannada) {
        cleanText = cleanText
          .replace(/\s*\([\u0C80-\u0CFF\s]+\)\s*/g, " ")
          .replace(/[\u0C80-\u0CFF]+/g, "")
          .trim();
      }

      if (!cleanText) {
        this.onSpeakingChange(false);
        return;
      }

      const utterance = new SpeechSynthesisUtterance(cleanText);
      utterance.lang = isKannada ? "kn-IN" : "en-IN";

      const availableVoices =
        this.voices.length > 0 ? this.voices : window.speechSynthesis.getVoices();
      const preferredVoice =
        availableVoices.find(
          (v) =>
            (isKannada ? v.lang.startsWith("kn") : v.lang.startsWith("en")) &&
            /female|zira|heera|neerja|sapna|priya|veena/i.test(v.name)
        ) ||
        availableVoices.find((v) =>
          isKannada ? v.lang.startsWith("kn") : v.lang.startsWith("en")
        );

      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }

      utterance.onstart = () => this.onSpeakingChange(true);
      utterance.onend = () => this.onSpeakingChange(false);
      utterance.onerror = () => this.onSpeakingChange(false);
      window.speechSynthesis.speak(utterance);
    } catch {
      this.onSpeakingChange(false);
    }
  }

  public async speak(text: string, lang?: "en" | "kn", shouldAbort?: () => boolean) {
    if (typeof window === "undefined") return;
    this.stop();

    const gen = this.generation;
    const controller = new AbortController();
    this.activeController = controller;
    const isKannada = detectIsKannadaText(text, lang);

    try {
      this.onSpeakingChange(true);
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          language: isKannada ? "kn" : "en",
        }),
        signal: controller.signal,
      });

      if (gen !== this.generation || shouldAbort?.()) {
        return;
      }

      if (!res.ok) {
        throw new Error(`TTS request failed with status ${res.status}`);
      }

      const blob = await res.blob();
      if (gen !== this.generation || shouldAbort?.()) {
        return;
      }

      const audioUrl = URL.createObjectURL(blob);
      this.revokeCurrentBlobUrl();
      this.currentBlobUrl = audioUrl;

      if (!this.audioEl) {
        this.audioEl = new Audio();
      }
      const audio = this.audioEl;
      this.clearElementHandlers(audio);
      audio.muted = false;
      audio.src = audioUrl;

      audio.onplay = () => {
        if (gen === this.generation) this.onSpeakingChange(true);
      };
      audio.onended = () => {
        if (gen === this.generation) this.onSpeakingChange(false);
        this.revokeCurrentBlobUrl();
      };
      audio.onerror = () => {
        this.revokeCurrentBlobUrl();
        if (gen === this.generation && !shouldAbort?.()) {
          this.speakFallbackWebSpeech(text, isKannada ? "kn" : "en", gen);
        } else {
          this.onSpeakingChange(false);
        }
      };

      await audio.play();
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (gen !== this.generation || shouldAbort?.()) {
        return;
      }
      console.warn("Using browser speech synthesis fallback:", err);
      this.speakFallbackWebSpeech(text, isKannada ? "kn" : "en", gen);
    } finally {
      if (this.activeController === controller) {
        this.activeController = null;
      }
    }
  }
}
