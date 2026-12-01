import { describe, it, expect } from "vitest";
import { normalizeEmail, normalizePhone, normalizeWebsite, normalizeLead, parseSocial, nameKey } from "../../src/leados/normalize.js";
import { findDuplicate, dedupeBatch } from "../../src/leados/dedupe.js";
import { scoreFacts, DEFAULT_PROFILE } from "../../src/leados/scoring.js";
import { scoreIntent } from "../../src/leados/signals.js";
import { evalCondition } from "../../src/leados/conditions.js";
import { jaroWinkler } from "../../src/leados/similarity.js";
import { haversineKm } from "../../src/leados/geo.js";
import type { RawLead } from "../../src/leados/types.js";

const src = { connector: "t", fetchedAt: "2026-01-01T00:00:00Z" };
const raw = (o: Partial<RawLead>): RawLead => ({ name: "Test Biz", source: src, ...o });

describe("normalize", () => {
  it("normalizes emails and flags role-based mailboxes", () => {
    expect(normalizeEmail(" Info@Acme.Example ")).toEqual({ email: "info@acme.example", roleBased: true });
    expect(normalizeEmail("jo@acme.example").roleBased).toBe(false);
    expect(normalizeEmail("not-an-email").email).toBeNull();
    expect(normalizeEmail("mailto:a@b.co").email).toBe("a@b.co");
  });
  it("normalizes websites to a bare domain", () => {
    expect(normalizeWebsite("HTTP://www.Acme.example/")).toEqual({ website: "http://acme.example", domain: "acme.example" });
    expect(normalizeWebsite("acme.example/about").domain).toBe("acme.example");
    expect(normalizeWebsite("localhost").domain).toBeNull();
    expect(normalizeWebsite("")).toEqual({ website: null, domain: null });
  });
  it("normalizes phones to E.164", () => {
    expect(normalizePhone("(512) 555-0142", "US")).toBe("+15125550142");
    expect(normalizePhone("1-512-555-0142", "US")).toBe("+15125550142");
    expect(normalizePhone("+44 20 7946 0123")).toBe("+442079460123");
    expect(normalizePhone("020 7946 0123", "GB")).toBe("+442079460123");
    expect(normalizePhone("12345", "US")).toBeNull();
    expect(normalizePhone("5125550142")).toBeNull(); // no country, no +
  });
  it("builds a stable name key", () => {
    expect(nameKey("The Daily Cafe, LLC")).toBe("daily cafe");
    expect(nameKey("Café  Münch & Co.")).toBe("cafe munch and");
  });
  it("parses social URLs and bare handles", () => {
    expect(parseSocial("https://www.instagram.com/Bright.Smile/")).toEqual({ platform: "instagram", handle: "bright.smile" });
    expect(parseSocial("https://linkedin.com/company/acme")).toEqual({ platform: "linkedin", handle: "acme" });
    expect(parseSocial("@Acme", "x")).toEqual({ platform: "x", handle: "acme" });
    expect(parseSocial("not a handle!!")).toBeNull();
  });
  it("drops unusable leads and clamps bad geo/rating", () => {
    expect(normalizeLead(raw({ name: "   " }))).toBeNull();
    const n = normalizeLead(raw({ lat: 999, lng: 10, rating: 9, tags: ["A", "a", " b "] }))!;
    expect(n.lat).toBeNull();
    expect(n.rating).toBeNull();
    expect(n.tags).toEqual(["a", "b"]);
  });
  it("emits dedupe keys from every identifier", () => {
    const n = normalizeLead(raw({ website: "https://acme.example", email: "a@acme.example", phone: "+15125550142", city: "Austin", social: { instagram: "acme" } }))!;
    expect(n.dedupeKeys).toEqual(expect.arrayContaining(["d:acme.example", "e:a@acme.example", "p:+15125550142", "s:instagram:acme", "n:test biz|austin"]));
  });
});

