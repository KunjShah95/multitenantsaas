import express, { Router } from "express";
import cors from "cors";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { authenticate } from "../../middleware/authenticate.js";
import { requirePermission } from "../../middleware/authorize.js";
import { ApiError } from "../../shared/errors.js";
import { captureRateLimiter } from "../../shared/rateLimiter.js";
import { getDb } from "../../db/connection.js";
import { getEnv } from "../../config/env.js";
import { withTenantTransaction } from "../../db/transaction.js";
import { writeAuditEvent } from "../../shared/audit.js";
import * as schema from "../../db/schema/index.js";
import { CaptureError, DEFAULT_FIELDS, buildEmbedSnippet, formFieldSchema, newPublicKey, newWebhookSecret, normalizeWebhookPayload, submissionToLead, validateSubmission, verifySignature, verifyUnsubscribe, type FormField } from "../../leados/capture.js";
import { addActivity, hashSuppression, ingestLeads } from "../../leados/service/leads.service.js";
import { enrollLead } from "../../leados/service/outreach.service.js";
import { ctxOf, parse, pgGuard, uuidParam } from "./_helpers.js";

const apiBase = () => process.env.PUBLIC_API_URL ?? `http://localhost:${getEnv().PORT}`;

// ── Authenticated management ───────────────────────────────────────────────────
export const captureAdminRouter = Router();
captureAdminRouter.use(authenticate);

const formBody = z.object({
  name: z.string().min(1).max(80),
  kind: z.enum(["form", "webhook"]).default("form"),
  fields: z.array(formFieldSchema).min(1).max(15).default(DEFAULT_FIELDS),
  consentText: z.string().max(500).nullable().optional(),
  successMessage: z.string().max(200).optional(),
  allowedOrigins: z.array(z.string().url().max(200)).max(10).default([]),
  tags: z.array(z.string().max(40)).max(10).default([]),
  sequenceId: z.string().uuid().nullable().optional(),
  active: z.boolean().optional(),
});

type FormRow = typeof schema.captureForms.$inferSelect;
const present = (f: FormRow, key: { publicKey: string; webhookSecret: string }) => ({
  ...f,
  publicKey: key.publicKey,
  webhookSecret: key.webhookSecret,
  webhookUrl: `${apiBase()}/api/v1/public/webhooks/${key.publicKey}`,
  snippet: f.kind === "form" ? buildEmbedSnippet(apiBase(), key.publicKey, f.fields as FormField[], f.consentText, f.successMessage) : null,
});

captureAdminRouter.get("/capture/forms", requirePermission("capture:manage"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const rows = await withTenantTransaction(c, async (tx) => {
      const forms = await tx.select().from(schema.captureForms).where(eq(schema.captureForms.tenantId, c.tenantId)).orderBy(desc(schema.captureForms.createdAt));
      const keys = await tx.select().from(schema.captureKeys).where(eq(schema.captureKeys.tenantId, c.tenantId));
      return forms.map((f) => present(f, keys.find((k) => k.formId === f.id) ?? { publicKey: "", webhookSecret: "" }));
    });
    res.json({ data: rows });
  } catch (e) {
    next(e);
  }
});

captureAdminRouter.post("/capture/forms", requirePermission("capture:manage"), async (req, res, next) => {
  try {
    const b = parse(formBody, req.body);
    const c = ctxOf(req);
    const out = await withTenantTransaction(c, async (tx) => {
      try {
        const [f] = await tx.insert(schema.captureForms).values({ tenantId: c.tenantId, name: b.name, kind: b.kind, fields: b.fields, consentText: b.consentText ?? null, successMessage: b.successMessage ?? "Thanks! We'll be in touch.", allowedOrigins: b.allowedOrigins, tags: b.tags, sequenceId: b.sequenceId ?? null }).returning();
        const key = { publicKey: newPublicKey(), webhookSecret: newWebhookSecret() };
        await tx.insert(schema.captureKeys).values({ ...key, tenantId: c.tenantId, formId: f!.id });
        await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: "capture.create", entityType: "capture_form", entityId: f!.id, requestId: c.requestId });
        return present(f!, key);
      } catch (e) {
        pgGuard(e);
      }
    });
    res.status(201).json({ data: out });
  } catch (e) {
    next(e);
  }
});

captureAdminRouter.patch("/capture/forms/:id", requirePermission("capture:manage"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const b = parse(formBody.partial(), req.body);
    const c = ctxOf(req);
    const out = await withTenantTransaction(c, async (tx) => {
      try {
        const [f] = await tx.update(schema.captureForms).set({ ...b, consentText: b.consentText ?? undefined, sequenceId: b.sequenceId === undefined ? undefined : b.sequenceId }).where(and(eq(schema.captureForms.id, id), eq(schema.captureForms.tenantId, c.tenantId))).returning();
        if (!f) throw new ApiError(404, "NOT_FOUND", "Form not found");
        const [key] = await tx.select().from(schema.captureKeys).where(eq(schema.captureKeys.formId, id)).limit(1);
        return present(f, key ?? { publicKey: "", webhookSecret: "" });
      } catch (e) {
        if (e instanceof ApiError) throw e;
        pgGuard(e);
      }
    });
    res.json({ data: out });
  } catch (e) {
    next(e);
  }
});

