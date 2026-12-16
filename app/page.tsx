"use client";

import { useEffect, useState, useRef, useSyncExternalStore, useCallback } from "react";
import { VoiceOutputController, detectIsKannadaText } from "@/lib/voice-audio";

type LanguageMode = "auto" | "en" | "kn";

type SourceLink = { title: string; source: string; category?: string };

type Turn = {
  id: string;
  role: "user" | "assistant";
  text: string;
  lang?: "en" | "kn";
  sources?: SourceLink[];
  pending?: boolean;
  failed?: boolean;
};

let turnCounter = 0;
const newId = () => `${Date.now().toString(36)}-${++turnCounter}`;

/** A new visitor gets a clean screen after this much inactivity. */
const IDLE_RESET_MS = 90_000;

const TOPICS: Array<{ kn: string; en: string; askEn: string; askKn: string }> = [
  { kn: "ಶುಲ್ಕ", en: "Fees", askEn: "What are the fees for engineering courses at BGSIT?", askKn: "BGSIT ಎಂಜಿನಿಯರಿಂಗ್ ಕೋರ್ಸ್‌ಗಳ ಶುಲ್ಕ ಎಷ್ಟು?" },
  { kn: "ಕೋರ್ಸ್‌ಗಳು", en: "Courses", askEn: "Which programmes does Adichunchanagiri University offer?", askKn: "ವಿಶ್ವವಿದ್ಯಾಲಯದಲ್ಲಿ ಯಾವ ಕೋರ್ಸ್‌ಗಳು ಇವೆ?" },
  { kn: "ವೈದ್ಯಕೀಯ", en: "MBBS & medical", askEn: "How do I get MBBS admission at AIMS?", askKn: "AIMS ನಲ್ಲಿ MBBS ಪ್ರವೇಶ ಹೇಗೆ?" },
  { kn: "ಅರ್ಹತೆ, ದಾಖಲೆಗಳು", en: "Eligibility & documents", askEn: "What documents are required for admission?", askKn: "ಪ್ರವೇಶಕ್ಕೆ ಯಾವ ದಾಖಲೆಗಳು ಬೇಕು?" },
  { kn: "ಹಾಸ್ಟೆಲ್", en: "Hostel", askEn: "What are the hostel facilities and fees?", askKn: "ಹಾಸ್ಟೆಲ್ ಸೌಲಭ್ಯ ಮತ್ತು ಶುಲ್ಕ ಹೇಗಿದೆ?" },
  { kn: "ಸಂಪರ್ಕ, ವಿಳಾಸ", en: "Contact & location", askEn: "How can I contact the admissions office, and where is the campus?", askKn: "ಪ್ರವೇಶ ಕಚೇರಿಯ ಸಂಪರ್ಕ ಮತ್ತು ವಿಳಾಸ ಏನು?" },
];

function sourceLabel(s: SourceLink): string {
  try {
    const u = new URL(s.source);
    return `${s.title} (${u.hostname.replace(/^www\./, "")})`;
  } catch {
    return s.title;
  }
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="2.5" width="6" height="12" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />
    </svg>
  );
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
  message?: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface IWindow extends Window {
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitAudioContext?: typeof AudioContext;
}

const emptySubscribe = () => () => {};

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const win = window as IWindow;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function getPreferredAudioMimeType(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function mapMicErrorToMessage(error: unknown, isKn: boolean): string {
  const errName = error instanceof DOMException ? error.name : error instanceof Error ? error.name : "";
  if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
    return isKn
      ? "ಮೈಕ್ರೊಫೋನ್ ಅನುಮತಿ ನಿರಾಕರಿಸಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಬ್ರೌಸರ್ ಸೆಟ್ಟಿಂಗ್‌ಗಳಲ್ಲಿ ಮೈಕ್ರೊಫೋನ್ ಅನುಮತಿಸಿ."
      : "Microphone permission denied. Please allow microphone access in your browser settings.";
  }
  if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
    return isKn
      ? "ಮೈಕ್ರೊಫೋನ್ ಕಂಡುಬಂದಿಲ್ಲ. ದಯವಿಟ್ಟು ಮೈಕ್ರೊಫೋನ್ ಸಂಪರ್ಕಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
      : "No microphone detected. Please connect a microphone and try again.";
  }
  if (errName === "NotReadableError" || errName === "TrackStartError") {
    return isKn
      ? "ಮೈಕ್ರೊಫೋನ್ ಬೇರೆ ಆಪ್‌ನಲ್ಲಿ ಬಳಕೆಯಲ್ಲಿದೆ. ದಯವಿಟ್ಟು ಅದನ್ನು ಮುಚ್ಚಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
      : "Microphone is in use by another app. Close other apps using the mic and try again.";
  }
  if (errName === "SecurityError") {
    return isKn
      ? "ಧ್ವನಿ ಇನ್‌ಪುಟ್‌ಗೆ HTTPS ಅಥವಾ localhost ಸಂಪರ್ಕದ ಅಗತ್ಯವಿದೆ."
      : "Voice input requires a secure HTTPS or localhost connection.";
  }
  return isKn
    ? "ಮೈಕ್ರೊಫೋನ್ ಪ್ರಾರಂಭಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಟೈಪ್ ಮಾಡಿ ಅಥವಾ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
    : "Could not start the microphone. Please check your mic settings or type your question.";
}

