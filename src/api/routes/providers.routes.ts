/**
 * Providers Routes
 * 
 * Endpoints for managing provider instances and testing connections
 */

import { Router } from 'express';
import {
  listProviders,
  getProvider,
  createProvider,
  updateProvider,
  deleteProvider,
  testProvider,
  getProvidersRateLimits,
  getProviderRateLimit,
  resetProviderRateLimit,
} from '../controllers/providers.controller.js';
import { accessControl } from '../middlewares/access_control.middleware.js';

const router = Router();

router.use(accessControl({ type: ['admin'] }));

router.get('/', listProviders);
router.post('/test', testProvider);
router.get('/rate-limits', getProvidersRateLimits);
router.get('/:id/rate-limit', getProviderRateLimit);
router.post('/:id/rate-limit/reset', resetProviderRateLimit);
router.get('/:id', getProvider);
router.post('/', createProvider);
router.put('/:id', updateProvider);
router.delete('/:id', deleteProvider);

export default router;
