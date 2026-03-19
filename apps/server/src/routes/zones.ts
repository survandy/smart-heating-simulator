import express from 'express';

const router: express.Router = express.Router();

router.get('/', async (_req, res) => {
  res.status(501).json({ message: 'Not implemented' });
});

router.get('/:id', async (_req, res) => {
  res.status(501).json({ message: 'Not implemented' });
});

router.patch('/:id', async (_req, res) => {
  res.status(501).json({ message: 'Not implemented' });
});

export { router as zonesRouter };
