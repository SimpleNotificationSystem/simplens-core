import { createTemplate, deleteTemplate, getTemplateById, getTemplates, updateTemplate } from "@src/api/controllers/notification_templates.controller.js";
import { Router } from "express";
import { accessControl } from "../middlewares/access_control.middleware.js";

const notification_templates_router = Router();

notification_templates_router.post('/create', accessControl({ type: ['admin'] }), createTemplate);

notification_templates_router.get('/', accessControl({ type: ['admin', 'notification'] }), getTemplates);

notification_templates_router.get('/:template_id', accessControl({ type: ['admin', 'notification'] }), getTemplateById);

notification_templates_router.put('/:template_id', accessControl({ type: ['admin'] }), updateTemplate);

notification_templates_router.delete('/:template_id', accessControl({ type: ['admin'] }), deleteTemplate);

export default notification_templates_router;
