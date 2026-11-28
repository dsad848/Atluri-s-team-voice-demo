# Voice Access — Indian Language Voice Assistant Prototype

**Voice Access** is a voice-first, screen-reader-friendly assistant designed for blind and visually impaired users, individuals who cannot type comfortably, and people who prefer speaking in Indian languages over English.

Built as a functional hackathon prototype, Voice Access prioritizes **English (`en-IN`)** and **Telugu (`te-IN`)** (including mixed Telugu-English / Tenglish commands) with a modular architecture ready for additional Indian languages and partner integrations.

---

## Key Capabilities

### Voice Interaction & Accessibility
- **Wake Word Standby (`"Sardhan"`)**: Hands-free continuous standby listener activates on `"Sardhan"` (no `"Hey"` prefix needed; also supports customizable phrases and Telugu `"సర్ధన్"`), supporting both wake-word-only activation and single-breath commands (`"Sardhan book a cab to Vijayawada railway station"`).
- **Far-Field Long-Distance Voice Capture**: Engages browser hardware Automatic Gain Control (AGC), noise suppression, acoustic echo cancellation, an 85Hz high-pass room-rumble filter, and Web Audio `DynamicsCompressorNode` with `maxAlternatives: 3` scoring and extended silence tolerance for distant speakers.
- **Continuous Reply & Repeat Listening Loop**: Automatically opens active listening right after speaking or repeating a response aloud (`Repeat & Listen`) so you can reply naturally without touching the screen.
- **Screen-Reader-First UX**: Semantic landmarks, skip-to-content link, `aria-live` status regions, audio cue tones (earcons), adjustable speech speed (`0.75x–1.50x`), High-Contrast Dark Mode, and Large Text scaling.
- **Clarification & Control**: Asks short follow-up questions instead of guessing unclear requests, and lets users interrupt or cancel operations (`Escape` or button) at any time.

### Security & Privacy Safeguards
- **Explicit Location Permission**: Requests permission before accessing browser GPS or falling back to a clearly labeled sample pickup point.
- **Voice-Spoofing Defense**: Sensitive actions (confirming a cab booking, placing a medicine order, paying a utility bill, or reading a test OTP) require server-verified PIN authorization (demo PIN: `1234`) or simulated biometric confirmation so a bystander speaking aloud cannot trigger sensitive actions.
- **On-Demand Test OTP**: Ride test OTPs are kept hidden on the server and are only disclosed and read aloud when explicitly requested by the user after authorization.
- **Zero External API Dependency**: All natural-language intent parsing and simulated services run locally on the Express server with no external API keys or rate limits.

---

## Implemented vs. Simulated Features

| Feature | Status | Notes |
| --- | --- | --- |
| Voice Input & Wake Word (English / Telugu) | **Real (Browser Web Speech API + Far-Field DSP)** | Uses `getUserMedia` AGC/noise suppression + `SpeechRecognition` (`maxAlternatives: 3`). Falls back to text input if browser STT is unsupported. |
| Spoken Responses (TTS) | **Real (Browser SpeechSynthesis)** | Adjustable rate, interrupt, and repeat-and-listen controls. Uses device `te-IN` / `en-IN` voices when installed. |
| Natural Language Understanding | **Built-in Multilingual NLU (`server/nluEngine.ts`)** | Self-contained English, Telugu, and Tenglish parser with far-field phonetic tolerance and zero external API keys or quotas. |
| Security PIN Verification | **Real Server Check (Demo PIN)** | Constant-time server verification issuing ephemeral in-memory Bearer tokens (`1234` default demo PIN). Biometric button is a simulated demo trigger. |
| Cab Booking & Test OTP | **Simulated Workflow** | Demonstrates location permission, sample Vijayawada fares (Auto/Mini/Sedan), confirmation, booking status, and on-demand test OTP readout. |
| Medicine, Doctor, Electricity Bill, Alerts | **Simulated Workflows** | Complete interactive multi-step demonstrations using clearly labeled sample catalogs, clinic slots, APSPDCL bill figures, and notifications. |
| Native Android App Launching | **Simulated Web Bridge** | Explains browser sandbox limits; future production version connects via Android Accessibility Service / App Links. |