function mapWebSpeechErrorToMessage(code: string | undefined, isKn: boolean): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return isKn
        ? "ಧ್ವನಿ ಗುರುತಿಸುವಿಕೆ ಅನುಮತಿ ನಿರಾಕರಿಸಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಮೈಕ್ರೊಫೋನ್ ಅನುಮತಿಸಿ."
        : "Speech recognition permission denied. Please allow microphone access.";
    case "audio-capture":
      return isKn
        ? "ಮೈಕ್ರೊಫೋನ್‌ನಿಂದ ಧ್ವನಿ ಪಡೆಯಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ಮೈಕ್ ಸಂಪರ್ಕ ಪರಿಶೀಲಿಸಿ."
        : "Unable to capture audio from your microphone. Please check your mic.";
    case "no-speech":
      return isKn
        ? "ಯಾವುದೇ ಧ್ವನಿ ಕೇಳಿಸಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮೈಕ್ ಹತ್ತಿರ ಸ್ಪಷ್ಟವಾಗಿ ಮಾತನಾಡಿ."
        : "No speech detected. Tap the microphone and speak clearly.";
    case "network":
      return isKn
        ? "ಬ್ರೌಸರ್ ಧ್ವನಿ ಸೇವೆಗೆ ನೆಟ್‌ವರ್ಕ್ ದೋಷ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
        : "Browser speech service network error. Please try again or type your question.";
    default:
      return isKn
        ? "ಧ್ವನಿ ಗುರುತಿಸುವಿಕೆಯಲ್ಲಿ ತೊಂದರೆಯಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
        : "Could not recognize speech. Please try again.";
  }
}

function renderFormattedLine(line: string) {
  const normalized = line.replace(/^\s*[\*\-]\s+/, "• ");
  const parts = normalized.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    return <span key={idx}>{part}</span>;
  });
}

