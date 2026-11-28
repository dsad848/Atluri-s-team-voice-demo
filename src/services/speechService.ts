import type { LanguageCode } from '../types/assistant';

export interface SpeechSupportInfo {
  sttSupported: boolean;
  ttsSupported: boolean;
  teluguVoiceAvailable: boolean;
  englishVoiceAvailable: boolean;
  farFieldAudioSupported: boolean;
  limitationMessage?: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function normalizePhrase(input: string): string {
  return input
    .toLowerCase()
    .replace(/[.,!?'"`~;:()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractBestAlternative(result: SpeechRecognitionResultLike, wakePhrases: string[]): string {
  let bestText = result[0]?.transcript ?? '';
  let bestScore = -1;

  for (let i = 0; i < result.length; i += 1) {
    const alt = result[i];
    if (!alt?.transcript) continue;
    const norm = normalizePhrase(alt.transcript);
    const hasWake = wakePhrases.some((w) => w && norm.includes(w));
    const score = (alt.confidence || 0.5) + (hasWake ? 1.5 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestText = alt.transcript;
    }
  }
  return bestText.trim();
}

export function matchWakeWord(
  rawTranscript: string,
  customWakePhrase: string
): { matched: boolean; remainderCommand?: string } {
  const normalized = normalizePhrase(rawTranscript);
  if (!normalized) return { matched: false };

  const customNorm = normalizePhrase(customWakePhrase);
  const candidates = Array.from(
    new Set([
      ...(customNorm ? [customNorm] : []),
      'sardhan',
      'sardaan',
      'sardan',
      'saradhan',
      'sardhar',
      'sardhanam',
      'sardhana',
      'సర్ధన్',
      'సర్దాన్',
      'సార్ధన్',
    ])
  );

  for (const phrase of candidates) {
    const idx = normalized.indexOf(phrase);
    if (idx !== -1) {
      const after = normalized.slice(idx + phrase.length).trim();
      return {
        matched: true,
        remainderCommand: after.length >= 2 ? after : undefined,
      };
    }
  }

  return { matched: false };
}

export class VoiceSpeechService {
  private recognition: SpeechRecognitionInstanceLike | null = null;
  private wakeRecognition: SpeechRecognitionInstanceLike | null = null;
  private wakeModeActive = false;
  private wakeRestartTimer: ReturnType<typeof setTimeout> | null = null;

  private lastSpokenText = '';
  private lastSpokenLang: LanguageCode = 'en-IN';
  private audioCtx: AudioContext | null = null;

  public getSupportInfo(selectedLanguage: LanguageCode): SpeechSupportInfo {
    const sttSupported = getSpeechRecognitionCtor() !== null;
    const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
    const farFieldAudioSupported =
      typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
    const voices = ttsSupported ? window.speechSynthesis.getVoices() : [];
    const teluguVoiceAvailable = voices.some((v) => v.lang.toLowerCase().startsWith('te'));
    const englishVoiceAvailable = voices.some((v) => v.lang.toLowerCase().startsWith('en'));

    let limitationMessage: string | undefined;
    if (!sttSupported) {
      limitationMessage =
        'Browser speech recognition is unavailable in this browser. Use the accessible text input or quick voice-phrase buttons below — responses will still be read aloud.';
    } else if (selectedLanguage === 'te-IN' && voices.length > 0 && !teluguVoiceAvailable) {
      limitationMessage =
        'Telugu speech recognition is enabled, though this device does not have a native Telugu TTS voice installed. Spoken replies will fall back to your device default voice if Telugu audio is unavailable.';
    }

    return {
      sttSupported,
      ttsSupported,
      teluguVoiceAvailable,
      englishVoiceAvailable,
      farFieldAudioSupported,
      limitationMessage,
    };
  }

  /**
   * Requests microphone permission with far-field audio constraints (AGC, noise suppression,
   * echo cancellation) and immediately releases the MediaStream track so SpeechRecognition
   * can capture audio without exclusive hardware stream contention.
   */
  public async warmUpFarFieldMicPermission(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return true;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      for (const track of stream.getTracks()) {
        track.stop();
      }
      return true;
    } catch {
      return false;
    }
  }

  public playEarcon(
    type: 'listen_start' | 'listen_stop' | 'wake' | 'success' | 'error',
    enabled: boolean
  ): void {
    if (!enabled || typeof window === 'undefined') return;
    try {
      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextCtor) return;
      if (!this.audioCtx) {
        this.audioCtx = new AudioContextCtor();
      }
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume();
      }

      const now = this.audioCtx.currentTime;
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.connect(gain);
      gain.connect(this.audioCtx.destination);

      if (type === 'wake') {
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.setValueAtTime(990, now + 0.08);
        gain.gain.setValueAtTime(0.09, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc.start(now);
        osc.stop(now + 0.25);
      } else if (type === 'listen_start') {
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(760, now + 0.12);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.start(now);
        osc.stop(now + 0.17);
      } else if (type === 'listen_stop') {
        osc.frequency.setValueAtTime(620, now);
        osc.frequency.exponentialRampToValueAtTime(420, now + 0.12);
        gain.gain.setValueAtTime(0.07, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.start(now);
        osc.stop(now + 0.15);
      } else if (type === 'success') {
        osc.frequency.setValueAtTime(587.33, now);
        osc.frequency.setValueAtTime(880, now + 0.08);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.23);
      } else {
        osc.frequency.setValueAtTime(300, now);
        osc.frequency.setValueAtTime(220, now + 0.1);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.26);
      }
    } catch {
      // Ignore Web Audio restriction errors silently
    }
  }

