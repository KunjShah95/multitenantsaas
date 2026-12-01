import { createHash } from "node:crypto";
import { and, arrayOverlaps, between, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../../db/connection.js";
import * as schema from "../../db/schema/index.js";
import { findDuplicate, mergeLeads } from "../dedupe.js";
import { normalizeLead } from "../normalize.js";
import { DEFAULT_PROFILE, scoreFacts, scoreProfileSchema, type ScoreFacts, type ScoreProfile } from "../scoring.js";
import { scoreIntent } from "../signals.js";
import type { ConsentBasis, LeadSource, NormalizedLead, RawLead } from "../types.js";
import { SseHub } from "../../domain/events/sse.hub.js";

export type LeadRow = typeof schema.leads.$inferSelect;

export interface IngestContext {
  tenantId: string;
  actorId?: string;
  requestId?: string;
}

export interface IngestOptions {
  consent?: { basis: ConsentBasis; text?: string | null; at?: Date };
  tags?: string[];
  contactName?: string | null;
  attribution?: Record<string, unknown>;
  /** Treat as inbound (skips the signal-inbox routing). */
  inbound?: boolean;
  activityNote?: string;
}

export interface IngestStats {
  created: number;
  merged: number;
  suppressed: number;
  skipped: number;
  signals: number;
  leadIds: string[];
}

export const hashSuppression = (kind: "email" | "domain" | "phone", value: string) =>
  createHash("sha256").update(`${kind}:${value.trim().toLowerCase()}`).digest("hex");

export async function getScoreProfile(tx: Db, tenantId: string): Promise<ScoreProfile> {
  const [row] = await tx.select().from(schema.scoringProfiles).where(eq(schema.scoringProfiles.tenantId, tenantId)).limit(1);
  const parsed = row ? scoreProfileSchema.safeParse(row.profile) : null;
  return parsed?.success ? parsed.data : DEFAULT_PROFILE;
}

export function factsFor(l: { category: string | null; city: string | null; country: string | null; website: string | null; email: string | null; emailRoleBased: boolean; phone: string | null; lat: number | null; lng: number | null; rating: number | null; reviewCount: number | null; social: unknown; tags: string[]; primarySource: string; intent: number; signalCount: number }): ScoreFacts {
  return {
    category: l.category,
    city: l.city,
    country: l.country,
    hasWebsite: !!l.website,
    hasEmail: !!l.email,
    emailRoleBased: l.emailRoleBased,
    hasPhone: !!l.phone,
    hasGeo: l.lat != null && l.lng != null,
    rating: l.rating,
    reviewCount: l.reviewCount,
    socialCount: Object.keys((l.social as object) ?? {}).length,
    signalCount: l.signalCount,
    maxIntent: l.intent,
    tags: l.tags,
    source: l.primarySource,
  };
}

export async function isSuppressed(tx: Db, tenantId: string, n: Pick<NormalizedLead, "email" | "domain" | "phone">): Promise<boolean> {
  const pairs: Array<["email" | "domain" | "phone", string]> = [];
  if (n.email) {
    pairs.push(["email", hashSuppression("email", n.email)]);
    const d = n.email.split("@")[1];
    if (d) pairs.push(["domain", hashSuppression("domain", d)]);
  }
  if (n.domain) pairs.push(["domain", hashSuppression("domain", n.domain)]);
  if (n.phone) pairs.push(["phone", hashSuppression("phone", n.phone)]);
  if (!pairs.length) return false;
  const rows = await tx
    .select({ kind: schema.suppressions.kind, h: schema.suppressions.valueHash })
    .from(schema.suppressions)
    .where(and(eq(schema.suppressions.tenantId, tenantId), inArray(schema.suppressions.valueHash, pairs.map((p) => p[1]))));
  return rows.some((r) => pairs.some(([k, h]) => k === r.kind && h === r.h));
}

/** Rows with no direct contact route but with social posts are "signals" and sit in the inbox until promoted. */
export const isSignalOnly = (n: NormalizedLead) => n.signals.length > 0 && !n.website && !n.email && !n.phone && n.lat == null;

async function emit(tx: Db, ctx: IngestContext, type: string, aggregateId: string) {
  const [row] = await tx.insert(schema.outboxEvents).values({ tenantId: ctx.tenantId, aggregateType: "lead", aggregateId, eventType: type, payload: {} }).returning({ id: schema.outboxEvents.id, createdAt: schema.outboxEvents.createdAt });
  if (row) SseHub.broadcast(ctx.tenantId, { eventId: row.id, type, entityId: aggregateId, occurredAt: row.createdAt.toISOString() });
}

export async function addActivity(tx: Db, ctx: IngestContext, leadId: string, type: string, body?: string | null, meta?: Record<string, unknown>) {
  await tx.insert(schema.leadActivities).values({ tenantId: ctx.tenantId, leadId, type, body: body ?? null, meta: meta ?? null, actorId: ctx.actorId ?? null });
}

export async function recordSignals(tx: Db, ctx: IngestContext, n: NormalizedLead, leadId: string | null): Promise<{ inserted: number; maxIntent: number }> {
  let inserted = 0;
  let maxIntent = 0;
  for (const s of n.signals) {
    const { intent, matched } = scoreIntent(s.text);
    maxIntent = Math.max(maxIntent, intent);
    const signalKey = createHash("sha1").update(`${s.platform}|${s.handle}|${s.text}`).digest("hex");
    const res = await tx
      .insert(schema.socialSignals)
      .values({ tenantId: ctx.tenantId, leadId, signalKey, platform: s.platform, handle: s.handle, displayName: n.name, url: s.url ?? null, text: s.text.slice(0, 1000), intent, matched, postedAt: s.postedAt ? new Date(s.postedAt) : null })
      .onConflictDoNothing()
      .returning({ id: schema.socialSignals.id });
    inserted += res.length;
  }
  return { inserted, maxIntent };
}

async function candidatesFor(tx: Db, tenantId: string, n: NormalizedLead) {
  const byKey = n.dedupeKeys.length
    ? await tx.select().from(schema.leads).where(and(eq(schema.leads.tenantId, tenantId), isNull(schema.leads.archivedAt), arrayOverlaps(schema.leads.dedupeKeys, n.dedupeKeys))).limit(20)
    : [];
  const near =
    n.lat != null && n.lng != null
      ? await tx
          .select()
          .from(schema.leads)
          .where(and(eq(schema.leads.tenantId, tenantId), isNull(schema.leads.archivedAt), between(schema.leads.lat, n.lat - 0.004, n.lat + 0.004), between(schema.leads.lng, n.lng - 0.006, n.lng + 0.006)))
          .limit(50)
      : [];
  const map = new Map<string, LeadRow>();
  for (const r of [...byKey, ...near]) map.set(r.id, r);
  return [...map.values()];
}

function toNormalized(row: LeadRow): NormalizedLead {
  return {
    name: row.name, nameKey: row.nameKey, category: row.category, website: row.website, domain: row.domain, email: row.email, emailRoleBased: row.emailRoleBased,
    phone: row.phone, address: row.address, city: row.city, region: row.region, country: row.country, lat: row.lat, lng: row.lng, rating: row.rating, reviewCount: row.reviewCount,
    social: (row.social ?? {}) as NormalizedLead["social"], signals: [], tags: row.tags, notes: row.notes, source: (row.sources as LeadSource[])[0] ?? { connector: row.primarySource, fetchedAt: row.createdAt.toISOString() }, dedupeKeys: row.dedupeKeys,
  };
}

/** Normalise → suppression check → dedupe → score → persist. The one door every lead walks through. */
export async function ingestLeads(tx: Db, ctx: IngestContext, raws: RawLead[], opts: IngestOptions = {}): Promise<IngestStats> {
  const stats: IngestStats = { created: 0, merged: 0, suppressed: 0, skipped: 0, signals: 0, leadIds: [] };
  const profile = await getScoreProfile(tx, ctx.tenantId);
  const basis = opts.consent?.basis ?? "public_business_listing";
  for (const raw of raws) {
    const n = normalizeLead(raw);
    if (!n) {
      stats.skipped++;
      continue;
    }
    if (opts.tags) n.tags = [...new Set([...n.tags, ...opts.tags])];
    if (await isSuppressed(tx, ctx.tenantId, n)) {
      stats.suppressed++;
      continue;
    }
    if (!opts.inbound && isSignalOnly(n)) {
      const r = await recordSignals(tx, ctx, n, null);
      stats.signals += r.inserted;
      if (!r.inserted) stats.skipped++;
      continue;
    }
    const dup = findDuplicate(n, (await candidatesFor(tx, ctx.tenantId, n)).map((r) => ({ id: r.id, nameKey: r.nameKey, city: r.city, lat: r.lat, lng: r.lng, dedupeKeys: r.dedupeKeys })));
    if (dup) {
      const [existing] = await tx.select().from(schema.leads).where(and(eq(schema.leads.id, dup.id), eq(schema.leads.tenantId, ctx.tenantId))).limit(1);
      if (existing) {
        const merged = mergeLeads(toNormalized(existing), n);
        const sources = [...(existing.sources as LeadSource[])];
        if (!sources.some((s) => s.connector === n.source.connector && s.externalId === n.source.externalId)) sources.push(n.source);
        const sig = await recordSignals(tx, ctx, n, existing.id);
        stats.signals += sig.inserted;
        const intent = Math.max(existing.intent, sig.maxIntent);
        const signalCount = n.signals.length ? (await tx.select({ c: sql<number>`count(*)::int` }).from(schema.socialSignals).where(eq(schema.socialSignals.leadId, existing.id)))[0]!.c : 0;
        const scored = scoreFacts(factsFor({ ...merged, primarySource: existing.primarySource, intent, signalCount }), profile);
        await tx
          .update(schema.leads)
          .set({
            contactName: existing.contactName ?? opts.contactName ?? null,
            category: merged.category, website: merged.website, domain: merged.domain, email: merged.email, emailRoleBased: merged.emailRoleBased, phone: merged.phone, address: merged.address, city: merged.city, region: merged.region, country: merged.country,
            lat: merged.lat, lng: merged.lng, rating: merged.rating, reviewCount: merged.reviewCount, social: merged.social, tags: merged.tags, notes: merged.notes, dedupeKeys: merged.dedupeKeys, sources, intent,
            score: scored.score, grade: scored.grade, scoreBreakdown: scored.breakdown, updatedAt: new Date(),
          })
          .where(eq(schema.leads.id, existing.id));
        await addActivity(tx, ctx, existing.id, "merged", opts.activityNote ?? `Matched on ${dup.reason} (${Math.round(dup.confidence * 100)}%) from ${n.source.connector}`, { source: n.source, reason: dup.reason });
        stats.merged++;
        stats.leadIds.push(existing.id);
        await emit(tx, ctx, "lead.updated", existing.id);
        continue;
      }
    }
    const sigIntent = n.signals.reduce((m, s) => Math.max(m, scoreIntent(s.text).intent), 0);
    const scored = scoreFacts(factsFor({ ...n, primarySource: n.source.connector, intent: sigIntent, signalCount: n.signals.length }), profile);
    const [row] = await tx
      .insert(schema.leads)
      .values({
        tenantId: ctx.tenantId, name: n.name, nameKey: n.nameKey, contactName: opts.contactName ?? null, category: n.category, website: n.website, domain: n.domain, email: n.email, emailRoleBased: n.emailRoleBased, phone: n.phone,
        address: n.address, city: n.city, region: n.region, country: n.country, lat: n.lat, lng: n.lng, rating: n.rating, reviewCount: n.reviewCount, social: n.social, tags: n.tags, notes: n.notes,
        score: scored.score, grade: scored.grade, scoreBreakdown: scored.breakdown, intent: sigIntent, sources: [n.source], primarySource: n.source.connector, dedupeKeys: n.dedupeKeys,
        consentBasis: basis, consentText: opts.consent?.text ?? null, consentAt: opts.consent?.at ?? (opts.consent ? new Date() : null), attribution: opts.attribution ?? {},
      })
      .returning({ id: schema.leads.id });
    const id = row!.id;
    const sig = await recordSignals(tx, ctx, n, id);
    stats.signals += sig.inserted;
    await addActivity(tx, ctx, id, n.source.connector.startsWith("capture:") ? "capture" : "found", opts.activityNote ?? `Added from ${n.source.connector}`, { source: n.source, score: scored.score });
    stats.created++;
    stats.leadIds.push(id);
    await emit(tx, ctx, "lead.created", id);
  }
  return stats;
}

export async function rescoreLeads(tx: Db, tenantId: string, ids?: string[]): Promise<number> {
  const profile = await getScoreProfile(tx, tenantId);
  const rows = await tx.select().from(schema.leads).where(and(eq(schema.leads.tenantId, tenantId), ids ? inArray(schema.leads.id, ids) : undefined));
  const counts = await tx.select({ id: schema.socialSignals.leadId, c: sql<number>`count(*)::int` }).from(schema.socialSignals).where(eq(schema.socialSignals.tenantId, tenantId)).groupBy(schema.socialSignals.leadId);
  const cm = new Map(counts.map((c) => [c.id, c.c]));
  for (const r of rows) {
    const s = scoreFacts(factsFor({ ...r, signalCount: cm.get(r.id) ?? 0 }), profile);
    if (s.score !== r.score || s.grade !== r.grade) await tx.update(schema.leads).set({ score: s.score, grade: s.grade, scoreBreakdown: s.breakdown }).where(eq(schema.leads.id, r.id));
    else await tx.update(schema.leads).set({ scoreBreakdown: s.breakdown }).where(eq(schema.leads.id, r.id));
  }
  return rows.length;
}
