import type { Connector, ConnectorContext, ConnectorKind, Decorator, FinderQuery, NormalizedLead, RawLead } from "../types.js";
import { dedupeBatch } from "../dedupe.js";
import { normalizeLead } from "../normalize.js";
import { evalAll, type Condition } from "../conditions.js";

/**
 * Composition toolkit.
 *
 * A Connector is `(query, ctx) => Promise<RawLead[]>`. Everything below returns another
 * Connector, so pieces snap together like function composition:
 *
 *     pipe(osm, cache(300), filterLeads(hasPhone), limit(25))
 *     merge(osm, google)           // fan out in parallel, union the results
 *     fallback(google, osm)        // try google, if it throws or returns nothing use osm
 */

let seq = 0;
export function makeConnector(
  id: string,
  label: string,
  kind: ConnectorKind,
  description: string,
  run: Connector["run"],
): Connector {
  return { id, label, kind, description, run };
}

/** Wrap a run function so every execution records a trace line (what went in, what came out, how long). */
export async function traced(
  c: { id: string; label: string },
  ctx: ConnectorContext,
  inCount: number | undefined,
  fn: () => Promise<RawLead[]>,
  note?: string,
): Promise<RawLead[]> {
  const t0 = Date.now();
  try {
    const out = await fn();
    ctx.trace.push({ node: c.id, label: c.label, inCount, outCount: out.length, ms: Date.now() - t0, note });
    return out;
  } catch (e) {
    ctx.trace.push({
      node: c.id,
      label: c.label,
      inCount,
      outCount: 0,
      ms: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
    });
    throw e;
  }
}

/** Left-to-right decoration: `pipe(source, d1, d2)` === `d2(d1(source))`. */
export function pipe(source: Connector, ...decorators: Decorator[]): Connector {
  return decorators.reduce((acc, d) => d(acc), source);
}

/** Right-to-left composition of decorators, like Ramda/lodash `compose`. */
export function compose(...decorators: Decorator[]): Decorator {
  return (c) => decorators.reduceRight((acc, d) => d(acc), c);
}

/** Run children in parallel and union their results. A failing child is recorded but does not sink the others. */
export function merge(...children: Connector[]): Connector {
  const id = `merge#${++seq}`;
  return makeConnector(id, `Merge(${children.map((c) => c.label).join(" + ")})`, "composite", "Run connectors in parallel and combine their leads.", async (q, ctx) => {
    return traced({ id, label: `Merge ×${children.length}` }, ctx, undefined, async () => {
      const settled = await Promise.allSettled(children.map((c) => c.run(q, ctx)));
      const out: RawLead[] = [];
      const errors: string[] = [];
      for (const s of settled) {
        if (s.status === "fulfilled") out.push(...s.value);
        else errors.push(s.reason instanceof Error ? s.reason.message : String(s.reason));
      }
      if (errors.length === children.length) throw new Error(`all sources failed: ${errors.join("; ")}`);
      return out;
    });
  });
}

/** Try children in order; use the first that returns at least one lead. */
export function fallback(...children: Connector[]): Connector {
  const id = `fallback#${++seq}`;
  return makeConnector(id, `Fallback(${children.map((c) => c.label).join(" → ")})`, "composite", "Use the first connector that yields results.", async (q, ctx) => {
    return traced({ id, label: `Fallback ×${children.length}` }, ctx, undefined, async () => {
      let lastErr: unknown;
      for (const c of children) {
        try {
          const out = await c.run(q, ctx);
          if (out.length) return out;
        } catch (e) {
          lastErr = e;
        }
      }
      if (lastErr) throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
      return [];
    });
  });
}

const decorate = (c: Connector, suffix: string, label: string, run: (q: FinderQuery, ctx: ConnectorContext) => Promise<RawLead[]>): Connector =>
  makeConnector(`${c.id}|${suffix}`, `${label}(${c.label})`, c.kind === "composite" ? "composite" : c.kind, c.description, run);

