import type { NormalizedLead, RawLead, SocialHandles, SocialPlatform } from "./types.js";
import { SOCIAL_PLATFORMS } from "./types.js";

const CALLING_CODES: Record<string, string> = {
  US: "1",
  CA: "1",
  GB: "44",
  DE: "49",
  AU: "61",
  IN: "91",
  FR: "33",
  ES: "34",
  NL: "31",
};

const LEGAL_SUFFIXES = new Set([
  "llc",
  "inc",
  "ltd",
  "limited",
  "gmbh",
  "co",
  "corp",
  "pvt",
  "plc",
  "sa",
  "bv",
]);

const ROLE_LOCALPARTS = new Set([
  "info",
  "contact",
  "hello",
  "sales",
  "support",
  "admin",
  "office",
  "team",
  "enquiries",
  "bookings",
]);

export function cleanText(v: string | undefined | null, max = 500): string | null {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
}

export function normalizeEmail(raw: string | undefined | null): { email: string | null; roleBased: boolean } {
  const s = cleanText(raw, 254)?.toLowerCase().replace(/^mailto:/, "") ?? null;
  if (!s || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return { email: null, roleBased: false };
  const local = s.split("@")[0]!;
  return { email: s, roleBased: ROLE_LOCALPARTS.has(local) };
}

export function normalizeWebsite(raw: string | undefined | null): { website: string | null; domain: string | null } {
  const s = cleanText(raw, 300);
  if (!s) return { website: null, domain: null };
  try {
    const url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (!url.hostname.includes(".")) return { website: null, domain: null };
    const domain = url.hostname.toLowerCase().replace(/^www\./, "");
    return { website: `${url.protocol}//${domain}${url.pathname === "/" ? "" : url.pathname}`, domain };
  } catch {
    return { website: null, domain: null };
  }
}

export function domainFromEmail(email: string | null): string | null {
  return email ? (email.split("@")[1] ?? null) : null;
}

/** Light-weight E.164 normaliser. Returns null for anything that cannot plausibly be a number. */
export function normalizePhone(raw: string | undefined | null, country?: string | null): string | null {
  const s = cleanText(raw, 40);
  if (!s) return null;
  const hasPlus = s.startsWith("+") || s.startsWith("00");
  let digits = s.replace(/\D/g, "");
  if (s.startsWith("00")) digits = digits.slice(2);
  if (hasPlus) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  const cc = country ? CALLING_CODES[country.toUpperCase()] : undefined;
  if (!cc) return null;
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (cc === "1" && digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  const full = cc + digits;
  return full.length >= 8 && full.length <= 15 ? `+${full}` : null;
}

export function nameKey(name: string): string {
  const tokens = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && t !== "the" && !LEGAL_SUFFIXES.has(t));
  return tokens.join(" ");
}

const PLATFORM_HOSTS: Array<[RegExp, SocialPlatform]> = [
  [/(^|\.)linkedin\.com$/, "linkedin"],
  [/(^|\.)(x|twitter)\.com$/, "x"],
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)(facebook|fb)\.com$/, "facebook"],
  [/(^|\.)reddit\.com$/, "reddit"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)youtube\.com$/, "youtube"],
  [/(^|\.)bsky\.app$/, "bluesky"],
];

/** Accepts a profile URL or a bare handle and returns a canonical platform + handle. */
export function parseSocial(
  value: string,
  platformHint?: SocialPlatform,
): { platform: SocialPlatform; handle: string } | null {
  const v = value.trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) {
    try {
      const u = new URL(v);
      const host = u.hostname.toLowerCase();
      const hit = PLATFORM_HOSTS.find(([re]) => re.test(host));
      const platform = hit ? hit[1] : (platformHint ?? "other");
      const parts = u.pathname.split("/").filter(Boolean);
      const skip = new Set(["in", "company", "user", "u", "r", "channel", "profile"]);
      const seg = parts.find((p) => !skip.has(p.toLowerCase())) ?? parts[0];
      if (!seg) return null;
      return { platform, handle: seg.replace(/^@/, "").toLowerCase() };
    } catch {
      return null;
    }
  }
  const handle = v.replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9._-]{1,60}$/.test(handle)) return null;
  return { platform: platformHint ?? "other", handle };
}

export function normalizeSocial(raw: RawLead["social"]): SocialHandles {
  const out: SocialHandles = {};
  if (!raw) return out;
  for (const platform of SOCIAL_PLATFORMS) {
    const v = raw[platform];
    if (!v) continue;
    const parsed = parseSocial(v, platform);
    if (parsed) out[parsed.platform === "other" ? platform : parsed.platform] = parsed.handle;
  }
  return out;
}

export function buildDedupeKeys(l: {
  domain: string | null;
  email: string | null;
  phone: string | null;
  social: SocialHandles;
  nameKey: string;
  city: string | null;
}): string[] {
  const keys: string[] = [];
  if (l.domain) keys.push(`d:${l.domain}`);
  if (l.email) keys.push(`e:${l.email}`);
  if (l.phone) keys.push(`p:${l.phone}`);
  for (const [platform, handle] of Object.entries(l.social)) if (handle) keys.push(`s:${platform}:${handle}`);
  if (l.nameKey && l.city) keys.push(`n:${l.nameKey}|${l.city.toLowerCase()}`);
  return keys;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Turn whatever a connector emitted into a clean, comparable record. Returns null if unusable. */
export function normalizeLead(raw: RawLead): NormalizedLead | null {
  const name = cleanText(raw.name, 200);
  if (!name) return null;
  const { email, roleBased } = normalizeEmail(raw.email);
  const web = normalizeWebsite(raw.website);
  const country = cleanText(raw.country, 2)?.toUpperCase() ?? null;
  const phone = normalizePhone(raw.phone, country);
  const city = cleanText(raw.city, 100);
  const social = normalizeSocial(raw.social);
  const key = nameKey(name);
  const lat = num(raw.lat);
  const lng = num(raw.lng);
  const validGeo = lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const rating = num(raw.rating);
  const lead: NormalizedLead = {
    name,
    nameKey: key,
    category: cleanText(raw.category, 80)?.toLowerCase() ?? null,
    website: web.website,
    domain: web.domain,
    email,
    emailRoleBased: roleBased,
    phone,
    address: cleanText(raw.address, 300),
    city,
    region: cleanText(raw.region, 100),
    country,
    lat: validGeo ? lat : null,
    lng: validGeo ? lng : null,
    rating: rating != null && rating >= 0 && rating <= 5 ? rating : null,
    reviewCount: num(raw.reviewCount),
    social,
    signals: (raw.signals ?? []).filter((s) => s.text?.trim()).slice(0, 20),
    tags: [...new Set((raw.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20),
    notes: cleanText(raw.notes, 2000),
    source: raw.source,
    dedupeKeys: [],
  };
  lead.dedupeKeys = buildDedupeKeys(lead);
  return lead;
}
