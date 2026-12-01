import { z } from "zod";
import { conditionSchema, type Condition } from "../conditions.js";
import type { Connector, ConnectorContext, FinderQuery, RawLead, TraceEntry } from "../types.js";
import { cache, dedupeLeads, fallback, filterLeads, limit, merge, pipe, rateLimit, retry, setFields, tagLeads } from "./compose.js";
import { httpJsonConnector, httpJsonParamsSchema } from "./httpJson.js";
import { CONNECTORS } from "./registry.js";

/**
 * A recipe is a JSON tree describing a composition. It is what the UI "Composer" edits and what
 * gets stored per tenant. `compileRecipe` turns it into one runnable Connector.
 */
export type RecipeNode =
  | { op: "source"; connector: string; params?: Record<string, unknown> }
  | { op: "merge"; of: RecipeNode[] }
  | { op: "fallback"; of: RecipeNode[] }
  | { op: "filter"; of: RecipeNode; where: Condition[]; label?: string }
  | { op: "set"; of: RecipeNode; fields: { category?: string; country?: string; city?: string; region?: string } }
  | { op: "tag"; of: RecipeNode; tags: string[] }
  | { op: "dedupe"; of: RecipeNode }
  | { op: "limit"; of: RecipeNode; n: number }
  | { op: "retry"; of: RecipeNode; attempts?: number }
  | { op: "cache"; of: RecipeNode; ttlSeconds?: number }
  | { op: "rateLimit"; of: RecipeNode; minIntervalMs: number };

const MAX_DEPTH = 8;
const MAX_NODES = 40;

export const recipeNodeSchema: z.ZodType<RecipeNode> = z.lazy(() =>
  z.discriminatedUnion("op", [
    z.object({ op: z.literal("source"), connector: z.string().min(1).max(60), params: z.record(z.string(), z.unknown()).optional() }),
    z.object({ op: z.literal("merge"), of: z.array(recipeNodeSchema).min(1).max(6) }),
    z.object({ op: z.literal("fallback"), of: z.array(recipeNodeSchema).min(1).max(6) }),
    z.object({ op: z.literal("filter"), of: recipeNodeSchema, where: z.array(conditionSchema).min(1).max(6), label: z.string().max(60).optional() }),
    z.object({
      op: z.literal("set"),
      of: recipeNodeSchema,
      fields: z.object({ category: z.string().max(80).optional(), country: z.string().length(2).optional(), city: z.string().max(100).optional(), region: z.string().max(100).optional() }),
    }),
    z.object({ op: z.literal("tag"), of: recipeNodeSchema, tags: z.array(z.string().min(1).max(40)).min(1).max(10) }),
    z.object({ op: z.literal("dedupe"), of: recipeNodeSchema }),
    z.object({ op: z.literal("limit"), of: recipeNodeSchema, n: z.number().int().min(1).max(200) }),
    z.object({ op: z.literal("retry"), of: recipeNodeSchema, attempts: z.number().int().min(1).max(5).optional() }),
    z.object({ op: z.literal("cache"), of: recipeNodeSchema, ttlSeconds: z.number().int().min(1).max(3600).optional() }),
    z.object({ op: z.literal("rateLimit"), of: recipeNodeSchema, minIntervalMs: z.number().int().min(0).max(10_000) }),
  ]),
) as z.ZodType<RecipeNode>;

export function validateRecipeShape(node: RecipeNode): string[] {
  const errors: string[] = [];
  let count = 0;
  const walk = (n: RecipeNode, depth: number) => {
    count++;
    if (depth > MAX_DEPTH) errors.push(`recipe deeper than ${MAX_DEPTH} levels`);
    if (n.op === "source") {
      if (n.connector !== "http.json" && !CONNECTORS[n.connector]) errors.push(`unknown connector "${n.connector}"`);
    } else if (n.op === "merge" || n.op === "fallback") n.of.forEach((c) => walk(c, depth + 1));
    else walk(n.of, depth + 1);
  };
  walk(node, 1);
  if (count > MAX_NODES) errors.push(`recipe has more than ${MAX_NODES} nodes`);
  return [...new Set(errors)];
}

export function compileRecipe(node: RecipeNode): Connector {
  const errs = validateRecipeShape(node);
  if (errs.length) throw new Error(errs.join("; "));
  const build = (n: RecipeNode): Connector => {
    switch (n.op) {
      case "source": {
        if (n.connector === "http.json") return httpJsonConnector(httpJsonParamsSchema.parse(n.params ?? {}));
        return CONNECTORS[n.connector]!;
      }
      case "merge":
        return merge(...n.of.map(build));
      case "fallback":
        return fallback(...n.of.map(build));
      case "filter":
        return pipe(build(n.of), filterLeads(n.label ?? n.where.map((w) => `${w.field} ${w.op}`).join(" & "), n.where));
      case "set":
        return pipe(build(n.of), setFields(n.fields));
      case "tag":
        return pipe(build(n.of), tagLeads(...n.tags));
      case "dedupe":
        return pipe(build(n.of), dedupeLeads());
      case "limit":
        return pipe(build(n.of), limit(n.n));
      case "retry":
        return pipe(build(n.of), retry(n.attempts ?? 3));
      case "cache":
        return pipe(build(n.of), cache(n.ttlSeconds ?? 300));
      case "rateLimit":
        return pipe(build(n.of), rateLimit(n.minIntervalMs));
    }
  };
  return build(node);
}

export interface RecipeRun {
  leads: RawLead[];
  trace: TraceEntry[];
  error?: string;
}

export async function runRecipe(node: RecipeNode, query: FinderQuery, ctx: ConnectorContext): Promise<RecipeRun> {
  const connector = compileRecipe(node);
  try {
    const leads = await connector.run(query, ctx);
    return { leads, trace: ctx.trace };
  } catch (e) {
    return { leads: [], trace: ctx.trace, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Starter recipes shown in the Composer and used by the lessons. */
export const STARTER_RECIPES: Array<{ key: string; name: string; description: string; recipe: RecipeNode }> = [
  {
    key: "local-basics",
    name: "Local businesses (offline)",
    description: "One source, deduped. The hello-world of connectors.",
    recipe: { op: "dedupe", of: { op: "source", connector: "sample.places" } },
  },
  {
    key: "maps-merge",
    name: "Two maps, one list",
    description: "Merge OpenStreetMap with the offline sample, dedupe, keep only leads with a phone.",
    recipe: {
      op: "limit",
      n: 50,
      of: {
        op: "filter",
        label: "has phone",
        where: [{ field: "hasPhone", op: "eq", value: true }],
        of: { op: "dedupe", of: { op: "merge", of: [{ op: "source", connector: "osm.overpass" }, { op: "source", connector: "sample.places" }] } },
      },
    },
  },
  {
    key: "resilient-map",
    name: "Resilient map lookup",
    description: "Try Google Places (cached, retried) and fall back to OpenStreetMap, then to the offline sample.",
    recipe: {
      op: "fallback",
      of: [
        { op: "retry", attempts: 2, of: { op: "cache", ttlSeconds: 600, of: { op: "source", connector: "google.places" } } },
        { op: "source", connector: "osm.overpass" },
        { op: "source", connector: "sample.places" },
      ],
    },
  },
  {
    key: "social-listening",
    name: "Social listening",
    description: "Find people publicly asking for a service. Intent is scored on ingest.",
    recipe: { op: "tag", tags: ["social-listening"], of: { op: "source", connector: "sample.social" } },
  },
];
