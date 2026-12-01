import { CITIES, findCity } from "../geo.js";
import type { Connector } from "../types.js";
import { makeConnector, traced } from "./compose.js";
import { socialPostsFor } from "./sampleData.js";

/** Offline social-listening connector: synthetic public posts that contain buying-intent language. */
export const sampleSocial: Connector = makeConnector(
  "sample.social",
  "Sample Social Listening (offline)",
  "social",
  "Synthetic public posts with intent language, for learning signal scoring without touching real people.",
  async (q, ctx) =>
    traced({ id: "sample.social", label: "Sample Social" }, ctx, undefined, async () => {
      const city = findCity(q.location?.text) ?? CITIES[0]!;
      const category = (q.category ?? q.keywords?.[0] ?? "dentist").toLowerCase();
      return socialPostsFor(city, category, Math.min(q.limit ?? 12, 60));
    }),
);
