import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { understandLocally } from './server/nluEngine.js';
import {
  cancelSimulatedCabBooking,
  createSimulatedAppointment,
  createSimulatedCabBooking,
  createSimulatedMedicineOrder,
  DOCTOR_SLOTS,
  getSimulatedCabEstimate,
  getSimulatedElectricityBill,
  getSimulatedNotifications,
  MEDICINE_CATALOG,
  paySimulatedElectricityBill,
  revealSimulatedCabOtp,
  runSimulatedSearch,
} from './server/simulatedServices.js';
import type { NluRequest } from './src/types/assistant.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);

// Ephemeral in-memory authorization tokens (short-lived, unpredictable, never persisted)
const TOKEN_TTL_MS = 5 * 60 * 1000;
const activeAuthTokens = new Map<string, number>();

// Per-client PIN verification rate-limiting & temporary lockout
const MAX_PIN_ATTEMPTS = 5;
const PIN_ATTEMPT_WINDOW_MS = 5 * 60 * 1000;
const PIN_LOCKOUT_MS = 2 * 60 * 1000;
const pinAttemptStore = new Map<
  string,
  { failures: number; windowStartedAt: number; lockedUntil: number }
>();

function cleanExpiredTokens(): void {
  const now = Date.now();
  for (const [token, expiresAt] of activeAuthTokens.entries()) {
    if (expiresAt <= now) {
      activeAuthTokens.delete(token);
    }
  }
}

function cleanExpiredPinAttempts(): void {
  const now = Date.now();
  for (const [key, entry] of pinAttemptStore.entries()) {
    if (entry.lockedUntil <= now && now - entry.windowStartedAt > PIN_ATTEMPT_WINDOW_MS) {
      pinAttemptStore.delete(key);
    }
  }
}

function getClientKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown-client';
}

function issueAuthToken(): { token: string; expiresAt: number } {
  cleanExpiredTokens();
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  activeAuthTokens.set(token, expiresAt);
  return { token, expiresAt };
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return null;
  }
  return token;
}

function hasValidAuthToken(req: Request): boolean {
  cleanExpiredTokens();
  const token = extractBearerToken(req);
  if (!token) return false;
  const expiresAt = activeAuthTokens.get(token);
  return typeof expiresAt === 'number' && expiresAt > Date.now();
}

