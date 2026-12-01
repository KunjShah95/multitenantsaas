import { Router } from "express";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { authenticate } from "../../middleware/authenticate.js";
import { requirePermission } from "../../middleware/authorize.js";
import { withTenantTransaction } from "../../db/transaction.js";
import * as schema from "../../db/schema/index.js";
import { LEAD_STAGES } from "../../leados/types.js";
import { ctxOf } from "./_helpers.js";

export const insightsRouter = Router();
insightsRouter.use(authenticate);

insightsRouter.get("/insights/overview", requirePermission("report:view"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const L = schema.leads;
    const base = and(eq(L.tenantId, c.tenantId), isNull(L.archivedAt));
    const since = new Date(Date.now() - 29 * 86_400_000);
    const data = await withTenantTransaction(c, async (tx) => {
      const [stages, sources, categories, buckets, daily, totals, signals, forms, tasks] = await Promise.all([
        tx.select({ k: L.stage, c: sql<number>`count(*)::int` }).from(L).where(base).groupBy(L.stage),
        tx.select({ k: L.primarySource, c: sql<number>`count(*)::int`, avg: sql<number>`round(avg(${L.score}))::int` }).from(L).where(base).groupBy(L.primarySource).orderBy(desc(sql`count(*)`)).limit(10),
        tx.select({ k: L.category, c: sql<number>`count(*)::int` }).from(L).where(and(base, sql`${L.category} is not null`)).groupBy(L.category).orderBy(desc(sql`count(*)`)).limit(10),
        tx.select({ k: L.grade, c: sql<number>`count(*)::int` }).from(L).where(base).groupBy(L.grade),
        tx.select({ d: sql<string>`to_char(date_trunc('day', ${L.createdAt}), 'YYYY-MM-DD')`, c: sql<number>`count(*)::int` }).from(L).where(and(base, gte(L.createdAt, since))).groupBy(sql`1`).orderBy(sql`1`),
        tx.select({ total: sql<number>`count(*)::int`, avg: sql<number>`coalesce(round(avg(${L.score}))::int, 0)`, withEmail: sql<number>`count(${L.email})::int`, withPhone: sql<number>`count(${L.phone})::int`, unowned: sql<number>`count(*) filter (where ${L.ownerId} is null)::int`, dnc: sql<number>`count(*) filter (where ${L.doNotContact})::int` }).from(L).where(base),
        tx.select({ c: sql<number>`count(*) filter (where ${schema.socialSignals.status}='new')::int`, hot: sql<number>`count(*) filter (where ${schema.socialSignals.status}='new' and ${schema.socialSignals.intent} >= 70)::int` }).from(schema.socialSignals).where(eq(schema.socialSignals.tenantId, c.tenantId)),
        tx.select({ id: schema.captureForms.id, name: schema.captureForms.name, kind: schema.captureForms.kind, submissions: schema.captureForms.submissionCount }).from(schema.captureForms).where(eq(schema.captureForms.tenantId, c.tenantId)),
        tx.select({ open: sql<number>`count(*) filter (where ${schema.leadTasks.doneAt} is null)::int`, overdue: sql<number>`count(*) filter (where ${schema.leadTasks.doneAt} is null and ${schema.leadTasks.dueAt} < now())::int` }).from(schema.leadTasks).where(eq(schema.leadTasks.tenantId, c.tenantId)),
      ]);
      const stageMap = new Map(stages.map((s) => [s.k, s.c]));
      return {
        totals: totals[0],
        funnel: LEAD_STAGES.map((s) => ({ stage: s, count: stageMap.get(s) ?? 0 })),
        sources,
        categories,
        grades: ["A", "B", "C", "D"].map((g) => ({ grade: g, count: buckets.find((b) => b.k === g)?.c ?? 0 })),
        daily,
        signals: signals[0],
        forms,
        tasks: tasks[0],
      };
    });
    res.json({ data });
  } catch (e) {
    next(e);
  }
});

insightsRouter.get("/audit", requirePermission("org:manage"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const rows = await withTenantTransaction(c, (tx) => tx.select().from(schema.auditEvents).where(eq(schema.auditEvents.tenantId, c.tenantId)).orderBy(desc(schema.auditEvents.createdAt)).limit(100));
    res.json({ data: rows });
  } catch (e) {
    next(e);
  }
});
