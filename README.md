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
- **Explicit Location Permission**: Requests browser GPS permission first before falling back (only on user choice or denial) to a clearly labeled sample Vijayawada pickup point.
- **Server-Enforced PIN Authorization & Rate Limiting**: All sensitive actions (cab booking, cab cancellation, reading the simulated cab test OTP, medicine ordering, doctor appointment booking, and simulated electricity bill payment) require explicit user confirmation AND a server-verified PIN authorization token (default demo PIN: `1234`, configurable via `DEMO_SECURITY_PIN`). Repeated incorrect PIN attempts trigger temporary lockout (`HTTP 429`), and failed attempts never reveal the expected PIN.
- **Short-Lived In-Memory Session Tokens**: Authorization uses 256-bit random Bearer tokens held in React memory and server memory for 5 minutes (never stored in `localStorage` or `sessionStorage`). Biometric authentication is **unavailable** in this browser prototype and cannot authorize actions.
- **On-Demand Test OTP**: Ride test OTPs remain hidden on the server until explicitly requested and authorized with a valid PIN session.
- **Zero External API Dependency**: All natural-language intent parsing and simulated service adapters run locally on the Express server with no external AI API keys or external quotas.

---

## Real Browser Capabilities vs. Simulated Services

| Capability | Category | Details |
| --- | --- | --- |
| Voice Input & Wake Word (`"Sardhan"`) | **Real (Browser Web Speech API + Far-Field DSP)** | Uses `navigator.mediaDevices.getUserMedia` (AGC, noise suppression, echo cancellation, 85Hz high-pass filter, `DynamicsCompressorNode`) and browser `SpeechRecognition` (`en-IN` / `te-IN`). Text input fallback is always active if browser STT is unavailable. |
| Spoken Responses (TTS) | **Real (Browser SpeechSynthesis)** | Speaks replies aloud with adjustable rate (`0.75x–1.50x`), interrupt (`Escape`), and continuous `Repeat & Listen` follow-up mic reopening. |
| Browser Geolocation Prompt | **Real (Browser Geolocation API)** | Prompts for real device coordinates when granted; uses a clearly labeled sample Vijayawada pickup only if declined or unavailable. |
| Multilingual NLU (`server/nluEngine.ts`) | **Real (Self-Contained Server NLU)** | Built-in English, Telugu, and mixed Tenglish intent parser with far-field phonetic normalization and zero external AI API dependencies. |
| Server PIN Auth & Rate Limiting | **Real (Express Auth Gate)** | Constant-time SHA-256 PIN check, per-client lockout after 5 wrong attempts, 5-minute unpredictable Bearer tokens, and mandatory `explicitConfirmed` checks on every sensitive route. |
| Biometric Auth (Fingerprint / Face ID) | **Unavailable (Not Active)** | Disabled demonstration control only; hardware WebAuthn/biometric verification is not implemented in this prototype. |
| Cab Booking, Cancellation & Test OTP | **Simulated Backend Service** | Sample Vijayawada routes, Auto/Mini/Sedan fares, driver/vehicle cards, and sample OTP readout. No real rides are dispatched. |
| Medicine, Doctor Slots, Electricity Bill, Search & Alerts | **Simulated Backend Services** | In-memory sample pharmacy catalog, sample regional clinic slots, sample APSPDCL bill, sample notifications, and sample search summaries. No real orders, bookings, or payments occur. |
| Native Android App Launching | **Simulated Web Bridge** | Demonstrates intent routing (`Phone`, `Maps`, `Messages`) while explaining browser sandbox limits; real app control requires an Android Accessibility companion service. |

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
6. Confirm by voice -> Verify Security PIN (`1234` default) can be spoken aloud (`"one two three four"`) before booking, cancellation, appointment booking, medicine ordering, bill payment, or OTP readout completes, and verify that repeated wrong PINs trigger temporary lockout.
7. Test unclear input (e.g. `"hello"` or `"booking"`) -> Confirm the assistant asks a clarifying question instead of guessing.

---

## Hackathon Deliverables

See [`docs/PITCH_AND_DEMO_PLAN.md`](docs/PITCH_AND_DEMO_PLAN.md) for the 3-minute demonstration video storyboard and complete pitch deck content.

## License

Licensed under the Apache License, Version 2.0.