---

## Modular Codebase Guide

If you are reviewing or extending this project:

- `src/config/branding.ts`: Centralized application name (`Voice Access`) and supported language definitions.
- `src/types/assistant.ts`: Shared TypeScript contracts for NLU intents, workflows, accessibility settings, and API payloads.
- `server.ts`: Express server hosting `/api/*` routes, PIN token checks, and Vite/static frontend serving.
- `server/nluEngine.ts`: Built-in English, Telugu, and Tenglish NLU engine with far-field phonetic normalization and context-aware voice confirmations.
- `server/simulatedServices.ts`: In-memory simulated service adapters (cabs, hidden test OTP store, pharmacy catalog, doctor slots, electricity bill, alerts).
- `src/services/speechService.ts`: Far-field microphone DSP conditioning, wake-word listener, multi-alternative STT, TTS with continuous follow-up listening, and Web Audio earcon generator.
- `src/services/apiClient.ts`: Typed frontend HTTP client with request timeouts and Bearer authorization headers.
- `src/components/`:
  - `VoiceConsole.tsx`: Microphone anchor, wake-word standby toggle, live mic level meter, interrupt/repeat-and-listen controls, and fallback input.
  - `ActiveWorkflowPanel.tsx`: Step-by-step interactive cards for cab booking, OTP readout, medicine, appointments, bills, and alerts.
  - `SecurityPinModal.tsx`: Accessible authorization dialog protecting sensitive actions.
  - `AccessibilitySettingsPanel.tsx`: Wake word phrase, far-field DSP, high contrast, text scaling, speech speed, earcons, and language preferences.
  - `ConversationLog.tsx`: Replayable conversation transcript.
  - `ServicesDirectoryView.tsx` & `HackathonDocsView.tsx`: Workflow catalog and live architecture diagnostics.

---

## Running Locally

Voice Access runs completely out of the box with zero external API keys required.

### Prerequisites
- Node.js `>= 20` (tested on Node 22) and `npm`

### Steps
```bash
# 1. Install dependencies
npm install

# 2. Optional: copy environment template to customize port or demo PIN
cp .env.example .env

# 3. Start development server on http://localhost:3000
npm run dev
```

Open `http://localhost:3000` in Google Chrome or Microsoft Edge for full Web Speech API, Wake Word, and Far-Field DSP support.

### Production Build
```bash
npm run build
NODE_ENV=production npm start
```

---

## Running with Docker Compose

Start the entire application with a single command:

```bash
docker compose up --build
```

Then visit `http://localhost:3000`.

---

## Verification Checklist

1. Start the server -> Confirm `/api/health` returns `mode: "built_in_nlu"` with zero external API key required.
2. Enable **Wake Word: ON** and say `"Sardhan"` (or `"Sardhan book a cab to Vijayawada railway station"`) from across the room -> Confirm wake chime and spoken response, followed automatically by active listening.
3. Click **Repeat & Listen** -> Confirm the last result is repeated aloud and the microphone automatically re-opens for your next spoken reply.
4. Run `"Book a cab to Vijayawada railway station"` (or `"విజయవాడ రైల్వే స్టేషన్‌కు క్యాబ్ బుక్ చేయి"`).
5. Grant or select sample location -> Verify sample Auto/Mini/Sedan fares are displayed and read aloud.
6. Confirm by voice -> Verify Security PIN (`1234`) can be spoken aloud (`"one two three four"`) before booking or payment completes, and test OTP stays hidden until explicitly requested.
7. Test unclear input (e.g. `"hello"` or `"booking"`) -> Confirm the assistant asks a clarifying question instead of guessing.

---

## Hackathon Deliverables

See [`docs/PITCH_AND_DEMO_PLAN.md`](docs/PITCH_AND_DEMO_PLAN.md) for the 3-minute demonstration video storyboard and complete pitch deck content.

## License

Licensed under the Apache License, Version 2.0.
