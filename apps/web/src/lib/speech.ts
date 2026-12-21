/**
 * Client voice pipeline.
 *
 * Recognition: Web Speech API (SpeechRecognition) — real cloud STT from the
 * browser with no API key of ours. Where unavailable (some Firefox/Safari
 * builds), callers fall back to typed messages; the UI says so honestly.
 *
 * Synthesis: SpeechSynthesis streams the teacher's reply in sentence-sized
 * chunks as tokens arrive, so speech starts before the reply finishes. Every
 * utterance drives the avatar's lip sync through boundary events; a syllable
 * cadence covers browsers that emit no boundaries (see @classroom/avatar).
 *
 * Interruption: `cancelSpeech()` stops audio immediately (Stop / mic button,
 * or a new student utterance). Recognition pauses while the teacher speaks so
 * the speaker's own output cannot echo back as a phantom interruption.
 */
import { createLipSyncDriver, type LipSyncDriver } from "@classroom/avatar";

export const SPEECH_LANG = process.env.NEXT_PUBLIC_SPEECH_LANG ?? "en-IN";

export type SpeechCallbacks = {
  onInterim: (text: string | null) => void;
  onFinal: (text: string) => void;
  onRecognitionError: (code: string, message: string) => void;
  onSpeechStart: () => void;
  onSpeechEnd: () => void;
  onSpeakingChange: (speaking: boolean) => void;
};

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
};

function getSpeechRecognitionCtor():
  | (new () => SpeechRecognitionLike)
  | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
    | (new () => SpeechRecognitionLike)
    | null;
}

export function recognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function synthesisSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

const SENTENCE_SPLIT = /[.!?…]\s+/;
const MAX_BUFFER = 200;

export class SpeechPipeline {
  readonly lipSync: LipSyncDriver = createLipSyncDriver();

  private recognition: SpeechRecognitionLike | null = null;
  private micWanted = false;
  private pausedForSpeech = false;

  private buffer = "";
  private queue: string[] = [];
  private current: SpeechSynthesisUtterance | null = null;
  private spokenChars = 0;
  private voice: SpeechSynthesisVoice | null = null;
  private voicesLoaded = false;

  speaking = false;

  constructor(private readonly callbacks: SpeechCallbacks) {
    if (synthesisSupported()) {
      const loadVoices = () => {
        this.voice = this.pickVoice();
        this.voicesLoaded = true;
      };
      loadVoices();
      window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
    }
  }

  // ---------------------------------------------------------------------
  // Recognition
  // ---------------------------------------------------------------------

  startListening(): boolean {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      this.callbacks.onRecognitionError(
        "unsupported",
        "This browser has no speech recognition. Type your message instead.",
      );
      return false;
    }
    this.micWanted = true;

