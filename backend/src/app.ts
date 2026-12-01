import express, { type Request } from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import { logger } from "./shared/logger.js";
import { requestIdMiddleware } from "./shared/requestId.js";
import { errorMiddleware, notFoundHandler } from "./shared/errors.js";
import { mountHealthRoutes } from "./app/health.js";
import { getEnv } from "./config/env.js";
import { authRouter, meRouter } from "./api/v1/auth.routes.js";
import { leadsRouter } from "./api/v1/leads.routes.js";
import { finderRouter } from "./api/v1/finder.routes.js";
import { captureAdminRouter, publicRouter } from "./api/v1/capture.routes.js";
import { outreachRouter, complianceRouter } from "./api/v1/outreach.routes.js";
import { insightsRouter } from "./api/v1/insights.routes.js";
import { eventsRouter } from "./api/v1/events.routes.js";
import { openapiRouter } from "./openapi/endpoint.js";

export function createApp() {
  const env = getEnv();
  const app = express();

  // Request ID must be first so all logs/errors have it
  app.use(requestIdMiddleware);

  // Security headers
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // Structured HTTP logs (redacts secrets via logger config)
   
  app.use(
    (pinoHttp as unknown as (opts: any) => any)({
      logger,
      customProps: (req: Request) => ({
        requestId: (req as unknown as { requestId: string }).requestId,
      }),
    }),
  );

  // Public capture endpoints: open CORS, own body parsers, per-IP rate limits (see capture.routes.ts)
  app.use("/api/v1/public", publicRouter);

  app.use(
    cors({
      origin: (origin, cb) => {
        const allow = [env.APP_ORIGIN, env.PORTAL_ORIGIN];
        if (!origin || allow.includes(origin)) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));

  // Foundation probes
  mountHealthRoutes(app);

  // v1 API — auth & tenancy foundation
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/me", meRouter);

  // v1 API — LeadOS domain (all tenant-scoped, RBAC-guarded)
  app.use("/api/v1", leadsRouter);
  app.use("/api/v1", finderRouter);
  app.use("/api/v1", captureAdminRouter);
  app.use("/api/v1", outreachRouter);
  app.use("/api/v1", complianceRouter);
  app.use("/api/v1", insightsRouter);
  app.use("/api/v1", eventsRouter);

  // Phase 10 — OpenAPI spec and Swagger UI (unauthenticated, read-only)
  app.use("/api/v1", openapiRouter);

  // 404 for unknown routes — single error envelope
  app.use(notFoundHandler);

  // Central error serializer — must be last
  app.use(errorMiddleware);

  return app;
}
