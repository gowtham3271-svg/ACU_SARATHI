"use client";

import { useEffect, useState, useRef, useSyncExternalStore, useCallback } from "react";
import { VoiceOutputController, detectIsKannadaText } from "@/lib/voice-audio";

type LanguageMode = "auto" | "en" | "kn";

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
  const [currentQuery, setCurrentQuery] = useState<string>("");
  const [currentResponse, setCurrentResponse] = useState<string>("");
  const [currentSources, setCurrentSources] = useState<
    Array<{ title: string; source: string; category?: string }>
  >([]);
  const [responseLatency, setResponseLatency] = useState<number | null>(null);
  const [isResponding, setIsResponding] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [speechTranscript, setSpeechTranscript] = useState("");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [autoVoice, setAutoVoice] = useState(true);
  const [copied, setCopied] = useState(false);
  const [currentLanguage, setCurrentLanguage] = useState<"en" | "kn">("en");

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
  const copyTimerRef = useRef<number | null>(null);

  const getVoiceOutput = useCallback(() => {
    if (!voiceOutputRef.current) {
      voiceOutputRef.current = new VoiceOutputController((speaking) => {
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
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      abortActiveVoiceCapture(true);
      controller.stop();
    };
  }, [abortActiveVoiceCapture, getVoiceOutput]);

  useEffect(() => {
    autoVoiceRef.current = autoVoice;
  }, [autoVoice]);

  const suggestions = [
    { en: "Colleges under ACU", kn: "ACU ಅಡಿಯಲ್ಲಿರುವ ಕಾಲೇಜುಗಳು" },
    { en: "BGSIT Engineering Courses", kn: "BGSIT ಇಂಜಿನಿಯರಿಂಗ್ ಕೋರ್ಸ್‌ಗಳು" },
    { en: "MBBS Admission at AIMS", kn: "AIMS ವೈದ್ಯಕೀಯ ಪ್ರವೇಶ" },
    { en: "Hostel & Food Facilities", kn: "ಹಾಸ್ಟೆಲ್ ಮತ್ತು ಊಟದ ಸೌಲಭ್ಯ" },
    { en: "Admissions Helpline & Contact", kn: "ಪ್ರವೇಶ ಸಹಾಯವಾಣಿ ಮತ್ತು ಸಂಪರ್ಕ" },
    { en: "Who is the Vice-Chancellor?", kn: "ವಿಶ್ವವಿದ್ಯಾಲಯದ ಉಪಕುಲಪತಿಗಳು ಯಾರು?" },
  ];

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
      setCurrentQuery(queryToSend);
      setCurrentResponse("");
      setCurrentSources([]);
      setInputText("");

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: queryToSend, language: languageMode }),
        });

        if (!response.ok) {
          throw new Error(`Server returned HTTP ${response.status}`);
        }

        const data = (await response.json()) as {
          answer?: string;
          language?: "en" | "kn";
          sources?: Array<{ title: string; source: string; category?: string }>;
          latency_ms?: number;
        };

        const answerText =
          data.answer ||
          "Jai Sri Gurudev 🙏\n\nI can assist you with information about Adichunchanagiri University.";
        const detectedLang: "en" | "kn" =
          data.language || (detectIsKannadaText(answerText) ? "kn" : "en");

        setCurrentLanguage(detectedLang);
        setCurrentResponse(answerText);
        setCurrentSources(data.sources || []);
        if (typeof data.latency_ms === "number") {
          setResponseLatency(data.latency_ms);
        }

        void speakText(answerText, detectedLang);
      } catch (error: unknown) {
        console.error("SARATHI Chat error:", error);
        const isNetwork =
          error instanceof TypeError && /fetch|failed|network/i.test(error.message);
        const isKn = languageMode === "kn" || /[\u0C80-\u0CFF]/.test(queryToSend);
        const errorMessage = isKn
          ? isNetwork
            ? "ಜೈ ಶ್ರೀ ಗುರುದೇವ್ 🙏\n\nಸರ್ವರ್‌ಗೆ ಸಂಪರ್ಕಿಸಲು ಸಾಧ್ಯವಾಗುತ್ತಿಲ್ಲ. ದಯವಿಟ್ಟು ಸರ್ವರ್ ಚಾಲನೆಯಲ್ಲಿದೆಯೇ ಎಂದು ಪರಿಶೀಲಿಸಿ."
            : "ಜೈ ಶ್ರೀ ಗುರುದೇವ್ 🙏\n\nಕ್ಷಮಿಸಿ, ವಿನಂತಿಯನ್ನು ಪ್ರಕ್ರಿಯೆಗೊಳಿಸಲು ಸಾಧ್ಯವಾಗುತ್ತಿಲ್ಲ."
          : isNetwork
          ? "Jai Sri Gurudev 🙏\n\nUnable to connect to the SARATHI server. Please verify the server is running."
          : "Jai Sri Gurudev 🙏\n\nSorry, I couldn't process your request right now.";
        setCurrentResponse(errorMessage);
        void speakText(errorMessage, isKn ? "kn" : "en");
      } finally {
        isRespondingRef.current = false;
        setIsResponding(false);
      }
    },
    [abortActiveVoiceCapture, getVoiceOutput, inputText, languageMode, speakText, stopSpeaking]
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
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      void sendQuery(undefined, true);
    }
  };

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const getBloomState = () => {
    if (isListening) return "bloom-listening";
    if (isTranscribing || isResponding) return "bloom-thinking";
    if (isSpeaking) return "bloom-speaking";
    return "bloom-idle";
  };

  const hasActiveTurn =
    !isListening && (isTranscribing || Boolean(currentQuery) || Boolean(currentResponse));

  const statusText = isListening
    ? "Listening... Speak now (tap ⏹ when done)"
    : isTranscribing
    ? "Transcribing your voice..."
    : isResponding
    ? "Analyzing ACU Knowledge..."
    : isSpeaking
    ? "Saarthi Speaking..."
    : "Tap Microphone to Speak";

  return (
    <main className="chatgpt-voice-page">
      {/* Background Starry Galaxy Canvas */}
      <div className="galaxy-bg">
        <div className="stars"></div>
        <div className="nebula-glow nebula-top"></div>
        <div className="nebula-glow nebula-bottom"></div>
      </div>

      <div className="chatgpt-voice-container">
        {/* Top Header Bar */}
        <header className="voice-header">
          <div className="header-brand">
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "3px", flexWrap: "wrap" }}>
              <span className="brand-badge">SARATHI • ಸಾರಥಿ</span>
              <span className="db-badge">🟢 Supabase pgvector</span>
              <span className="db-badge" style={{ borderColor: "rgba(56,189,248,0.4)", color: "#38bdf8" }}>
                🎙️ Neural HD Voice
              </span>
            </div>
            <h1 className="brand-title">Adichunchanagiri University</h1>
          </div>

          <div className="header-controls">
            {/* Language Switcher */}
            <div className="lang-pill" role="group" aria-label="Language Mode">
              <button
                type="button"
                className={`lang-option ${languageMode === "auto" ? "active" : ""}`}
                onClick={() => setLanguageMode("auto")}
              >
                🌐 Auto
              </button>
              <button
                type="button"
                className={`lang-option ${languageMode === "en" ? "active" : ""}`}
                onClick={() => setLanguageMode("en")}
              >
                English
              </button>
              <button
                type="button"
                className={`lang-option ${languageMode === "kn" ? "active" : ""}`}
                onClick={() => setLanguageMode("kn")}
              >
                ಕನ್ನಡ
              </button>
            </div>

            {/* Voice Toggle */}
            <button
              type="button"
              className={`voice-icon-btn ${autoVoice ? "active" : ""}`}
              onClick={() => {
                if (isSpeaking) stopSpeaking();
                setAutoVoice((prev) => !prev);
              }}
              title={autoVoice ? "Voice Output Active (Click to Mute)" : "Voice Muted (Click to Unmute)"}
              aria-label="Toggle Voice"
            >
              {autoVoice ? "🔊" : "🔇"}
            </button>
          </div>
        </header>

        {/* Central Immersive Voice Assistant Stage (ChatGPT Voice Style) */}
        <section className={`assistant-central-stage ${hasActiveTurn ? "has-active-turn" : ""}`}>
          {/* Glowing Blooming Avatar */}
          <div
            className={`voice-avatar-stage ${getBloomState()}`}
            onClick={toggleListening}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggleListening();
              }
            }}
            aria-label={isListening ? "Stop listening and submit" : "Tap to speak"}
            title={isListening ? "Listening... Click to Stop & Send" : "Click to Speak"}
          >
            <div className="blooming-aura">
              <div className="aura-ring ring-1"></div>
              <div className="aura-ring ring-2"></div>
              <div className="aura-ring ring-3"></div>

              {/* Robot Face */}
              <div className="robot-head">
                <div className="robot-visor">
                  <span className="antenna left-antenna"></span>
                  <span className="antenna right-antenna"></span>
                  <span className="eye left-eye"></span>
                  <span className="eye right-eye"></span>

                  <div className="mouth">
                    {isSpeaking ? (
                      <div className="voice-equalizer">
                        <span></span>
                        <span></span>
                        <span></span>
                        <span></span>
                        <span></span>
                      </div>
                    ) : isListening ? (
                      <div className="mic-wave-indicator">
                        <span></span>
                        <span></span>
                        <span></span>
                      </div>
                    ) : (
                      <div className="mouth-smile"></div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Assistant Status Badge */}
          <div className="voice-status-pill" aria-live="polite">
            <span
              className={`status-light ${
                isListening
                  ? "listening"
                  : isTranscribing || isResponding
                  ? "responding"
                  : isSpeaking
                  ? "speaking"
                  : "idle"
              }`}
            ></span>
            <span className="status-label">{statusText}</span>
            {isListening && (
              <button
                type="button"
                className="stop-btn"
                onClick={() => abortActiveVoiceCapture(true)}
                title="Cancel Voice Capture"
              >
                ✕ Cancel
              </button>
            )}
            {isSpeaking && (
              <button
                type="button"
                className="stop-btn"
                onClick={stopSpeaking}
                title="Stop Speaking"
              >
                ⏹ Stop
              </button>
            )}
          </div>

          {/* Clear Voice / Microphone Feedback Banner */}
          {voiceError && (
            <div className="voice-error-banner" role="alert">
              <span>⚠️ {voiceError}</span>
              <button
                type="button"
                className="voice-error-dismiss"
                onClick={() => setVoiceError(null)}
                aria-label="Dismiss voice notice"
              >
                ✕
              </button>
            </div>
          )}

          {/* Active Live Spoken Preview / Audio Level Meter (While User Speaks) */}
          {isListening && (
            <div className="live-speech-card">
              <span className="live-label">
                {speechTranscript ? "🎙️ YOU ARE SAYING:" : "🎙️ LISTENING — SPEAK CLEARLY"}
              </span>
              {speechTranscript ? (
                <p className="live-text">&ldquo;{speechTranscript}&rdquo;</p>
              ) : (
                <div className="live-level-bars" aria-hidden="true">
                  {[0.35, 0.65, 1, 0.8, 0.5, 0.9, 0.45].map((weight, idx) => (
                    <span
                      key={idx}
                      style={{
                        transform: `scaleY(${Math.max(0.2, Math.min(1.4, 0.25 + micLevel * weight * 1.3))})`,
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Active Dialogue Display (User Question & Saarthi Answer) */}
          {!isListening && (isTranscribing || currentQuery || currentResponse) ? (
            <div className="active-turn-card">
              {/* User Question */}
              {currentQuery && (
                <div className="turn-user-box">
                  <span className="turn-role-tag">👤 You asked</span>
                  <p className="turn-query-text">{currentQuery}</p>
                </div>
              )}

              {/* Assistant Thinking / Answer */}
              {isTranscribing ? (
                <div className="turn-assistant-box thinking">
                  <div className="galaxy-typing-dots">
                    <span></span>
                    <span></span>
                    <span></span>
                  </div>
                  <span className="thinking-note">Converting your speech to text...</span>
                </div>
              ) : isResponding ? (
                <div className="turn-assistant-box thinking">
                  <div className="galaxy-typing-dots">
                    <span></span>
                    <span></span>
                    <span></span>
                  </div>
                  <span className="thinking-note">Fetching verified ACU information...</span>
                </div>
              ) : currentResponse ? (
                <div className="turn-assistant-box">
                  <div className="turn-header">
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <span className="turn-assistant-tag">🤖 SARATHI</span>
                      {responseLatency !== null && (
                        <span
                          className="latency-badge"
                          title="Verified retrieval from Supabase pgvector + LangGraph / Gemini"
                        >
                          ⚡ {(responseLatency / 1000).toFixed(2)}s • Grounded
                        </span>
                      )}
                    </div>
                    <div className="card-actions">
                      <button
                        type="button"
                        className="card-tool-btn"
                        onClick={() => {
                          autoVoiceRef.current = true;
                          setAutoVoice(true);
                          getVoiceOutput().prime();
                          void speakText(currentResponse, currentLanguage);
                        }}
                        title="Replay Voice"
                        aria-label="Replay Voice"
                      >
                        🔊
                      </button>
                      <button
                        type="button"
                        className="card-tool-btn"
                        onClick={() => void copyToClipboard(currentResponse)}
                        title={copied ? "Copied!" : "Copy text"}
                        aria-label="Copy text"
                      >
                        {copied ? "✓" : "📋"}
                      </button>
                    </div>
                  </div>

                  <div className="turn-response-content">
                    {currentResponse.split("\n").map((line, i) => (
                      <p key={i} className="response-line">
                        {line.trim() ? renderFormattedLine(line) : "\u00A0"}
                      </p>
                    ))}
                  </div>

                  {/* Sources */}
                  {currentSources.length > 0 && (
                    <div className="turn-sources">
                      <span className="source-title">Official Source:</span>
                      {currentSources.map((s, idx) => (
                        <a
                          key={idx}
                          href={s.source}
                          target="_blank"
                          rel="noreferrer"
                          className="source-link"
                        >
                          {s.title}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            /* Quick Suggestion Chips (When Idle & No Active Turn) */
            !isListening && (
              <div className="quick-starters-tray">
                <span className="starters-label">Try asking:</span>
                <div className="starters-grid">
                  {suggestions.map((item, index) => {
                    const text = languageMode === "kn" ? item.kn : item.en;
                    return (
                      <button
                        key={index}
                        type="button"
                        className="starter-chip"
                        onClick={() => void sendQuery(text, true)}
                      >
                        {text}
                      </button>
                    );
                  })}
                </div>
              </div>
            )
          )}
        </section>

        {/* Bottom Giant ChatGPT Mic Bar */}
        <footer className="voice-footer">
          <div className="voice-input-wrapper">
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                isListening
                  ? "Listening... Speak your question..."
                  : isTranscribing
                  ? "Transcribing voice..."
                  : "Ask about ACU (Courses, Admissions, Leadership, Hostels)..."
              }
              className="voice-text-field"
              disabled={isResponding || isTranscribing}
            />

            {/* Giant ChatGPT Style Voice Mic Button */}
            {micSupported && (
              <button
                type="button"
                className={`giant-voice-btn ${isListening ? "active-recording" : ""}`}
                onClick={toggleListening}
                disabled={isResponding || isTranscribing}
                title={isListening ? "Stop & Submit" : "Click to Speak"}
                aria-label={isListening ? "Stop recording and send" : "Start speaking"}
              >
                {isListening ? "⏹" : "🎤"}
              </button>
            )}

            {/* Send Button */}
            <button
              type="button"
              className="voice-send-btn"
              onClick={() => void sendQuery(undefined, true)}
              disabled={isResponding || isTranscribing || !inputText.trim()}
              aria-label="Send query"
            >
              ➤
            </button>
          </div>
        </footer>
      </div>
    </main>
  );
}
