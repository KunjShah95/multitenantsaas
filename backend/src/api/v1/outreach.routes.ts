import { Router } from "express";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { authenticate } from "../../middleware/authenticate.js";
import { requirePermission } from "../../middleware/authorize.js";
import { ApiError } from "../../shared/errors.js";
import { apiRateLimiter } from "../../shared/rateLimiter.js";
import { getEnv } from "../../config/env.js";
import { withTenantTransaction } from "../../db/transaction.js";
import { writeAuditEvent } from "../../shared/audit.js";
import * as schema from "../../db/schema/index.js";
import { enrollLead, runDueEnrollments, stepsSchema } from "../../leados/service/outreach.service.js";
import { hashSuppression } from "../../leados/service/leads.service.js";
import { ctxOf, parse, pgGuard, uuidParam } from "./_helpers.js";

export const outreachRouter = Router();
outreachRouter.use(authenticate);

const seqBody = z.object({ name: z.string().min(1).max(80), steps: stepsSchema, active: z.boolean().default(true) });

outreachRouter.get("/sequences", requirePermission("lead:read"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const rows = await withTenantTransaction(c, async (tx) => {
      const seqs = await tx.select().from(schema.sequences).where(eq(schema.sequences.tenantId, c.tenantId)).orderBy(desc(schema.sequences.createdAt));
      const counts = await tx.select({ id: schema.sequenceEnrollments.sequenceId, status: schema.sequenceEnrollments.status, c: sql<number>`count(*)::int` }).from(schema.sequenceEnrollments).where(eq(schema.sequenceEnrollments.tenantId, c.tenantId)).groupBy(schema.sequenceEnrollments.sequenceId, schema.sequenceEnrollments.status);
      return seqs.map((s) => ({ ...s, enrollments: Object.fromEntries(counts.filter((x) => x.id === s.id).map((x) => [x.status, x.c])) }));
    });
    res.json({ data: rows });
  } catch (e) {
    next(e);
  }
});

outreachRouter.post("/sequences", requirePermission("outreach:manage"), async (req, res, next) => {
  try {
    const b = parse(seqBody, req.body);
    const c = ctxOf(req);
    const row = await withTenantTransaction(c, async (tx) => {
      try {
        const [r] = await tx.insert(schema.sequences).values({ tenantId: c.tenantId, ...b }).returning();
        await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: "sequence.create", entityType: "sequence", entityId: r!.id, requestId: c.requestId });
        return r;
      } catch (e) {
        pgGuard(e);
      }
    });
    res.status(201).json({ data: row });
  } catch (e) {
    next(e);
  }
});

outreachRouter.put("/sequences/:id", requirePermission("outreach:manage"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const b = parse(seqBody, req.body);
    const c = ctxOf(req);
    const row = await withTenantTransaction(c, async (tx) => {
      try {
        const [r] = await tx.update(schema.sequences).set(b).where(and(eq(schema.sequences.id, id), eq(schema.sequences.tenantId, c.tenantId))).returning();
        if (!r) throw new ApiError(404, "NOT_FOUND", "Sequence not found");
        return r;
      } catch (e) {
        if (e instanceof ApiError) throw e;
        pgGuard(e);
      }
    });
    res.json({ data: row });
  } catch (e) {
    next(e);
  }
});

outreachRouter.delete("/sequences/:id", requirePermission("outreach:manage"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const c = ctxOf(req);
    await withTenantTransaction(c, async (tx) => {
      const r = await tx.delete(schema.sequences).where(and(eq(schema.sequences.id, id), eq(schema.sequences.tenantId, c.tenantId))).returning({ id: schema.sequences.id });
      if (!r.length) throw new ApiError(404, "NOT_FOUND", "Sequence not found");
    });
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});

