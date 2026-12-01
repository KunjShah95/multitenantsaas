import type { Connector, ConnectorContext, FinderQuery, RawLead } from "../types.js";
import { makeConnector, traced } from "./compose.js";

/**
 * Real "map" connector backed by OpenStreetMap: Nominatim (geocode) + Overpass (POIs).
 * Both are public, keyless APIs. Be polite: identify yourself, cache, and keep volumes low
 * (see https://operations.osmfoundation.org/policies/nominatim/). Data is ODbL — keep attribution.
 */
const CATEGORY_TAGS: Record<string, string[]> = {
  dentist: ['"amenity"="dentist"'],
  cafe: ['"amenity"="cafe"'],
  gym: ['"leisure"="fitness_centre"'],
  salon: ['"shop"="hairdresser"', '"shop"="beauty"'],
  accountant: ['"office"="accountant"'],
  plumber: ['"craft"="plumber"'],
  coworking: ['"amenity"="coworking_space"', '"office"="coworking"'],
  boutique: ['"shop"="clothes"', '"shop"="boutique"'],
  agency: ['"office"="advertising_agency"', '"office"="marketing"'],
  restaurant: ['"amenity"="restaurant"'],
};

export const OSM_CATEGORIES = Object.keys(CATEGORY_TAGS);

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

async function geocode(text: string, ctx: ConnectorContext): Promise<{ lat: number; lng: number } | null> {
  const ua = ctx.env.OSM_USER_AGENT ?? "LeadOS-teaching/1.0";
  const res = await ctx.fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(text)}`, {
    headers: { "User-Agent": ua, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`nominatim ${res.status}`);
  const rows = (await res.json()) as Array<{ lat: string; lon: string }>;
  const first = rows[0];
  return first ? { lat: Number(first.lat), lng: Number(first.lon) } : null;
}

/** Exported for tests: builds the Overpass QL for a query. */
export function buildOverpassQuery(category: string, lat: number, lng: number, radiusM: number, limit: number): string {
  const tags = CATEGORY_TAGS[category];
  if (!tags) throw new Error(`osm: unsupported category "${category}"`);
  const clauses = tags.map((t) => `nwr[${t}][name](around:${Math.round(radiusM)},${lat},${lng});`).join("");
  return `[out:json][timeout:25];(${clauses});out center tags ${Math.min(limit, 100)};`;
}

export function elementToLead(el: OverpassElement, category: string, nowIso: string): RawLead | null {
  const t = el.tags ?? {};
  if (!t.name) return null;
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  const street = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
  return {
    name: t.name,
    category,
    website: t.website ?? t["contact:website"],
    email: t.email ?? t["contact:email"],
    phone: t.phone ?? t["contact:phone"],
    address: [street, t["addr:city"]].filter(Boolean).join(", ") || undefined,
    city: t["addr:city"],
    country: t["addr:country"],
    lat,
    lng,
    social: {
      ...(t["contact:instagram"] ? { instagram: t["contact:instagram"] } : {}),
      ...(t["contact:facebook"] ? { facebook: t["contact:facebook"] } : {}),
    },
    source: {
      connector: "osm.overpass",
      externalId: `${el.type}/${el.id}`,
      url: `https://www.openstreetmap.org/${el.type}/${el.id}`,
      fetchedAt: nowIso,
      license: "ODbL © OpenStreetMap contributors",
    },
  };
}

export const osmOverpass: Connector = makeConnector(
  "osm.overpass",
  "OpenStreetMap (Overpass)",
  "map",
  "Real businesses from OpenStreetMap. Keyless, public data under ODbL; mind the usage policy.",
  async (q: FinderQuery, ctx) =>
    traced({ id: "osm.overpass", label: "OpenStreetMap" }, ctx, undefined, async () => {
      const category = (q.category ?? q.keywords?.[0] ?? "").toLowerCase();
      if (!category) throw new Error("osm: a category is required (e.g. dentist, cafe, gym)");
      let centre = q.location?.lat != null && q.location?.lng != null ? { lat: q.location.lat, lng: q.location.lng } : null;
      if (!centre && q.location?.text) centre = await geocode(q.location.text, ctx);
      if (!centre) throw new Error("osm: could not resolve a location");
      const radiusM = (q.location?.radiusKm ?? 3) * 1000;
      const ql = buildOverpassQuery(category, centre.lat, centre.lng, radiusM, q.limit ?? 50);
      const endpoint = ctx.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";
      const res = await ctx.fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": ctx.env.OSM_USER_AGENT ?? "LeadOS-teaching/1.0" },
        body: `data=${encodeURIComponent(ql)}`,
      });
      if (!res.ok) throw new Error(`overpass ${res.status}`);
      const body = (await res.json()) as { elements?: OverpassElement[] };
      const nowIso = ctx.now().toISOString();
      return (body.elements ?? []).map((e) => elementToLead(e, category, nowIso)).filter((l): l is RawLead => l !== null);
    }),
);
