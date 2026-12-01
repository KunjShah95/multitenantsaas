import type { Connector, RawLead } from "../types.js";
import { makeConnector, traced } from "./compose.js";

/**
 * Google Places API (New) Text Search. Needs GOOGLE_PLACES_API_KEY (bring your own, billed by Google).
 * Respect Google's terms: show required attributions, and only retain place IDs long-term —
 * re-fetch other fields instead of building a permanent copy of Google's database.
 */
const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.location",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.websiteUri",
  "places.rating",
  "places.userRatingCount",
  "places.primaryTypeDisplayName",
  "places.googleMapsUri",
].join(",");

interface GPlace {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  location?: { latitude: number; longitude: number };
  internationalPhoneNumber?: string;
  nationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  primaryTypeDisplayName?: { text: string };
  googleMapsUri?: string;
}

export const googlePlaces: Connector = makeConnector(
  "google.places",
  "Google Places",
  "map",
  "Google Maps Places Text Search. Requires GOOGLE_PLACES_API_KEY.",
  async (q, ctx) =>
    traced({ id: "google.places", label: "Google Places" }, ctx, undefined, async () => {
      const key = ctx.env.GOOGLE_PLACES_API_KEY;
      if (!key) throw new Error("google.places: GOOGLE_PLACES_API_KEY is not configured");
      const term = [q.category ?? q.keywords?.join(" "), q.location?.text].filter(Boolean).join(" in ");
      if (!term) throw new Error("google.places: provide a category/keywords and a location");
      const body: Record<string, unknown> = { textQuery: term, pageSize: Math.min(q.limit ?? 20, 20) };
      if (q.location?.lat != null && q.location?.lng != null) {
        body.locationBias = { circle: { center: { latitude: q.location.lat, longitude: q.location.lng }, radius: Math.min((q.location.radiusKm ?? 5) * 1000, 50000) } };
      }
      const res = await ctx.fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": FIELD_MASK },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`google.places ${res.status}`);
      const json = (await res.json()) as { places?: GPlace[] };
      const nowIso = ctx.now().toISOString();
      return (json.places ?? []).map<RawLead>((p) => ({
        name: p.displayName?.text ?? "",
        category: (q.category ?? p.primaryTypeDisplayName?.text)?.toLowerCase(),
        website: p.websiteUri,
        phone: p.internationalPhoneNumber ?? p.nationalPhoneNumber,
        address: p.formattedAddress,
        lat: p.location?.latitude,
        lng: p.location?.longitude,
        rating: p.rating,
        reviewCount: p.userRatingCount,
        source: { connector: "google.places", externalId: p.id, url: p.googleMapsUri, fetchedAt: nowIso, license: "Google Maps Platform terms apply" },
      }));
    }),
);
