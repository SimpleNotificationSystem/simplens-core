import { Router } from 'express';
import {
  getDashboardStats,
  getDashboardTrends
} from '../controllers/dashboard.controller.js';
import { accessControl } from '../middlewares/access_control.middleware.js';

const router = Router();

router.use(accessControl({ type: ['admin'] }));

// GET /api/dashboard/stats - Get notification status & channel breakdown
router.get('/stats', getDashboardStats);

// GET /api/dashboard/trends - Get notification trends over time (24h, 7d, 30d)
router.get('/trends', getDashboardTrends);

export default router;
