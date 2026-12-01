import { CITIES, type City } from "../geo.js";
import type { RawLead, RawSignal, SocialPlatform } from "../types.js";

/**
 * Fully synthetic dataset for teaching. Names are invented, domains use the reserved `.example`
 * TLD, and phone numbers sit in ranges reserved for fiction (NANP 555-01xx, Ofcom 020 7946 0xxx,
 * Bundesnetzagentur 030 23125 xxx). Nothing here can reach a real person or business.
 */
export const CATEGORIES = ["dentist", "cafe", "gym", "salon", "accountant", "plumber", "coworking", "boutique", "agency"] as const;
export type SampleCategory = (typeof CATEGORIES)[number];

const NAME_PARTS: Record<SampleCategory, { a: string[]; b: string[] }> = {
  dentist: { a: ["Bright", "Gentle", "Pearl", "Maple", "Harbor", "Willow", "Clear", "Summit"], b: ["Smile Dental", "Dentistry", "Dental Care", "Tooth Studio"] },
  cafe: { a: ["Copper", "Morning", "Juniper", "Velvet", "Little", "Ember", "Fig & Olive", "Daily"], b: ["Cafe", "Coffee House", "Roasters", "Bakehouse"] },
  gym: { a: ["Iron", "Pulse", "Atlas", "Forge", "Momentum", "Peak", "Titan", "Northside"], b: ["Fitness", "Gym", "Athletic Club", "Strength Lab"] },
  salon: { a: ["Luna", "Mirror", "Silk", "Velvet", "Studio", "Aura", "Scissor", "Honey"], b: ["Hair Studio", "Salon", "Beauty Bar", "Barbers"] },
  accountant: { a: ["Clarity", "Ledger", "Keystone", "Prime", "Anchor", "Beacon", "Fairway", "Cornerstone"], b: ["Accounting", "Tax & Advisory", "Bookkeeping", "CPA Group"] },
  plumber: { a: ["Rapid", "Blue Pipe", "Trusty", "Flow", "Reliable", "Copperline", "Anytime", "Sure"], b: ["Plumbing", "Plumbers", "Drain & Pipe", "Heating & Plumbing"] },
  coworking: { a: ["Hive", "Common", "Bridge", "Loft", "Orbit", "Grid", "Canvas", "Nook"], b: ["Cowork", "Workspace", "Collective", "Hub"] },
  boutique: { a: ["Thread", "Indigo", "Marlow", "Sparrow", "Cedar", "Rouge", "Linen", "Tilly"], b: ["Boutique", "Goods", "Mercantile", "Atelier"] },
  agency: { a: ["Northstar", "Pixel", "Lumen", "Crest", "Vector", "Mosaic", "Echo", "Foundry"], b: ["Creative", "Digital", "Marketing", "Studio"] },
};

const STREETS = ["Main St", "Oak Ave", "Market St", "River Rd", "Station Rd", "High St", "Park Lane", "Mill St", "Elm St", "Church Rd"];

/** Deterministic PRNG so the same query always yields the same "world". */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string) => [...s].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 7);
const pick = <T,>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
const slug = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function fictionalPhone(city: City, r: () => number): string {
  const n = String(Math.floor(r() * 100)).padStart(2, "0");
  switch (city.country) {
    case "US":
      return `+1 512 555 01${n}`;
    case "CA":
      return `+1 416 555 01${n}`;
    case "GB":
      return `+44 20 7946 0${String(Math.floor(r() * 1000)).padStart(3, "0")}`;
    default:
      return `+49 30 23125 ${String(Math.floor(r() * 1000)).padStart(3, "0")}`;
  }
}

