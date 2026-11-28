/**
 * Channel Routing Routes
 * 
 * Endpoints for configuring default and cascading fallback provider chains
 */

import { Router } from 'express';
import {
  listChannelRoutings,
  getChannelRouting,
  setChannelRouting,
  deleteChannelRouting,
} from '../controllers/channel-routing.controller.js';
import { accessControl } from '../middlewares/access_control.middleware.js';

const router = Router();

router.use(accessControl({ type: ['admin'] }));

router.get('/', listChannelRoutings);
router.get('/:channel', getChannelRouting);
router.put('/:channel', setChannelRouting);
router.delete('/:channel', deleteChannelRouting);

export default router;