export default function Home() {
  const [languageMode, setLanguageMode] = useState<LanguageMode>("auto");
  const [inputText, setInputText] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [isResponding, setIsResponding] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [speechTranscript, setSpeechTranscript] = useState("");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [autoVoice, setAutoVoice] = useState(true);

  const isClientMounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const hasMediaRecorder =
    isClientMounted &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";
  const hasWebSpeech = isClientMounted && Boolean(getSpeechRecognitionCtor());
  const micSupported = !isClientMounted || hasMediaRecorder || hasWebSpeech;

  // Refs for race-free async voice/TTS state
  const voiceOutputRef = useRef<VoiceOutputController | null>(null);
  const voiceSessionIdRef = useRef(0);
  const isListeningRef = useRef(false);
  const isRespondingRef = useRef(false);
  const isTranscribingRef = useRef(false);
  const autoVoiceRef = useRef(true);
  const preferWebSpeechRef = useRef(false);
  const cloudSttAvailableRef = useRef<boolean | null>(null);

  // MediaRecorder + Web Audio VAD refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const vadIntervalRef = useRef<number | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const discardRecordingRef = useRef(false);
  const manualStopRef = useRef(false);
  const hasSpokenRef = useRef(false);
  const recordingStartAtRef = useRef(0);
  const lastVoiceAtRef = useRef(0);
  const sttAbortRef = useRef<AbortController | null>(null);

  // Web Speech API fallback refs
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const currentTranscriptRef = useRef<string>("");
  const webSpeechSubmittedRef = useRef(false);
  const turnsRef = useRef<Turn[]>([]);
  const isSpeakingRef = useRef(false);
  const lastActivityRef = useRef(0);
  const conversationEndRef = useRef<HTMLDivElement | null>(null);

  const getVoiceOutput = useCallback(() => {
    if (!voiceOutputRef.current) {
      voiceOutputRef.current = new VoiceOutputController((speaking) => {
        isSpeakingRef.current = speaking;
        setIsSpeaking(speaking);
      });
    }
    return voiceOutputRef.current;
  }, []);

  const stopSpeaking = useCallback(() => {
    voiceOutputRef.current?.stop();
    setIsSpeaking(false);
  }, []);

  const releaseMediaResources = useCallback(() => {
    if (vadIntervalRef.current !== null) {
      window.clearInterval(vadIntervalRef.current);
      vadIntervalRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const clearWebSpeechTimer = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const abortActiveVoiceCapture = useCallback(
    (bumpSession = true) => {
      if (bumpSession) {
        voiceSessionIdRef.current += 1;
      }
      discardRecordingRef.current = true;
      manualStopRef.current = false;

      if (sttAbortRef.current) {
        sttAbortRef.current.abort();
        sttAbortRef.current = null;
      }

      if (mediaRecorderRef.current) {
        const rec = mediaRecorderRef.current;
        mediaRecorderRef.current = null;
        if (rec.state !== "inactive") {
          try {
            rec.stop();
          } catch {
            // Ignore stop errors
          }
        }
      }
      releaseMediaResources();

      clearWebSpeechTimer();
      if (recognitionRef.current) {
        const rec = recognitionRef.current;
        recognitionRef.current = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.abort();
        } catch {
          // Ignore abort errors
        }
      }

      isListeningRef.current = false;
      isTranscribingRef.current = false;
      setIsListening(false);
      setIsTranscribing(false);
      setSpeechTranscript("");
      currentTranscriptRef.current = "";
    },
    [clearWebSpeechTimer, releaseMediaResources]
  );

  // Sync voice list and clean up on unmount
  useEffect(() => {
    const controller = getVoiceOutput();
    controller.refreshVoices();

    const handleVoicesChanged = () => controller.refreshVoices();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.addEventListener?.("voiceschanged", handleVoicesChanged);
    }

    // Detect if cloud STT is configured on the deployment; otherwise route directly to Web Speech if available
    if (typeof window !== "undefined") {
      fetch("/api/stt")
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { cloudSttAvailable?: boolean } | null) => {
          if (data && typeof data.cloudSttAvailable === "boolean") {
            cloudSttAvailableRef.current = data.cloudSttAvailable;
            if (!data.cloudSttAvailable && getSpeechRecognitionCtor()) {
              preferWebSpeechRef.current = true;
            }
          }
        })
        .catch(() => {});
    }

    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.removeEventListener?.("voiceschanged", handleVoicesChanged);
      }
      abortActiveVoiceCapture(true);
      controller.stop();
    };
  }, [abortActiveVoiceCapture, getVoiceOutput]);

  useEffect(() => {
    autoVoiceRef.current = autoVoice;
  }, [autoVoice]);

  const updateTurns = useCallback((next: (prev: Turn[]) => Turn[]) => {
    setTurns((prev) => {
      const value = next(prev);
      turnsRef.current = value;
      return value;
    });
  }, []);


  const speakText = useCallback(
    async (text: string, lang?: "en" | "kn") => {
      if (!autoVoiceRef.current || typeof window === "undefined") return;
      await getVoiceOutput().speak(text, lang, () => isListeningRef.current);
    },
    [getVoiceOutput]
  );

  const sendQuery = useCallback(
    async (customQuery?: string, fromUserGesture = false) => {
      if (fromUserGesture && autoVoiceRef.current) {
        getVoiceOutput().prime();
      }
      const queryToSend = (customQuery !== undefined ? customQuery : inputText).trim();
      if (!queryToSend || isRespondingRef.current) return;

      abortActiveVoiceCapture(true);
      stopSpeaking();
      setVoiceError(null);

      isRespondingRef.current = true;
      setIsResponding(true);
      setInputText("");
      lastActivityRef.current = Date.now();

      const history = turnsRef.current
        .filter((t) => !t.pending && t.text)
        .slice(-6)
        .map((t) => ({ role: t.role, content: t.text }));
      const userTurn: Turn = { id: newId(), role: "user", text: queryToSend };
      const pendingId = newId();
      updateTurns((prev) => [...prev, userTurn, { id: pendingId, role: "assistant", text: "", pending: true }]);

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: queryToSend, language: languageMode, history }),
        });

        if (!response.ok) {
          throw new Error(`Server returned HTTP ${response.status}`);
        }

        const data = (await response.json()) as {
          answer?: string;
          language?: "en" | "kn";
          sources?: SourceLink[];
        };

        const answerText = data.answer || "I can help with information about Adichunchanagiri University.";
        const detectedLang: "en" | "kn" = data.language || (detectIsKannadaText(answerText) ? "kn" : "en");

        updateTurns((prev) =>
          prev.map((t) =>
            t.id === pendingId ? { ...t, text: answerText, lang: detectedLang, sources: data.sources || [], pending: false } : t
          )
        );
        void speakText(answerText, detectedLang);
      } catch (error: unknown) {
        console.error("SARATHI Chat error:", error);
        const isNetwork = error instanceof TypeError && /fetch|failed|network/i.test(error.message);
        const isKn = languageMode === "kn" || /[\u0C80-\u0CFF]/.test(queryToSend);
        const errorMessage = isKn
          ? isNetwork
            ? "ಸಂಪರ್ಕ ಕಡಿತಗೊಂಡಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಕೇಳಿ, ಅಥವಾ ಪ್ರವೇಶ ಕಚೇರಿಗೆ ಕರೆ ಮಾಡಿ: 08234-287271."
            : "ಈ ಪ್ರಶ್ನೆಗೆ ಈಗ ಉತ್ತರಿಸಲು ಆಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಕೇಳಿ."
          : isNetwork
          ? "The connection dropped. Please ask again, or call the Admissions Office on 08234-287271."
          : "That question couldn't be answered just now. Please ask again.";
        updateTurns((prev) =>
          prev.map((t) => (t.id === pendingId ? { ...t, text: errorMessage, lang: isKn ? "kn" : "en", pending: false, failed: true } : t))
        );
        void speakText(errorMessage, isKn ? "kn" : "en");
      } finally {
        isRespondingRef.current = false;
        setIsResponding(false);
      }
    },
    [abortActiveVoiceCapture, getVoiceOutput, inputText, languageMode, speakText, stopSpeaking, updateTurns]
  );

  const startWebSpeechCapture = useCallback(
    (sessionId: number) => {
      const SpeechRecognition = getSpeechRecognitionCtor();
      if (!SpeechRecognition) {
        setVoiceError(
          languageMode === "kn"
            ? "ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಧ್ವನಿ ಗುರುತಿಸುವಿಕೆ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಟೈಪ್ ಮಾಡಿ."
            : "Voice recognition is not supported in this browser. Please type your question."
        );
        return;
      }

      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = languageMode === "kn" ? "kn-IN" : "en-IN";

      webSpeechSubmittedRef.current = false;
      currentTranscriptRef.current = "";

      const finalizeSpeech = () => {
        if (sessionId !== voiceSessionIdRef.current || webSpeechSubmittedRef.current) return;
        clearWebSpeechTimer();
        const spoken = currentTranscriptRef.current.trim();
        isListeningRef.current = false;
        setIsListening(false);
        recognitionRef.current = null;
        try {
          recognition.stop();
        } catch {
          // Ignore stop errors
        }
        if (spoken) {
          webSpeechSubmittedRef.current = true;
          void sendQuery(spoken);
        } else {
          setVoiceError(mapWebSpeechErrorToMessage("no-speech", languageMode === "kn"));
        }
      };

      recognition.onstart = () => {
        if (sessionId !== voiceSessionIdRef.current) {
          try {
            recognition.abort();
          } catch {}
          return;
        }
        isListeningRef.current = true;
        setIsListening(true);
        setSpeechTranscript("");
        setVoiceError(null);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        if (sessionId !== voiceSessionIdRef.current) return;
        const segments: string[] = [];
        let allFinal = true;
        for (let i = 0; i < event.results.length; i++) {
          const piece = event.results[i]?.[0]?.transcript?.trim();
          if (piece) segments.push(piece);
          if (!event.results[i]?.isFinal) allFinal = false;
        }

        const spoken = segments.join(" ").trim();
        if (!spoken) return;

        setSpeechTranscript(spoken);
        setInputText(spoken);
        currentTranscriptRef.current = spoken;

        clearWebSpeechTimer();
        if (allFinal && event.results.length > 0) {
          // Short grace wait in case user continues speaking another phrase
          silenceTimerRef.current = window.setTimeout(finalizeSpeech, 900);
        } else {
          silenceTimerRef.current = window.setTimeout(finalizeSpeech, 1800);
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (sessionId !== voiceSessionIdRef.current) return;
        clearWebSpeechTimer();
        isListeningRef.current = false;
        setIsListening(false);
        recognitionRef.current = null;

        const code = event?.error;
        if (
          (code === "network" || code === "service-not-allowed") &&
          hasMediaRecorder &&
          cloudSttAvailableRef.current !== false
        ) {
          preferWebSpeechRef.current = false;
        }
        if (code !== "aborted") {
          setVoiceError(mapWebSpeechErrorToMessage(code, languageMode === "kn"));
        }
      };

      recognition.onend = () => {
        if (sessionId !== voiceSessionIdRef.current) return;
        clearWebSpeechTimer();
        isListeningRef.current = false;
        setIsListening(false);
        recognitionRef.current = null;
        if (!webSpeechSubmittedRef.current && currentTranscriptRef.current.trim()) {
          webSpeechSubmittedRef.current = true;
          void sendQuery(currentTranscriptRef.current.trim());
        }
      };

      recognitionRef.current = recognition;
      try {
        recognition.start();
      } catch (err) {
        recognitionRef.current = null;
        isListeningRef.current = false;
        setIsListening(false);
        setVoiceError(mapMicErrorToMessage(err, languageMode === "kn"));
      }
    },
    [clearWebSpeechTimer, hasMediaRecorder, languageMode, sendQuery]
  );

  const transcribeRecordedBlob = useCallback(
    async (blob: Blob, sessionId: number) => {
      if (sessionId !== voiceSessionIdRef.current) return;

      isTranscribingRef.current = true;
      setIsTranscribing(true);
      setVoiceError(null);

      const controller = new AbortController();
      sttAbortRef.current = controller;

      try {
        const formData = new FormData();
        const ext = blob.type.includes("mp4")
          ? "mp4"
          : blob.type.includes("ogg")
          ? "ogg"
          : "webm";
        formData.append("audio", blob, `recording.${ext}`);
        formData.append("language", languageMode);

        const res = await fetch("/api/stt", {
          method: "POST",
          body: formData,
          signal: controller.signal,
        });

        if (sessionId !== voiceSessionIdRef.current) return;

        if (!res.ok) {
          const errPayload = (await res.json().catch(() => ({}))) as {
            error?: string;
            message?: string;
          };
          if (res.status === 503 && errPayload.error === "STT_UNAVAILABLE" && hasWebSpeech) {
            preferWebSpeechRef.current = true;
          }
          throw new Error(errPayload.message || `Transcription failed (${res.status})`);
        }

        const data = (await res.json()) as {
          transcript?: string;
          emptyReason?: string;
        };

        const transcript = (data.transcript || "").trim();
        if (!transcript) {
          setVoiceError(
            languageMode === "kn"
              ? "ಸ್ಪಷ್ಟವಾದ ಧ್ವನಿ ಕೇಳಿಸಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮೈಕ್ ಹತ್ತಿರ ಮಾತನಾಡಿ."
              : "Could not hear clear speech. Please speak closer to the microphone and try again."
          );
          return;
        }

        setInputText(transcript);
        isTranscribingRef.current = false;
        setIsTranscribing(false);
        await sendQuery(transcript);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (sessionId !== voiceSessionIdRef.current) return;
        const fallbackMsg =
          languageMode === "kn"
            ? "ಧ್ವನಿಯನ್ನು ಪಠ್ಯಕ್ಕೆ ಪರಿವರ್ತಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
            : "Could not transcribe your voice. Please try again or type your question.";
        setVoiceError(err instanceof Error && err.message ? err.message : fallbackMsg);
      } finally {
        if (sttAbortRef.current === controller) {
          sttAbortRef.current = null;
        }
        isTranscribingRef.current = false;
        setIsTranscribing(false);
      }
    },
    [hasWebSpeech, languageMode, sendQuery]
  );

  const startMediaRecorderCapture = useCallback(
    async (sessionId: number) => {
      const isKn = languageMode === "kn";
      if (typeof window !== "undefined" && !window.isSecureContext) {
        setVoiceError(
          isKn
            ? "ಧ್ವನಿ ಇನ್‌ಪುಟ್‌ಗೆ HTTPS ಅಥವಾ localhost ಸಂಪರ್ಕದ ಅಗತ್ಯವಿದೆ."
            : "Microphone access requires a secure HTTPS or localhost connection."
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        // If user cancelled or started another session while granting permission, stop immediately
        if (sessionId !== voiceSessionIdRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        mediaStreamRef.current = stream;
        const mimeType = getPreferredAudioMimeType();
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);

        mediaRecorderRef.current = recorder;
        recordedChunksRef.current = [];
        discardRecordingRef.current = false;
        manualStopRef.current = false;
        hasSpokenRef.current = false;
        recordingStartAtRef.current = Date.now();
        lastVoiceAtRef.current = Date.now();

        recorder.ondataavailable = (event: BlobEvent) => {
          if (event.data && event.data.size > 0) {
            recordedChunksRef.current.push(event.data);
          }
        };

        recorder.onerror = () => {
          if (sessionId !== voiceSessionIdRef.current) return;
          releaseMediaResources();
          isListeningRef.current = false;
          setIsListening(false);
          mediaRecorderRef.current = null;
          setVoiceError(
            isKn
              ? "ರೆಕಾರ್ಡಿಂಗ್ ದೋಷ ಉಂಟಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
              : "Audio recording failed. Please check your microphone and try again."
          );
        };

        recorder.onstop = () => {
          releaseMediaResources();
          mediaRecorderRef.current = null;
          isListeningRef.current = false;
          setIsListening(false);

          if (sessionId !== voiceSessionIdRef.current || discardRecordingRef.current) {
            return;
          }

          const durationMs = Date.now() - recordingStartAtRef.current;
          const recordedBlob = new Blob(recordedChunksRef.current, {
            type: recorder.mimeType || mimeType || "audio/webm",
          });
          recordedChunksRef.current = [];

          if (
            recordedBlob.size < 400 ||
            (!hasSpokenRef.current && (!manualStopRef.current || durationMs < 350))
          ) {
            setVoiceError(
              isKn
                ? "ಯಾವುದೇ ಧ್ವನಿ ಕೇಳಿಸಲಿಲ್ಲ. ಮೈಕ್ ಬಟನ್ ಒತ್ತಿ ಸ್ಪಷ್ಟವಾಗಿ ಮಾತನಾಡಿ."
                : "No speech detected. Tap the microphone and speak clearly."
            );
            return;
          }

          void transcribeRecordedBlob(recordedBlob, sessionId);
        };

        // Set up Web Audio AnalyserNode for live mic reactivity & automatic silence detection
        try {
          const AudioCtx = window.AudioContext || (window as IWindow).webkitAudioContext;
          if (AudioCtx) {
            const audioCtx = new AudioCtx();
            audioContextRef.current = audioCtx;
            if (audioCtx.state === "suspended") {
              await audioCtx.resume().catch(() => {});
            }
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 512;
            source.connect(analyser);

            const samples = new Uint8Array(analyser.fftSize);
            const GRACE_MS = 350;
            const SPEECH_THRESHOLD = 0.016;
            const SILENCE_SUBMIT_MS = 1600;
            const NO_SPEECH_TIMEOUT_MS = 9000;
            const MAX_RECORD_MS = 25000;

            vadIntervalRef.current = window.setInterval(() => {
              if (sessionId !== voiceSessionIdRef.current || recorder.state !== "recording") {
                return;
              }

              analyser.getByteTimeDomainData(samples);
              let sumSq = 0;
              for (let i = 0; i < samples.length; i++) {
                const centered = (samples[i] - 128) / 128;
                sumSq += centered * centered;
              }
              const rms = Math.sqrt(sumSq / samples.length);
              const normalizedLevel = Math.min(1, rms * 10);
              setMicLevel(normalizedLevel);

              const now = Date.now();
              const elapsed = now - recordingStartAtRef.current;

              if (elapsed > GRACE_MS && rms >= SPEECH_THRESHOLD) {
                hasSpokenRef.current = true;
                lastVoiceAtRef.current = now;
              }

              if (hasSpokenRef.current && now - lastVoiceAtRef.current >= SILENCE_SUBMIT_MS) {
                try {
                  recorder.stop();
                } catch {}
              } else if (!hasSpokenRef.current && elapsed >= NO_SPEECH_TIMEOUT_MS) {
                try {
                  recorder.stop();
                } catch {}
              } else if (elapsed >= MAX_RECORD_MS) {
                manualStopRef.current = true;
                try {
                  recorder.stop();
                } catch {}
              }
            }, 60);
          }
        } catch {
          // AudioContext optional; manual Stop button still works
        }

        recorder.start(200);
        isListeningRef.current = true;
        setIsListening(true);
        setSpeechTranscript("");
        setVoiceError(null);
      } catch (err: unknown) {
        releaseMediaResources();
        isListeningRef.current = false;
        setIsListening(false);
        setVoiceError(mapMicErrorToMessage(err, isKn));
      }
    },
    [languageMode, releaseMediaResources, transcribeRecordedBlob]
  );

  const toggleListening = useCallback(() => {
    if (isRespondingRef.current || isTranscribingRef.current) return;

    // Unlock audio element synchronously inside user click so async reply plays cleanly
    if (autoVoiceRef.current) {
      getVoiceOutput().prime();
    }
    stopSpeaking();

    // If currently listening, stop & submit what was captured
    if (isListeningRef.current) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
        manualStopRef.current = true;
        try {
          mediaRecorderRef.current.stop();
        } catch {
          abortActiveVoiceCapture(true);
        }
        return;
      }

      if (recognitionRef.current) {
        clearWebSpeechTimer();
        isListeningRef.current = false;
        setIsListening(false);
        const rec = recognitionRef.current;
        recognitionRef.current = null;
        try {
          rec.stop();
        } catch {}
        const spoken = currentTranscriptRef.current.trim();
        if (spoken && !webSpeechSubmittedRef.current) {
          webSpeechSubmittedRef.current = true;
          void sendQuery(spoken);
        }
        return;
      }

      isListeningRef.current = false;
      setIsListening(false);
      return;
    }

    setVoiceError(null);
    const sessionId = ++voiceSessionIdRef.current;

    if (hasMediaRecorder && !preferWebSpeechRef.current) {
      void startMediaRecorderCapture(sessionId);
    } else if (hasWebSpeech) {
      startWebSpeechCapture(sessionId);
    } else {
      setVoiceError(
        languageMode === "kn"
          ? "ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಮೈಕ್ರೊಫೋನ್ ರೆಕಾರ್ಡಿಂಗ್ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಪ್ರಶ್ನೆಯನ್ನು ಟೈಪ್ ಮಾಡಿ."
          : "Voice capture is not supported in this browser. Please type your question below."
      );
    }
  }, [
    abortActiveVoiceCapture,
    clearWebSpeechTimer,
    getVoiceOutput,
    hasMediaRecorder,
    hasWebSpeech,
    languageMode,
    sendQuery,
    startMediaRecorderCapture,
    startWebSpeechCapture,
    stopSpeaking,
  ]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // Let IME composition (Kannada keyboards) finish before Enter submits the form.
    if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
  };

  // A new visitor should never see the previous visitor's conversation.
  useEffect(() => {
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    markActive();
    window.addEventListener("pointerdown", markActive);
    window.addEventListener("keydown", markActive);
    const timer = window.setInterval(() => {
      const busy = isListeningRef.current || isRespondingRef.current || isTranscribingRef.current || isSpeakingRef.current;
      if (busy) {
        lastActivityRef.current = Date.now();
        return;
      }
      if (turnsRef.current.length > 0 && Date.now() - lastActivityRef.current > IDLE_RESET_MS) {
        updateTurns(() => []);
        setLanguageMode("auto");
        setVoiceError(null);
      }
    }, 5000);
    return () => {
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("keydown", markActive);
      window.clearInterval(timer);
    };
  }, [updateTurns]);

  useEffect(() => {
    conversationEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, isListening, isTranscribing]);

  const startOver = () => {
    abortActiveVoiceCapture(true);
    stopSpeaking();
    updateTurns(() => []);
    setVoiceError(null);
    setInputText("");
  };

  const kn = languageMode === "kn";
  const micState = isListening ? "listening" : isTranscribing || isResponding ? "thinking" : isSpeaking ? "speaking" : "idle";

  const statusText = isListening
    ? kn
      ? "ಕೇಳುತ್ತಿದ್ದೇನೆ… ಮಾತು ಮುಗಿದ ಮೇಲೆ ಮತ್ತೆ ಒತ್ತಿ"
      : "Listening… tap again when you finish"
    : isTranscribing
    ? kn
      ? "ನಿಮ್ಮ ಮಾತನ್ನು ಬರೆದುಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ…"
      : "Writing down what you said…"
    : isResponding
    ? kn
      ? "ಅಧಿಕೃತ ಮಾಹಿತಿಯಲ್ಲಿ ಹುಡುಕುತ್ತಿದ್ದೇನೆ…"
      : "Checking the university's official information…"
    : isSpeaking
    ? kn
      ? "ಉತ್ತರ ಓದುತ್ತಿದ್ದೇನೆ"
      : "Reading the answer aloud"
    : kn
    ? "ಮೈಕ್ ಒತ್ತಿ ಪ್ರಶ್ನೆ ಕೇಳಿ"
    : "Tap the microphone and ask";

  return (
    <main className="kiosk">
      <header className="kiosk-bar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            ಸಾ
          </span>
          <div>
            <p className="brand-name">
              Sarathi <span lang="kn">ಸಾರಥಿ</span>
            </p>
            <p className="brand-org">Adichunchanagiri University admissions desk</p>
          </div>
        </div>

        <div className="bar-controls">
          <div className="lang-switch" role="group" aria-label="Answer language">
            {(
              [
                ["kn", "ಕನ್ನಡ"],
                ["en", "English"],
                ["auto", "Auto"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                lang={mode === "kn" ? "kn" : undefined}
                aria-pressed={languageMode === mode}
                className="lang-btn"
                onClick={() => setLanguageMode(mode)}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="bar-btn"
            aria-pressed={autoVoice}
            onClick={() => {
              if (isSpeaking) stopSpeaking();
              setAutoVoice((prev) => !prev);
            }}
          >
            {autoVoice ? (kn ? "ಧ್ವನಿ ಆನ್" : "Voice on") : kn ? "ಧ್ವನಿ ಆಫ್" : "Voice off"}
          </button>
          {turns.length > 0 && (
            <button type="button" className="bar-btn bar-btn-strong" onClick={startOver}>
              {kn ? "ಹೊಸ ಸಂದರ್ಶಕ" : "New visitor"}
            </button>
          )}
        </div>
      </header>

      <section className="conversation" aria-live="polite" aria-label="Conversation">
        {turns.length === 0 ? (
          <div className="welcome">
            <h1 className="welcome-title">
              <span lang="kn">ನಮಸ್ಕಾರ</span>
              <span className="welcome-en">I&apos;m Sarathi. Ask me anything about admissions.</span>
            </h1>
            <p className="welcome-sub">
              Speak in Kannada or English. I answer from the university&apos;s official information.
            </p>
            <div className="topics" role="list">
              {TOPICS.map((t) => (
                <button
                  key={t.en}
                  type="button"
                  role="listitem"
                  className="topic"
                  onClick={() => void sendQuery(kn ? t.askKn : t.askEn, true)}
                >
                  <span className="topic-kn" lang="kn">
                    {t.kn}
                  </span>
                  <span className="topic-en">{t.en}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ol className="turns">
            {turns.map((turn) =>
              turn.role === "user" ? (
                <li key={turn.id} className="turn turn-user">
                  <p>{turn.text}</p>
                </li>
              ) : (
                <li key={turn.id} className={`turn turn-sarathi${turn.failed ? " is-failed" : ""}`} lang={turn.lang === "kn" ? "kn" : "en"}>
                  {turn.pending ? (
                    <p className="thinking">
                      <span className="thinking-dots" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      {kn ? "ಹುಡುಕುತ್ತಿದ್ದೇನೆ…" : "Looking this up…"}
                    </p>
                  ) : (
                    <>
                      <div className="answer">
                        {turn.text.split("\n").map((line, i) =>
                          line.trim() ? (
                            <p key={i} className={/^\s*[•*-]\s+/.test(line) ? "answer-point" : undefined}>
                              {renderFormattedLine(line)}
                            </p>
                          ) : null
                        )}
                      </div>
                      <div className="answer-foot">
                        <button
                          type="button"
                          className="replay"
                          onClick={() => {
                            autoVoiceRef.current = true;
                            setAutoVoice(true);
                            getVoiceOutput().prime();
                            void speakText(turn.text, turn.lang);
                          }}
                        >
                          {turn.lang === "kn" ? "ಮತ್ತೆ ಕೇಳಿಸು" : "Read aloud again"}
                        </button>
                        {turn.sources && turn.sources.length > 0 && (
                          <p className="sources">
                            {turn.lang === "kn" ? "ಮೂಲ: " : "Source: "}
                            {turn.sources.map(sourceLabel).join("; ")}
                          </p>
                        )}
                      </div>
                    </>
                  )}
                </li>
              )
            )}
          </ol>
        )}
        {isListening && (
          <p className="live-transcript" aria-live="polite">
            {speechTranscript ? `“${speechTranscript}”` : kn ? "ಮಾತನಾಡಿ…" : "Go ahead, I'm listening…"}
          </p>
        )}
        <div ref={conversationEndRef} />
      </section>

      <footer className="console">
        {voiceError && (
          <div className="notice" role="alert">
            <span>{voiceError}</span>
            <button type="button" onClick={() => setVoiceError(null)} aria-label="Dismiss">
              ✕
            </button>
          </div>
        )}

        <p className="status" data-state={micState}>
          {statusText}
        </p>

        <div className="mic-row">
          {isListening && (
            <button type="button" className="side-btn" onClick={() => abortActiveVoiceCapture(true)}>
              {kn ? "ರದ್ದು" : "Cancel"}
            </button>
          )}
          {micSupported && (
            <button
              type="button"
              className="mic"
              data-state={micState}
              style={{ ["--level" as string]: String(Math.min(1, micLevel * 1.4)) }}
              onClick={toggleListening}
              disabled={isResponding || isTranscribing}
              aria-label={isListening ? "Stop and send" : "Ask by voice"}
            >
              <svg className="core" viewBox="0 0 240 240" aria-hidden="true">
                <circle className="core-ticks" cx="120" cy="120" r="114" />
                <circle className="core-arc core-arc-a" cx="120" cy="120" r="100" />
                <circle className="core-arc core-arc-b" cx="120" cy="120" r="88" />
                <circle className="core-level" cx="120" cy="120" r="74" />
                <circle className="core-heart" cx="120" cy="120" r="58" />
              </svg>
              <span className="mic-glyph">{isListening ? <StopIcon /> : <MicIcon />}</span>
            </button>
          )}
          {isSpeaking && (
            <button type="button" className="side-btn" onClick={stopSpeaking}>
              {kn ? "ನಿಲ್ಲಿಸು" : "Stop reading"}
            </button>
          )}
        </div>
      </footer>

      <form
          className="typebar"
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuery(undefined, true);
          }}
        >
          <label className="sr-only" htmlFor="question">
            Type your question
          </label>
          <input
            id="question"
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={kn ? "ಅಥವಾ ಇಲ್ಲಿ ಟೈಪ್ ಮಾಡಿ…" : "Or type your question…"}
            autoComplete="off"
            disabled={isResponding || isTranscribing}
          />
          <button type="submit" disabled={isResponding || isTranscribing || !inputText.trim()}>
            {kn ? "ಕೇಳಿ" : "Ask"}
          </button>
        </form>
    </main>
  );
}
