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

function extractAlternatives(result: SpeechRecognitionResultLike): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < result.length; i += 1) {
    const t = result[i]?.transcript?.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out;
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
  private listenStartTimer: ReturnType<typeof setTimeout> | null = null;
  private speakStartTimer: ReturnType<typeof setTimeout> | null = null;
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private micPermissionWarmedUp = false;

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
   * echo cancellation) once per session and immediately releases the MediaStream track so
   * SpeechRecognition can capture audio without repeated hardware stream contention.
   */
  public async warmUpFarFieldMicPermission(force = false): Promise<boolean> {
    if (this.micPermissionWarmedUp && !force) {
      return true;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.micPermissionWarmedUp = true;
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
      this.micPermissionWarmedUp = true;
      return true;
    } catch {
      this.micPermissionWarmedUp = false;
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

    const hadActive = Boolean(this.wakeRecognition || this.recognition);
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
          if (triggeredInCycle || !this.wakeModeActive || this.wakeRecognition !== rec) return;
          triggeredInCycle = true;
          clearWakeTimer();
          this.stopWakeWordListener();
          options.onWakeTriggered(cmd);
        };

        rec.onstart = () => {
          if (this.wakeRecognition !== rec || !this.wakeModeActive) return;
          options.onStarted?.();
        };

        rec.onresult = (event: SpeechRecognitionEventLike) => {
          if (triggeredInCycle || !this.wakeModeActive || this.wakeRecognition !== rec) return;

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
            if (anyFinal && pendingRemainder) {
              fireWake(pendingRemainder);
              return;
            }
            clearWakeTimer();
            wakeDebounceTimer = setTimeout(() => {
              fireWake(pendingRemainder);
            }, 850);
          }
        };

        rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
          if (this.wakeRecognition !== rec) return;
          clearWakeTimer();
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            this.micPermissionWarmedUp = false;
            this.wakeModeActive = false;
            this.wakeRecognition = null;
            options.onError(
              'Microphone permission is required for Wake Word listening. Tap the Microphone button or Enable Wake Word to allow access.'
            );
          }
        };

        rec.onend = () => {
          clearWakeTimer();
          if (this.wakeRecognition !== rec) return;
          this.wakeRecognition = null;
          if (this.wakeModeActive && !triggeredInCycle) {
            this.wakeRestartTimer = setTimeout(() => launchCycle(), 250);
          }
        };

        rec.start();
      } catch {
        if (this.wakeModeActive) {
          this.wakeRestartTimer = setTimeout(() => launchCycle(), 500);
        }
      }
    };

    if (hadActive) {
      this.wakeRestartTimer = setTimeout(() => launchCycle(), 120);
    } else {
      launchCycle();
    }
    return true;
  }

  public stopWakeWordListener(): void {
    this.wakeModeActive = false;
    if (this.wakeRestartTimer) {
      clearTimeout(this.wakeRestartTimer);
      this.wakeRestartTimer = null;
    }
    if (this.wakeRecognition) {
      const rec = this.wakeRecognition;
      this.wakeRecognition = null;
      try {
        rec.abort();
      } catch {
        // Ignore abort errors
      }
    }
  }

  public startListening(options: {
    language: LanguageCode;
    wakePhrase?: string;
    silenceMsAfterFinal?: number;
    silenceMsAfterInterim?: number;
    onInterim: (transcript: string) => void;
    onFinal: (transcript: string, alternatives: string[]) => void;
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

    const hadActive = Boolean(this.wakeRecognition || this.recognition);
    this.stopWakeWordListener();
    this.stopListening();
    this.stopSpeaking();

    const silenceAfterFinal = options.silenceMsAfterFinal ?? 1200;
    const silenceAfterInterim = options.silenceMsAfterInterim ?? 2350;

    const launchRecognition = () => {
      try {
        const recognition = new Ctor();
        this.recognition = recognition;
        recognition.lang = options.language === 'te-IN' ? 'te-IN' : 'en-IN';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 3;

        let settled = false;
        let latestTranscript = '';
        let latestAlternatives: string[] = [];
        let silenceTimer: ReturnType<typeof setTimeout> | null = null;

        const clearSilenceTimer = () => {
          if (silenceTimer) {
            clearTimeout(silenceTimer);
            silenceTimer = null;
          }
        };

        const finalizeUtterance = (text: string, alts: string[]) => {
          if (settled || this.recognition !== recognition) return;
          const clean = text.trim();
          if (!clean) return;
          settled = true;
          clearSilenceTimer();
          this.recognition = null;
          try {
            recognition.stop();
          } catch {
            // ignore
          }
          options.onFinal(clean, alts.length > 0 ? alts : [clean]);
        };

        recognition.onresult = (event: SpeechRecognitionEventLike) => {
          if (settled || this.recognition !== recognition) return;
          let combinedFinal = '';
          let combinedInterim = '';
          const combinedAltBuckets: string[][] = [[], [], []];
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

            const resultAlts = extractAlternatives(result);
            for (let k = 0; k < 3; k += 1) {
              const chosen = resultAlts[k] ?? resultAlts[0] ?? best;
              if (chosen) {
                combinedAltBuckets[k].push(chosen);
              }
            }
          }

          const display = `${combinedFinal}${combinedInterim}`.trim();
          const builtAlts = Array.from(
            new Set(
              combinedAltBuckets
                .map((parts) => parts.join(' ').trim())
                .filter(Boolean)
            )
          );

          if (display) {
            latestTranscript = display;
            latestAlternatives = builtAlts.length > 0 ? builtAlts : [display];
            options.onInterim(display);
          }

          clearSilenceTimer();
          if (combinedFinal.trim()) {
            silenceTimer = setTimeout(() => {
              finalizeUtterance(latestTranscript, latestAlternatives);
            }, silenceAfterFinal);
          } else if (combinedInterim.trim()) {
            silenceTimer = setTimeout(() => {
              finalizeUtterance(latestTranscript, latestAlternatives);
            }, silenceAfterInterim);
          }
        };

        recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
          if (settled || this.recognition !== recognition) return;
          clearSilenceTimer();
          settled = true;
          this.recognition = null;
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            this.micPermissionWarmedUp = false;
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
          } else {
            options.onEnd();
          }
        };

        recognition.onend = () => {
          clearSilenceTimer();
          if (this.recognition !== recognition) return;
          this.recognition = null;
          if (!settled && latestTranscript.trim()) {
            settled = true;
            options.onFinal(
              latestTranscript.trim(),
              latestAlternatives.length > 0 ? latestAlternatives : [latestTranscript.trim()]
            );
          }
          options.onEnd();
        };

        recognition.start();
      } catch {
        this.recognition = null;
        options.onError('Could not start microphone listening. Please use the text input below.');
      }
    };

    if (hadActive) {
      this.listenStartTimer = setTimeout(() => {
        this.listenStartTimer = null;
        launchRecognition();
      }, 130);
    } else {
      launchRecognition();
    }
    return true;
  }

  public stopListening(): void {
    if (this.listenStartTimer) {
      clearTimeout(this.listenStartTimer);
      this.listenStartTimer = null;
    }
    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      try {
        rec.abort();
      } catch {
        // Ignore abort errors
      }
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

    if (this.speakStartTimer) {
      clearTimeout(this.speakStartTimer);
      this.speakStartTimer = null;
    }

    const wasSpeaking = window.speechSynthesis.speaking || window.speechSynthesis.pending;
    if (wasSpeaking) {
      window.speechSynthesis.cancel();
    }
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }

    const utterance = new SpeechSynthesisUtterance(cleanText);
    this.activeUtterance = utterance;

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
      if (this.activeUtterance === utterance) {
        this.activeUtterance = null;
      }
      callbacks?.onEnd?.();
    };

    const maxMs = Math.min(25000, Math.max(3500, Math.round((cleanText.length * 90) / utterance.rate)));
    watchdog = setTimeout(finishOnce, maxMs);

    utterance.onstart = () => callbacks?.onStart?.();
    utterance.onend = finishOnce;
    utterance.onerror = finishOnce;

    // Notify caller immediately so phase enters 'speaking' even if browser delays onstart slightly
    callbacks?.onStart?.();

    const dispatchSpeak = () => {
      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        finishOnce();
      }
    };

    if (wasSpeaking) {
      this.speakStartTimer = setTimeout(() => {
        this.speakStartTimer = null;
        dispatchSpeak();
      }, 45);
    } else {
      dispatchSpeak();
    }
  }

  public repeatLast(rate = 1.0, callbacks?: { onStart?: () => void; onEnd?: () => void }): boolean {
    if (!this.lastSpokenText) return false;
    this.speak(this.lastSpokenText, this.lastSpokenLang, rate, callbacks);
    return true;
  }

  public stopSpeaking(): void {
    if (this.speakStartTimer) {
      clearTimeout(this.speakStartTimer);
      this.speakStartTimer = null;
    }
    this.activeUtterance = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  public getLastSpokenText(): string {
    return this.lastSpokenText;
  }
}

export const speechService = new VoiceSpeechService();
