const WORD_TO_DIGIT: Record<string, string> = {
  '0': '0',
  zero: '0',
  oh: '0',
  o: '0',
  nought: '0',
  hero: '0',
  సున్నా: '0',
  '1': '1',
  one: '1',
  won: '1',
  want: '1',
  on: '1',
  ఒకటి: '1',
  ఒక: '1',
  '2': '2',
  two: '2',
  to: '2',
  too: '2',
  tu: '2',
  రెండు: '2',
  '3': '3',
  three: '3',
  tree: '3',
  free: '3',
  thee: '3',
  sri: '3',
  మూడు: '3',
  '4': '4',
  four: '4',
  for: '4',
  fore: '4',
  floor: '4',
  నాలుగు: '4',
  '5': '5',
  five: '5',
  fine: '5',
  hive: '5',
  ఐదు: '5',
  '6': '6',
  six: '6',
  sex: '6',
  sikh: '6',
  sick: '6',
  ఆరు: '6',
  '7': '7',
  seven: '7',
  heaven: '7',
  savin: '7',
  ఏడు: '7',
  '8': '8',
  eight: '8',
  ate: '8',
  aid: '8',
  weight: '8',
  ఎనిమిది: '8',
  '9': '9',
  nine: '9',
  night: '9',
  nigh: '9',
  line: '9',
  తొమ్మిది: '9',
};

const TEENS_TO_NUM: Record<string, string> = {
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  sixteen: '16',
  seventeen: '17',
  eighteen: '18',
  nineteen: '19',
};

const TENS_TO_VAL: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fourty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

export type VoicePinAction =
  | { type: 'pin'; pin: string }
  | { type: 'biometric' }
  | { type: 'cancel' }
  | { type: 'unclear' };

function stripPinFillerWords(clean: string): string {
  return clean
    .replace(/\b(my|the|your|security|verification)\s+(4|four|5|five|6|six)?\s*-?\s*digits?\s*(pin|code)?\b/gi, ' ')
    .replace(/\b(4|four|5|five|6|six)\s*-?\s*digits?\b/gi, ' ')
    .replace(/\b(my\s+)?(pin|code|password|passcode|number)\s*(is|number)?\b/gi, ' ')
    .replace(/\b(enter|verify|confirm|please|is|it's|its|it)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSinglePinTranscript(rawUtterance: string): VoicePinAction {
  const clean = rawUtterance.trim().toLowerCase();
  if (!clean) return { type: 'unclear' };

  if (/\b(cancel|stop|abort|nevermind|never mind|no|back)\b|రద్దు|వద్దు|ఆపు/.test(clean)) {
    return { type: 'cancel' };
  }

  if (/\b(biometric|fingerprint|face|touch id|demo biometric)\b|బయోమెట్రిక్/.test(clean)) {
    return { type: 'biometric' };
  }

  const stripped = stripPinFillerWords(clean);
  const working = stripped || clean;

  // Direct numeric sequence after removing filler phrases (e.g. "1234", "12 34", "pin is 1234")
  const rawDigitsOnly = working.replace(/\D/g, '');
  if (rawDigitsOnly.length >= 4 && rawDigitsOnly.length <= 6) {
    return { type: 'pin', pin: rawDigitsOnly };
  }

  // Word-by-word extraction supporting single digits, homophones, double/triple, teens & tens
  const tokens = working
    .replace(/[.,!?'"-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let extracted = '';
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if ((token === 'double' || token === 'triple') && i + 1 < tokens.length) {
      const nextToken = tokens[i + 1];
      const nextDigit = WORD_TO_DIGIT[nextToken] ?? (/^\d$/.test(nextToken) ? nextToken : undefined);
      if (nextDigit !== undefined) {
        extracted += nextDigit.repeat(token === 'double' ? 2 : 3);
        i += 1;
        continue;
      }
    }

    if (TEENS_TO_NUM[token] !== undefined) {
      extracted += TEENS_TO_NUM[token];
      continue;
    }

    if (TENS_TO_VAL[token] !== undefined) {
      const base = TENS_TO_VAL[token];
      const nextToken = i + 1 < tokens.length ? tokens[i + 1] : '';
      const unitStr = WORD_TO_DIGIT[nextToken] ?? (/^[1-9]$/.test(nextToken) ? nextToken : undefined);
      if (unitStr !== undefined && Number(unitStr) >= 1 && Number(unitStr) <= 9) {
        extracted += String(base + Number(unitStr));
        i += 1;
      } else {
        extracted += String(base);
      }
      continue;
    }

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

export function parseSpokenPinCommand(rawUtterance: string, alternatives?: string[]): VoicePinAction {
  const candidates = [rawUtterance, ...(alternatives ?? [])].filter((c) => c && c.trim().length > 0);
  let fallbackAction: VoicePinAction = { type: 'unclear' };

  for (const candidate of candidates) {
    const parsed = parseSinglePinTranscript(candidate);
    if (parsed.type === 'pin' || parsed.type === 'cancel') {
      return parsed;
    }
    if (fallbackAction.type === 'unclear' && parsed.type !== 'unclear') {
      fallbackAction = parsed;
    }
  }

  return fallbackAction;
}
