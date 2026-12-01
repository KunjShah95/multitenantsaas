import { haversineKm } from "./geo.js";
import { jaroWinkler } from "./similarity.js";
import type { NormalizedLead } from "./types.js";

export interface DedupeCandidate {
  id: string;
  nameKey: string;
  city: string | null;
  lat: number | null;
  lng: number | null;
  dedupeKeys: string[];
}

export type MatchReason = "domain" | "email" | "phone" | "social" | "name_city" | "fuzzy_name_geo";

export interface MatchResult {
  id: string;
  reason: MatchReason;
  confidence: number;
}

const FUZZY_THRESHOLD = 0.9;
const FUZZY_MAX_KM = 0.3;

const reasonForKey = (k: string): MatchReason =>
  k.startsWith("d:") ? "domain" : k.startsWith("e:") ? "email" : k.startsWith("p:") ? "phone" : k.startsWith("s:") ? "social" : "name_city";

/**
 * Strong keys (domain / email / phone / social handle / exact name+city) win outright.
 * Otherwise two records within ~300m with a near-identical name are treated as the same place.
 */
export function findDuplicate(lead: NormalizedLead, candidates: DedupeCandidate[]): MatchResult | null {
  const mine = new Set(lead.dedupeKeys);
  let best: MatchResult | null = null;
  for (const c of candidates) {
    const shared = c.dedupeKeys.filter((k) => mine.has(k));
    if (shared.length) {
      const strongest = shared.find((k) => !k.startsWith("n:")) ?? shared[0]!;
      const confidence = strongest.startsWith("n:") ? 0.9 : 1;
      if (!best || confidence > best.confidence) best = { id: c.id, reason: reasonForKey(strongest), confidence };
      continue;
    }
    if (lead.lat != null && lead.lng != null && c.lat != null && c.lng != null) {
      const km = haversineKm({ lat: lead.lat, lng: lead.lng }, { lat: c.lat, lng: c.lng });
      if (km <= FUZZY_MAX_KM) {
        const sim = jaroWinkler(lead.nameKey, c.nameKey);
        if (sim >= FUZZY_THRESHOLD && (!best || sim > best.confidence)) {
          best = { id: c.id, reason: "fuzzy_name_geo", confidence: Number(sim.toFixed(3)) };
        }
      }
    }
  }
  return best;
}

/** Collapse duplicates inside one batch (before touching the DB). First occurrence wins, later ones fill gaps. */
export function dedupeBatch(leads: NormalizedLead[]): { unique: NormalizedLead[]; merged: number } {
  const unique: NormalizedLead[] = [];
  let merged = 0;
  for (const lead of leads) {
    const cands: DedupeCandidate[] = unique.map((u, i) => ({
      id: String(i),
      nameKey: u.nameKey,
      city: u.city,
      lat: u.lat,
      lng: u.lng,
      dedupeKeys: u.dedupeKeys,
    }));
    const hit = findDuplicate(lead, cands);
    if (hit) {
      unique[Number(hit.id)] = mergeLeads(unique[Number(hit.id)]!, lead);
      merged++;
    } else unique.push(lead);
  }
  return { unique, merged };
}

/** Fill gaps in `base` from `incoming`; never overwrites existing data. */
export function mergeLeads(base: NormalizedLead, incoming: NormalizedLead): NormalizedLead {
  const pick = <T,>(a: T | null, b: T | null): T | null => (a ?? b);
  const merged: NormalizedLead = {
    ...base,
    category: pick(base.category, incoming.category),
    website: pick(base.website, incoming.website),
    domain: pick(base.domain, incoming.domain),
    email: pick(base.email, incoming.email),
    emailRoleBased: base.email ? base.emailRoleBased : incoming.emailRoleBased,
    phone: pick(base.phone, incoming.phone),
    address: pick(base.address, incoming.address),
    city: pick(base.city, incoming.city),
    region: pick(base.region, incoming.region),
    country: pick(base.country, incoming.country),
    lat: pick(base.lat, incoming.lat),
    lng: pick(base.lng, incoming.lng),
    rating: pick(base.rating, incoming.rating),
    reviewCount: pick(base.reviewCount, incoming.reviewCount),
    social: { ...incoming.social, ...base.social },
    signals: [...base.signals, ...incoming.signals].slice(0, 20),
    tags: [...new Set([...base.tags, ...incoming.tags])],
    notes: pick(base.notes, incoming.notes),
    dedupeKeys: [...new Set([...base.dedupeKeys, ...incoming.dedupeKeys])],
  };
  return merged;
}
