import { Router } from "express";
import { z } from "zod";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { authenticate } from "../../middleware/authenticate.js";
import { requirePermission } from "../../middleware/authorize.js";
import { ApiError } from "../../shared/errors.js";
import { withTenantTransaction } from "../../db/transaction.js";
import { writeAuditEvent } from "../../shared/audit.js";
import * as schema from "../../db/schema/index.js";
import { CONSENT_BASES, LEAD_STAGES, type RawLead } from "../../leados/types.js";
import { addActivity, hashSuppression, ingestLeads, rescoreLeads } from "../../leados/service/leads.service.js";
import { parseCsv, toCsv } from "../../leados/csv.js";
import { ctxOf, parse, pgGuard, uuidParam } from "./_helpers.js";

export const leadsRouter = Router();
leadsRouter.use(authenticate);

const listQuery = z.object({
  q: z.string().max(100).optional(),
  stage: z.enum(LEAD_STAGES).optional(),
  category: z.string().max(80).optional(),
  source: z.string().max(80).optional(),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  owner: z.union([z.literal("me"), z.literal("none"), z.string().uuid()]).optional(),
  sort: z.enum(["score", "created", "name"]).default("score"),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

const publicLead = (r: typeof schema.leads.$inferSelect) => {
  const { dedupeKeys: _d, ...rest } = r;
  return rest;
};

leadsRouter.get("/leads", requirePermission("lead:read"), async (req, res, next) => {
  try {
    const q = parse(listQuery, req.query);
    const { tenantId, actorId } = ctxOf(req);
    const out = await withTenantTransaction({ tenantId }, async (tx) => {
      const conds: (SQL | undefined)[] = [eq(schema.leads.tenantId, tenantId), isNull(schema.leads.archivedAt)];
      if (q.stage) conds.push(eq(schema.leads.stage, q.stage));
      if (q.category) conds.push(eq(schema.leads.category, q.category.toLowerCase()));
      if (q.source) conds.push(eq(schema.leads.primarySource, q.source));
      if (q.minScore != null) conds.push(gte(schema.leads.score, q.minScore));
      if (q.owner === "me") conds.push(eq(schema.leads.ownerId, actorId));
      else if (q.owner === "none") conds.push(isNull(schema.leads.ownerId));
      else if (q.owner) conds.push(eq(schema.leads.ownerId, q.owner));
      if (q.q) {
        const like = `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
        conds.push(or(ilike(schema.leads.name, like), ilike(schema.leads.email, like), ilike(schema.leads.domain, like), ilike(schema.leads.city, like), ilike(schema.leads.contactName, like)));
      }
      const where = and(...conds);
      const order = q.sort === "score" ? [desc(schema.leads.score), desc(schema.leads.createdAt)] : q.sort === "name" ? [asc(schema.leads.name)] : [desc(schema.leads.createdAt)];
      const [rows, [total]] = await Promise.all([
        tx.select().from(schema.leads).where(where).orderBy(...order).limit(q.limit).offset(q.offset),
        tx.select({ c: sql<number>`count(*)::int` }).from(schema.leads).where(where),
      ]);
      return { data: rows.map(publicLead), page: { limit: q.limit, offset: q.offset, total: total!.c } };
    });
    res.json(out);
  } catch (e) {
    next(e);
  }
});

const createBody = z.object({
  name: z.string().min(1).max(200),
  contactName: z.string().max(120).optional(),
  category: z.string().max(80).optional(),
  website: z.string().max(300).optional(),
  email: z.string().max(254).optional(),
  phone: z.string().max(40).optional(),
  country: z.string().length(2).optional(),
  city: z.string().max(100).optional(),
  address: z.string().max(300).optional(),
  notes: z.string().max(2000).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  consentBasis: z.enum(CONSENT_BASES).default("legitimate_interest"),
});

leadsRouter.post("/leads", requirePermission("lead:write"), async (req, res, next) => {
  try {
    const b = parse(createBody, req.body);
    const c = ctxOf(req);
    const raw: RawLead = { ...b, source: { connector: "manual", fetchedAt: new Date().toISOString() } };
    const out = await withTenantTransaction(c, async (tx) => {
      const stats = await ingestLeads(tx, c, [raw], { consent: { basis: b.consentBasis }, contactName: b.contactName, inbound: true, activityNote: "Added manually" });
      if (stats.suppressed) throw new ApiError(422, "UNPROCESSABLE", "This contact is on the suppression list");
      if (!stats.leadIds[0]) throw new ApiError(400, "BAD_REQUEST", "Lead could not be created");
      await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: "lead.create", entityType: "lead", entityId: stats.leadIds[0], requestId: c.requestId });
      const [row] = await tx.select().from(schema.leads).where(eq(schema.leads.id, stats.leadIds[0])).limit(1);
      return { lead: publicLead(row!), merged: stats.merged > 0 };
    });
    res.status(out.merged ? 200 : 201).json({ data: out.lead, meta: { merged: out.merged } });
  } catch (e) {
    next(e);
  }
});

leadsRouter.get("/leads/:id", requirePermission("lead:read"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const { tenantId } = ctxOf(req);
    const out = await withTenantTransaction({ tenantId }, async (tx) => {
      const [lead] = await tx.select().from(schema.leads).where(and(eq(schema.leads.id, id), eq(schema.leads.tenantId, tenantId))).limit(1);
      if (!lead) throw new ApiError(404, "NOT_FOUND", "Lead not found");
      const [activities, tasks, signals, enrollments] = await Promise.all([
        tx.select().from(schema.leadActivities).where(eq(schema.leadActivities.leadId, id)).orderBy(desc(schema.leadActivities.createdAt)).limit(100),
        tx.select().from(schema.leadTasks).where(eq(schema.leadTasks.leadId, id)).orderBy(asc(schema.leadTasks.doneAt), asc(schema.leadTasks.dueAt)),
        tx.select().from(schema.socialSignals).where(eq(schema.socialSignals.leadId, id)).orderBy(desc(schema.socialSignals.createdAt)).limit(50),
        tx.select().from(schema.sequenceEnrollments).where(eq(schema.sequenceEnrollments.leadId, id)),
      ]);
      return { ...publicLead(lead), activities, tasks, signals, enrollments };
    });
    res.json({ data: out });
  } catch (e) {
    next(e);
  }
});

const patchBody = z
  .object({
    stage: z.enum(LEAD_STAGES),
    ownerId: z.string().uuid().nullable(),
    tags: z.array(z.string().min(1).max(40)).max(20),
    notes: z.string().max(2000).nullable(),
    contactName: z.string().max(120).nullable(),
    doNotContact: z.boolean(),
  })
  .partial()
  .refine((o) => Object.keys(o).length > 0, "No changes");

leadsRouter.patch("/leads/:id", requirePermission("lead:write"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const b = parse(patchBody, req.body);
    const c = ctxOf(req);
    const out = await withTenantTransaction(c, async (tx) => {
      const [cur] = await tx.select().from(schema.leads).where(and(eq(schema.leads.id, id), eq(schema.leads.tenantId, c.tenantId))).limit(1);
      if (!cur) throw new ApiError(404, "NOT_FOUND", "Lead not found");
      if (b.ownerId) {
        const [m] = await tx.select({ id: schema.memberships.id }).from(schema.memberships).where(and(eq(schema.memberships.tenantId, c.tenantId), eq(schema.memberships.userId, b.ownerId))).limit(1);
        if (!m) throw new ApiError(400, "BAD_REQUEST", "Owner is not a member of this workspace");
      }
      try {
        await tx.update(schema.leads).set({ ...b, tags: b.tags?.map((t) => t.toLowerCase()), updatedAt: new Date() }).where(eq(schema.leads.id, id));
      } catch (e) {
        pgGuard(e);
      }
      if (b.stage && b.stage !== cur.stage) await addActivity(tx, c, id, "stage_change", `${cur.stage} → ${b.stage}`, { from: cur.stage, to: b.stage });
      if (b.doNotContact === true) {
        await tx.update(schema.sequenceEnrollments).set({ status: "stopped", stopReason: "do_not_contact" }).where(and(eq(schema.sequenceEnrollments.leadId, id), eq(schema.sequenceEnrollments.status, "active")));
        await addActivity(tx, c, id, "note", "Marked do-not-contact");
      }
      await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: "lead.update", entityType: "lead", entityId: id, detail: { fields: Object.keys(b) }, requestId: c.requestId });
      const [row] = await tx.select().from(schema.leads).where(eq(schema.leads.id, id)).limit(1);
      return publicLead(row!);
    });
    res.json({ data: out });
  } catch (e) {
    next(e);
  }
});

const activityBody = z.object({ type: z.enum(["note", "call", "email_reply", "meeting", "dm"]), body: z.string().min(1).max(2000) });

leadsRouter.post("/leads/:id/activities", requirePermission("lead:write"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const b = parse(activityBody, req.body);
    const c = ctxOf(req);
    await withTenantTransaction(c, async (tx) => {
      const [lead] = await tx.select({ id: schema.leads.id, stage: schema.leads.stage }).from(schema.leads).where(and(eq(schema.leads.id, id), eq(schema.leads.tenantId, c.tenantId))).limit(1);
      if (!lead) throw new ApiError(404, "NOT_FOUND", "Lead not found");
      await addActivity(tx, c, id, b.type, b.body);
      if (b.type === "email_reply" || b.type === "dm") {
        await tx.update(schema.sequenceEnrollments).set({ status: "stopped", stopReason: "replied" }).where(and(eq(schema.sequenceEnrollments.leadId, id), eq(schema.sequenceEnrollments.status, "active")));
        if (lead.stage === "new" || lead.stage === "contacted") await tx.update(schema.leads).set({ stage: "engaged", updatedAt: new Date() }).where(eq(schema.leads.id, id));
      }
    });
    res.status(201).json({ data: { ok: true } });
  } catch (e) {
    next(e);
  }
});

const taskBody = z.object({ title: z.string().min(1).max(200), dueAt: z.string().datetime().optional(), kind: z.enum(["task", "call", "email", "dm"]).default("task"), body: z.string().max(2000).optional() });

leadsRouter.post("/leads/:id/tasks", requirePermission("lead:write"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const b = parse(taskBody, req.body);
    const c = ctxOf(req);
    const row = await withTenantTransaction(c, async (tx) => {
      const [lead] = await tx.select({ id: schema.leads.id }).from(schema.leads).where(and(eq(schema.leads.id, id), eq(schema.leads.tenantId, c.tenantId))).limit(1);
      if (!lead) throw new ApiError(404, "NOT_FOUND", "Lead not found");
      const [t] = await tx.insert(schema.leadTasks).values({ tenantId: c.tenantId, leadId: id, title: b.title, kind: b.kind, body: b.body ?? null, dueAt: b.dueAt ? new Date(b.dueAt) : null, assigneeId: c.actorId }).returning();
      return t;
    });
    res.status(201).json({ data: row });
  } catch (e) {
    next(e);
  }
});

leadsRouter.get("/tasks", requirePermission("lead:read"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const done = req.query.done === "true";
    const rows = await withTenantTransaction(c, (tx) =>
      tx
        .select({ task: schema.leadTasks, leadName: schema.leads.name })
        .from(schema.leadTasks)
        .innerJoin(schema.leads, eq(schema.leads.id, schema.leadTasks.leadId))
        .where(and(eq(schema.leadTasks.tenantId, c.tenantId), done ? sql`${schema.leadTasks.doneAt} is not null` : isNull(schema.leadTasks.doneAt)))
        .orderBy(asc(schema.leadTasks.dueAt))
        .limit(200),
    );
    res.json({ data: rows.map((r) => ({ ...r.task, leadName: r.leadName })) });
  } catch (e) {
    next(e);
  }
});

leadsRouter.post("/tasks/:id/complete", requirePermission("lead:write"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const c = ctxOf(req);
    await withTenantTransaction(c, async (tx) => {
      const [t] = await tx.update(schema.leadTasks).set({ doneAt: new Date() }).where(and(eq(schema.leadTasks.id, id), eq(schema.leadTasks.tenantId, c.tenantId))).returning();
      if (!t) throw new ApiError(404, "NOT_FOUND", "Task not found");
      await addActivity(tx, c, t.leadId, "task_done", t.title);
    });
    res.json({ data: { ok: true } });
  } catch (e) {
    next(e);
  }
});

leadsRouter.post("/leads/:id/rescore", requirePermission("lead:write"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const c = ctxOf(req);
    const row = await withTenantTransaction(c, async (tx) => {
      await rescoreLeads(tx, c.tenantId, [id]);
      const [r] = await tx.select().from(schema.leads).where(and(eq(schema.leads.id, id), eq(schema.leads.tenantId, c.tenantId))).limit(1);
      if (!r) throw new ApiError(404, "NOT_FOUND", "Lead not found");
      return publicLead(r);
    });
    res.json({ data: row });
  } catch (e) {
    next(e);
  }
});

/** Round-robin unowned leads (score ≥ minScore) across reps/managers/admins. */
leadsRouter.post("/leads/auto-assign", requirePermission("lead:write"), async (req, res, next) => {
  try {
    const { minScore } = parse(z.object({ minScore: z.number().int().min(0).max(100).default(50) }), req.body ?? {});
    const c = ctxOf(req);
    const n = await withTenantTransaction(c, async (tx) => {
      const members = await tx.select({ userId: schema.memberships.userId }).from(schema.memberships).where(and(eq(schema.memberships.tenantId, c.tenantId), inArray(schema.memberships.role, ["rep", "manager", "admin"]))).orderBy(asc(schema.memberships.createdAt), asc(schema.memberships.userId));
      if (!members.length) return 0;
      const load = new Map<string, number>(members.map((m) => [m.userId, 0]));
      const counts = await tx.select({ o: schema.leads.ownerId, c: sql<number>`count(*)::int` }).from(schema.leads).where(and(eq(schema.leads.tenantId, c.tenantId), inArray(schema.leads.stage, ["new", "contacted", "engaged", "qualified"]))).groupBy(schema.leads.ownerId);
      for (const r of counts) if (r.o && load.has(r.o)) load.set(r.o, r.c);
      const unowned = await tx.select({ id: schema.leads.id }).from(schema.leads).where(and(eq(schema.leads.tenantId, c.tenantId), isNull(schema.leads.ownerId), isNull(schema.leads.archivedAt), gte(schema.leads.score, minScore))).orderBy(desc(schema.leads.score)).limit(200);
      for (const l of unowned) {
        const [owner] = [...load.entries()].sort((a, b) => a[1] - b[1])[0]!;
        await tx.update(schema.leads).set({ ownerId: owner }).where(eq(schema.leads.id, l.id));
        await addActivity(tx, c, l.id, "assigned", "Auto-assigned (round-robin)", { ownerId: owner });
        load.set(owner, load.get(owner)! + 1);
      }
      return unowned.length;
    });
    res.json({ data: { assigned: n } });
  } catch (e) {
    next(e);
  }
});

/**
 * DELETE /leads/:id           → archive (reversible)
 * DELETE /leads/:id?erase=true → GDPR/DSAR erasure: hard delete + suppression hashes so it never comes back.
 */
leadsRouter.delete("/leads/:id", requirePermission("lead:delete"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const erase = req.query.erase === "true";
    const c = ctxOf(req);
    await withTenantTransaction(c, async (tx) => {
      const [l] = await tx.select().from(schema.leads).where(and(eq(schema.leads.id, id), eq(schema.leads.tenantId, c.tenantId))).limit(1);
      if (!l) throw new ApiError(404, "NOT_FOUND", "Lead not found");
      if (erase) {
        const sup: Array<{ kind: "email" | "phone" | "domain"; h: string }> = [];
        if (l.email) sup.push({ kind: "email", h: hashSuppression("email", l.email) });
        if (l.phone) sup.push({ kind: "phone", h: hashSuppression("phone", l.phone) });
        for (const s of sup) await tx.insert(schema.suppressions).values({ tenantId: c.tenantId, kind: s.kind, valueHash: s.h, reason: "erasure_request" }).onConflictDoNothing();
        await tx.delete(schema.leads).where(eq(schema.leads.id, id));
      } else {
        await tx.update(schema.leads).set({ archivedAt: new Date() }).where(eq(schema.leads.id, id));
      }
      await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: erase ? "lead.erase" : "lead.archive", entityType: "lead", entityId: id, requestId: c.requestId });
    });
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});

const importBody = z.object({
  csv: z.string().min(1).max(2_000_000),
  /** target field -> CSV header name */
  mapping: z.record(z.string(), z.string()).default({}),
  consentBasis: z.enum(CONSENT_BASES).default("legitimate_interest"),
  defaultCountry: z.string().length(2).optional(),
  tags: z.array(z.string().max(40)).max(10).optional(),
  dryRun: z.boolean().default(false),
});

const IMPORT_FIELDS = ["name", "contactName", "category", "website", "email", "phone", "address", "city", "region", "country", "notes"] as const;

leadsRouter.post("/leads/import", requirePermission("lead:write"), async (req, res, next) => {
  try {
    const b = parse(importBody, req.body);
    const c = ctxOf(req);
    let table: string[][];
    try {
      table = parseCsv(b.csv, 2000);
    } catch (e) {
      throw new ApiError(400, "BAD_REQUEST", e instanceof Error ? e.message : "Invalid CSV");
    }
    const [header, ...rows] = table;
    if (!header || !rows.length) throw new ApiError(400, "BAD_REQUEST", "CSV needs a header row and at least one data row");
    const idx = (field: string) => {
      const col = (b.mapping[field] ?? field).trim().toLowerCase();
      return header.findIndex((h) => h.trim().toLowerCase() === col);
    };
    const cols = Object.fromEntries(IMPORT_FIELDS.map((f) => [f, idx(f)])) as Record<(typeof IMPORT_FIELDS)[number], number>;
    if (cols.name < 0) throw new ApiError(400, "BAD_REQUEST", "No column mapped to `name`", { headers: header });
    const now = new Date().toISOString();
    const leads = rows.map((r, i): RawLead & { contactName?: string } => {
      const g = (f: (typeof IMPORT_FIELDS)[number]) => (cols[f] >= 0 ? r[cols[f]]?.trim() || undefined : undefined);
      return { name: g("name") ?? "", category: g("category"), website: g("website"), email: g("email"), phone: g("phone"), address: g("address"), city: g("city"), region: g("region"), country: g("country") ?? b.defaultCountry, notes: g("notes"), source: { connector: "import:csv", externalId: `row-${i + 2}`, fetchedAt: now } };
    });
    const out = await withTenantTransaction(c, async (tx) => {
      const stats = await ingestLeads(tx, c, leads, { consent: { basis: b.consentBasis }, tags: b.tags, inbound: true, activityNote: "Imported from CSV" });
      if (b.dryRun) throw Object.assign(new Error("dry-run"), { stats });
      await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: "lead.import", entityType: "lead", detail: { rows: rows.length, ...stats, leadIds: undefined }, requestId: c.requestId });
      return stats;
    }).catch((e) => {
      if (e instanceof Error && e.message === "dry-run") return (e as unknown as { stats: Awaited<ReturnType<typeof ingestLeads>> }).stats;
      throw e;
    });
    res.json({ data: { rows: rows.length, created: out.created, merged: out.merged, suppressed: out.suppressed, skipped: out.skipped, dryRun: b.dryRun } });
  } catch (e) {
    next(e);
  }
});

leadsRouter.get("/leads-export.csv", requirePermission("lead:read"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const rows = await withTenantTransaction(c, (tx) => tx.select().from(schema.leads).where(and(eq(schema.leads.tenantId, c.tenantId), isNull(schema.leads.archivedAt), eq(schema.leads.doNotContact, false))).orderBy(desc(schema.leads.score)).limit(5000));
    const csv = toCsv(
      ["name", "contact_name", "category", "stage", "score", "grade", "email", "phone", "website", "city", "country", "source", "consent_basis", "tags"],
      rows.map((r) => [r.name, r.contactName, r.category, r.stage, r.score, r.grade, r.email, r.phone, r.website, r.city, r.country, r.primarySource, r.consentBasis, r.tags.join(";")]),
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="leads.csv"');
    res.send(csv);
  } catch (e) {
    next(e);
  }
});
