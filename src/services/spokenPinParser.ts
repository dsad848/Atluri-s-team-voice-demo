const WORD_TO_DIGIT: Record<string, string> = {
  '0': '0',
  zero: '0',
  oh: '0',
  o: '0',
  సున్నా: '0',
  '1': '1',
  one: '1',
  won: '1',
  ఒకటి: '1',
  '2': '2',
  two: '2',
  to: '2',
  too: '2',
  రెండు: '2',
  '3': '3',
  three: '3',
  tree: '3',
  free: '3',
  మూడు: '3',
  '4': '4',
  four: '4',
  for: '4',
  fore: '4',
  నాలుగు: '4',
  '5': '5',
  five: '5',
  ఐదు: '5',
  '6': '6',
  six: '6',
  sex: '6',
  ఆరు: '6',
  '7': '7',
  seven: '7',
  ఏడు: '7',
  '8': '8',
  eight: '8',
  ate: '8',
  ఎనిమిది: '8',
  '9': '9',
  nine: '9',
  తొమ్మిది: '9',
};

export type VoicePinAction =
  | { type: 'pin'; pin: string }
  | { type: 'biometric' }
  | { type: 'cancel' }
  | { type: 'unclear' };

export function parseSpokenPinCommand(rawUtterance: string): VoicePinAction {
  const clean = rawUtterance.trim().toLowerCase();
  if (!clean) return { type: 'unclear' };

  if (/\b(cancel|stop|abort|nevermind|no)\b|రద్దు|వద్దు|ఆపు/.test(clean)) {
    return { type: 'cancel' };
  }

  if (/\b(biometric|fingerprint|face|touch id|demo biometric)\b|బయోమెట్రిక్/.test(clean)) {
    return { type: 'biometric' };
  }

  // Direct numeric sequence (e.g. "1234", "12 34", "pin 1234")
  const rawDigitsOnly = clean.replace(/\D/g, '');
  if (rawDigitsOnly.length >= 4 && rawDigitsOnly.length <= 6) {
    return { type: 'pin', pin: rawDigitsOnly };
  }

  // Word-by-word extraction (e.g. "one two three four", "one to three for", "ఒకటి రెండు మూడు నాలుగు")
  const tokens = clean
    .replace(/[.,!?'"-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let extracted = '';
  for (const token of tokens) {
    if (WORD_TO_DIGIT[token] !== undefined) {
      extracted += WORD_TO_DIGIT[token];
    } else if (/^\d+$/.test(token)) {
      extracted += token;
    }
  }

  if (extracted.length >= 4 && extracted.length <= 6) {
    return { type: 'pin', pin: extracted };
  }

  return { type: 'unclear' };
}
