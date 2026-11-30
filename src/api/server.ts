import express from 'express';
import type { Request, Response } from 'express';
import { env } from '@src/config/env.config.js';
import { connectMongoDB } from '@src/config/db.config.js';
import { connectRedis } from '@src/config/redis.config.js';
import { exit } from 'process';
import notification_router from './routes/notification.routes.js';
import plugins_router from './routes/plugins.routes.js';
import providers_router from './routes/providers.routes.js';
import channel_routing_router from './routes/channel-routing.routes.js';
import admin_channels_router from './routes/admin-channels.routes.js';
import storage_router from './routes/storage.routes.js';
import file_router from './routes/file.routes.js';
import notification_templates_router from './routes/notification_templates.routes.js';
import notifications_management_router from './routes/notifications-management.routes.js';
import alerts_router from './routes/alerts.routes.js';
import dashboard_router from './routes/dashboard.routes.js';
import settings_router from './routes/settings.routes.js';
import admin_auth_router from './routes/admin-auth.routes.js';
import webhook_router from './routes/webhook.routes.js';
import api_keys_router from './routes/api-key.routes.js';
import health_router from './routes/health.routes.js';
import {
  getApiReadinessChecks,
  getApiLivenessChecks,
  setAppShuttingDown
} from './controllers/health.controller.js';
import { dynamicConfig } from '@src/config/dynamic-config.service.js';
import { disconnectRedis } from '@src/config/redis.config.js';
import { createHealthProbeServer } from '@src/utils/k8s-health-probe.js';
import type { HealthProbeServer } from '@src/types/types.js';
import { auth_middleware } from './middlewares/auth.middleware.js';
import { generalRateLimiter, authRateLimiter } from './middlewares/rate-limit.middleware.js';
import { createCorsDelegate } from './utils/cors.utils.js';
import { ApiKeyUsageAggregator } from './utils/api-key-cache.js';
import http from 'http';
import helmet from 'helmet';
import cors from 'cors';
import { createTopics, buildKafkaTopicsFromDatabase } from '@src/config/kafka.config.js';
import { apiLogger as logger } from '@src/workers/utils/logger.js';
import {
  PluginSyncService,
  PluginManagerService,
  NpmAuthService,
  ProviderManagerService,
  ChannelRoutingService,
  YamlMigrator,
  loadProvidersFromDatabase,
} from '@src/plugins/index.js';
import { AdminAlertService } from '@src/admin-alerts/admin-alert.service.js';

//Import the admin channel provider files here for them to self-register
import "@src/admin-alerts/channels/discord.channel.js";
import "@src/admin-alerts/channels/telegram.channel.js";

// Import storage provider files here for them to self-register
import "@src/storage/providers/minio.storage.js";

const app = express();
let isShuttingDown = false;
let probeServer: HealthProbeServer | null = null;

app.set('trust proxy', env.TRUST_PROXY);

app.use(helmet());

app.use(cors(createCorsDelegate(() => env.CORS_ALLOWED_ORIGINS)));

// check whether the BASE_PATH is a valid one
let BASE_PATH = env.BASE_PATH;
if (!(BASE_PATH.length > 0 && BASE_PATH.startsWith("/"))) {
    BASE_PATH = "";
}
if (BASE_PATH.endsWith("/")) {
    BASE_PATH = BASE_PATH.slice(0, BASE_PATH.length - 1);
}

// Enforce Redis-backed IP rate limiting before JSON parsing and authentication
app.use(`${BASE_PATH}/api`, generalRateLimiter);

app.use(express.json({ limit: '1mb' }));

app.get(`${BASE_PATH}/api`, (req: Request, res: Response) => {
    res.json({
        info: "Notification Service is running"
    });
    return;
});

// Health check endpoints for Docker/Kubernetes and API consumers
app.use(`${BASE_PATH}/api`, health_router);

app.use(`${BASE_PATH}/api/notification`, auth_middleware, notification_router);
app.use(`${BASE_PATH}/api/notifications`, auth_middleware, notifications_management_router);
app.use(`${BASE_PATH}/api/alerts`, auth_middleware, alerts_router);
app.use(`${BASE_PATH}/api/dashboard`, auth_middleware, dashboard_router);
app.use(`${BASE_PATH}/api/plugins`, auth_middleware, plugins_router);
app.use(`${BASE_PATH}/api/providers`, auth_middleware, providers_router);
app.use(`${BASE_PATH}/api/channels/routing`, auth_middleware, channel_routing_router);
app.use(`${BASE_PATH}/api/admin-channels`, auth_middleware, admin_channels_router);
app.use(`${BASE_PATH}/api/storage`, auth_middleware, storage_router);
app.use(`${BASE_PATH}/api/file`, auth_middleware, file_router);
app.use(`${BASE_PATH}/api/templates`, auth_middleware, notification_templates_router);
app.use(`${BASE_PATH}/api/settings`, auth_middleware, settings_router);
app.use(`${BASE_PATH}/api/keys`, auth_middleware, api_keys_router);
app.post(`${BASE_PATH}/api/auth/login`, authRateLimiter);
app.post(`${BASE_PATH}/api/auth/setup`, authRateLimiter);
app.post(`${BASE_PATH}/api/auth/signup`, authRateLimiter);
app.use(`${BASE_PATH}/api/auth`, admin_auth_router);
app.use(`${BASE_PATH}/api/webhook`, webhook_router);

