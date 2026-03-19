import express from 'express';
import { z } from 'zod';
import { getOrchestrator, setOverride, clearOverride, overrideState } from '../state.js';

const router: express.Router = express.Router();

const OverrideBodySchema = z.object({
  action: z.enum(['START', 'STOP']),
  durationMinutes: z.number().int().min(1).max(480).optional().default(60),
});

// GET /api/heatpump — current heat pump state
router.get('/', async (_req, res) => {
  const snapshot = getOrchestrator().getLastSnapshot();
  if (!snapshot) {
    res.status(503).json({ error: 'Simulation not started yet' });
    return;
  }
  res.json({
    ...snapshot.heatPumpState,
    manualOverrideActive: overrideState.active,
    overrideExpiresAt: overrideState.expiresAt,
  });
});

// POST /api/heatpump/override — apply manual command with optional duration
router.post('/override', async (req, res) => {
  const parsed = OverrideBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation failed', issues: parsed.error.issues });
    return;
  }

  const { action, durationMinutes } = parsed.data;
  const durationMs = durationMinutes * 60_000;
  const expiresAt = setOverride(action, durationMs);

  res.json({ success: true, action, expiresAt });
});

// DELETE /api/heatpump/override — cancel manual override
router.delete('/override', async (_req, res) => {
  clearOverride();
  res.json({ success: true });
});

export { router as heatpumpRouter };