captureAdminRouter.delete("/capture/forms/:id", requirePermission("capture:manage"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const c = ctxOf(req);
    await withTenantTransaction(c, async (tx) => {
      const r = await tx.delete(schema.captureForms).where(and(eq(schema.captureForms.id, id), eq(schema.captureForms.tenantId, c.tenantId))).returning({ id: schema.captureForms.id });
      if (!r.length) throw new ApiError(404, "NOT_FOUND", "Form not found");
    });
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});

// ── Public (unauthenticated) endpoints ─────────────────────────────────────────
export const publicRouter = Router();
publicRouter.use(cors({ origin: "*", methods: ["GET", "POST", "OPTIONS"], allowedHeaders: ["Content-Type", "X-LeadOS-Signature"], maxAge: 600 }));

async function resolveKey(publicKey: string) {
  if (!/^pk_[A-Za-z0-9_-]{10,40}$/.test(publicKey)) throw new ApiError(404, "NOT_FOUND", "Unknown form");
  const [key] = await getDb().select().from(schema.captureKeys).where(eq(schema.captureKeys.publicKey, publicKey)).limit(1);
  if (!key) throw new ApiError(404, "NOT_FOUND", "Unknown form");
  return key;
}

async function loadForm(key: { tenantId: string; formId: string }) {
  const form = await withTenantTransaction({ tenantId: key.tenantId }, async (tx) => (await tx.select().from(schema.captureForms).where(eq(schema.captureForms.id, key.formId)).limit(1))[0]);
  if (!form || !form.active) throw new ApiError(404, "NOT_FOUND", "Unknown form");
  return form;
}

publicRouter.get("/forms/:key", captureRateLimiter, async (req, res, next) => {
  try {
    const key = await resolveKey(String(req.params.key));
    const f = await loadForm(key);
    if (f.kind !== "form") throw new ApiError(404, "NOT_FOUND", "Unknown form");
    res.json({ data: { name: f.name, fields: f.fields, consentText: f.consentText, successMessage: f.successMessage } });
  } catch (e) {
    next(e);
  }
});

const originOk = (allowed: string[], origin: string | undefined) => !allowed.length || (!!origin && allowed.includes(origin));

async function captureLead(key: { tenantId: string; formId: string }, form: typeof schema.captureForms.$inferSelect, lead: ReturnType<typeof submissionToLead>, opts: { consentGiven: boolean; consentText: string | null; attribution: Record<string, unknown>; requestId: string }) {
  const c = { tenantId: key.tenantId, requestId: opts.requestId };
  return withTenantTransaction(c, async (tx) => {
    const stats = await ingestLeads(tx, c, [lead.lead], {
      consent: opts.consentGiven ? { basis: "consent", text: opts.consentText } : { basis: "legitimate_interest" },
      tags: form.tags,
      contactName: lead.contactName,
      attribution: opts.attribution,
      inbound: true,
      activityNote: `Captured via "${form.name}"`,
    });
    await tx.update(schema.captureForms).set({ submissionCount: sql`${schema.captureForms.submissionCount} + 1` }).where(eq(schema.captureForms.id, form.id));
    const leadId = stats.leadIds[0];
    if (leadId) {
      await addActivity(tx, c, leadId, "capture", `Submitted "${form.name}"`, { attribution: opts.attribution });
      if (form.sequenceId) await enrollLead(tx, c, leadId, form.sequenceId).catch(() => undefined);
    }
    return stats;
  });
}

const ATTR_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
function attribution(body: Record<string, unknown>, req: express.Request) {
  const utm = body.utm && typeof body.utm === "object" ? (body.utm as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const k of ATTR_KEYS) if (typeof utm[k] === "string") out[k] = String(utm[k]).slice(0, 100);
  if (typeof body.page === "string") out.page = body.page.slice(0, 300);
  const ref = req.get("referer");
  if (ref) out.referrer = ref.slice(0, 300);
  return out;
}

publicRouter.post("/forms/:key/submit", captureRateLimiter, express.json({ limit: "20kb" }), async (req, res, next) => {
  try {
    const key = await resolveKey(String(req.params.key));
    const form = await loadForm(key);
    if (form.kind !== "form") throw new ApiError(404, "NOT_FOUND", "Unknown form");
    if (!originOk(form.allowedOrigins, req.get("origin"))) throw new ApiError(403, "FORBIDDEN", "Origin not allowed for this form");
    const body = (req.body ?? {}) as Record<string, unknown>;
    // Honeypot: bots fill hidden fields. Pretend success, store nothing.
    if (typeof body._hp === "string" && body._hp.trim()) return void res.status(200).json({ data: { ok: true } });
    let values: Record<string, string>;
    try {
      values = validateSubmission(form.fields as FormField[], body);
    } catch (e) {
      if (e instanceof CaptureError) throw new ApiError(422, "UNPROCESSABLE", e.message, { field: e.field });
      throw e;
    }
    if (form.consentText && body.consent !== true) throw new ApiError(422, "UNPROCESSABLE", "Please accept the consent statement", { field: "consent" });
    const lead = submissionToLead(values, "capture:form", { url: typeof body.page === "string" ? body.page.slice(0, 300) : undefined, nowIso: new Date().toISOString() });
    await captureLead(key, form, lead, { consentGiven: !!form.consentText, consentText: form.consentText, attribution: attribution(body, req), requestId: (req as unknown as { requestId: string }).requestId });
    res.status(201).json({ data: { ok: true, message: form.successMessage } });
  } catch (e) {
    next(e);
  }
});

