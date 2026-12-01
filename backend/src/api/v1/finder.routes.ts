import { Router } from "express";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { authenticate } from "../../middleware/authenticate.js";
import { requirePermission } from "../../middleware/authorize.js";
import { ApiError } from "../../shared/errors.js";
import { apiRateLimiter } from "../../shared/rateLimiter.js";
import { withTenantTransaction } from "../../db/transaction.js";
import { writeAuditEvent } from "../../shared/audit.js";
import * as schema from "../../db/schema/index.js";
import { conditionSchema } from "../../leados/conditions.js";
import { createContext, describeConnectors } from "../../leados/connectors/registry.js";
import { recipeNodeSchema, runRecipe, STARTER_RECIPES, validateRecipeShape, type RecipeNode } from "../../leados/connectors/recipe.js";
import { findDuplicate } from "../../leados/dedupe.js";
import { normalizeLead } from "../../leados/normalize.js";
import { DEFAULT_PROFILE, SCORE_FIELDS, scoreFacts, scoreProfileSchema } from "../../leados/scoring.js";
import { scoreIntent } from "../../leados/signals.js";
import { CONSENT_BASES } from "../../leados/types.js";
import { factsFor, getScoreProfile, ingestLeads, isSignalOnly, isSuppressed, rescoreLeads } from "../../leados/service/leads.service.js";
import { OSM_CATEGORIES } from "../../leados/connectors/osmOverpass.js";
import { CATEGORIES } from "../../leados/connectors/sampleData.js";
import { CITIES } from "../../leados/geo.js";
import { ctxOf, parse, pgGuard, uuidParam } from "./_helpers.js";

export const finderRouter = Router();
finderRouter.use(authenticate);