/** Re-run on failure with exponential backoff. */
export function retry(attempts = 3, baseMs = 200): Decorator {
  return (c) =>
    decorate(c, "retry", "Retry", async (q, ctx) => {
      let lastErr: unknown;
      for (let i = 0; i < attempts; i++) {
        try {
          return await c.run(q, ctx);
        } catch (e) {
          lastErr = e;
          ctx.trace.push({ node: `${c.id}|retry`, label: "Retry", outCount: 0, ms: 0, error: e instanceof Error ? e.message : String(e), note: `attempt ${i + 1}/${attempts}` });
          if (i < attempts - 1) await ctx.sleep(baseMs * 2 ** i);
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    });
}

/** Memoise results per query for `ttlSeconds` (be polite to upstream APIs and save quota). */
export function cache(ttlSeconds = 300): Decorator {
  return (c) =>
    decorate(c, "cache", "Cache", async (q, ctx) => {
      const key = `${c.id}:${JSON.stringify(q)}`;
      const hit = ctx.cache.get(key);
      const now = ctx.now().getTime();
      if (hit && hit.expires > now) {
        ctx.trace.push({ node: `${c.id}|cache`, label: "Cache", outCount: hit.value.length, ms: 0, note: "hit" });
        return hit.value;
      }
      const value = await c.run(q, ctx);
      ctx.cache.set(key, { expires: now + ttlSeconds * 1000, value });
      return value;
    });
}

/** Enforce a minimum gap between calls (module-level state per decorated connector). */
export function rateLimit(minIntervalMs: number): Decorator {
  return (c) => {
    let last = 0;
    return decorate(c, "ratelimit", "RateLimit", async (q, ctx) => {
      const wait = last + minIntervalMs - ctx.now().getTime();
      if (wait > 0) await ctx.sleep(wait);
      last = ctx.now().getTime();
      return c.run(q, ctx);
    });
  };
}

export function limit(n: number): Decorator {
  return (c) =>
    decorate(c, `limit${n}`, `Limit ${n}`, async (q, ctx) => {
      const out = await c.run({ ...q, limit: Math.min(q.limit ?? n, n) }, ctx);
      return traced({ id: `${c.id}|limit`, label: `Limit ${n}` }, ctx, out.length, async () => out.slice(0, n));
    });
}

/** Transform every lead (rename fields, add tags, enrich). */
export function mapLeads(label: string, fn: (l: RawLead) => RawLead): Decorator {
  return (c) =>
    decorate(c, "map", `Map:${label}`, async (q, ctx) => {
      const out = await c.run(q, ctx);
      return traced({ id: `${c.id}|map`, label: `Map: ${label}` }, ctx, out.length, async () => out.map(fn));
    });
}

/** Keep only leads matching all conditions. Conditions run against the *normalised* shape. */
export function filterLeads(label: string, where: Condition[]): Decorator {
  return (c) =>
    decorate(c, "filter", `Filter:${label}`, async (q, ctx) => {
      const out = await c.run(q, ctx);
      return traced({ id: `${c.id}|filter`, label: `Filter: ${label}` }, ctx, out.length, async () =>
        out.filter((l) => {
          const n = normalizeLead(l);
          return n ? evalAll({ ...n, hasEmail: !!n.email, hasPhone: !!n.phone, hasWebsite: !!n.website }, where) : false;
        }),
      );
    });
}

/** Remove duplicates using the same keys the database dedupe uses. */
export function dedupeLeads(): Decorator {
  return (c) =>
    decorate(c, "dedupe", "Dedupe", async (q, ctx) => {
      const out = await c.run(q, ctx);
      return traced({ id: `${c.id}|dedupe`, label: "Dedupe" }, ctx, out.length, async () => {
        const norm = out.map(normalizeLead).filter((x): x is NonNullable<typeof x> => x !== null);
        const { unique } = dedupeBatch(norm);
        return unique.map(toRaw);
      });
    });
}

const orUndef = <T,>(v: T | null): T | undefined => (v === null ? undefined : v);

/** Inverse of normalizeLead for the fields connectors care about (merged duplicates keep every filled-in field). */
function toRaw(n: NormalizedLead): RawLead {
  return {
    name: n.name,
    category: orUndef(n.category),
    website: orUndef(n.website),
    email: orUndef(n.email),
    phone: orUndef(n.phone),
    address: orUndef(n.address),
    city: orUndef(n.city),
    region: orUndef(n.region),
    country: orUndef(n.country),
    lat: orUndef(n.lat),
    lng: orUndef(n.lng),
    rating: orUndef(n.rating),
    reviewCount: orUndef(n.reviewCount),
    social: n.social,
    signals: n.signals,
    tags: n.tags,
    notes: orUndef(n.notes),
    source: n.source,
  };
}

export function tagLeads(...tags: string[]): Decorator {
  return mapLeadsNamed("Tag", `tag ${tags.join(",")}`, (l) => ({ ...l, tags: [...(l.tags ?? []), ...tags] }));
}

function mapLeadsNamed(_op: string, label: string, fn: (l: RawLead) => RawLead): Decorator {
  return mapLeads(label, fn);
}

/** Override or fill fields — the "field mapping" connector step. */
export function setFields(fields: Partial<Pick<RawLead, "category" | "country" | "city" | "region" | "notes">>): Decorator {
  return mapLeads(`set ${Object.keys(fields).join(",")}`, (l) => ({ ...l, ...fields }));
}