/** Inbound webhooks (social lead ads, Zapier, your own backend). HMAC-SHA256 over the raw body. */
publicRouter.post("/webhooks/:key", captureRateLimiter, express.raw({ type: "*/*", limit: "100kb" }), async (req, res, next) => {
  try {
    const key = await resolveKey(String(req.params.key));
    const form = await loadForm(key);
    if (form.kind !== "webhook") throw new ApiError(404, "NOT_FOUND", "Unknown endpoint");
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    if (!verifySignature(key.webhookSecret, raw, req.get("x-leados-signature"))) throw new ApiError(401, "UNAUTHORIZED", "Invalid signature");
    let json: unknown;
    try {
      json = JSON.parse(raw.toString("utf8"));
    } catch {
      throw new ApiError(400, "BAD_REQUEST", "Body must be JSON");
    }
    let parsed: ReturnType<typeof normalizeWebhookPayload>;
    try {
      parsed = normalizeWebhookPayload(json);
    } catch (e) {
      if (e instanceof CaptureError) throw new ApiError(422, "UNPROCESSABLE", e.message);
      throw e;
    }
    const social = parsed.platform && parsed.handle ? { [parsed.platform]: parsed.handle } : undefined;
    const lead = submissionToLead(parsed.values, "capture:webhook", { externalId: parsed.externalId, social, nowIso: new Date().toISOString() });
    if (parsed.platform) lead.lead.tags = [...(lead.lead.tags ?? []), `via-${parsed.platform}`];
    const stats = await captureLead(key, form, lead, { consentGiven: parsed.consent, consentText: parsed.consent ? "Consent asserted by source platform" : null, attribution: { platform: parsed.platform ?? null }, requestId: (req as unknown as { requestId: string }).requestId });
    res.status(202).json({ data: { accepted: true, created: stats.created, merged: stats.merged, suppressed: stats.suppressed } });
  } catch (e) {
    next(e);
  }
});

// ── Unsubscribe (also RFC 8058 one-click via POST) ─────────────────────────────
const unsubQuery = z.object({ tenant: z.string().uuid(), lead: z.string().uuid(), sig: z.string().length(64) });

publicRouter.get("/unsubscribe", captureRateLimiter, (req, res, next) => {
  try {
    const q = parse(unsubQuery, req.query);
    if (!verifyUnsubscribe(getEnv().SESSION_PEPPER ?? "", q.tenant, q.lead, q.sig)) throw new ApiError(400, "BAD_REQUEST", "Invalid link");
    res.type("html").send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribe</title><body style="font-family:system-ui;max-width:28rem;margin:4rem auto;padding:0 1rem"><h1>Unsubscribe</h1><p>Confirm you no longer want to receive messages from us.</p><form method="post" action="?tenant=${q.tenant}&lead=${q.lead}&sig=${q.sig}"><button style="padding:.6rem 1rem">Unsubscribe me</button></form></body>`);
  } catch (e) {
    next(e);
  }
});

publicRouter.post("/unsubscribe", captureRateLimiter, async (req, res, next) => {
  try {
    const q = parse(unsubQuery, req.query);
    if (!verifyUnsubscribe(getEnv().SESSION_PEPPER ?? "", q.tenant, q.lead, q.sig)) throw new ApiError(400, "BAD_REQUEST", "Invalid link");
    await withTenantTransaction({ tenantId: q.tenant }, async (tx) => {
      const [l] = await tx.select().from(schema.leads).where(eq(schema.leads.id, q.lead)).limit(1);
      if (!l) return;
      await tx.update(schema.leads).set({ doNotContact: true }).where(eq(schema.leads.id, l.id));
      await tx.update(schema.sequenceEnrollments).set({ status: "stopped", stopReason: "unsubscribed" }).where(and(eq(schema.sequenceEnrollments.leadId, l.id), eq(schema.sequenceEnrollments.status, "active")));
      if (l.email) await tx.insert(schema.suppressions).values({ tenantId: q.tenant, kind: "email", valueHash: hashSuppression("email", l.email), reason: "unsubscribed" }).onConflictDoNothing();
      await addActivity(tx, { tenantId: q.tenant }, l.id, "unsubscribed", "Recipient unsubscribed");
    });
    if (!req.get("accept")?.includes("text/html")) return void res.json({ data: { ok: true } });
    res.type("html").send(`<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;max-width:28rem;margin:4rem auto"><h1>You're unsubscribed</h1><p>You won't hear from us again.</p></body>`);
  } catch (e) {
    next(e);
  }
});
