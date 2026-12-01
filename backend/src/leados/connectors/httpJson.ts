import { isIP } from "node:net";
import { z } from "zod";
import type { Connector, RawLead } from "../types.js";
import { makeConnector, traced } from "./compose.js";

/**
 * Generic JSON-API connector with a declarative field map — the bridge for any *official* API
 * (a CRM export endpoint, a directory API, a social platform's sanctioned search endpoint).
 *
 * Because tenants choose the URL this is an SSRF vector, so it is OFF unless the operator sets
 * HTTP_CONNECTOR_ALLOWED_HOSTS (comma separated). Only https, only allow-listed hostnames, no IPs.
 */
export const httpJsonParamsSchema = z.object({
  url: z.string().url().max(500),
  /** Query-string param that receives the free-text search term, e.g. "q". */
  queryParam: z.string().max(40).optional(),
  /** Dot path to the array of items in the response; empty = response is the array. */
  itemsPath: z.string().max(100).default(""),
  /** target RawLead field -> dot path in the item. */
  fieldMap: z.record(z.string().max(40), z.string().max(100)).default({ name: "name" }),
  /** Header names whose values come from env var names, e.g. { "Authorization": "env:MY_TOKEN" }. */
  headers: z.record(z.string().max(60), z.string().max(120)).default({}),
  connectorLabel: z.string().max(60).default("http.json"),
});
export type HttpJsonParams = z.infer<typeof httpJsonParamsSchema>;

export function assertAllowedUrl(raw: string, allowedHosts: string[]): URL {
  const u = new URL(raw);
  if (u.protocol !== "https:") throw new Error("http.json: only https URLs are allowed");
  if (isIP(u.hostname) || u.hostname === "localhost" || u.hostname.endsWith(".internal") || u.hostname.endsWith(".local")) {
    throw new Error("http.json: IP/internal hosts are not allowed");
  }
  if (u.username || u.password) throw new Error("http.json: credentials in URL are not allowed");
  if (!allowedHosts.includes(u.hostname.toLowerCase())) throw new Error(`http.json: host ${u.hostname} is not allow-listed`);
  return u;
}

function read(obj: unknown, path: string): unknown {
  if (!path) return obj;
  let cur: unknown = obj;
  for (const p of path.split(".")) {
    if (cur == null || typeof cur !== "object" || p === "__proto__" || p === "constructor") return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : undefined);
const nbr = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);

export function mapItem(item: unknown, p: HttpJsonParams, nowIso: string, index: number): RawLead | null {
  const m = p.fieldMap;
  const name = str(read(item, m.name ?? "name"));
  if (!name) return null;
  const social: RawLead["social"] = {};
  for (const platform of ["linkedin", "x", "instagram", "facebook"] as const) {
    const v = m[platform] ? str(read(item, m[platform]!)) : undefined;
    if (v) social[platform] = v;
  }
  return {
    name,
    category: m.category ? str(read(item, m.category)) : undefined,
    website: m.website ? str(read(item, m.website)) : undefined,
    email: m.email ? str(read(item, m.email)) : undefined,
    phone: m.phone ? str(read(item, m.phone)) : undefined,
    address: m.address ? str(read(item, m.address)) : undefined,
    city: m.city ? str(read(item, m.city)) : undefined,
    country: m.country ? str(read(item, m.country)) : undefined,
    lat: m.lat ? nbr(read(item, m.lat)) : undefined,
    lng: m.lng ? nbr(read(item, m.lng)) : undefined,
    social,
    source: { connector: "http.json", externalId: m.id ? (str(read(item, m.id)) ?? String(index)) : String(index), fetchedAt: nowIso },
  };
}

export function httpJsonConnector(params: HttpJsonParams): Connector {
  return makeConnector(`http.json:${params.connectorLabel}`, `HTTP JSON (${params.connectorLabel})`, "http", "Pull leads from an allow-listed JSON API using a field map.", async (q, ctx) =>
    traced({ id: "http.json", label: `HTTP JSON ${params.connectorLabel}` }, ctx, undefined, async () => {
      const allowed = (ctx.env.HTTP_CONNECTOR_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
      if (!allowed.length) throw new Error("http.json: disabled — operator must set HTTP_CONNECTOR_ALLOWED_HOSTS");
      const url = assertAllowedUrl(params.url, allowed);
      const term = [q.category, ...(q.keywords ?? []), q.location?.text].filter(Boolean).join(" ");
      if (params.queryParam && term) url.searchParams.set(params.queryParam, term);
      const headers: Record<string, string> = { Accept: "application/json" };
      for (const [k, v] of Object.entries(params.headers)) {
        if (v.startsWith("env:")) {
          const name = v.slice(4);
          // Only operator-provisioned secrets may be referenced — never arbitrary process env.
          if (!name.startsWith("CONNECTOR_SECRET_")) throw new Error("http.json: header env refs must start with CONNECTOR_SECRET_");
          const val = ctx.env[name];
          if (!val) throw new Error(`http.json: env ${name} not set`);
          headers[k] = val;
        } else headers[k] = v;
      }
      const res = await ctx.fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`http.json ${res.status}`);
      const json: unknown = await res.json();
      const items = read(json, params.itemsPath);
      if (!Array.isArray(items)) throw new Error("http.json: itemsPath did not resolve to an array");
      const nowIso = ctx.now().toISOString();
      return items
        .slice(0, q.limit ?? 100)
        .map((it, i) => mapItem(it, params, nowIso, i))
        .filter((l): l is RawLead => l !== null);
    }),
  );
}
