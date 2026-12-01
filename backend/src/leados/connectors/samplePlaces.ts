import { CITIES, findCity, haversineKm } from "../geo.js";
import type { Connector, RawLead } from "../types.js";
import { makeConnector, traced } from "./compose.js";
import { CATEGORIES, businessesFor, type SampleCategory } from "./sampleData.js";

/** Offline, deterministic "map" connector. Works with no network or keys — the teaching default. */
export const samplePlaces: Connector = makeConnector(
  "sample.places",
  "Sample Places (offline)",
  "map",
  "Synthetic local businesses in Austin, London, Berlin and Toronto. Zero setup.",
  async (q, ctx) =>
    traced({ id: "sample.places", label: "Sample Places" }, ctx, undefined, async () => {
      const centre = q.location?.lat != null && q.location?.lng != null ? { lat: q.location.lat, lng: q.location.lng } : undefined;
      const city = findCity(q.location?.text) ?? (centre ? [...CITIES].sort((a, b) => haversineKm(centre, a) - haversineKm(centre, b))[0] : CITIES[0]!);
      const cats = (q.category ? [q.category.toLowerCase()] : (q.keywords ?? []).map((k) => k.toLowerCase())).filter((c): c is SampleCategory => (CATEGORIES as readonly string[]).includes(c));
      const wanted = cats.length ? cats : [...CATEGORIES];
      let out: RawLead[] = wanted.flatMap((c) => businessesFor(city!, c, cats.length ? 14 : 4));
      if (centre && q.location?.radiusKm) out = out.filter((l) => l.lat != null && l.lng != null && haversineKm(centre, { lat: l.lat, lng: l.lng }) <= q.location!.radiusKm!);
      return out.slice(0, q.limit ?? 50);
    }),
);