const querySchema = z.object({
  keywords: z.array(z.string().max(60)).max(10).optional(),
  category: z.string().max(80).optional(),
  location: z.object({ text: z.string().max(120).optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(), radiusKm: z.number().min(0.1).max(50).optional() }).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

finderRouter.get("/finder/connectors", requirePermission("lead:read"), (_req, res) => {
  res.json({
    data: {
      connectors: describeConnectors(process.env),
      starters: STARTER_RECIPES,
      conditionFields: ["name", "category", "city", "country", "hasEmail", "hasPhone", "hasWebsite", "rating", "reviewCount", "tags", "email", "domain"],
      sampleCategories: [...CATEGORIES],
      osmCategories: OSM_CATEGORIES,
      sampleCities: CITIES.map((c) => ({ key: c.key, name: c.name, country: c.country, lat: c.lat, lng: c.lng })),
      scoreFields: SCORE_FIELDS,
      defaultProfile: DEFAULT_PROFILE,
      conditionOps: conditionSchema.shape.op.options,
    },
  });
});

const recipeBody = z.object({ name: z.string().min(1).max(80), description: z.string().max(300).optional(), recipe: recipeNodeSchema });

function checkRecipe(r: RecipeNode) {
  const errs = validateRecipeShape(r);
  if (errs.length) throw new ApiError(422, "UNPROCESSABLE", "Invalid recipe", { errors: errs });
}

finderRouter.get("/finder/recipes", requirePermission("lead:read"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const rows = await withTenantTransaction(c, (tx) => tx.select().from(schema.finderRecipes).where(eq(schema.finderRecipes.tenantId, c.tenantId)).orderBy(desc(schema.finderRecipes.updatedAt)));
    res.json({ data: rows });
  } catch (e) {
    next(e);
  }
});

finderRouter.post("/finder/recipes", requirePermission("finder:configure"), async (req, res, next) => {
  try {
    const b = parse(recipeBody, req.body);
    checkRecipe(b.recipe);
    const c = ctxOf(req);
    const row = await withTenantTransaction(c, async (tx) => {
      try {
        const [r] = await tx.insert(schema.finderRecipes).values({ tenantId: c.tenantId, name: b.name, description: b.description ?? null, recipe: b.recipe, createdBy: c.actorId }).returning();
        await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: "recipe.create", entityType: "finder_recipe", entityId: r!.id, requestId: c.requestId });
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

finderRouter.put("/finder/recipes/:id", requirePermission("finder:configure"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const b = parse(recipeBody, req.body);
    checkRecipe(b.recipe);
    const c = ctxOf(req);
    const row = await withTenantTransaction(c, async (tx) => {
      try {
        const [r] = await tx.update(schema.finderRecipes).set({ name: b.name, description: b.description ?? null, recipe: b.recipe, updatedAt: new Date() }).where(and(eq(schema.finderRecipes.id, id), eq(schema.finderRecipes.tenantId, c.tenantId))).returning();
        if (!r) throw new ApiError(404, "NOT_FOUND", "Recipe not found");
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

finderRouter.delete("/finder/recipes/:id", requirePermission("finder:configure"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const c = ctxOf(req);
    await withTenantTransaction(c, async (tx) => {
      const r = await tx.delete(schema.finderRecipes).where(and(eq(schema.finderRecipes.id, id), eq(schema.finderRecipes.tenantId, c.tenantId))).returning({ id: schema.finderRecipes.id });
      if (!r.length) throw new ApiError(404, "NOT_FOUND", "Recipe not found");
    });
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});

const runBody = z
  .object({
    recipe: recipeNodeSchema.optional(),
    recipeId: z.string().uuid().optional(),
    starter: z.string().max(40).optional(),
    query: querySchema,
    mode: z.enum(["preview", "ingest"]).default("preview"),
    consentBasis: z.enum(CONSENT_BASES).default("public_business_listing"),
    tags: z.array(z.string().max(40)).max(10).optional(),
  })
  .refine((b) => [b.recipe, b.recipeId, b.starter].filter(Boolean).length === 1, "Provide exactly one of recipe, recipeId, starter");

/**
 * Run a composition. `preview` normalises/dedupes/scores in memory and writes nothing but a run log;
 * `ingest` pushes the results through the same pipeline into the leads table.
 */
finderRouter.post("/finder/run", apiRateLimiter, requirePermission("finder:run"), async (req, res, next) => {
  try {
    const b = parse(runBody, req.body);
    const c = ctxOf(req);
    if (b.mode === "ingest" && !["admin", "manager", "rep"].includes(c.role)) throw new ApiError(403, "FORBIDDEN", "Not allowed to ingest");
    const out = await (async () => {
      let recipe: RecipeNode;
      let recipeId: string | null = null;
      if (b.recipe) recipe = b.recipe;
      else if (b.starter) {
        const s = STARTER_RECIPES.find((x) => x.key === b.starter);
        if (!s) throw new ApiError(404, "NOT_FOUND", "Unknown starter recipe");
        recipe = s.recipe;
      } else {
        const [r] = await withTenantTransaction(c, (tx) => tx.select().from(schema.finderRecipes).where(and(eq(schema.finderRecipes.id, b.recipeId!), eq(schema.finderRecipes.tenantId, c.tenantId))).limit(1));
        if (!r) throw new ApiError(404, "NOT_FOUND", "Recipe not found");
        recipe = r.recipe as RecipeNode;
        recipeId = r.id;
      }
      checkRecipe(recipe);

      const run = await runRecipe(recipe, b.query, createContext({ cache: new Map(), trace: [] }));
      const t0 = Date.now();
      return withTenantTransaction(c, async (tx) => {
        const profile = await getScoreProfile(tx, c.tenantId);
        let stats: { created: number; merged: number; suppressed: number; skipped: number; signals: number } = { created: 0, merged: 0, suppressed: 0, skipped: 0, signals: 0 };
        const preview: unknown[] = [];
        if (b.mode === "ingest" && !run.error) {
          stats = await ingestLeads(tx, c, run.leads, { consent: { basis: b.consentBasis }, tags: b.tags });
        } else {
          const existing = await tx.select({ id: schema.leads.id, nameKey: schema.leads.nameKey, city: schema.leads.city, lat: schema.leads.lat, lng: schema.leads.lng, dedupeKeys: schema.leads.dedupeKeys }).from(schema.leads).where(eq(schema.leads.tenantId, c.tenantId)).limit(5000);
          for (const raw of run.leads) {
            const n = normalizeLead(raw);
            if (!n) {
              stats.skipped++;
              continue;
            }
            const suppressed = await isSuppressed(tx, c.tenantId, n);
            const dup = findDuplicate(n, existing);
            const intent = n.signals.reduce((m, s) => Math.max(m, scoreIntent(s.text).intent), 0);
            const scored = scoreFacts(factsFor({ ...n, primarySource: n.source.connector, intent, signalCount: n.signals.length }), profile);
            if (suppressed) stats.suppressed++;
            else if (isSignalOnly(n)) stats.signals++;
            else if (dup) stats.merged++;
            else stats.created++;
            if (preview.length < 100) preview.push({ ...n, dedupeKeys: undefined, score: scored.score, grade: scored.grade, scoreBreakdown: scored.breakdown, intent, status: suppressed ? "suppressed" : isSignalOnly(n) ? "signal" : dup ? "duplicate" : "new", duplicateOf: dup?.id ?? null, signalsDetail: n.signals.map((s) => ({ ...s, ...scoreIntent(s.text) })) });
          }
        }
        const [log] = await tx.insert(schema.finderRuns).values({ tenantId: c.tenantId, recipeId, query: b.query, recipe, status: run.error ? "error" : b.mode === "ingest" ? "ok" : "preview", stats: { found: run.leads.length, ...stats, ms: Date.now() - t0 }, trace: run.trace, error: run.error ?? null, createdBy: c.actorId }).returning({ id: schema.finderRuns.id });
        if (b.mode === "ingest") await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: "finder.ingest", entityType: "finder_run", entityId: log!.id, detail: { found: run.leads.length, ...stats }, requestId: c.requestId });
        return { runId: log!.id, found: run.leads.length, stats, trace: run.trace, error: run.error ?? null, preview };
      });
    })();
    res.json({ data: out });
  } catch (e) {
    next(e);
  }
});

finderRouter.get("/finder/runs", requirePermission("lead:read"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const rows = await withTenantTransaction(c, (tx) => tx.select({ id: schema.finderRuns.id, query: schema.finderRuns.query, status: schema.finderRuns.status, stats: schema.finderRuns.stats, error: schema.finderRuns.error, createdAt: schema.finderRuns.createdAt }).from(schema.finderRuns).where(eq(schema.finderRuns.tenantId, c.tenantId)).orderBy(desc(schema.finderRuns.createdAt)).limit(30));
    res.json({ data: rows });
  } catch (e) {
    next(e);
  }
});

// ── Social signal inbox ────────────────────────────────────────────────────────
finderRouter.get("/signals", requirePermission("lead:read"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    const status = z.enum(["new", "promoted", "dismissed"]).default("new").parse(req.query.status ?? "new");
    const rows = await withTenantTransaction(c, (tx) => tx.select().from(schema.socialSignals).where(and(eq(schema.socialSignals.tenantId, c.tenantId), eq(schema.socialSignals.status, status))).orderBy(desc(schema.socialSignals.intent), desc(schema.socialSignals.createdAt)).limit(100));
    res.json({ data: rows });
  } catch (e) {
    next(e);
  }
});

finderRouter.post("/signals/:id/promote", requirePermission("lead:write"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const c = ctxOf(req);
    const out = await withTenantTransaction(c, async (tx) => {
      const [s] = await tx.select().from(schema.socialSignals).where(and(eq(schema.socialSignals.id, id), eq(schema.socialSignals.tenantId, c.tenantId))).limit(1);
      if (!s) throw new ApiError(404, "NOT_FOUND", "Signal not found");
      if (s.status === "promoted" && s.leadId) return { leadId: s.leadId };
      const stats = await ingestLeads(
        tx,
        c,
        [{ name: s.displayName ?? s.handle, social: { [s.platform]: s.handle }, tags: ["social-signal"], signals: [{ platform: s.platform as never, handle: s.handle, url: s.url ?? undefined, text: s.text }], source: { connector: "social.signal", externalId: s.id, url: s.url ?? undefined, fetchedAt: new Date().toISOString() } }],
        { consent: { basis: "legitimate_interest" }, inbound: true, activityNote: `Promoted from social signal (intent ${s.intent})` },
      );
      const leadId = stats.leadIds[0];
      if (!leadId) throw new ApiError(422, "UNPROCESSABLE", "Could not create lead (suppressed?)");
      await tx.update(schema.socialSignals).set({ status: "promoted", leadId }).where(eq(schema.socialSignals.id, id));
      return { leadId };
    });
    res.json({ data: out });
  } catch (e) {
    next(e);
  }
});

finderRouter.post("/signals/:id/dismiss", requirePermission("lead:write"), async (req, res, next) => {
  try {
    const id = uuidParam(req);
    const c = ctxOf(req);
    await withTenantTransaction(c, async (tx) => {
      const r = await tx.update(schema.socialSignals).set({ status: "dismissed" }).where(and(eq(schema.socialSignals.id, id), eq(schema.socialSignals.tenantId, c.tenantId))).returning({ id: schema.socialSignals.id });
      if (!r.length) throw new ApiError(404, "NOT_FOUND", "Signal not found");
    });
    res.json({ data: { ok: true } });
  } catch (e) {
    next(e);
  }
});

// ── Scoring profile ────────────────────────────────────────────────────────────
finderRouter.get("/scoring", requirePermission("lead:read"), async (req, res, next) => {
  try {
    const c = ctxOf(req);
    res.json({ data: await withTenantTransaction(c, (tx) => getScoreProfile(tx, c.tenantId)) });
  } catch (e) {
    next(e);
  }
});

finderRouter.put("/scoring", requirePermission("finder:configure"), async (req, res, next) => {
  try {
    const profile = parse(scoreProfileSchema, req.body);
    const c = ctxOf(req);
    const n = await withTenantTransaction(c, async (tx) => {
      await tx.insert(schema.scoringProfiles).values({ tenantId: c.tenantId, profile }).onConflictDoUpdate({ target: schema.scoringProfiles.tenantId, set: { profile, updatedAt: new Date() } });
      await writeAuditEvent(tx, { tenantId: c.tenantId, actorId: c.actorId, action: "scoring.update", entityType: "scoring_profile", requestId: c.requestId });
      return rescoreLeads(tx, c.tenantId);
    });
    res.json({ data: { profile, rescored: n } });
  } catch (e) {
    next(e);
  }
});

