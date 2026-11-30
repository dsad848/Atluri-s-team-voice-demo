import type { LanguageCode, NluRequest, NluResponse } from '../src/types/assistant.js';

function containsTelugu(text: string): boolean {
  return /[\u0C00-\u0C7F]/.test(text);
}

function stripWakePrefix(raw: string): string {
  return raw
    .replace(
      /^\s*(?:hey\s+|hi\s+|ok\s+|okay\s+)?(?:sardhan|sardaan|sardan|saradhan|sardhar|sardhanam|sardhana|సర్ధన్|సర్దాన్|సార్ధన్)[\s,.:;!?-]*/i,
      ''
    )
    .trim();
}

function normalizeForNlu(raw: string): string {
  const cleaned = stripWakePrefix(raw) || raw;
  return cleaned
    .toLowerCase()
    .replace(/vijay\s*vada|vijaywada|vijayawadaa|vizayawada|vijay\s*wada/gi, 'vijayawada')
    .replace(/relway|rail\s*way|ralway|railway\s*stasion/gi, 'railway')
    .replace(/stasion|staytion|steshan/gi, 'station')
    .replace(/karant|karent|currant\s*bill|current\s*billu|electric\s*bill|light\s*bill|eb\s*bill/gi, 'electricity bill')
    .replace(/bijli/gi, 'electricity')
    .replace(/o\.?\s*t\.?\s*p\.?|oh\s+t\s+p|oh\s+tee\s+pee|odp|otb/gi, 'otp')
    .replace(/para\s*cetamol|parasite\s*mall|paracetmol/gi, 'paracetamol')
    .replace(/crosin/gi, 'crocin')
    .replace(/mandulu|mandhu/gi, 'medicine')
    .replace(/kabu|cabu|cabs|\bcap\b/gi, 'cab')
    .replace(/[.,!?'"`~;:()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectLanguage(raw: string, selected: LanguageCode): LanguageCode {
  if (containsTelugu(raw)) {
    return /[a-zA-Z]{3,}/.test(raw) ? 'mixed' : 'te-IN';
  }
  const hasTenglish = /\b(cheyi|chey|cheyyi|kattu|chudu|chadu|chadavandi|kavala|kavali|avunu|sare|vaddu|naku|naa|vellali|entha|ekkada)\b/i.test(
    raw
  );
  if (hasTenglish) return 'mixed';
  return selected === 'te-IN' ? 'te-IN' : 'en-IN';
}

function extractCabCategory(norm: string): 'auto' | 'mini' | 'sedan' | undefined {
  if (/\b(auto|rikshaw|rickshaw)\b|ఆటో/i.test(norm)) return 'auto';
  if (/\b(sedan|prime|car)\b|సెడాన్/i.test(norm)) return 'sedan';
  if (/\b(mini|comfort|hatchback)\b|మినీ/i.test(norm)) return 'mini';
  return undefined;
}

function extractOptionIndex(norm: string): number | undefined {
  if (/\b(1|one|first|1st|option 1|item 1|slot 1)\b|మొదటి|ఒకటి/i.test(norm)) return 1;
  if (/\b(2|two|second|2nd|option 2|item 2|slot 2)\b|రెండవ|రెండు/i.test(norm)) return 2;
  if (/\b(3|three|third|3rd|option 3|item 3|slot 3)\b|మూడవ|మూడు/i.test(norm)) return 3;
  return undefined;
}

function extractDestination(raw: string, norm: string): string | undefined {
  if (/\b(vijayawada\s+railway\s+station|railway\s+station|train\s+station)\b|రైల్వే\s*స్టేషన్/i.test(norm)) {
    return 'Vijayawada Railway Station';
  }
  if (/\b(airport|gannavaram)\b|విమానాశ్రయం/i.test(norm)) {
    return 'Vijayawada Airport (Gannavaram)';
  }
  if (/\b(bus\s+stand|bus\s+station|pandit\s+nehru|pundit\s+nehru|pnbs)\b|బస్టాండ్/i.test(norm)) {
    return 'Pandit Nehru Bus Station';
  }
  if (/\b(benz\s+circle)\b|బెంజ్\s*సర్కిల్/i.test(norm)) {
    return 'Benz Circle, Vijayawada';
  }
  if (/\b(kanaka\s+durga|temple)\b|గుడి/i.test(norm)) {
    return 'Kanaka Durga Temple, Vijayawada';
  }
  if (/\b(auto\s*nagar|besant\s*road|governorpet|gunadala|patamata|eluru\s*road|mg\s*road|aiims\s*mangalagiri|mangalagiri|guntur|hyderabad)\b/i.test(norm)) {
    const match = norm.match(/\b(auto\s*nagar|besant\s*road|governorpet|gunadala|patamata|eluru\s*road|mg\s*road|aiims\s*mangalagiri|mangalagiri|guntur|hyderabad)\b/i);
    if (match?.[1]) {
      return match[1].replace(/\b\w/g, (ch) => ch.toUpperCase());
    }
  }

  const cleanRaw = stripWakePrefix(raw) || raw;
  const toMatch = cleanRaw.match(/\b(?:to|for|towards|at|reach|drop\s+me\s+(?:at|to))\s+([a-zA-Z0-9\s,]{3,50})/i);
  if (toMatch?.[1]) {
    const candidate = toMatch[1]
      .replace(/\b(please|now|today|quickly|right\s+now|by\s+auto|by\s+mini|by\s+sedan|cheyi|chey|kavali|book)\b/gi, '')
      .trim();
    if (candidate.length >= 3 && !/^(a|an|the|my|me|cab|taxi|ride|auto)$/i.test(candidate)) {
      return candidate.replace(/\b\w/g, (ch) => ch.toUpperCase());
    }
  }

  const tenglishToMatch = norm.match(/\b([a-z0-9\s]{3,40})\s+(?:ki|ku|varaku)\s+(?:cab|taxi|auto|ride|vellali|book)/i);
  if (tenglishToMatch?.[1]) {
    const candidate = tenglishToMatch[1].replace(/\b(naku|naa|book|a|to)\b/gi, '').trim();
    if (candidate.length >= 3) {
      return candidate.replace(/\b\w/g, (ch) => ch.toUpperCase());
    }
  }

  const teluguToMatch = cleanRaw.match(/([\u0C00-\u0C7F\s]{3,40})(?:కు|కి|వరకు|వెళ్ళాలి|వెళ్లాలి)/);
  if (teluguToMatch?.[1]) {
    const cleaned = teluguToMatch[1].trim();
    if (cleaned.includes('విజయవాడ')) return 'Vijayawada Railway Station';
    if (cleaned.length >= 2) return cleaned;
  }

  if (/\bvijayawada\b|విజయవాడ/.test(norm)) {
    return 'Vijayawada Railway Station';
  }
  return undefined;
}

function extractMedicineName(norm: string): string | undefined {
  if (/paracetamol|dolo|crocin|fever|పారాసెటమాల్/.test(norm)) return 'Paracetamol 650mg';
  if (/metformin|diabetes|sugar|మెట్ఫార్మిన్/.test(norm)) return 'Metformin 500mg';
  if (/cetirizine|allergy|cold|సెటిరిజిన్/.test(norm)) return 'Cetirizine 10mg';
  return undefined;
}

function extractSpecialty(norm: string): string | undefined {
  if (/eye|vision|ophthalm|కంటి/.test(norm)) return 'Ophthalmology';
  if (/heart|cardio|chest|గుండె/.test(norm)) return 'Cardiology';
  if (/general|physician|fever|doctor|checkup|consultation|డాక్టర్/.test(norm)) return 'General Medicine';
  return undefined;
}

function extractAppName(raw: string, norm: string): string {
  if (/maps|navigation|directions|మ్యాప్స్/.test(norm)) return 'Maps';
  if (/whatsapp|వాట్సాప్/.test(norm)) return 'WhatsApp';
  if (/messages|sms|మెసేజెస్/.test(norm)) return 'Messages';
  if (/phone|dialer|call|ఫోన్/.test(norm)) return 'Phone';
  if (/youtube|యూట్యూబ్/.test(norm)) return 'YouTube';
  const match = raw.match(/\b(?:open|launch|start)\s+([a-zA-Z0-9\s]{2,24})/i);
  return match?.[1]?.trim() || 'Phone';
}

function classifySingleUtterance(rawInput: string, payload: NluRequest): NluResponse {
  const raw = stripWakePrefix(rawInput) || rawInput.trim();
  const norm = normalizeForNlu(raw);
  const detectedLanguage = detectLanguage(raw, payload.language);
  const pending = payload.pendingWorkflow ?? null;

  const isAffirmative =
    /\b(yes|yeah|yep|ok|okay|sure|confirm|proceed|allow|accept|agree|go ahead|book it|book now|order it|pay it|pay now|pay bill|use sample|first one|second one|third one)\b/i.test(
      norm
    ) || /అవును|సరే|ఓకే|కన్ఫర్మ్|బుక్\s*చె?య్యి|కట్టు|చెల్లించు|ఆర్డర్\s*చేయి/.test(norm);

  const isNegative =
    /^(no|nope|no way|no please|not now|వద్దు|రద్దు|ఆపు)$/i.test(norm) ||
    /\b(cancel|stop|abort|decline|reject|don't|do not|never mind|no thanks)\b/i.test(norm) ||
    /వద్దు|రద్దు|ఆపు/.test(norm);

  // 1. Repeat command
  if (/\b(repeat|say again|pardon|read again)\b|మళ్ళీ\s*చెప్పు|మరోసారి/.test(norm)) {
    return {
      intent: 'repeat_last',
      confidence: 0.96,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: {},
      spokenResponse: 'Repeating the last message aloud.',
      spokenResponseTelugu: 'చివరి సందేశాన్ని మళ్ళీ చదువుతున్నాను.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 2. Cancel command
  if (isNegative) {
    return {
      intent: 'cancel_action',
      confidence: 0.95,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: {},
      spokenResponse: 'Cancelled. Ready for your next command.',
      spokenResponseTelugu: 'రద్దు చేయబడింది. తదుపరి ఆదేశం చెప్పండి.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 3. Voice-only Settings & Screenless Mode Control
  if (/\b(screenless|no screen|voice only|eyes free|hide screen)\b/i.test(norm)) {
    const turnOff = /\b(off|exit|disable|stop|show screen)\b/i.test(norm);
    return {
      intent: 'update_setting',
      confidence: 0.95,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { settingAction: turnOff ? 'eyes_free_off' : 'eyes_free_on' },
      spokenResponse: turnOff ? 'Showing visual screen.' : 'Screenless voice-only mode enabled.',
      spokenResponseTelugu: turnOff ? 'స్క్రీన్ చూపిస్తున్నాను.' : 'స్క్రీన్ లేకుండా వాయిస్ మోడ్ ఆన్ చేయబడింది.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(show screen|normal screen|visual mode)\b/i.test(norm)) {
    return {
      intent: 'update_setting',
      confidence: 0.95,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { settingAction: 'eyes_free_off' },
      spokenResponse: 'Showing visual screen.',
      spokenResponseTelugu: 'స్క్రీన్ చూపిస్తున్నాను.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(high contrast|dark mode)\b/i.test(norm)) {
    const turnOff = /\b(off|disable|light)\b/i.test(norm);
    return {
      intent: 'update_setting',
      confidence: 0.93,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { settingAction: turnOff ? 'high_contrast_off' : 'high_contrast_on' },
      spokenResponse: turnOff ? 'High contrast dark mode turned off.' : 'High contrast dark mode turned on.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(large text|bigger text|big text)\b/i.test(norm)) {
    const turnOff = /\b(off|disable|normal)\b/i.test(norm);
    return {
      intent: 'update_setting',
      confidence: 0.93,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { settingAction: turnOff ? 'large_text_off' : 'large_text_on' },
      spokenResponse: turnOff ? 'Large text turned off.' : 'Large text turned on.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(speak faster|faster speed|increase speed)\b/i.test(norm)) {
    return {
      intent: 'update_setting',
      confidence: 0.93,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { settingAction: 'speech_faster' },
      spokenResponse: 'Increasing speech speed.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(speak slower|slower speed|decrease speed)\b/i.test(norm)) {
    return {
      intent: 'update_setting',
      confidence: 0.93,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { settingAction: 'speech_slower' },
      spokenResponse: 'Slowing down speech speed.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(lock session|lock security|lock pin)\b/i.test(norm)) {
    return {
      intent: 'update_setting',
      confidence: 0.94,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { settingAction: 'lock_session' },
      spokenResponse: 'Security session locked.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 4. Voice Language Switching
  if (
    /\b(speak in telugu|switch to telugu|telugu language|telugu mode)\b/i.test(norm) ||
    /తెలుగులో\s*మాట్లాడు|తెలుగు\s*భాష/.test(norm)
  ) {
    return {
      intent: 'change_language',
      confidence: 0.95,
      detectedLanguage: 'te-IN',
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { targetLanguage: 'te-IN' },
      spokenResponse: 'Switched voice language to Telugu.',
      spokenResponseTelugu: 'సరే, ఇకనుండి తెలుగులో మాట్లాడుదాం. ఏం చేయాలో చెప్పండి.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(speak in english|switch to english|english language|english mode)\b/i.test(norm)) {
    return {
      intent: 'change_language',
      confidence: 0.95,
      detectedLanguage: 'en-IN',
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { targetLanguage: 'en-IN' },
      spokenResponse: 'Switched voice language to English. How can I help?',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(mixed language|tenglish)\b/i.test(norm)) {
    return {
      intent: 'change_language',
      confidence: 0.94,
      detectedLanguage: 'mixed',
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { targetLanguage: 'mixed' },
      spokenResponse: 'Switched to mixed Telugu and English mode.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 5. Voice Navigation across sections (reads screen content aloud!)
  if (/\b(open|show|go to|list|what)\b.*\b(services|workflows)\b/i.test(norm)) {
    return {
      intent: 'navigate',
      confidence: 0.94,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { targetSection: 'services' },
      spokenResponse:
        'Available voice services are: Cab booking with test OTP, medicine ordering, doctor appointments, electricity bill check and payment, notifications reader, accessible search, and phone app shortcuts. Say any service to begin.',
      spokenResponseTelugu:
        'అందుబాటులో ఉన్న సేవలు: క్యాబ్ బుకింగ్, మందుల ఆర్డర్, డాక్టర్ అపాయింట్మెంట్, కరెంటు బిల్లు చెల్లింపు, నోటిఫికేషన్లు మరియు సమాచార శోధన.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(open|show|go to)\b.*\b(accessibility|settings|preferences)\b/i.test(norm)) {
    return {
      intent: 'navigate',
      confidence: 0.94,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { targetSection: 'accessibility' },
      spokenResponse:
        'Opened accessibility settings. You can say speak faster, speak slower, high contrast on, large text on, speak in Telugu, or go home.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(open|show|go to)\b.*\b(architecture|docs)\b/i.test(norm)) {
    return {
      intent: 'navigate',
      confidence: 0.92,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { targetSection: 'architecture' },
      spokenResponse:
        'Opened architecture overview. Voice Access uses far-field speech capture, the Sardhan wake word, built-in multilingual NLU, and PIN-protected service workflows.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }
  if (/\b(go home|home screen|go to assistant|open assistant|back to assistant)\b/i.test(norm)) {
    return {
      intent: 'navigate',
      confidence: 0.94,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { targetSection: 'assistant' },
      spokenResponse: 'Back on the voice assistant. Tell me what you need.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 6. Pending workflow voice confirmations & multi-option selection (only when not switching to a new destination or unrelated service)
  const mentionsUnrelatedService =
    /\b(electricity|power\s*bill|medicine|tablet|doctor|appointment|notification|alerts|otp)\b|కరెంటు|మందులు|డాక్టర్|నోటిఫికేషన్లు|ఓటీపీ/.test(
      norm
    );
  const mentionsExplicitNewDest = Boolean(extractDestination(raw, norm));
  if (pending && !mentionsUnrelatedService) {
    const cabCat = extractCabCategory(norm);
    const optIdx = extractOptionIndex(norm);
    const medChoice = extractMedicineName(norm);
    const specChoice = extractSpecialty(norm);

    if (pending === 'cab_location_prompt' && isAffirmative && !mentionsExplicitNewDest) {
      return {
        intent: 'confirm_action',
        confidence: 0.96,
        detectedLanguage,
        needsClarification: false,
        requiresLocationPermission: false,
        requiresUserConfirmation: false,
        requiresSecurityPin: false,
        entities: {},
        spokenResponse: 'Checking your pickup location and sample fares now.',
        spokenResponseTelugu: 'మీ పికప్ లొకేషన్ మరియు అంచనా ఛార్జీలు చూస్తున్నాను.',
        aiSource: 'built_in_nlu',
        aiConfigured: true,
      };
    }
    if (pending === 'cab_estimate' && (isAffirmative || cabCat || optIdx) && !mentionsExplicitNewDest) {
      const idxToCat = optIdx === 1 ? 'auto' : optIdx === 3 ? 'sedan' : optIdx === 2 ? 'mini' : undefined;
      return {
        intent: 'confirm_action',
        confidence: 0.95,
        detectedLanguage,
        needsClarification: false,
        requiresLocationPermission: false,
        requiresUserConfirmation: true,
        requiresSecurityPin: true,
        entities: { cabCategory: cabCat ?? idxToCat },
        spokenResponse: 'Confirming your cab selection. Please authorize with your security PIN.',
        spokenResponseTelugu: 'మీ క్యాబ్ ఎంపికను నిర్ధారిస్తున్నాను. దయచేసి మీ పిన్ చెప్పండి.',
        aiSource: 'built_in_nlu',
        aiConfigured: true,
      };
    }
    if (pending === 'medicine_catalog' && (isAffirmative || optIdx || medChoice)) {
      return {
        intent: 'confirm_action',
        confidence: 0.95,
        detectedLanguage,
        needsClarification: false,
        requiresLocationPermission: false,
        requiresUserConfirmation: true,
        requiresSecurityPin: true,
        entities: { optionIndex: optIdx, medicineName: medChoice },
        spokenResponse: 'Confirming your medicine selection.',
        spokenResponseTelugu: 'మీ మందుల ఆర్డర్‌ను నిర్ధారిస్తున్నాను.',
        aiSource: 'built_in_nlu',
        aiConfigured: true,
      };
    }
    if (pending === 'doctor_slots' && (isAffirmative || optIdx || specChoice)) {
      return {
        intent: 'confirm_action',
        confidence: 0.95,
        detectedLanguage,
        needsClarification: false,
        requiresLocationPermission: false,
        requiresUserConfirmation: true,
        requiresSecurityPin: true,
        entities: { optionIndex: optIdx, specialty: specChoice },
        spokenResponse: 'Booking your selected doctor slot.',
        spokenResponseTelugu: 'మీ డాక్టర్ అపాయింట్మెంట్ బుక్ చేస్తున్నాను.',
        aiSource: 'built_in_nlu',
        aiConfigured: true,
      };
    }
    if (pending === 'electricity_bill' && isAffirmative) {
      return {
        intent: 'confirm_action',
        confidence: 0.95,
        detectedLanguage,
        needsClarification: false,
        requiresLocationPermission: false,
        requiresUserConfirmation: true,
        requiresSecurityPin: true,
        entities: {},
        spokenResponse: 'Proceeding with electricity bill payment.',
        spokenResponseTelugu: 'మీ విద్యుత్ బిల్లు చెల్లింపును కొనసాగిస్తున్నాను.',
        aiSource: 'built_in_nlu',
        aiConfigured: true,
      };
    }
  }

  // 7. Read Test OTP aloud
  if (/\b(otp|ride\s*code|verification\s*code|ride\s*pin|cab\s*code|driver\s*code)\b|ఓటీపీ/.test(norm)) {
    return {
      intent: 'read_otp',
      confidence: 0.96,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: true,
      requiresSecurityPin: true,
      entities: {},
      spokenResponse: payload.hasActiveCabBooking
        ? 'Please authorize with your PIN so I can read your test ride OTP aloud.'
        : 'There is no active cab booking right now. Book a cab first, then ask me for the test OTP.',
      spokenResponseTelugu: payload.hasActiveCabBooking
        ? 'టెస్ట్ ఓటీపీ చదవడానికి దయచేసి మీ పిన్ చెప్పండి.'
        : 'ప్రస్తుతం యాక్టివ్ క్యాబ్ బుకింగ్ లేదు. ముందుగా క్యాబ్ బుక్ చేయండి.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 8. Pay Electricity Bill directly by voice
  if (
    (/\b(pay|clear|settle)\b|కట్టు|చెల్లించు/.test(norm) &&
      /\b(bill|electricity|power|apspdcl|utility)\b|బిల్లు|కరెంటు/.test(norm)) ||
    norm === 'pay bill'
  ) {
    return {
      intent: 'pay_bill',
      confidence: 0.95,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: true,
      requiresSecurityPin: true,
      entities: {},
      spokenResponse: 'Proceeding to pay your sample electricity bill. Security PIN authorization is required.',
      spokenResponseTelugu: 'మీ విద్యుత్ బిల్లు చెల్లించడానికి దయచేసి మీ 4 అంకెల పిన్ చెప్పండి.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 9. Check Electricity Bill
  if (/\b(electricity|power\s*bill|apspdcl|utility\s*bill|bill)\b|కరెంటు\s*బిల్లు|విద్యుత్|బిల్లు/.test(norm)) {
    return {
      intent: 'electricity_bill',
      confidence: 0.93,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: {},
      spokenResponse: 'Fetching your sample electricity bill details.',
      spokenResponseTelugu: 'మీ విద్యుత్ బిల్లు వివరాలను తీసుకువస్తున్నాను.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 10. Cab Booking & Natural Travel Requests
  const isCabPhrase =
    /\b(cab|taxi|ride|auto|uber|ola|car)\b|క్యాబ్|టాక్సీ|ఆటో|కారు/.test(norm) ||
    ((/\b(take me to|drop me at|drop me to|go to|travel to)\b/.test(norm) || /వెళ్ళాలి|వెళ్లాలి/.test(norm)) &&
      !/\b(doctor|hospital|clinic|physician|specialist|pharmacy|services|settings|architecture|assistant)\b/.test(
        norm
      ));

  if (isCabPhrase) {
    const destination = extractDestination(raw, norm);
    const cabCategory = extractCabCategory(norm);
    if (!destination) {
      return {
        intent: 'clarify',
        confidence: 0.72,
        detectedLanguage,
        needsClarification: true,
        clarificationQuestion: 'Where would you like the cab to go? For example, Vijayawada railway station.',
        requiresLocationPermission: false,
        requiresUserConfirmation: false,
        requiresSecurityPin: false,
        entities: { cabCategory },
        spokenResponse: 'Where would you like the cab to go? For example, Vijayawada railway station.',
        spokenResponseTelugu: 'క్యాబ్ ఎక్కడికి వెళ్ళాలి? ఉదాహరణకు విజయవాడ రైల్వే స్టేషన్.',
        aiSource: 'built_in_nlu',
        aiConfigured: true,
      };
    }

    return {
      intent: 'cab_booking',
      confidence: 0.95,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: !payload.locationGranted,
      requiresUserConfirmation: true,
      requiresSecurityPin: false,
      entities: { destination, cabCategory },
      spokenResponse: payload.locationGranted
        ? `Checking sample cab fares to ${destination}.`
        : `I can check sample cabs to ${destination}. May I access your location or use a sample Vijayawada pickup?`,
      spokenResponseTelugu: payload.locationGranted
        ? `${destination} కు క్యాబ్ ఛార్జీలు చూస్తున్నాను.`
        : `${destination} కు క్యాబ్ చూడటానికి మీ లొకేషన్ అనుమతి కావాలి. సరే అంటే అవును అని చెప్పండి.`,
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 11. Medicine Ordering
  if (/\b(medicine|medicines|tablet|tablets|pharmacy|paracetamol|metformin|cetirizine|dolo|crocin|ors)\b|మందులు|టాబ్లెట్/.test(norm)) {
    const medicineName = extractMedicineName(norm);
    return {
      intent: 'medicine_order',
      confidence: 0.93,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: true,
      requiresSecurityPin: true,
      entities: { medicineName },
      spokenResponse: medicineName
        ? `Checking sample pharmacy stock for ${medicineName}.`
        : 'Opening the sample pharmacy medicine catalog.',
      spokenResponseTelugu: 'మీ కోసం శాంపిల్ మందుల వివరాలను చూస్తున్నాను.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 12. Doctor Appointment
  if (/\b(doctor|appointment|clinic|hospital|physician|ophthalmologist|cardiologist|specialist|consultation|checkup)\b|డాక్టర్|అపాయింట్మెంట్/.test(norm)) {
    const specialty = extractSpecialty(norm);
    return {
      intent: 'doctor_appointment',
      confidence: 0.93,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: true,
      requiresSecurityPin: true,
      entities: { specialty },
      spokenResponse: 'Checking available sample doctor appointment slots.',
      spokenResponseTelugu: 'అందుబాటులో ఉన్న డాక్టర్ స్లాట్లను చూస్తున్నాను.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 13. Read Notifications
  if (/\b(notification|notifications|alerts|inbox|read alerts|read messages|any messages)\b|నోటిఫికేషన్లు|సందేశాలు/.test(norm)) {
    return {
      intent: 'read_notifications',
      confidence: 0.94,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: {},
      spokenResponse: 'Reading your sample alerts aloud.',
      spokenResponseTelugu: 'మీ ముఖ్యమైన నోటిఫికేషన్లు చదువుతున్నాను.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 14. Open App Shortcut
  if (/\b(open|launch)\b|తెరువు/.test(norm) || /^(maps|whatsapp|messages|phone|youtube)$/i.test(norm)) {
    const appName = extractAppName(raw, norm);
    return {
      intent: 'open_app',
      confidence: 0.9,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { appName },
      spokenResponse: `Web browsers restrict directly launching external mobile apps like ${appName}. In an Android companion build, Voice Access routes this straight to ${appName}.`,
      spokenResponseTelugu: `బ్రౌజర్‌లో నేరుగా ${appName} యాప్ తెరవడం పరిమితం చేయబడింది. ఆండ్రాయిడ్ వెర్షన్‌లో ఇది నేరుగా తెరవబడుతుంది.`,
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 15. Web Search / Info Lookup
  if (/\b(search|weather|train|status|what is|who is|find|check)\b|వెతుకు|సమాచారం/.test(norm)) {
    const searchQuery = raw.replace(/^(search|find|check)\s+/i, '').trim() || raw;
    return {
      intent: 'web_search',
      confidence: 0.88,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: { searchQuery },
      spokenResponse: `Searching sample information for ${searchQuery}.`,
      spokenResponseTelugu: `${searchQuery} గురించి సమాచారం వెతుకుతున్నాను.`,
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 16. Help (skip if user asked about a specific ambiguous booking/order so it routes to clarify)
  if (!/\b(book|booking|order|reserve)\b/i.test(norm) && /\b(help|what can you do|commands|options)\b|సహాయం/.test(norm)) {
    return {
      intent: 'help',
      confidence: 0.94,
      detectedLanguage,
      needsClarification: false,
      requiresLocationPermission: false,
      requiresUserConfirmation: false,
      requiresSecurityPin: false,
      entities: {},
      spokenResponse:
        'You can do everything by voice without touching the screen: book a cab, read your ride OTP, order medicine, book a doctor appointment, check or pay your electricity bill, read notifications, switch to Telugu, adjust speech speed, or turn on screenless mode.',
      spokenResponseTelugu:
        'స్క్రీన్ తాకకుండా అన్నీ మాటలతోనే చేయవచ్చు: క్యాబ్ బుకింగ్, ఓటీపీ చదవడం, మందుల ఆర్డర్, డాక్టర్ అపాయింట్మెంట్, కరెంటు బిల్లు చెల్లింపు లేదా నోటిఫికేషన్లు చదవడం.',
      aiSource: 'built_in_nlu',
      aiConfigured: true,
    };
  }

  // 17. Ambiguous / Greeting -> Clarify instead of guessing
  return {
    intent: 'clarify',
    confidence: 0.45,
    detectedLanguage,
    needsClarification: true,
    clarificationQuestion:
      'I want to make sure I help accurately. Would you like to book a cab, order medicine, book a doctor appointment, check or pay your electricity bill, or read notifications?',
    requiresLocationPermission: false,
    requiresUserConfirmation: false,
    requiresSecurityPin: false,
    entities: {},
    spokenResponse:
      'Could you clarify what you need? For example, say book a cab to Vijayawada railway station, or pay my electricity bill.',
    spokenResponseTelugu:
      'మీకు ఏ సేవ కావాలో స్పష్టంగా చెప్పండి. ఉదాహరణకు విజయవాడ రైల్వే స్టేషన్‌కు క్యాబ్ బుక్ చేయి లేదా కరెంటు బిల్లు చెల్లించు అని చెప్పండి.',
    aiSource: 'built_in_nlu',
    aiConfigured: true,
  };
}

export function understandLocally(payload: NluRequest): NluResponse {
  const primary = classifySingleUtterance(payload.utterance, payload);
  if (!primary.needsClarification || !payload.alternatives || payload.alternatives.length === 0) {
    return primary;
  }

  for (const alt of payload.alternatives) {
    if (!alt || alt.trim().toLowerCase() === payload.utterance.trim().toLowerCase()) {
      continue;
    }
    const candidate = classifySingleUtterance(alt, payload);
    if (!candidate.needsClarification && candidate.intent !== 'clarify' && candidate.confidence > primary.confidence) {
      return candidate;
    }
  }

  return primary;
}
