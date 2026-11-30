import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilitySettingsPanel } from './components/AccessibilitySettingsPanel';
import { ActiveWorkflowPanel, type ActiveWorkflowState } from './components/ActiveWorkflowPanel';
import { ConversationLog } from './components/ConversationLog';
import { HackathonDocsView } from './components/HackathonDocsView';
import { SecurityPinModal } from './components/SecurityPinModal';
import { ServicesDirectoryView } from './components/ServicesDirectoryView';
import { TopBar, type AppSection } from './components/TopBar';
import { VoiceConsole, type AssistantPhase } from './components/VoiceConsole';
import { BRAND_CONFIG } from './config/branding';
import { apiClient } from './services/apiClient';
import { speechService, type SpeechSupportInfo } from './services/speechService';
import { parseSpokenPinCommand } from './services/spokenPinParser';
import type {
  AccessibilitySettings,
  ConversationTurn,
  LanguageCode,
} from './types/assistant';

function formatTimeNow(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function App() {
  const [activeSection, setActiveSection] = useState<AppSection>('assistant');
  const [selectedLanguage, setSelectedLanguage] = useState<LanguageCode>('en-IN');
  const [phase, setPhase] = useState<AssistantPhase>('idle');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [workflow, setWorkflow] = useState<ActiveWorkflowState>({ type: 'none' });
  const [wakeNeedsGesture, setWakeNeedsGesture] = useState<boolean>(false);

  const [aiConfigured, setAiConfigured] = useState<boolean>(true);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  const [locationGranted, setLocationGranted] = useState<boolean>(false);
  const [pickupLocationLabel, setPickupLocationLabel] = useState<string>('Current Location (MG Road, Vijayawada)');

  // Ephemeral auth token kept strictly in React memory (never persisted to localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authTokenExpiresAt, setAuthTokenExpiresAt] = useState<number | null>(null);
  const [pinModalOpen, setPinModalOpen] = useState<boolean>(false);
  const [pinActionLabel, setPinActionLabel] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinVerifying, setPinVerifying] = useState<boolean>(false);
  const pendingSensitiveActionRef = useRef<((token: string | null) => Promise<void>) | null>(null);

  const [settings, setSettings] = useState<AccessibilitySettings>({
    highContrast: false,
    largeText: false,
    speechRate: 1.0,
    autoListenAfterReply: true,
    audioEarcons: true,
    wakeWordEnabled: true,
    wakeWordPhrase: 'Sardhan',
    farFieldMicBoost: true,
    screenlessMode: false,
  });

  const [speechSupport, setSpeechSupport] = useState<SpeechSupportInfo>(() =>
    speechService.getSupportInfo('en-IN')
  );

  const manualStopRef = useRef<boolean>(false);
  const pinModalOpenRef = useRef<boolean>(false);
  const phaseRef = useRef<AssistantPhase>('idle');
  const wakeNeedsGestureRef = useRef<boolean>(false);
  const pinNoSpeechRetriesRef = useRef<number>(0);
  const welcomedRef = useRef<boolean>(false);
  const startActiveListeningRef = useRef<() => void>(() => {});
  const startWakeStandbyRef = useRef<() => void>(() => {});
  const handleCommandRef = useRef<(utterance: string, alternatives?: string[]) => Promise<void>>(async () => {});
  const handleSpokenPinRef = useRef<(utterance: string, alternatives?: string[]) => Promise<void>>(async () => {});

  useEffect(() => {
    pinModalOpenRef.current = pinModalOpen;
    if (pinModalOpen) {
      pinNoSpeechRetriesRef.current = 0;
    }
  }, [pinModalOpen]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    wakeNeedsGestureRef.current = wakeNeedsGesture;
  }, [wakeNeedsGesture]);

  // Sync high-contrast dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.highContrast);
  }, [settings.highContrast]);

  // Automatically clear expired in-memory authorization token
  useEffect(() => {
    if (!authToken || !authTokenExpiresAt) return undefined;
    const remainingMs = authTokenExpiresAt - Date.now();
    if (remainingMs <= 0) {
      setAuthToken(null);
      setAuthTokenExpiresAt(null);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setAuthToken(null);
      setAuthTokenExpiresAt(null);
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [authToken, authTokenExpiresAt]);

  // Check backend readiness on mount
  useEffect(() => {
    let mounted = true;
    apiClient
      .getHealth()
      .then(() => {
        if (!mounted) return;
        setAiConfigured(true);
        setAiNotice(null);
      })
      .catch(() => {
        if (!mounted) return;
        setAiConfigured(false);
        setAiNotice('Backend connection check failed. Ensure the server is running.');
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Refresh Web Speech voice support list when browser voices load
  useEffect(() => {
    const refreshVoices = () => {
      setSpeechSupport(speechService.getSupportInfo(selectedLanguage));
    };
    refreshVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
      return () => {
        window.speechSynthesis.removeEventListener('voiceschanged', refreshVoices);
      };
    }
    return undefined;
  }, [selectedLanguage]);

  const appendTurn = useCallback((turn: Omit<ConversationTurn, 'id' | 'timestamp'>) => {
    setTurns((prev) => [
      ...prev,
      {
        ...turn,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: formatTimeNow(),
      },
    ]);
  }, []);

  const resumeAfterSpeech = useCallback(
    (shouldListenNext: boolean) => {
      if (manualStopRef.current) {
        setPhase('idle');
        return;
      }
      if (
        speechSupport.sttSupported &&
        (pinModalOpenRef.current || (shouldListenNext && settings.autoListenAfterReply))
      ) {
        setTimeout(() => {
          if (!manualStopRef.current) {
            startActiveListeningRef.current();
          }
        }, 180);
        return;
      }
      if (settings.wakeWordEnabled && speechSupport.sttSupported) {
        setTimeout(() => {
          if (!manualStopRef.current && !pinModalOpenRef.current) {
            startWakeStandbyRef.current();
          }
        }, 200);
        return;
      }
      setPhase('idle');
    },
    [settings.autoListenAfterReply, settings.wakeWordEnabled, speechSupport.sttSupported]
  );

  const speakResponse = useCallback(
    (text: string, langOverride?: LanguageCode, followUpListen = settings.autoListenAfterReply) => {
      const targetLang = langOverride ?? selectedLanguage;
      manualStopRef.current = false;
      speechService.speak(text, targetLang, settings.speechRate, {
        onStart: () => setPhase('speaking'),
        onEnd: () => resumeAfterSpeech(followUpListen),
      });
    },
    [resumeAfterSpeech, selectedLanguage, settings.autoListenAfterReply, settings.speechRate]
  );

  const handleRepeatLast = useCallback(() => {
    manualStopRef.current = false;
    const ok = speechService.repeatLast(settings.speechRate, {
      onStart: () => setPhase('speaking'),
      onEnd: () => resumeAfterSpeech(true),
    });
    if (!ok) {
      speakResponse('There is no previous assistant response to repeat yet.', undefined, true);
    }
  }, [resumeAfterSpeech, settings.speechRate, speakResponse]);

  const handleStopSpeaking = useCallback(() => {
    manualStopRef.current = true;
    speechService.stopWakeWordListener();
    speechService.stopListening();
    speechService.stopSpeaking();
    speechService.playEarcon('listen_stop', settings.audioEarcons);
    setInterimTranscript('');
    setPhase('idle');
  }, [settings.audioEarcons]);

  const startWakeStandby = useCallback(async () => {
    if (!settings.wakeWordEnabled || !speechSupport.sttSupported) {
      setPhase('idle');
      return;
    }

    manualStopRef.current = false;
    setInterimTranscript('');

    if (settings.farFieldMicBoost) {
      const permitted = await speechService.warmUpFarFieldMicPermission();
      if (!permitted) {
        setWakeNeedsGesture(true);
        setPhase('idle');
        return;
      }
    }

    const started = speechService.startWakeWordListener({
      language: selectedLanguage,
      wakePhrase: settings.wakeWordPhrase,
      onStarted: () => {
        setWakeNeedsGesture(false);
        setPhase('standby_wake');
        const userActive =
          typeof navigator !== 'undefined' &&
          Boolean((navigator as { userActivation?: { hasBeenActive?: boolean } }).userActivation?.hasBeenActive);
        if (!welcomedRef.current && userActive) {
          welcomedRef.current = true;
          const greeting =
            selectedLanguage === 'te-IN'
              ? 'వాయిస్ యాక్సెస్ సిద్ధంగా ఉంది. సర్ధన్ అని చెప్పి మీకు కావాల్సినది అడగండి.'
              : 'Voice Access ready. Say Sardhan followed by what you need.';
          speakResponse(greeting, selectedLanguage, false);
        }
      },
      onHeardInterim: (txt) => setInterimTranscript(txt),
      onWakeTriggered: (remainderCommand) => {
        setInterimTranscript('');
        speechService.playEarcon('wake', settings.audioEarcons);
        if (remainderCommand) {
          void handleCommandRef.current(remainderCommand);
        } else {
          const ack =
            selectedLanguage === 'te-IN' ? 'చెప్పండి, వింటున్నాను.' : "Yes, I'm listening.";
          speakResponse(ack, selectedLanguage, true);
        }
      },
      onError: () => {
        setWakeNeedsGesture(true);
        setPhase('idle');
      },
    });

    if (started) {
      setPhase('standby_wake');
    } else {
      setPhase('idle');
    }
  }, [
    selectedLanguage,
    settings.audioEarcons,
    settings.farFieldMicBoost,
    settings.wakeWordEnabled,
    settings.wakeWordPhrase,
    speakResponse,
    speechSupport.sttSupported,
  ]);

  const startActiveListening = useCallback(async () => {
    manualStopRef.current = false;
    setWakeNeedsGesture(false);
    if (settings.farFieldMicBoost) {
      await speechService.warmUpFarFieldMicPermission();
    }
    speechService.playEarcon('listen_start', settings.audioEarcons);
    setInterimTranscript('');
    setPhase('listening');

    const isForPin = pinModalOpenRef.current;
    const started = speechService.startListening({
      language: selectedLanguage,
      wakePhrase: settings.wakeWordPhrase,
      silenceMsAfterFinal: isForPin ? 1650 : 1200,
      silenceMsAfterInterim: isForPin ? 2800 : 2350,
      onInterim: (text) => setInterimTranscript(text),
      onFinal: (finalText, alternatives) => {
        pinNoSpeechRetriesRef.current = 0;
        setInterimTranscript('');
        if (pinModalOpenRef.current) {
          void handleSpokenPinRef.current(finalText, alternatives);
        } else {
          void handleCommandRef.current(finalText, alternatives);
        }
      },
      onError: (friendlyError) => {
        setInterimTranscript('');
        if (/no speech detected/i.test(friendlyError)) {
          if (pinModalOpenRef.current) {
            if (pinNoSpeechRetriesRef.current < 2) {
              pinNoSpeechRetriesRef.current += 1;
              setTimeout(() => {
                if (!manualStopRef.current && pinModalOpenRef.current) {
                  startActiveListeningRef.current();
                }
              }, 180);
              return;
            }
            speechService.playEarcon('error', settings.audioEarcons);
            setPhase('idle');
            setPinError('No PIN speech detected yet. Tap Speak PIN to listen again, type your PIN, or say Cancel.');
            return;
          }
          if (settings.wakeWordEnabled) {
            void startWakeStandbyRef.current();
            return;
          }
        }
        speechService.playEarcon('error', settings.audioEarcons);
        setPhase('idle');
        if (pinModalOpenRef.current) {
          setPinError(friendlyError);
        } else {
          appendTurn({ role: 'system', text: friendlyError });
          speakResponse(friendlyError, undefined, false);
        }
      },
      onEnd: () => {
        setPhase((prev) => {
          if (prev !== 'listening') return prev;
          if (!manualStopRef.current && settings.wakeWordEnabled && !pinModalOpenRef.current) {
            setTimeout(() => {
              if (!manualStopRef.current && !pinModalOpenRef.current && phaseRef.current === 'standby_wake') {
                void startWakeStandbyRef.current();
              }
            }, 220);
            return 'standby_wake';
          }
          return 'idle';
        });
      },
    });

    if (!started) {
      setPhase('idle');
    }
  }, [
    appendTurn,
    selectedLanguage,
    settings.audioEarcons,
    settings.farFieldMicBoost,
    settings.wakeWordEnabled,
    settings.wakeWordPhrase,
    speakResponse,
  ]);

  useEffect(() => {
    startActiveListeningRef.current = () => {
      void startActiveListening();
    };
    startWakeStandbyRef.current = () => {
      void startWakeStandby();
    };
  }, [startActiveListening, startWakeStandby]);

  // Auto-start wake word standby ONLY when wakeWordEnabled/sttSupported turns on while idle (never on phase changes!)
  useEffect(() => {
    if (!settings.wakeWordEnabled || !speechSupport.sttSupported) return;
    if (phaseRef.current === 'idle' && !pinModalOpenRef.current) {
      void startWakeStandbyRef.current();
    }

    const unlockOnGesture = () => {
      if (
        wakeNeedsGestureRef.current &&
        settings.wakeWordEnabled &&
        phaseRef.current === 'idle' &&
        !pinModalOpenRef.current
      ) {
        void startWakeStandbyRef.current();
      }
    };
    window.addEventListener('pointerdown', unlockOnGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnGesture);
    };
  }, [settings.wakeWordEnabled, speechSupport.sttSupported]);

  const handleToggleWakeWord = useCallback(() => {
    const nextEnabled = !settings.wakeWordEnabled;
    setSettings((prev) => ({ ...prev, wakeWordEnabled: nextEnabled }));
    if (nextEnabled) {
      manualStopRef.current = false;
      setWakeNeedsGesture(false);
      setTimeout(() => void startWakeStandbyRef.current(), 50);
    } else {
      speechService.stopWakeWordListener();
      setWakeNeedsGesture(false);
      setPhase((prev) => (prev === 'standby_wake' ? 'idle' : prev));
    }
  }, [settings.wakeWordEnabled]);

  const isAuthorizedSession = Boolean(authToken && authTokenExpiresAt && Date.now() < authTokenExpiresAt);

  const clearAuthSession = useCallback(() => {
    setAuthToken(null);
    setAuthTokenExpiresAt(null);
  }, []);

  const handleLockSession = useCallback(
    (speakConfirmation = true) => {
      const currentToken = authToken;
      clearAuthSession();
      if (currentToken) {
        void apiClient.logoutSecuritySession(currentToken).catch(() => {});
      }
      if (speakConfirmation) {
        speakResponse('Security session locked.', undefined, false);
      }
    },
    [authToken, clearAuthSession, speakResponse]
  );

  const requestSecurityAuthorization = useCallback(
    (description: string, action: (token: string | null) => Promise<void>) => {
      if (authToken && authTokenExpiresAt && Date.now() < authTokenExpiresAt) {
        void action(authToken);
        return;
      }
      if (authToken) {
        clearAuthSession();
      }
      pendingSensitiveActionRef.current = action;
      setPinActionLabel(description);
      setPinError(null);
      setPinModalOpen(true);
      // Automatically open voice listening after speaking so user enters PIN by voice
      speakResponse(
        'Server PIN authorization is required. Please say your 4 to 6 digit security PIN aloud, or say cancel.',
        undefined,
        true
      );
    },
    [authToken, authTokenExpiresAt, clearAuthSession, speakResponse]
  );

  const handleVerifyPin = useCallback(
    async (pin: string) => {
      setPinVerifying(true);
      setPinError(null);
      try {
        const res = await apiClient.verifySecurityPin(pin);
        setAuthToken(res.token);
        setAuthTokenExpiresAt(res.expiresAt);
        setPinModalOpen(false);
        speechService.playEarcon('success', settings.audioEarcons);
        const pending = pendingSensitiveActionRef.current;
        pendingSensitiveActionRef.current = null;
        if (pending) {
          await pending(res.token);
        }
      } catch (err) {
        speechService.playEarcon('error', settings.audioEarcons);
        const msg = err instanceof Error ? err.message : 'PIN verification failed.';
        setPinError(msg);
        speakResponse(`${msg} Please say your security PIN again, or say cancel.`, undefined, true);
      } finally {
        setPinVerifying(false);
      }
    },
    [settings.audioEarcons, speakResponse]
  );

  const handleSpokenPinUtterance = useCallback(
    async (utterance: string, alternatives?: string[]) => {
      const parsed = parseSpokenPinCommand(utterance, alternatives);
      if (parsed.type === 'cancel') {
        setPinModalOpen(false);
        pendingSensitiveActionRef.current = null;
        appendTurn({ role: 'user', text: 'Cancel PIN authorization' });
        speakResponse('Authorization cancelled. Action was not executed.', undefined, true);
        return;
      }
      if (parsed.type === 'biometric') {
        appendTurn({ role: 'user', text: 'Requested biometric authorization' });
        const msg =
          'Biometric authentication is unavailable in this browser demonstration. Please say your 4 to 6 digit security PIN, or say cancel.';
        setPinError(msg);
        speakResponse(msg, undefined, true);
        return;
      }
      if (parsed.type === 'pin') {
        appendTurn({ role: 'user', text: 'Entered security PIN by voice' });
        await handleVerifyPin(parsed.pin);
        return;
      }
      setPinError('Could not recognize 4 to 6 digits. Please say your PIN clearly (e.g., one two three four).');
      speakResponse('I did not catch four digits. Please say your security PIN clearly, or say cancel.', undefined, true);
    },
    [appendTurn, handleVerifyPin, speakResponse]
  );

  useEffect(() => {
    handleSpokenPinRef.current = handleSpokenPinUtterance;
  }, [handleSpokenPinUtterance]);

  const loadCabEstimate = useCallback(
    async (pickup: string, destination: string, preferredCat: 'auto' | 'mini' | 'sedan' = 'mini') => {
      setPhase('processing');
      try {
        const estimate = await apiClient.estimateCab(pickup, destination);
        setWorkflow({ type: 'cab_estimate', estimate, selectedCategory: preferredCat });
        const promptMsg = `${estimate.spokenSummary} Say confirm to book, or say Auto, Mini, or Sedan.`;
        appendTurn({ role: 'assistant', text: promptMsg, intent: 'cab_booking' });
        speakResponse(promptMsg, undefined, true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not load sample cab estimate.';
        appendTurn({ role: 'system', text: msg });
        speakResponse(msg, undefined, true);
      }
    },
    [appendTurn, speakResponse]
  );

  const handleGrantBrowserLocation = useCallback(
    (overrideDestination?: string, overrideCategory?: 'auto' | 'mini' | 'sedan') => {
      const destination =
        overrideDestination ?? (workflow.type === 'cab_location_prompt' ? workflow.destination : 'Vijayawada Railway Station');
      const preferredCategory =
        overrideCategory ?? (workflow.type === 'cab_location_prompt' ? workflow.preferredCategory : 'mini');

      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        const fallbackPickup = 'Sample Location (MG Road, Vijayawada)';
        setLocationGranted(true);
        setPickupLocationLabel(fallbackPickup);
        void loadCabEstimate(fallbackPickup, destination, preferredCategory);
        return;
      }

      setPhase('processing');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const label = `Device GPS (${pos.coords.latitude.toFixed(3)}, ${pos.coords.longitude.toFixed(3)})`;
          setLocationGranted(true);
          setPickupLocationLabel(label);
          void loadCabEstimate(label, destination, preferredCategory);
        },
        () => {
          const fallbackPickup = 'Sample Pickup (MG Road, Vijayawada)';
          setLocationGranted(true);
          setPickupLocationLabel(fallbackPickup);
          appendTurn({
            role: 'system',
            text: 'Device GPS permission was unavailable or denied; using clearly labeled sample Vijayawada pickup.',
          });
          void loadCabEstimate(fallbackPickup, destination, preferredCategory);
        },
        { timeout: 6000 }
      );
    },
    [appendTurn, loadCabEstimate, workflow]
  );

  const handleUseSampleLocation = useCallback(() => {
    if (workflow.type !== 'cab_location_prompt') return;
    const samplePickup = 'Sample Pickup (MG Road, Vijayawada)';
    setLocationGranted(true);
    setPickupLocationLabel(samplePickup);
    void loadCabEstimate(samplePickup, workflow.destination, workflow.preferredCategory);
  }, [loadCabEstimate, workflow]);

  const handleDeclineLocation = useCallback(() => {
    setWorkflow({ type: 'none' });
    const msg = 'Location permission declined. Cab fare estimation was cancelled.';
    appendTurn({ role: 'assistant', text: msg });
    speakResponse(msg, undefined, true);
  }, [appendTurn, speakResponse]);

  const executeCabBooking = useCallback(
    async (
      pickup: string,
      destination: string,
      categoryId: 'auto' | 'mini' | 'sedan',
      token: string | null
    ) => {
      setPhase('processing');
      try {
        const booking = await apiClient.bookCab(
          {
            pickup,
            destination,
            categoryId,
            explicitConfirmed: true,
          },
          token
        );
        setWorkflow({ type: 'cab_booked', booking });
        speechService.playEarcon('success', settings.audioEarcons);
        const reply = `Simulated cab booking confirmed with ${booking.driverName}. Vehicle ${booking.vehicleNumber} is estimated in ${booking.etaMinutes} minutes for ${booking.estimatedFareInr} rupees. Ask me to read your test OTP whenever you need it.`;
        appendTurn({ role: 'assistant', text: reply, intent: 'cab_booking' });
        speakResponse(reply, undefined, true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Cab booking failed.';
        if (/401|authorization|pin/i.test(msg)) {
          clearAuthSession();
        }
        appendTurn({ role: 'system', text: msg });
        speakResponse(msg, undefined, true);
      }
    },
    [appendTurn, clearAuthSession, settings.audioEarcons, speakResponse]
  );

  const handleConfirmCabBooking = useCallback(
    (categoryOverride?: 'auto' | 'mini' | 'sedan') => {
      if (workflow.type !== 'cab_estimate') return;
      const { estimate, selectedCategory } = workflow;
      const finalCategory = categoryOverride ?? selectedCategory;
      if (categoryOverride && categoryOverride !== selectedCategory) {
        setWorkflow({ ...workflow, selectedCategory: categoryOverride });
      }
      const chosen = estimate.categories.find((c) => c.id === finalCategory) ?? estimate.categories[1];
      requestSecurityAuthorization(
        `Authorize simulated cab booking (${chosen.name}, estimated ₹${chosen.estimatedFareInr}) to ${estimate.destination}.`,
        (token) => executeCabBooking(estimate.pickup, estimate.destination, finalCategory, token)
      );
    },
    [executeCabBooking, requestSecurityAuthorization, workflow]
  );

  const executeReadCabOtp = useCallback(
    async (bookingId: string, token: string | null) => {
      setPhase('processing');
      try {
        const res = await apiClient.requestCabOtp(bookingId, token);
        setWorkflow((prev) =>
          prev.type === 'cab_booked'
            ? { ...prev, booking: { ...prev.booking, revealedTestOtp: res.testOtp } }
            : prev
        );
        appendTurn({ role: 'assistant', text: res.spokenOtpMessage, intent: 'read_otp' });
        speakResponse(res.spokenOtpMessage, undefined, true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to retrieve test OTP.';
        if (/401|authorization|pin/i.test(msg)) {
          clearAuthSession();
        }
        appendTurn({ role: 'system', text: msg });
        speakResponse(msg, undefined, true);
      }
    },
    [appendTurn, clearAuthSession, speakResponse]
  );

  const handleRequestCabOtp = useCallback(
    (bookingId: string) => {
      requestSecurityAuthorization(
        'Authorize reading your simulated ride test OTP aloud.',
        (token) => executeReadCabOtp(bookingId, token)
      );
    },
    [executeReadCabOtp, requestSecurityAuthorization]
  );

  const handleCancelCabBooking = useCallback(
    (bookingId: string) => {
      requestSecurityAuthorization(
        'Authorize cancelling your simulated cab booking.',
        async (token) => {
          setPhase('processing');
          try {
            await apiClient.cancelCabBooking(bookingId, token);
            setWorkflow((prev) =>
              prev.type === 'cab_booked' ? { ...prev, booking: { ...prev.booking, status: 'cancelled' } } : prev
            );
            speechService.playEarcon('success', settings.audioEarcons);
            const msg = 'Your simulated cab booking has been cancelled.';
            appendTurn({ role: 'assistant', text: msg, intent: 'cancel_action' });
            speakResponse(msg, undefined, true);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Unable to cancel cab booking.';
            if (/401|authorization|pin/i.test(msg)) {
              clearAuthSession();
            }
            appendTurn({ role: 'system', text: msg });
            speakResponse(msg, undefined, true);
          }
        }
      );
    },
    [appendTurn, clearAuthSession, requestSecurityAuthorization, settings.audioEarcons, speakResponse]
  );

  const handleConfirmMedicineOrder = useCallback(
    (medicineId: string) => {
      requestSecurityAuthorization(
        'Authorize placing and paying for your simulated pharmacy medicine order.',
        async (token) => {
          setPhase('processing');
          try {
            const order = await apiClient.orderMedicine(
              { medicineId, quantity: 1, explicitConfirmed: true },
              token
            );
            setWorkflow({ type: 'medicine_ordered', order });
            speechService.playEarcon('success', settings.audioEarcons);
            const msg = `Simulated order ${order.orderId} placed for ${order.item.name} at ₹${order.totalInr}. Delivery estimate is ${order.item.deliveryEta}.`;
            appendTurn({ role: 'assistant', text: msg, intent: 'medicine_order' });
            speakResponse(msg, undefined, true);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Medicine order failed.';
            if (/401|authorization|pin/i.test(msg)) {
              clearAuthSession();
            }
            appendTurn({ role: 'system', text: msg });
            speakResponse(msg, undefined, true);
          }
        }
      );
    },
    [appendTurn, clearAuthSession, requestSecurityAuthorization, settings.audioEarcons, speakResponse]
  );

  const handleConfirmAppointment = useCallback(
    (slotId: string) => {
      requestSecurityAuthorization(
        'Authorize booking your simulated doctor appointment slot.',
        async (token) => {
          setPhase('processing');
          try {
            const appt = await apiClient.bookAppointment(slotId, token);
            setWorkflow({ type: 'appointment_booked', appointment: appt });
            speechService.playEarcon('success', settings.audioEarcons);
            const msg = `Simulated appointment confirmed with ${appt.slot.doctorName} for ${appt.slot.timeLabel} at ${appt.slot.clinic}.`;
            appendTurn({ role: 'assistant', text: msg, intent: 'doctor_appointment' });
            speakResponse(msg, undefined, true);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Could not book sample appointment.';
            if (/401|authorization|pin/i.test(msg)) {
              clearAuthSession();
            }
            appendTurn({ role: 'system', text: msg });
            speakResponse(msg, undefined, true);
          }
        }
      );
    },
    [appendTurn, clearAuthSession, requestSecurityAuthorization, settings.audioEarcons, speakResponse]
  );

  const handleConfirmPayBill = useCallback(
    (amountInr = 1240) => {
      requestSecurityAuthorization(
        `Authorize simulated electricity bill payment of ₹${amountInr}.`,
        async (token) => {
          setPhase('processing');
          try {
            const updated = await apiClient.payElectricityBill(token);
            setWorkflow({ type: 'electricity_bill', bill: updated });
            speechService.playEarcon('success', settings.audioEarcons);
            const msg = `Simulated electricity bill payment of ${updated.amountDueInr} rupees succeeded. Receipt number ${updated.receiptId}.`;
            appendTurn({ role: 'assistant', text: msg, intent: 'pay_bill' });
            speakResponse(msg, undefined, true);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Simulated payment failed.';
            if (/401|authorization|pin/i.test(msg)) {
              clearAuthSession();
            }
            appendTurn({ role: 'system', text: msg });
            speakResponse(msg, undefined, true);
          }
        }
      );
    },
    [appendTurn, clearAuthSession, requestSecurityAuthorization, settings.audioEarcons, speakResponse]
  );

  const handleCommand = useCallback(
    async (utterance: string, alternatives?: string[]) => {
      const clean = utterance.trim();
      if (!clean) return;

      if (pinModalOpenRef.current) {
        await handleSpokenPinUtterance(clean, alternatives);
        return;
      }

      setActiveSection('assistant');
      appendTurn({ role: 'user', text: clean });
      setPhase('processing');

      try {
        const nlu = await apiClient.understandCommand({
          utterance: clean,
          alternatives,
          language: selectedLanguage,
          locationGranted,
          hasActiveCabBooking: workflow.type === 'cab_booked' && workflow.booking.status !== 'cancelled',
          pendingWorkflow: workflow.type === 'none' ? null : workflow.type,
          recentTurns: turns
            .filter((t) => t.role === 'user' || t.role === 'assistant')
            .slice(-6)
            .map((t) => ({ role: t.role === 'user' ? 'user' : 'assistant', text: t.text })),
        });

        setAiConfigured(true);
        setAiNotice(null);

        const primaryReply =
          selectedLanguage === 'te-IN' && nlu.spokenResponseTelugu
            ? nlu.spokenResponseTelugu
            : nlu.spokenResponse;

        if (nlu.intent === 'repeat_last') {
          handleRepeatLast();
          return;
        }

        if (nlu.intent === 'navigate') {
          const target = nlu.entities.targetSection || 'assistant';
          setActiveSection(target);
          appendTurn({
            role: 'assistant',
            text: primaryReply,
            teluguText: nlu.spokenResponseTelugu,
            intent: 'navigate',
            aiSource: 'built_in_nlu',
          });
          speakResponse(primaryReply, nlu.detectedLanguage, true);
          return;
        }

        if (nlu.intent === 'change_language') {
          const nextLang = nlu.entities.targetLanguage || 'en-IN';
          setSelectedLanguage(nextLang);
          const reply =
            nextLang === 'te-IN' && nlu.spokenResponseTelugu ? nlu.spokenResponseTelugu : nlu.spokenResponse;
          appendTurn({
            role: 'assistant',
            text: reply,
            teluguText: nlu.spokenResponseTelugu,
            intent: 'change_language',
            aiSource: 'built_in_nlu',
          });
          speakResponse(reply, nextLang, true);
          return;
        }

        if (nlu.intent === 'update_setting') {
          const action = nlu.entities.settingAction;
          let confirmMsg = primaryReply;
          let nextRate = settings.speechRate;
          if (action === 'high_contrast_on') {
            setSettings((prev) => ({ ...prev, highContrast: true }));
          } else if (action === 'high_contrast_off') {
            setSettings((prev) => ({ ...prev, highContrast: false }));
          } else if (action === 'large_text_on') {
            setSettings((prev) => ({ ...prev, largeText: true }));
          } else if (action === 'large_text_off') {
            setSettings((prev) => ({ ...prev, largeText: false }));
          } else if (action === 'speech_faster') {
            nextRate = Math.min(1.5, Number((settings.speechRate + 0.15).toFixed(2)));
            setSettings((prev) => ({ ...prev, speechRate: nextRate }));
            confirmMsg = `Speech speed set to ${nextRate}x.`;
          } else if (action === 'speech_slower') {
            nextRate = Math.max(0.75, Number((settings.speechRate - 0.15).toFixed(2)));
            setSettings((prev) => ({ ...prev, speechRate: nextRate }));
            confirmMsg = `Speech speed set to ${nextRate}x.`;
          } else if (action === 'eyes_free_on') {
            setSettings((prev) => ({ ...prev, screenlessMode: true }));
          } else if (action === 'eyes_free_off') {
            setSettings((prev) => ({ ...prev, screenlessMode: false }));
          } else if (action === 'lock_session') {
            handleLockSession(false);
          }
          appendTurn({ role: 'assistant', text: confirmMsg, intent: 'update_setting', aiSource: 'built_in_nlu' });
          speakResponse(confirmMsg, nlu.detectedLanguage, true);
          return;
        }

        if (nlu.intent === 'cancel_action') {
          if (workflow.type === 'cab_location_prompt') {
            handleDeclineLocation();
            return;
          }
          if (workflow.type === 'cab_booked' && workflow.booking.status !== 'cancelled') {
            handleCancelCabBooking(workflow.booking.bookingId);
            return;
          }
          setWorkflow({ type: 'none' });
          appendTurn({ role: 'assistant', text: primaryReply, intent: 'cancel_action', aiSource: 'built_in_nlu' });
          speakResponse(primaryReply, nlu.detectedLanguage, true);
          return;
        }

        if (nlu.needsClarification || nlu.intent === 'clarify') {
          const question = nlu.clarificationQuestion || primaryReply;
          setWorkflow({ type: 'clarification', question, originalUtterance: clean });
          appendTurn({
            role: 'assistant',
            text: question,
            teluguText: nlu.spokenResponseTelugu,
            intent: 'clarify',
            aiSource: 'built_in_nlu',
          });
          speakResponse(question, nlu.detectedLanguage, true);
          return;
        }

        if (nlu.intent === 'confirm_action') {
          if (workflow.type === 'cab_location_prompt') {
            handleGrantBrowserLocation(workflow.destination, workflow.preferredCategory);
            return;
          }
          if (workflow.type === 'cab_estimate') {
            const cat =
              nlu.entities.cabCategory === 'auto' ||
              nlu.entities.cabCategory === 'sedan' ||
              nlu.entities.cabCategory === 'mini'
                ? nlu.entities.cabCategory
                : undefined;
            handleConfirmCabBooking(cat);
            return;
          }
          if (workflow.type === 'medicine_catalog') {
            let chosenId = workflow.selectedId;
            if (nlu.entities.optionIndex && workflow.items[nlu.entities.optionIndex - 1]) {
              chosenId = workflow.items[nlu.entities.optionIndex - 1].id;
            } else if (nlu.entities.medicineName) {
              const found = workflow.items.find((m) =>
                m.name.toLowerCase().includes(nlu.entities.medicineName!.split(' ')[0].toLowerCase())
              );
              if (found) chosenId = found.id;
            }
            handleConfirmMedicineOrder(chosenId);
            return;
          }
          if (workflow.type === 'doctor_slots') {
            let chosenSlot = workflow.selectedSlotId;
            if (nlu.entities.optionIndex && workflow.slots[nlu.entities.optionIndex - 1]) {
              chosenSlot = workflow.slots[nlu.entities.optionIndex - 1].id;
            } else if (nlu.entities.specialty) {
              const found = workflow.slots.find((s) =>
                s.specialty.toLowerCase().includes(nlu.entities.specialty!.slice(0, 4).toLowerCase())
              );
              if (found) chosenSlot = found.id;
            }
            handleConfirmAppointment(chosenSlot);
            return;
          }
          if (workflow.type === 'electricity_bill' && workflow.bill.status === 'unpaid') {
            handleConfirmPayBill(workflow.bill.amountDueInr);
            return;
          }
        }

        if (nlu.intent === 'pay_bill') {
          const bill = await apiClient.getElectricityBill();
          setWorkflow({ type: 'electricity_bill', bill });
          if (bill.status === 'paid_simulated') {
            const alreadyMsg = `Your sample ${bill.provider} electricity bill is already marked paid with receipt ${bill.receiptId}.`;
            appendTurn({ role: 'assistant', text: alreadyMsg, intent: 'pay_bill', aiSource: 'built_in_nlu' });
            speakResponse(alreadyMsg, nlu.detectedLanguage, true);
            return;
          }
          appendTurn({
            role: 'assistant',
            text: `Proceeding to pay sample ${bill.provider} bill of ${bill.amountDueInr} rupees.`,
            intent: 'pay_bill',
            aiSource: 'built_in_nlu',
          });
          handleConfirmPayBill(bill.amountDueInr);
          return;
        }

        if (nlu.intent === 'read_otp') {
          if (workflow.type === 'cab_booked' && workflow.booking.status !== 'cancelled') {
            handleRequestCabOtp(workflow.booking.bookingId);
          } else {
            appendTurn({ role: 'assistant', text: primaryReply, intent: 'read_otp', aiSource: 'built_in_nlu' });
            speakResponse(primaryReply, nlu.detectedLanguage, true);
          }
          return;
        }

        if (nlu.intent === 'cab_booking') {
          const destination = nlu.entities.destination || 'Vijayawada Railway Station';
          const preferredCat =
            nlu.entities.cabCategory === 'auto' || nlu.entities.cabCategory === 'sedan'
              ? nlu.entities.cabCategory
              : 'mini';

          if (!locationGranted) {
            setWorkflow({ type: 'cab_location_prompt', destination, preferredCategory: preferredCat });
            const locAsk = `${primaryReply} Say yes to allow location, or say cancel.`;
            appendTurn({
              role: 'assistant',
              text: locAsk,
              teluguText: nlu.spokenResponseTelugu,
              intent: 'cab_booking',
              aiSource: 'built_in_nlu',
            });
            speakResponse(locAsk, nlu.detectedLanguage, true);
          } else {
            await loadCabEstimate(pickupLocationLabel, destination, preferredCat);
          }
          return;
        }

        if (nlu.intent === 'medicine_order') {
          const catalogRes = await apiClient.getMedicineCatalog();
          const requestedName = (nlu.entities.medicineName || '').toLowerCase();
          const matched =
            (requestedName
              ? catalogRes.items.find((item) => item.name.toLowerCase().includes(requestedName.split(' ')[0]))
              : undefined) ?? catalogRes.items[0];
          setWorkflow({ type: 'medicine_catalog', items: catalogRes.items, selectedId: matched.id });
          const allOptions = catalogRes.items
            .map((item, idx) => `Option ${idx + 1}: ${item.name} for ${item.priceInr} rupees`)
            .join('. ');
          const summary = requestedName
            ? `Found sample listing for ${matched.name} at ${matched.pharmacy} for ${matched.priceInr} rupees. Say confirm to order, or choose another medicine: ${allOptions}.`
            : `Sample medicines available: ${allOptions}. Say confirm for option 1, or say option 2, option 3, or the medicine name.`;
          appendTurn({ role: 'assistant', text: summary, intent: 'medicine_order', aiSource: 'built_in_nlu' });
          speakResponse(summary, nlu.detectedLanguage, true);
          return;
        }

        if (nlu.intent === 'doctor_appointment') {
          const slotsRes = await apiClient.getDoctorSlots();
          const spec = (nlu.entities.specialty || '').toLowerCase();
          const matched =
            (spec ? slotsRes.slots.find((s) => s.specialty.toLowerCase().includes(spec.slice(0, 4))) : undefined) ??
            slotsRes.slots[0];
          setWorkflow({ type: 'doctor_slots', slots: slotsRes.slots, selectedSlotId: matched.id });
          const allSlots = slotsRes.slots
            .map((s, idx) => `Slot ${idx + 1}: ${s.doctorName}, ${s.specialty}, ${s.timeLabel}, ${s.feeInr} rupees`)
            .join('. ');
          const summary = spec
            ? `Sample slot with ${matched.doctorName} (${matched.specialty}) on ${matched.timeLabel}, fee ${matched.feeInr} rupees. Say confirm to book this appointment.`
            : `Available sample doctor slots: ${allSlots}. Say confirm for slot 1, or say slot 2, slot 3, or the specialty.`;
          appendTurn({ role: 'assistant', text: summary, intent: 'doctor_appointment', aiSource: 'built_in_nlu' });
          speakResponse(summary, nlu.detectedLanguage, true);
          return;
        }

        if (nlu.intent === 'electricity_bill') {
          const bill = await apiClient.getElectricityBill();
          setWorkflow({ type: 'electricity_bill', bill });
          const summary =
            bill.status === 'paid_simulated'
              ? `Your sample ${bill.provider} electricity bill of ${bill.amountDueInr} rupees is already paid with receipt ${bill.receiptId}.`
              : `Sample ${bill.provider} electricity bill for ${bill.billingMonth}: ${bill.unitsConsumed} units used, amount due is ${bill.amountDueInr} rupees, due on ${bill.dueDate}. Say pay bill to complete payment by voice.`;
          appendTurn({ role: 'assistant', text: summary, intent: 'electricity_bill', aiSource: 'built_in_nlu' });
          speakResponse(summary, nlu.detectedLanguage, true);
          return;
        }

        if (nlu.intent === 'read_notifications') {
          const notifRes = await apiClient.getNotifications();
          setWorkflow({ type: 'notifications', items: notifRes.items });
          const spoken =
            selectedLanguage === 'te-IN'
              ? notifRes.items.map((n, i) => `సందేశం ${i + 1}: ${n.teluguSummary}`).join(' ')
              : notifRes.items.map((n, i) => `Notification ${i + 1}: ${n.title}. ${n.body}`).join(' ');
          appendTurn({ role: 'assistant', text: spoken, intent: 'read_notifications', aiSource: 'built_in_nlu' });
          speakResponse(spoken, nlu.detectedLanguage, true);
          return;
        }

        if (nlu.intent === 'open_app') {
          const appName = nlu.entities.appName || 'Phone';
          setWorkflow({ type: 'app_shortcut', appName });
          appendTurn({ role: 'assistant', text: primaryReply, intent: 'open_app', aiSource: 'built_in_nlu' });
          speakResponse(primaryReply, nlu.detectedLanguage, true);
          return;
        }

        if (nlu.intent === 'web_search') {
          const query = nlu.entities.searchQuery || clean;
          const searchRes = await apiClient.searchSimulated(query);
          setWorkflow({ type: 'search_results', query, results: searchRes.results });
          const summary = searchRes.results.map((r) => `${r.title}: ${r.summary}`).join(' ');
          appendTurn({ role: 'assistant', text: summary, intent: 'web_search', aiSource: 'built_in_nlu' });
          speakResponse(summary, nlu.detectedLanguage, true);
          return;
        }

        appendTurn({
          role: 'assistant',
          text: primaryReply,
          teluguText: nlu.spokenResponseTelugu,
          intent: nlu.intent,
          aiSource: 'built_in_nlu',
        });
        speakResponse(primaryReply, nlu.detectedLanguage, true);
      } catch (err) {
        speechService.playEarcon('error', settings.audioEarcons);
        const msg = err instanceof Error ? err.message : 'Unable to process voice command.';
        appendTurn({ role: 'system', text: msg });
        speakResponse(msg, undefined, true);
      }
    },
    [
      appendTurn,
      handleConfirmAppointment,
      handleConfirmCabBooking,
      handleConfirmMedicineOrder,
      handleConfirmPayBill,
      handleCancelCabBooking,
      handleDeclineLocation,
      handleGrantBrowserLocation,
      handleLockSession,
      handleRepeatLast,
      handleRequestCabOtp,
      handleSpokenPinUtterance,
      loadCabEstimate,
      locationGranted,
      pickupLocationLabel,
      selectedLanguage,
      settings.audioEarcons,
      settings.speechRate,
      speakResponse,
      turns,
      workflow,
    ]
  );

  useEffect(() => {
    handleCommandRef.current = handleCommand;
  }, [handleCommand]);

  const handleToggleListening = useCallback(() => {
    if (phase === 'listening') {
      manualStopRef.current = true;
      speechService.stopListening();
      speechService.playEarcon('listen_stop', settings.audioEarcons);
      if (settings.wakeWordEnabled) {
        void startWakeStandby();
      } else {
        setPhase('idle');
      }
      return;
    }

    void startActiveListening();
  }, [phase, settings.audioEarcons, settings.wakeWordEnabled, startActiveListening, startWakeStandby]);

  // Global keyboard shortcuts: Escape interrupts speech/mic, Space toggles active mic when not typing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleStopSpeaking();
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (!isEditable && e.code === 'Space' && activeSection === 'assistant' && !pinModalOpen) {
        e.preventDefault();
        handleToggleListening();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSection, handleStopSpeaking, handleToggleListening, pinModalOpen]);

  const hasLastMessage = useMemo(() => turns.some((t) => t.role === 'assistant'), [turns]);

  if (settings.screenlessMode) {
    const lastAssistant = [...turns].reverse().find((t) => t.role === 'assistant' || t.role === 'system');
    return (
      <main
        className="min-h-screen flex flex-col items-center justify-center bg-slate-950 p-6 text-center text-white"
        aria-label="Screenless voice-only mode"
      >
        <button
          type="button"
          onClick={handleToggleListening}
          aria-label="Tap anywhere to speak or stop listening"
          className="flex h-64 w-64 flex-col items-center justify-center gap-3 rounded-full border-4 border-yellow-400 bg-slate-900 p-6 shadow-2xl active:scale-95"
        >
          <span className="font-display text-2xl font-bold text-yellow-300">
            {phase === 'listening'
              ? 'Listening...'
              : phase === 'standby_wake'
                ? `Say "${settings.wakeWordPhrase}"`
                : phase === 'speaking'
                  ? 'Speaking...'
                  : 'Tap to Speak'}
          </span>
          <span className="text-sm text-slate-300">
            {pinModalOpen
              ? 'Say your 4-digit PIN aloud'
              : interimTranscript || lastAssistant?.text || 'Voice-only mode active'}
          </span>
        </button>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
          <button
            type="button"
            onClick={handleRepeatLast}
            className="min-h-[48px] rounded-xl border border-slate-700 bg-slate-900 px-5 text-sm font-bold text-white hover:bg-slate-800"
          >
            Repeat &amp; Listen
          </button>
          <button
            type="button"
            onClick={() => setSettings((prev) => ({ ...prev, screenlessMode: false }))}
            className="min-h-[48px] rounded-xl border border-yellow-400 bg-slate-900 px-5 text-sm font-bold text-yellow-300 hover:bg-slate-800"
          >
            Show Visual Screen
          </button>
        </div>
      </main>
    );
  }

  return (
    <div className={`min-h-screen flex flex-col ${settings.largeText ? 'large-text-mode' : ''}`}>
      <a href="#main-content" className="sr-only sr-only-focusable">
        Skip to main content
      </a>

      <TopBar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        onRepeatLast={handleRepeatLast}
        hasLastMessage={hasLastMessage}
      />

      <main id="main-content" className="flex-1 px-4 py-6 pb-24 sm:px-6 md:pb-10 lg:px-8">
        <div className="mx-auto max-w-7xl">
          {activeSection === 'assistant' && (
            <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
              <div className="space-y-6 lg:col-span-7">
                <VoiceConsole
                  phase={phase}
                  interimTranscript={interimTranscript}
                  wakeWordEnabled={settings.wakeWordEnabled}
                  wakeWordPhrase={settings.wakeWordPhrase}
                  wakeNeedsGesture={wakeNeedsGesture}
                  farFieldMicBoost={settings.farFieldMicBoost}
                  onToggleWakeWord={handleToggleWakeWord}
                  selectedLanguage={selectedLanguage}
                  onSelectLanguage={setSelectedLanguage}
                  onToggleListening={handleToggleListening}
                  onStopSpeaking={handleStopSpeaking}
                  onRepeatLast={handleRepeatLast}
                  onCancelOperation={() => {
                    setWorkflow({ type: 'none' });
                    speakResponse('Current task cancelled.', undefined, true);
                  }}
                  onSubmitTextCommand={(cmd) => void handleCommand(cmd)}
                  hasLastSpoken={hasLastMessage || Boolean(speechService.getLastSpokenText())}
                  hasPendingWorkflow={workflow.type !== 'none'}
                  aiNotice={aiNotice}
                  speechSupport={speechSupport}
                  isAuthorizedSession={isAuthorizedSession}
                  onLockSession={() => handleLockSession(true)}
                />
              </div>

              <div className="space-y-6 lg:col-span-5">
                <ActiveWorkflowPanel
                  workflow={workflow}
                  onGrantBrowserLocation={() => handleGrantBrowserLocation()}
                  onUseSampleLocation={handleUseSampleLocation}
                  onDeclineLocation={handleDeclineLocation}
                  onSelectCabCategory={(cat) =>
                    setWorkflow((prev) => (prev.type === 'cab_estimate' ? { ...prev, selectedCategory: cat } : prev))
                  }
                  onConfirmCabBooking={() => handleConfirmCabBooking()}
                  onRequestCabOtp={handleRequestCabOtp}
                  onCancelCabBooking={(id) => handleCancelCabBooking(id)}
                  onSelectMedicine={(id) =>
                    setWorkflow((prev) => (prev.type === 'medicine_catalog' ? { ...prev, selectedId: id } : prev))
                  }
                  onConfirmMedicineOrder={handleConfirmMedicineOrder}
                  onSelectDoctorSlot={(slotId) =>
                    setWorkflow((prev) => (prev.type === 'doctor_slots' ? { ...prev, selectedSlotId: slotId } : prev))
                  }
                  onConfirmAppointment={(slotId) => handleConfirmAppointment(slotId)}
                  onConfirmPayBill={() => handleConfirmPayBill()}
                  onSpeakText={(txt) => speakResponse(txt, undefined, true)}
                  onChooseClarificationOption={(cmd) => void handleCommand(cmd)}
                />

                <ConversationLog
                  turns={turns}
                  onReplayText={(txt) => speakResponse(txt, undefined, true)}
                />
              </div>
            </div>
          )}

          {activeSection === 'services' && (
            <ServicesDirectoryView
              onLaunchCommand={(cmd) => {
                void handleCommand(cmd);
              }}
            />
          )}

          {activeSection === 'accessibility' && (
            <AccessibilitySettingsPanel
              settings={settings}
              onUpdateSettings={setSettings}
              selectedLanguage={selectedLanguage}
              onChangeLanguage={setSelectedLanguage}
              isAuthorizedSession={isAuthorizedSession}
              onLockSession={() => handleLockSession(true)}
            />
          )}

          {activeSection === 'architecture' && (
            <HackathonDocsView aiConfigured={aiConfigured} speechSupport={speechSupport} />
          )}
        </div>
      </main>

      <footer className="hidden md:block border-t border-slate-200 bg-white py-5 text-center text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
        {BRAND_CONFIG.appName} · {BRAND_CONFIG.shortTagline} · Service bookings, fares, and test OTPs are simulated demonstration workflows.
      </footer>

      <SecurityPinModal
        isOpen={pinModalOpen}
        actionDescription={pinActionLabel}
        isListeningForPin={phase === 'listening'}
        interimPinSpeech={interimTranscript}
        onStartVoicePinListen={() => {
          pinNoSpeechRetriesRef.current = 0;
          setPinError(null);
          void startActiveListening();
        }}
        onVerifyPin={handleVerifyPin}
        onCancel={() => {
          setPinModalOpen(false);
          pendingSensitiveActionRef.current = null;
          speakResponse('Authorization cancelled. Sensitive action was not executed.', undefined, true);
        }}
        errorMessage={pinError}
        isVerifying={pinVerifying}
      />
    </div>
  );
}