    if (!this.recognition) {
      const rec = new Ctor();
      rec.lang = SPEECH_LANG;
      rec.continuous = true;
      rec.interimResults = true;

      rec.onresult = (event) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result[0].transcript;
          if (result.isFinal) {
            const trimmed = text.trim();
            if (trimmed) {
              this.callbacks.onInterim(null);
              this.callbacks.onFinal(trimmed);
            }
          } else {
            interim += text;
          }
        }
        if (interim.trim()) this.callbacks.onInterim(interim.trim());
      };

      rec.onerror = (event) => {
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          this.micWanted = false;
          this.callbacks.onRecognitionError(
            "blocked",
            "Microphone access was blocked. Allow the microphone and press the mic again.",
          );
        } else if (event.error === "no-speech" || event.error === "aborted") {
          // routine: silence or manual stop, onend will handle restart
        } else {
          this.callbacks.onRecognitionError(event.error, event.message ?? "Speech recognition error.");
        }
      };

      rec.onend = () => {
        // Chrome stops after silence; keep listening while the mic is wanted
        // and we are not deliberately paused because the teacher is speaking.
        if (this.micWanted && !this.pausedForSpeech) {
          setTimeout(() => {
            if (this.micWanted && !this.pausedForSpeech) {
              try {
                this.recognition?.start();
                this.callbacks.onSpeechStart();
              } catch {
                /* already started */
              }
            }
          }, 250);
        }
      };

      this.recognition = rec;
    }

    try {
      this.recognition.start();
      this.callbacks.onSpeechStart();
      return true;
    } catch {
      return true; // already running
    }
  }

  stopListening(): void {
    this.micWanted = false;
    this.pausedForSpeech = false;
    try {
      this.recognition?.stop();
    } catch {
      /* noop */
    }
  }

  get micActive(): boolean {
    return this.micWanted;
  }

  // ---------------------------------------------------------------------
  // Synthesis
  // ---------------------------------------------------------------------

  /** Streamed tokens arrive here; speech starts at the first sentence. */
  pushDelta(text: string): void {
    if (!synthesisSupported()) return;
    this.buffer += text;
    const match = SENTENCE_SPLIT.exec(this.buffer);
    if (match && match.index !== undefined) {
      const end = match.index + match[0].length;
      const chunk = this.buffer.slice(0, end).trim();
      this.buffer = this.buffer.slice(end);
      if (chunk) this.enqueue(chunk);
    } else if (this.buffer.length >= MAX_BUFFER) {
      const cut = this.buffer.lastIndexOf(" ");
      const chunk = this.buffer.slice(0, cut > 0 ? cut : this.buffer.length).trim();
      this.buffer = this.buffer.slice(cut > 0 ? cut + 1 : this.buffer.length);
      if (chunk) this.enqueue(chunk);
    }
  }

  /** Final full text of the turn — speaks whatever has not been spoken yet. */
  finishTurn(fullText: string): void {
    if (!synthesisSupported()) return;
    const remainder = fullText.slice(this.spokenChars).trim();
    this.buffer = "";
    if (remainder) this.enqueue(remainder);
    if (!this.queue.length && !this.current) this.markSpeechEnded();
  }

  private enqueue(chunk: string): void {
    this.queue.push(chunk);
    this.spokenChars += chunk.length + 1; // account for the split whitespace
    if (!this.current) this.speakNext();
  }

  private speakNext(): void {
    const chunk = this.queue.shift();
    if (!chunk) {
      this.current = null;
      this.markSpeechEnded();
      return;
    }
    if (!synthesisSupported()) return;

    const utterance = new SpeechSynthesisUtterance(chunk);
    utterance.lang = SPEECH_LANG;
    utterance.rate = 1.03;
    utterance.pitch = 1.0;
    if (this.voice) utterance.voice = this.voice;
    this.current = utterance;

    utterance.onboundary = (event) => {
      if (typeof event.charIndex === "number") {
        this.lipSync.onBoundary(event.charIndex, chunk);
      }
    };
    utterance.onend = () => {
      this.current = null;
      if (this.queue.length) {
        this.speakNext();
      } else {
        this.markSpeechEnded();
      }
    };
    utterance.onerror = () => {
      this.current = null;
      if (this.queue.length) this.speakNext();
      else this.markSpeechEnded();
    };

    if (!this.speaking) {
      this.speaking = true;
      this.lipSync.start();
      this.pausedForSpeech = true;
      try {
        this.recognition?.stop(); // no echo loops while the teacher talks
      } catch {
        /* noop */
      }
      this.callbacks.onSpeakingChange(true);
    }
    window.speechSynthesis.speak(utterance);

    // Stale-callback guard: after cancelSpeech() the previous utterance's
    // onend can still fire; it must not touch the *new* utterance's state.
    const mine = utterance;
    const staleGuard = (cont: () => void) => {
      if (this.current !== mine) return;
      cont();
    };
    utterance.onend = () =>
      staleGuard(() => {
        this.current = null;
        if (this.queue.length) this.speakNext();
        else this.markSpeechEnded();
      });
    utterance.onerror = () =>
      staleGuard(() => {
        this.current = null;
        if (this.queue.length) this.speakNext();
        else this.markSpeechEnded();
      });
  }

  private markSpeechEnded(): void {
    if (!this.speaking) return;
    this.speaking = false;
    this.lipSync.stop();
    this.callbacks.onSpeakingChange(false);
    this.callbacks.onSpeechEnd();
    if (this.micWanted) {
      this.pausedForSpeech = false;
      // resume listening now that the teacher has finished
      setTimeout(() => {
        if (this.micWanted && !this.pausedForSpeech) {
          try {
            this.recognition?.start();
          } catch {
            /* already running */
          }
        }
      }, 200);
    }
  }

  /** Immediate stop: the student interrupted. Returns true if speech was live. */
  cancelSpeech(): boolean {
    const wasSpeaking = this.speaking;
    this.buffer = "";
    this.queue = [];
    this.current = null;
    if (synthesisSupported()) window.speechSynthesis.cancel();
    if (wasSpeaking) {
      this.speaking = false;
      this.lipSync.stop();
      this.callbacks.onSpeakingChange(false);
    }
    if (this.micWanted) {
      this.pausedForSpeech = false;
      try {
        this.recognition?.start();
      } catch {
        /* already running */
      }
    }
    return wasSpeaking;
  }

  /** Reset per-turn bookkeeping when a fresh assistant turn begins. */
  beginTurn(): void {
    if (this.speaking) this.cancelSpeech();
    this.spokenChars = 0;
    this.buffer = "";
    this.queue = [];
  }

  dispose(): void {
    this.stopListening();
    this.cancelSpeech();
    if (synthesisSupported()) window.speechSynthesis.cancel();
  }

  private pickVoice(): SpeechSynthesisVoice | null {
    if (!synthesisSupported()) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return null;
    const english = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
    if (!english.length) return voices[0] ?? null;
    const preferred =
      english.find((v) =>
        /(female|samantha|zira|libby|sonia|heera|aria|jenny|natural.*neural)/i.test(v.name),
      ) ?? english.find((v) => v.localService === false) ?? english[0];
    return preferred ?? null;
  }

  get voicesReady(): boolean {
    return this.voicesLoaded;
  }
}
