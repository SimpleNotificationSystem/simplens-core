/**
 * Admin Channels Controller
 * 
 * Handles admin channel provider metadata and test functionality
 */

import type { Request, Response } from 'express';
import { getAdminChannelMetadata, getChannelProvider, hasChannelProvider } from '@src/admin-alerts/channel-registry.js';
import { discordConfigSchema, telegramConfigSchema } from '@src/types/schemas.js';
import type { AdminChannelType } from '@src/types/types.js';
import { apiLogger as logger } from '@src/workers/utils/logger.js';

function validateAdminChannelConfigSchema(
    channelType: AdminChannelType,
    config: unknown
): { success: true; data: Record<string, string> } | { success: false; errors: string[] } {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
        return { success: false, errors: ['Config must be an object'] };
    }

    const schema =
        channelType === 'discord'
            ? discordConfigSchema
            : channelType === 'telegram'
              ? telegramConfigSchema
              : null;

    if (!schema) {
        return { success: false, errors: [`Unsupported channel type: ${channelType}`] };
    }

    const parsed = schema.safeParse(config);
    if (!parsed.success) {
        return {
            success: false,
            errors: parsed.error.issues.map((issue) => issue.message),
        };
    }

    return { success: true, data: parsed.data as Record<string, string> };
}

/**
 * GET /admin-channels/providers
 * Returns available admin channel providers with their credential schemas
 */
export const getProviders = (_req: Request, res: Response): void => {
    try {
        const providers = getAdminChannelMetadata();
        res.json({ providers });
    } catch (err) {
        logger.error('Error getting admin channel providers:', err);
        res.status(500).json({
            error: 'Internal server error',
            message: 'Failed to retrieve admin channel providers'
        });
    }
};

/**
 * POST /admin-channels/test
 * Test a channel connection with provided config
 * Body: { channel_type: string, config: object }
 */
export const testConnection = async (req: Request, res: Response): Promise<void> => {
    try {
        const { channel_type, config } = req.body;

        if (!channel_type || !config) {
            res.status(400).json({
                success: false,
                error: 'Missing required fields: channel_type, config'
            });
            return;
        }

        // Check if provider exists
        if (!hasChannelProvider(channel_type as AdminChannelType)) {
            res.status(400).json({
                success: false,
                error: `Unsupported channel type: ${channel_type}`
            });
            return;
        }

        // Validate config against provider schema before instantiating or making outbound calls
        const configValidation = validateAdminChannelConfigSchema(channel_type as AdminChannelType, config);
        if (!configValidation.success) {
            res.status(400).json({
                success: false,
                error: configValidation.errors[0] || 'Invalid channel configuration',
                errors: configValidation.errors,
            });
            return;
        }

        // Get provider instance and test connection
        const provider = getChannelProvider(channel_type as AdminChannelType, configValidation.data);
        const result = await provider.testConnection();

        if (result.success) {
            res.json({ success: true, message: 'Test message sent successfully!' });
        } else {
            res.json({ success: false, error: result.error || 'Test failed' });
        }
    } catch (err) {
        logger.error('Error testing admin channel:', err);
        res.status(500).json({
            success: false,
            error: 'Test failed'
        });
    }
};

/**
 * POST /admin-channels/validate
 * Validate config against provider's credential schema
 * Body: { channel_type: string, config: object }
 */
export const validateConfig = (req: Request, res: Response): void => {
    try {
        const { channel_type, config } = req.body;

        if (!channel_type || !config) {
            res.status(400).json({
                valid: false,
                errors: ['Missing required fields: channel_type, config']
            });
            return;
        }

        if (!hasChannelProvider(channel_type as AdminChannelType)) {
            res.status(400).json({
                valid: false,
                errors: [`Unsupported channel type: ${channel_type}`]
            });
            return;
        }

        const configValidation = validateAdminChannelConfigSchema(channel_type as AdminChannelType, config);
        if (!configValidation.success) {
            res.status(400).json({ valid: false, errors: configValidation.errors });
            return;
        }

        // Get provider and validate against credential schema fields safely
        const provider = getChannelProvider(channel_type as AdminChannelType, configValidation.data);
        const schema = provider.getCredentialSchema();
        const errors: string[] = [];

        for (const field of schema) {
            const value = (configValidation.data as Record<string, unknown>)[field.name];

            if (field.required && (typeof value !== 'string' || value.trim() === '')) {
                errors.push(`${field.label} is required`);
                continue;
            }

            if (typeof value === 'string' && value && field.pattern) {
                const regex = new RegExp(field.pattern);
                if (!regex.test(value)) {
                    errors.push(`${field.label} has invalid format`);
                }
            }
        }

        if (errors.length > 0) {
            res.status(400).json({ valid: false, errors });
        } else {
            res.json({ valid: true });
        }
    } catch (err) {
        logger.error('Error validating admin channel config:', err);
        res.status(500).json({
            valid: false,
            errors: ['Validation failed']
        });
    }
};
