import { Router } from 'express';
import {
    uploadFiles,
    getFileMetadata,
    downloadFile,
    fileUploadMiddleware,
} from '../controllers/storage.controller.js';
import { accessControl } from '../middlewares/access_control.middleware.js';

const router = Router();

// POST /api/file/upload
router.post('/upload', accessControl({ type: ['admin', 'notification'] }), fileUploadMiddleware, uploadFiles);

// GET /api/file/:id
router.get('/:id', accessControl({ type: ['admin'] }), getFileMetadata);

// GET /api/file/:id/download
router.get('/:id/download', accessControl({ type: ['admin'] }), downloadFile);

export default router;
