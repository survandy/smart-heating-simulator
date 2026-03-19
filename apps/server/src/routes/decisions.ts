import express from 'express';
import { decisionLog } from '../state.js';

const router: express.Router = express.Router();

const PAGE_SIZE = 50;

// GET /api/decisions — last 50 decisions
router.get('/', async (_req, res) => {
  const slice = decisionLog.slice(-PAGE_SIZE);
  res.json({ count: slice.length, decisions: slice });
});

// GET /api/decisions/latest — most recent decision frame
router.get('/latest', async (_req, res) => {
  const latest = decisionLog[decisionLog.length - 1] ?? null;
  res.json({ decision: latest });
});

// GET /api/decisions/stats — aggregate counters and average lead time
router.get('/stats', async (_req, res) => {
  let startCount = 0;
  let stopCount = 0;
  let holdCount = 0;
  let leadTimeSum = 0;
  let leadTimeCount = 0;

  for (const d of decisionLog) {
    if (d.action === 'START') startCount += 1;
    else if (d.action === 'STOP') stopCount += 1;
    else holdCount += 1;

    if (d.leadTimeRequiredMinutes > 0) {
      leadTimeSum += d.leadTimeRequiredMinutes;
      leadTimeCount += 1;
    }
  }

  res.json({
    totalDecisions: decisionLog.length,
    startCount,
    stopCount,
    holdCount,
    avgLeadTimeMinutes: leadTimeCount > 0 ? Math.round(leadTimeSum / leadTimeCount) : null,
  });
});

export { router as decisionsRouter };