export function businessesFor(city: City, category: SampleCategory, count = 10): RawLead[] {
  const r = mulberry32(hash(`${city.key}:${category}`));
  const parts = NAME_PARTS[category];
  const seen = new Set<string>();
  const out: RawLead[] = [];
  const now = new Date("2026-01-01T00:00:00.000Z").toISOString();
  let guard = 0;
  while (out.length < count && guard++ < count * 8) {
    const name = `${pick(r, parts.a)} ${pick(r, parts.b)}`;
    if (seen.has(name)) continue;
    seen.add(name);
    const s = slug(name);
    const hasSite = r() < 0.8;
    const hasEmail = hasSite && r() < 0.75;
    const social: Partial<Record<SocialPlatform, string>> = {};
    if (r() < 0.55) social.instagram = `${s.replace(/-/g, "")}`;
    if (r() < 0.35) social.facebook = `${s.replace(/-/g, ".")}`;
    if (r() < 0.25) social.linkedin = `company/${s}`;
    out.push({
      name,
      category,
      website: hasSite ? `https://www.${s}.example` : undefined,
      email: hasEmail ? `${r() < 0.5 ? "info" : "hello"}@${s}.example` : undefined,
      phone: r() < 0.9 ? fictionalPhone(city, r) : undefined,
      address: `${10 + Math.floor(r() * 890)} ${pick(r, STREETS)}, ${city.name}`,
      city: city.name,
      region: city.region,
      country: city.country,
      lat: Number((city.lat + (r() - 0.5) * 0.09).toFixed(5)),
      lng: Number((city.lng + (r() - 0.5) * 0.12).toFixed(5)),
      rating: Number((3.2 + r() * 1.8).toFixed(1)),
      reviewCount: Math.floor(r() * 400),
      social,
      source: { connector: "sample.places", externalId: `${city.key}-${category}-${out.length}`, fetchedAt: now, license: "Synthetic teaching data" },
    });
  }
  return out;
}

const PEOPLE = ["Maya R.", "Jordan T.", "Sam K.", "Priya N.", "Leo M.", "Ava C.", "Noah B.", "Zoe H.", "Ravi S.", "Emma L."];
const PLATFORMS: SocialPlatform[] = ["x", "reddit", "linkedin", "facebook", "instagram", "bluesky"];

const POST_TEMPLATES = [
  "Anyone recommend a good {cat} in {city}? Need someone this week.",
  "Looking for a {cat} near me in {city}, budget is flexible. DM me!",
  "Switching from my old {cat} — alternatives in {city}? Open to suggestions.",
  "Just opened a new location in {city} and I'm hiring. Also need a {cat} partner.",
  "Loving the {city} weather today. Coffee first.",
  "Already found a {cat}, thanks everyone! Not looking anymore.",
  "How much does a {cat} usually cost per month in {city}?",
  "Giveaway time!! follow for follow, crypto prizes",
];

export function socialPostsFor(city: City, category: string, count = 12): RawLead[] {
  const r = mulberry32(hash(`social:${city.key}:${category}`));
  const now = new Date("2026-01-01T00:00:00.000Z");
  const out: RawLead[] = [];
  for (let i = 0; i < count; i++) {
    const person = pick(r, PEOPLE);
    const platform = pick(r, PLATFORMS);
    const handle = `${person.toLowerCase().replace(/[^a-z]/g, "_")}_${city.key.slice(0, 3)}${i}`;
    const text = pick(r, POST_TEMPLATES).replace("{cat}", category).replace("{city}", city.name);
    const signal: RawSignal = {
      platform,
      handle,
      url: `https://${platform}.example/${handle}/status/${1000 + i}`,
      text,
      postedAt: new Date(now.getTime() - Math.floor(r() * 72) * 3600_000).toISOString(),
    };
    out.push({
      name: person,
      category,
      city: city.name,
      region: city.region,
      country: city.country,
      social: { [platform]: handle },
      signals: [signal],
      tags: ["social-signal"],
      source: { connector: "sample.social", externalId: `${platform}:${handle}:${i}`, url: signal.url, fetchedAt: now.toISOString(), license: "Synthetic teaching data" },
    });
  }
  return out;
}

export { CITIES };