describe("dedupe", () => {
  const a = normalizeLead(raw({ name: "Bright Smile Dental", website: "https://brightsmile.example", city: "Austin", lat: 30.27, lng: -97.74 }))!;
  const cand = (n: typeof a, id: string) => ({ id, nameKey: n.nameKey, city: n.city, lat: n.lat, lng: n.lng, dedupeKeys: n.dedupeKeys });

  it("matches on a strong key (domain)", () => {
    const b = normalizeLead(raw({ name: "Totally Different Name", website: "www.brightsmile.example" }))!;
    expect(findDuplicate(b, [cand(a, "x")])).toMatchObject({ id: "x", reason: "domain", confidence: 1 });
  });
  it("matches near-identical names within 300m", () => {
    const b = normalizeLead(raw({ name: "Bright Smile Dentistry", lat: 30.2701, lng: -97.7401 }))!;
    const hit = findDuplicate(b, [cand(a, "x")]);
    expect(hit?.reason).toBe("fuzzy_name_geo");
  });
  it("does not match far-apart look-alikes", () => {
    const b = normalizeLead(raw({ name: "Bright Smile Dental", lat: 31.0, lng: -97.0 }))!;
    expect(findDuplicate(b, [cand(a, "x")])).toBeNull();
  });
  it("collapses a batch and fills gaps without overwriting", () => {
    const x = normalizeLead(raw({ name: "Acme Gym", website: "https://acme.example", phone: "+15125550142" }))!;
    const y = normalizeLead(raw({ name: "Acme Fitness", website: "https://acme.example", email: "hi@acme.example", phone: "+19999999999" }))!;
    const { unique, merged } = dedupeBatch([x, y]);
    expect(merged).toBe(1);
    expect(unique).toHaveLength(1);
    expect(unique[0]!.name).toBe("Acme Gym");
    expect(unique[0]!.email).toBe("hi@acme.example");
    expect(unique[0]!.phone).toBe("+15125550142");
  });
  it("jaro-winkler sanity", () => {
    expect(jaroWinkler("martha", "marhta")).toBeGreaterThan(0.96);
    expect(jaroWinkler("abc", "xyz")).toBe(0);
  });
  it("haversine ~ known distance", () => {
    const d = haversineKm({ lat: 51.5072, lng: -0.1276 }, { lat: 48.8566, lng: 2.3522 });
    expect(d).toBeGreaterThan(330);
    expect(d).toBeLessThan(350);
  });
});

describe("conditions", () => {
  it("evaluates ops", () => {
    const o = { rating: 4.5, tags: ["a", "b"], city: "Austin", nested: { x: 1 } };
    expect(evalCondition(o, { field: "rating", op: "gte", value: 4 })).toBe(true);
    expect(evalCondition(o, { field: "city", op: "eq", value: "austin" })).toBe(true);
    expect(evalCondition(o, { field: "tags", op: "contains", value: "A" })).toBe(true);
    expect(evalCondition(o, { field: "city", op: "in", value: ["Berlin", "Austin"] })).toBe(true);
    expect(evalCondition(o, { field: "nested.x", op: "exists" })).toBe(true);
    expect(evalCondition(o, { field: "missing", op: "missing" })).toBe(true);
    expect(evalCondition(o, { field: "__proto__.x", op: "exists" })).toBe(false);
  });
});

describe("scoring", () => {
  const base = { category: "dentist", city: "Austin", country: "US", hasWebsite: false, hasEmail: false, emailRoleBased: false, hasPhone: false, hasGeo: true, rating: null, reviewCount: null, socialCount: 0, signalCount: 0, maxIntent: 0, tags: [], source: "sample.places" };
  it("explains every point", () => {
    const r = scoreFacts({ ...base, hasEmail: true, hasPhone: true, hasWebsite: true, rating: 4.6 });
    expect(r.breakdown.map((b) => b.ruleId)).toEqual(["baseline", "has_email", "named_email", "has_phone", "has_website", "good_rating"]);
    expect(r.score).toBe(DEFAULT_PROFILE.baseline + 15 + 10 + 10 + 10 + 8);
    expect(r.grade).toBe("B");
  });
  it("clamps to 0..100 and rewards inbound + intent", () => {
    const r = scoreFacts({ ...base, hasEmail: true, hasPhone: true, hasWebsite: true, rating: 5, socialCount: 3, maxIntent: 90, source: "capture:form" });
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.grade).toBe("A");
    expect(scoreFacts(base, { baseline: 0, rules: [{ id: "n", label: "n", when: [{ field: "hasGeo", op: "eq", value: true }], points: -50 }] }).score).toBe(0);
  });
});

describe("intent signals", () => {
  it("scores need + urgency highly", () => {
    const r = scoreIntent("Anyone recommend a good dentist in Austin? Need someone this week.");
    expect(r.intent).toBeGreaterThanOrEqual(70);
    expect(r.matched).toEqual(expect.arrayContaining(["asks for recommendations", "has urgency"]));
  });
  it("zeroes out not-in-market and spam", () => {
    expect(scoreIntent("Already found a dentist, thanks! Not looking anymore.").intent).toBe(0);
    expect(scoreIntent("Giveaway!! follow for follow crypto").intent).toBe(0);
  });
  it("is low for idle chatter", () => {
    expect(scoreIntent("Loving the weather today.").intent).toBeLessThan(40);
  });
});