  public startWakeWordListener(options: {
    language: LanguageCode;
    wakePhrase: string;
    onHeardInterim?: (text: string) => void;
    onWakeTriggered: (remainderCommand?: string) => void;
    onError: (friendlyMessage: string) => void;
    onStarted?: () => void;
  }): boolean {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      options.onError('Wake word listening requires Web Speech API support in Chrome or Edge.');
      return false;
    }

    this.stopWakeWordListener();
    this.stopListening();
    this.wakeModeActive = true;

    const launchCycle = () => {
      if (!this.wakeModeActive) return;
      try {
        const rec = new Ctor();
        this.wakeRecognition = rec;
        rec.lang = options.language === 'te-IN' ? 'te-IN' : 'en-IN';
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 3;

        let triggeredInCycle = false;
        let wakeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
        let pendingRemainder: string | undefined;

        const clearWakeTimer = () => {
          if (wakeDebounceTimer) {
            clearTimeout(wakeDebounceTimer);
            wakeDebounceTimer = null;
          }
        };

        const fireWake = (cmd?: string) => {
          if (triggeredInCycle || !this.wakeModeActive) return;
          triggeredInCycle = true;
          clearWakeTimer();
          this.stopWakeWordListener();
          options.onWakeTriggered(cmd);
        };

        rec.onstart = () => {
          options.onStarted?.();
        };

        rec.onresult = (event: SpeechRecognitionEventLike) => {
          if (triggeredInCycle || !this.wakeModeActive) return;

          const wakeNorms = [normalizePhrase(options.wakePhrase), 'sardhan', 'sardaan', 'sardan'];
          let rollingText = '';
          let anyFinal = false;

          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const res = event.results[i];
            const best = extractBestAlternative(res, wakeNorms);
            if (best) {
              rollingText += `${best} `;
            }
            if (res.isFinal) anyFinal = true;
          }

          const cleanRolling = rollingText.trim();
          if (cleanRolling) {
            options.onHeardInterim?.(cleanRolling);
          }

          const match = matchWakeWord(cleanRolling, options.wakePhrase);
          if (match.matched) {
            pendingRemainder = match.remainderCommand;
            // If they already finished speaking the command after the wake word, fire immediately
            if (anyFinal && pendingRemainder) {
              fireWake(pendingRemainder);
              return;
            }
            // Otherwise give 850ms to capture any command spoken right after the wake word
            clearWakeTimer();
            wakeDebounceTimer = setTimeout(() => {
              fireWake(pendingRemainder);
            }, 850);
          }
        };

        rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
          clearWakeTimer();
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            this.wakeModeActive = false;
            this.wakeRecognition = null;
            options.onError(
              'Microphone permission is required for Wake Word listening. Tap the Microphone button or Enable Wake Word to allow access.'
            );
          }
        };

        rec.onend = () => {
          clearWakeTimer();
          this.wakeRecognition = null;
          if (this.wakeModeActive && !triggeredInCycle) {
            this.wakeRestartTimer = setTimeout(() => launchCycle(), 250);
          }
        };

        rec.start();
      } catch {
        if (this.wakeModeActive) {
          this.wakeRestartTimer = setTimeout(() => launchCycle(), 600);
        }
      }
    };

    launchCycle();
    return true;
  }

  public stopWakeWordListener(): void {
    this.wakeModeActive = false;
    if (this.wakeRestartTimer) {
      clearTimeout(this.wakeRestartTimer);
      this.wakeRestartTimer = null;
    }
    if (this.wakeRecognition) {
      try {
        this.wakeRecognition.abort();
      } catch {
        // Ignore abort errors
      }
      this.wakeRecognition = null;
    }
  }

  public startListening(options: {
    language: LanguageCode;
    wakePhrase?: string;
    onInterim: (transcript: string) => void;
    onFinal: (transcript: string) => void;
    onError: (friendlyMessage: string) => void;
    onEnd: () => void;
  }): boolean {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      options.onError(
        'Voice input is not supported in this browser. Please type your request or choose a quick command below.'
      );
      return false;
    }

    this.stopWakeWordListener();
    this.stopListening();
    this.stopSpeaking();

    try {
      const recognition = new Ctor();
      this.recognition = recognition;
      recognition.lang = options.language === 'te-IN' ? 'te-IN' : 'en-IN';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 3;

      let settled = false;
      let latestTranscript = '';
      let silenceTimer: ReturnType<typeof setTimeout> | null = null;

      const clearSilenceTimer = () => {
        if (silenceTimer) {
          clearTimeout(silenceTimer);
          silenceTimer = null;
        }
      };

      const finalizeUtterance = (text: string) => {
        if (settled) return;
        const clean = text.trim();
        if (!clean) return;
        settled = true;
        clearSilenceTimer();
        try {
          recognition.stop();
        } catch {
          // ignore
        }
        options.onFinal(clean);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        if (settled) return;
        let combinedFinal = '';
        let combinedInterim = '';
        const wakeNorms = options.wakePhrase
          ? [normalizePhrase(options.wakePhrase), 'sardhan', 'sardaan', 'sardan']
          : ['sardhan', 'sardaan', 'sardan'];

        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const best = extractBestAlternative(result, wakeNorms);
          if (result.isFinal) {
            combinedFinal += `${best} `;
          } else {
            combinedInterim += `${best} `;
          }
        }

        const display = `${combinedFinal}${combinedInterim}`.trim();
        if (display) {
          latestTranscript = display;
          options.onInterim(display);
        }

        clearSilenceTimer();
        if (combinedFinal.trim()) {
          silenceTimer = setTimeout(() => {
            finalizeUtterance(latestTranscript);
          }, 1050);
        } else if (combinedInterim.trim()) {
          silenceTimer = setTimeout(() => {
            finalizeUtterance(latestTranscript);
          }, 2200);
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (settled) return;
        clearSilenceTimer();
        settled = true;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          options.onError(
            'Microphone permission was denied. Please allow microphone access in browser settings or use the text input box.'
          );
        } else if (event.error === 'no-speech') {
          options.onError('No speech detected from a distance. Tap the microphone or say the wake word again.');
        } else if (event.error === 'language-not-supported') {
          options.onError(
            `Speech recognition for ${options.language} is not supported on this device. Switching to text input or English voice input is available.`
          );
        } else if (event.error !== 'aborted') {
          options.onError(`Voice recognition stopped (${event.error}). You can try again or type your command.`);
        }
      };

      recognition.onend = () => {
        clearSilenceTimer();
        this.recognition = null;
        if (!settled && latestTranscript.trim()) {
          settled = true;
          options.onFinal(latestTranscript.trim());
        }
        options.onEnd();
      };

      recognition.start();
      return true;
    } catch {
      options.onError('Could not start microphone listening. Please use the text input below.');
      return false;
    }
  }

  public stopListening(): void {
    if (this.recognition) {
      try {
        this.recognition.abort();
      } catch {
        // Ignore abort errors
      }
      this.recognition = null;
    }
  }

  public speak(
    text: string,
    language: LanguageCode,
    rate = 1.0,
    callbacks?: { onStart?: () => void; onEnd?: () => void }
  ): void {
    const cleanText = text.trim();
    if (!cleanText) {
      callbacks?.onEnd?.();
      return;
    }

    this.stopWakeWordListener();
    this.stopListening();

    this.lastSpokenText = cleanText;
    this.lastSpokenLang = language;

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      callbacks?.onEnd?.();
      return;
    }

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(cleanText);
    const hasTeluguChars = /[\u0C00-\u0C7F]/.test(cleanText);
    const targetLang = hasTeluguChars || language === 'te-IN' ? 'te-IN' : 'en-IN';
    utterance.lang = targetLang;
    utterance.rate = Math.min(1.6, Math.max(0.7, rate));

    const voices = window.speechSynthesis.getVoices();
    const matchedVoice =
      voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(targetLang.slice(0, 2))) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('en'));

    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }

    let finished = false;
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    const finishOnce = () => {
      if (finished) return;
      finished = true;
      if (watchdog) {
        clearTimeout(watchdog);
        watchdog = null;
      }
      callbacks?.onEnd?.();
    };

    const maxMs = Math.min(25000, Math.max(4000, Math.round((cleanText.length * 95) / utterance.rate)));
    watchdog = setTimeout(finishOnce, maxMs);

    utterance.onstart = () => callbacks?.onStart?.();
    utterance.onend = finishOnce;
    utterance.onerror = finishOnce;

    window.speechSynthesis.speak(utterance);
  }

  public repeatLast(rate = 1.0, callbacks?: { onStart?: () => void; onEnd?: () => void }): boolean {
    if (!this.lastSpokenText) return false;
    this.speak(this.lastSpokenText, this.lastSpokenLang, rate, callbacks);
    return true;
  }

  public stopSpeaking(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  public getLastSpokenText(): string {
    return this.lastSpokenText;
  }
}

export const speechService = new VoiceSpeechService();