outreachRouter.post("/leads/:id/enroll", requirePermission("outreach:manage"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const { sequenceId } = parse(z.object({ sequenceId: z.string().uuid() }), req.body);
    const c = ctxOf(req);
    const ok = await withTenantTransaction(c, async (tx) => {
      try {
        return await enrollLead(tx, c, id, sequenceId);
      } catch (e) {
        throw new ApiError(422, "UNPROCESSABLE", e instanceof Error ? e.message : "Cannot enroll");
      }
    });
    res.status(ok ? 201 : 200).json({ data: { enrolled: ok } });
  } catch (e) {
    next(e);
  }
});

/** Process due steps now. In production call this from a scheduler (cron / queue worker). */
outreachRouter.post("/outreach/run-due", apiRateLimiter, requirePermission("outreach:manage"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const stats = await withTenantTransaction(c, (tx) => runDueEnrollments(tx, c, { publicApi: process.env.PUBLIC_API_URL ?? `http://localhost:${getEnv().PORT}`, pepper: getEnv().SESSION_PEPPER ?? "" }));
    res.json({ data: stats });
  } catch (e) {
    next(e);
  }
});

// ── Compliance: suppression list ───────────────────────────────────────────────
export const complianceRouter = Router();
complianceRouter.use(authenticate);

complianceRouter.get("/compliance/suppressions", requirePermission("lead:read"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const rows = await withTenantTransaction(c, (tx) => tx.select({ id: schema.suppressions.id, kind: schema.suppressions.kind, reason: schema.suppressions.reason, createdAt: schema.suppressions.createdAt, ref: sql<string>`left(${schema.suppressions.valueHash}, 8)` }).from(schema.suppressions).where(eq(schema.suppressions.tenantId, c.tenantId)).orderBy(desc(schema.suppressions.createdAt)).limit(500));
    res.json({ data: rows });
  } catch (e) {
    next(e);
  }
});

const supBody = z.object({ kind: z.enum(["email", "domain", "phone"]), value: z.string().min(3).max(254), reason: z.string().max(80).default("manual") });

/** Values are stored only as SHA-256 hashes: we can block a contact without keeping their data. */
complianceRouter.post("/compliance/suppressions", requirePermission("compliance:manage"), async (req, res, next) => {
  try {
    const b = parse(supBody, req.body);
    const c = ctxOf(req);
    await withTenantTransaction(c, async (tx) => {
      await tx.insert(schema.suppressions).values({ tenantId: c.tenantId, kind: b.kind, valueHash: hashSuppression(b.kind, b.value), reason: b.reason }).onConflictDoNothing();
      // Also halt anything already in flight for matching leads.
      const col = b.kind === "email" ? schema.leads.email : b.kind === "domain" ? schema.leads.domain : schema.leads.phone;
      const hit = await tx.update(schema.leads).set({ doNotContact: true }).where(and(eq(schema.leads.tenantId, c.tenantId), eq(col, b.value.trim().toLowerCase()))).returning({ id: schema.leads.id });
      for (const l of hit) await tx.update(schema.sequenceEnrollments).set({ status: "stopped", stopReason: "suppressed" }).where(and(eq(schema.sequenceEnrollments.leadId, l.id), eq(schema.sequenceEnrollments.status, "active")));
      await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: "suppression.add", entityType: "suppression", detail: { kind: b.kind, reason: b.reason }, requestId: c.requestId });
    });
    res.status(201).json({ data: { ok: true } });
  } catch (e) {
    next(e);
  }
});

complianceRouter.delete("/compliance/suppressions/:id", requirePermission("compliance:manage"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const c = ctxOf(req);
    await withTenantTransaction(c, async (tx) => {
      const r = await tx.delete(schema.suppressions).where(and(eq(schema.suppressions.id, id), eq(schema.suppressions.tenantId, c.tenantId))).returning({ id: schema.suppressions.id });
      if (!r.length) throw new ApiError(404, "NOT_FOUND", "Not found");
      await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: "suppression.remove", entityType: "suppression", entityId: id, requestId: c.requestId });
    });
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});
