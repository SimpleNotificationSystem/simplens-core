/**
 * Admin Authentication & Setup Routes
 */

import { Router } from 'express';
import {
    signupAdmin,
    loginAdmin,
    logoutAdmin,
    getAuthStatus,
} from '../controllers/admin-auth.controller.js';
import { accessControl } from '../middlewares/access_control.middleware.js';

const router = Router();

const blockApiKeys = accessControl({ type: [], allowUnauthenticated: true });

// 1. Signup / Setup - Initial administrator account creation (only allowed if no admin exists)
router.post('/signup', blockApiKeys, signupAdmin);
router.post('/setup', blockApiKeys, signupAdmin);

// 2. Login - Verify administrator credentials and set session cookie
router.post('/login', blockApiKeys, loginAdmin);

// 3. Logout - Clear session cookie
router.post('/logout', blockApiKeys, logoutAdmin);

// Check if admin credentials are configured (used by onboarding / MCP server)
router.get('/status', getAuthStatus);


export default router;
