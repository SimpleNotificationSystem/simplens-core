import { Router } from 'express';
import {
  listNotifications,
  getRecentNotifications,
  getNotificationById,
  deleteNotification,
  retryNotification,
  editAndRequeueNotification,
} from '../controllers/notifications-management.controller.js';
import { accessControl } from '../middlewares/access_control.middleware.js';

const router = Router();

router.use(accessControl({ type: ['admin'] }));

// GET /api/notifications - List all notifications (paginated, sorted, filtered)
router.get('/', listNotifications);

// GET /api/notifications/recent - Activity feed
router.get('/recent', getRecentNotifications);

// GET /api/notifications/:id - Fetch single notification
router.get('/:id', getNotificationById);

// DELETE /api/notifications/:id - Delete single notification
router.delete('/:id', deleteNotification);

// POST /api/notifications/:id/retry - Retry failed notification
router.post('/:id/retry', retryNotification);

// PUT /api/notifications/:id - Edit and requeue failed notification
router.put('/:id', editAndRequeueNotification);

export default router;