function verifyPinConstantTime(candidatePin: string): boolean {
  const expectedPin = (process.env.DEMO_SECURITY_PIN || '1234').trim();
  const candidateHash = crypto.createHash('sha256').update(candidatePin).digest();
  const expectedHash = crypto.createHash('sha256').update(expectedPin).digest();
  return crypto.timingSafeEqual(candidateHash, expectedHash);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'voice-access-api',
      aiConfigured: true,
      mode: 'built_in_nlu',
    });
  });

  app.post('/api/security/verify-pin', (req: Request, res: Response) => {
    cleanExpiredPinAttempts();
    const now = Date.now();
    const clientKey = getClientKey(req);
    const existing = pinAttemptStore.get(clientKey);

    if (existing && existing.lockedUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.lockedUntil - now) / 1000));
      res.status(429).json({
        verified: false,
        lockedOut: true,
        retryAfterSeconds,
        error: `Too many incorrect PIN attempts. PIN verification is temporarily locked for ${retryAfterSeconds} seconds.`,
      });
      return;
    }

    const method = req.body?.method;
    if (method !== undefined && method !== 'pin') {
      res.status(400).json({
        verified: false,
        error: 'Simulated biometric demo cannot authorize sensitive actions. Please verify with your security PIN.',
      });
      return;
    }

    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!/^\d{4,6}$/.test(pin)) {
      res.status(400).json({ verified: false, error: 'PIN must be 4 to 6 digits.' });
      return;
    }

    if (!verifyPinConstantTime(pin)) {
      const withinWindow = existing && now - existing.windowStartedAt <= PIN_ATTEMPT_WINDOW_MS;
      const nextFailures = withinWindow ? existing.failures + 1 : 1;
      const windowStartedAt = withinWindow ? existing.windowStartedAt : now;
      const lockedOut = nextFailures >= MAX_PIN_ATTEMPTS;
      const lockedUntil = lockedOut ? now + PIN_LOCKOUT_MS : 0;

      pinAttemptStore.set(clientKey, {
        failures: nextFailures,
        windowStartedAt,
        lockedUntil,
      });

      if (lockedOut) {
        const retryAfterSeconds = Math.ceil(PIN_LOCKOUT_MS / 1000);
        res.status(429).json({
          verified: false,
          lockedOut: true,
          retryAfterSeconds,
          error: `Too many incorrect PIN attempts. PIN verification is temporarily locked for ${retryAfterSeconds} seconds.`,
        });
        return;
      }

      const remainingAttempts = MAX_PIN_ATTEMPTS - nextFailures;
      res.status(401).json({
        verified: false,
        remainingAttempts,
        error: `Incorrect security PIN. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining before temporary lockout.`,
      });
      return;
    }

    pinAttemptStore.delete(clientKey);
    const { token, expiresAt } = issueAuthToken();
    res.json({ verified: true, token, expiresAt });
  });

  app.post('/api/security/logout', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (token) {
      activeAuthTokens.delete(token);
    }
    res.json({ locked: true });
  });

  app.post('/api/assistant/understand', async (req: Request, res: Response) => {
    const body = req.body as Partial<NluRequest>;
    if (!body || typeof body.utterance !== 'string' || !body.utterance.trim()) {
      res.status(400).json({ error: 'Invalid request: non-empty utterance string is required.' });
      return;
    }

    const sanitizedRequest: NluRequest = {
      utterance: body.utterance.trim().slice(0, 500),
      alternatives: Array.isArray(body.alternatives)
        ? body.alternatives
            .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
            .slice(0, 3)
            .map((a) => a.trim().slice(0, 500))
        : undefined,
      language: body.language === 'te-IN' || body.language === 'mixed' ? body.language : 'en-IN',
      locationGranted: Boolean(body.locationGranted),
      hasActiveCabBooking: Boolean(body.hasActiveCabBooking),
      pendingWorkflow: typeof body.pendingWorkflow === 'string' ? body.pendingWorkflow : null,
      recentTurns: Array.isArray(body.recentTurns) ? body.recentTurns.slice(-6) : [],
    };

    res.json(understandLocally(sanitizedRequest));
  });

  // Cab Booking Workflow (Simulated)
  app.post('/api/services/cab/estimate', (req: Request, res: Response) => {
    const destination =
      typeof req.body?.destination === 'string' && req.body.destination.trim().length >= 2
        ? req.body.destination.trim().slice(0, 120)
        : 'Vijayawada Railway Station';
    const pickup =
      typeof req.body?.pickup === 'string' && req.body.pickup.trim().length >= 2
        ? req.body.pickup.trim().slice(0, 120)
        : 'Current Location (MG Road, Vijayawada)';

    res.json(getSimulatedCabEstimate(pickup, destination));
  });

  app.post('/api/services/cab/book', (req: Request, res: Response) => {
    const explicitConfirmed = req.body?.explicitConfirmed === true;
    if (!explicitConfirmed) {
      res.status(400).json({ error: 'Explicit user confirmation is required before booking a cab.' });
      return;
    }
    if (!hasValidAuthToken(req)) {
      res.status(401).json({ error: 'Valid PIN authorization is required before booking a cab.' });
      return;
    }

    const pickup =
      typeof req.body?.pickup === 'string' && req.body.pickup.trim()
        ? req.body.pickup.trim().slice(0, 120)
        : 'Current Location (MG Road, Vijayawada)';
    const destination =
      typeof req.body?.destination === 'string' && req.body.destination.trim()
        ? req.body.destination.trim().slice(0, 120)
        : 'Vijayawada Railway Station';
    const categoryId =
      req.body?.categoryId === 'auto' || req.body?.categoryId === 'sedan' ? req.body.categoryId : 'mini';

    const booking = createSimulatedCabBooking(pickup, destination, categoryId);
    res.json(booking);
  });

  app.post('/api/services/cab/otp', (req: Request, res: Response) => {
    const bookingId = typeof req.body?.bookingId === 'string' ? req.body.bookingId.trim() : '';
    const explicitOtpRequest = req.body?.explicitOtpRequest === true;

    if (!explicitOtpRequest) {
      res.status(400).json({ error: 'Test OTP can only be accessed when explicitly requested by the user.' });
      return;
    }
    if (!hasValidAuthToken(req)) {
      res.status(401).json({ error: 'Valid PIN authorization is required before reading the test OTP aloud.' });
      return;
    }

    const otpResult = revealSimulatedCabOtp(bookingId);
    if (!otpResult) {
      res.status(404).json({ error: 'Active simulated cab booking not found.' });
      return;
    }

    res.json({
      simulated: true,
      bookingId: otpResult.bookingId,
      testOtp: otpResult.testOtp,
      spokenOtpMessage: `Your simulated test ride OTP is ${otpResult.testOtp.split('').join(' ')}. This is a sample demonstration code, not a real ride OTP.`,
    });
  });

  app.post('/api/services/cab/cancel', (req: Request, res: Response) => {
    const explicitConfirmed = req.body?.explicitConfirmed === true;
    if (!explicitConfirmed) {
      res.status(400).json({ error: 'Explicit user confirmation is required before cancelling a cab.' });
      return;
    }
    if (!hasValidAuthToken(req)) {
      res.status(401).json({ error: 'Valid PIN authorization is required before cancelling a cab.' });
      return;
    }
    const bookingId = typeof req.body?.bookingId === 'string' ? req.body.bookingId.trim() : '';
    if (!bookingId) {
      res.status(400).json({ error: 'Booking ID is required.' });
      return;
    }
    const cancelled = cancelSimulatedCabBooking(bookingId);
    if (!cancelled) {
      res.status(404).json({ error: 'Simulated cab booking not found.' });
      return;
    }
    res.json({ cancelled });
  });

  // Medicine Ordering Workflow (Simulated)
  app.get('/api/services/medicine/catalog', (_req: Request, res: Response) => {
    res.json({ simulated: true, items: MEDICINE_CATALOG });
  });

  app.post('/api/services/medicine/order', (req: Request, res: Response) => {
    const explicitConfirmed = req.body?.explicitConfirmed === true;
    if (!explicitConfirmed) {
      res.status(400).json({ error: 'Explicit user confirmation is required before placing a medicine order.' });
      return;
    }
    if (!hasValidAuthToken(req)) {
      res.status(401).json({ error: 'Valid PIN authorization is required before placing an order.' });
      return;
    }
    const medicineId = typeof req.body?.medicineId === 'string' ? req.body.medicineId : 'med-paracetamol';
    const quantity = typeof req.body?.quantity === 'number' ? req.body.quantity : 1;
    const order = createSimulatedMedicineOrder(medicineId, quantity);
    if (!order) {
      res.status(404).json({ error: 'Medicine item not found.' });
      return;
    }
    res.json(order);
  });

  // Doctor Appointment Workflow (Simulated)
  app.get('/api/services/appointments/slots', (_req: Request, res: Response) => {
    res.json({ simulated: true, slots: DOCTOR_SLOTS });
  });

  app.post('/api/services/appointments/book', (req: Request, res: Response) => {
    const explicitConfirmed = req.body?.explicitConfirmed === true;
    if (!explicitConfirmed) {
      res.status(400).json({ error: 'Explicit confirmation required before booking an appointment.' });
      return;
    }
    if (!hasValidAuthToken(req)) {
      res.status(401).json({ error: 'Valid PIN authorization is required before booking an appointment.' });
      return;
    }
    const slotId = typeof req.body?.slotId === 'string' ? req.body.slotId : 'slot-1';
    res.json(createSimulatedAppointment(slotId));
  });

  // Electricity Bill Workflow (Simulated)
  app.get('/api/services/electricity/bill', (_req: Request, res: Response) => {
    res.json(getSimulatedElectricityBill());
  });

  app.post('/api/services/electricity/pay', (req: Request, res: Response) => {
    const explicitConfirmed = req.body?.explicitConfirmed === true;
    if (!explicitConfirmed) {
      res.status(400).json({ error: 'Explicit confirmation required before simulated bill payment.' });
      return;
    }
    if (!hasValidAuthToken(req)) {
      res.status(401).json({ error: 'Valid PIN authorization is required for bill payment.' });
      return;
    }
    res.json(paySimulatedElectricityBill());
  });

  // Notifications & Search (Simulated)
  app.get('/api/services/notifications', (_req: Request, res: Response) => {
    res.json({ simulated: true, items: getSimulatedNotifications() });
  });

  app.post('/api/services/search', (req: Request, res: Response) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 200) : '';
    if (!query) {
      res.status(400).json({ error: 'Search query is required.' });
      return;
    }
    res.json({ simulated: true, query, results: runSimulatedSearch(query) });
  });

  // Frontend serving (Vite dev middleware or static dist/)
  const distDir = path.resolve(__dirname, 'dist');
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    if (fs.existsSync(path.join(distDir, 'index.html'))) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      app.get('*', (_req: Request, res: Response) => {
        res.status(503).send('Build directory missing. Run npm run build first.');
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Voice Access server listening on http://0.0.0.0:${PORT} [Built-in NLU Active]`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Voice Access server:', err);
  process.exit(1);
});