const start_server = async () => {
    try {
        // Fail startup immediately if JWT_SECRET is missing or insecure
        void env.JWT_SECRET;

        const db = await connectMongoDB();
        logger.success("Successfully connected to MongoDB");

        // 0. Initialize Dynamic Configuration & seed defaults into MongoDB
        await dynamicConfig.initialize(true);

        // 1. Connect Redis & initialize subscriber for plugins
        await connectRedis();
        await PluginSyncService.startSubscriber();
        NpmAuthService.registerSyncHandlers();
        await NpmAuthService.syncNpmrc();
        PluginManagerService.registerSyncHandlers();
        ProviderManagerService.registerSyncHandlers();
        ChannelRoutingService.registerSyncHandlers();

        // 2. Check if MongoDB has providers; if empty and YAML exists, migrate it
        await YamlMigrator.migrateYamlIfNeeded();

        // 3. Load provider plugins from MongoDB (metadata only for API server)
        logger.info('Loading plugins from MongoDB (metadata only)...');
        await loadProvidersFromDatabase({ initialize: false });

        // 4. Create Kafka topics dynamically from MongoDB channel routing
        const topics = await buildKafkaTopicsFromDatabase();
        await createTopics(topics);

        const server = http.createServer(app);
        server.keepAliveTimeout = 65000;
        server.headersTimeout = 66000;
        server.listen(env.PORT, () => logger.success(`Notification Service running at http://localhost:${env.PORT}${BASE_PATH}`));

        // 5. Start health probe server for Kubernetes
        probeServer = createHealthProbeServer({
            serviceName: 'api',
            readinessChecks: getApiReadinessChecks(),
            livenessChecks: getApiLivenessChecks()
        });
        await probeServer.start();

        const gracefulShutdown = async (err?: Error, reason?: string) => {
            if (isShuttingDown) return;
            isShuttingDown = true;
            setAppShuttingDown(true);
            logger.info(`Shutting down server (reason: ${reason ?? 'signal'})`);
            try {
                if (probeServer) {
                    await probeServer.stop();
                }
                if (server) {
                    await new Promise<void>((resolve) => {
                        server.close(() => {
                            logger.info('HTTP server closed');
                            resolve();
                        });
                    });
                }
                await ApiKeyUsageAggregator.flush();
                await PluginSyncService.stopSubscriber();
                await disconnectRedis();
                await db.disconnect();
            } catch (e) {
                logger.error('Error during graceful shutdown', e);
            } finally {
                process.exit(err ? 1 : 0);
            }
        };

        process.on('SIGTERM', () => void gracefulShutdown(undefined, 'SIGTERM'));
        process.on('SIGINT', () => void gracefulShutdown(undefined, 'SIGINT'));

        process.on('uncaughtException', (err) => {
            logger.error('Uncaught exception:', err);

            void AdminAlertService.sendAlert('service_health',
                `🔴 UNCAUGHT EXCEPTION IN API SERVER\n` +
                `Error: ${err instanceof Error ? err.message : String(err)}\n` +
                `Stack: ${err?.stack?.split('\n').slice(0, 3).join('\n') || "undefined"}\n` +
                `Action: Review error handling. Check for async operations without try-catch.`,
                { severity: 'critical' });

            void gracefulShutdown(err, 'uncaughtException');
        });

        process.on('unhandledRejection', (reason) => {
            logger.error('Unhandled rejection:', reason);

            void AdminAlertService.sendAlert('service_health',
                `🔴 UNHANDLED PROMISE REJECTION IN API SERVER\n` +
                `Reason: ${reason}\n` +
                `Action: Add .catch() handlers to promises. Review async/await error handling.`,
                { severity: 'critical' });

            void gracefulShutdown(undefined, 'unhandledRejection');
        });

        server.on('error', (err) => {
            logger.error('Server error:', err);
            void AdminAlertService.sendAlert('service_health',
                `🔴 API SERVER ERROR\n` +
                `Error: ${err.message}\n` +
                `Port: ${env.PORT}\n` +
                `Action: Check if port is in use. Review server logs for stack trace.`,
                { severity: 'critical' });
            void gracefulShutdown(err, 'serverError');
        });
    }
    catch (err) {
        logger.error(`Error in initializing api server:`, err);
        exit(1);
    }
}

await start_server();
