import { describe, it, expect, vi } from "vitest";
import { createContext } from "../../src/leados/connectors/registry.js";
import { samplePlaces } from "../../src/leados/connectors/samplePlaces.js";
import { sampleSocial } from "../../src/leados/connectors/sampleSocial.js";
import { merge, fallback, pipe, retry, cache, limit, filterLeads, dedupeLeads, tagLeads, compose, makeConnector, rateLimit } from "../../src/leados/connectors/compose.js";
import { compileRecipe, runRecipe, validateRecipeShape, recipeNodeSchema, STARTER_RECIPES, type RecipeNode } from "../../src/leados/connectors/recipe.js";
import { osmOverpass, buildOverpassQuery } from "../../src/leados/connectors/osmOverpass.js";
import { googlePlaces } from "../../src/leados/connectors/googlePlaces.js";
import { httpJsonConnector, httpJsonParamsSchema, assertAllowedUrl } from "../../src/leados/connectors/httpJson.js";
import { pickConnectorEnv, describeConnectors } from "../../src/leados/connectors/registry.js";
import type { FinderQuery, RawLead } from "../../src/leados/types.js";

const q: FinderQuery = { category: "dentist", location: { text: "Austin, TX" }, limit: 50 };
const ctx = (over = {}) => createContext({ cache: new Map(), trace: [], sleep: async () => {}, env: {}, ...over });
const lead = (name: string, extra: Partial<RawLead> = {}): RawLead => ({ name, source: { connector: "t", externalId: name, fetchedAt: "2026-01-01T00:00:00Z" }, ...extra });
const stub = (id: string, leads: RawLead[] | Error) =>
  makeConnector(id, id, "map", "stub", async () => {
    if (leads instanceof Error) throw leads;
    return leads;
  });

describe("offline sample connectors", () => {
  it("is deterministic and geo-bounded", async () => {
    const a = await samplePlaces.run(q, ctx());
    const b = await samplePlaces.run(q, ctx());
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(5);
    expect(a.every((l) => l.city === "Austin" && l.category === "dentist")).toBe(true);
    expect(a.every((l) => !l.website || l.website.endsWith(".example"))).toBe(true);
  });
  it("honours radius filters", async () => {
    const all = await samplePlaces.run({ ...q, location: { lat: 30.2672, lng: -97.7431, radiusKm: 0.5 } }, ctx());
    const wide = await samplePlaces.run({ ...q, location: { lat: 30.2672, lng: -97.7431, radiusKm: 50 } }, ctx());
    expect(all.length).toBeLessThan(wide.length);
  });
  it("social connector yields signals with provenance", async () => {
    const out = await sampleSocial.run(q, ctx());
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((l) => l.signals?.length === 1 && l.source.license === "Synthetic teaching data")).toBe(true);
  });
});

describe("composition", () => {
  it("pipe applies decorators left to right and traces each step", async () => {
    const c = ctx();
    const src = stub("s", [lead("A", { phone: "+15125550142" }), lead("B"), lead("A2", { phone: "+15125550142" })]);
    const out = await pipe(src, tagLeads("x"), filterLeads("phone", [{ field: "hasPhone", op: "eq", value: true }]), limit(1)).run(q, c);
    expect(out).toHaveLength(1);
    expect(out[0]!.tags).toContain("x");
    expect(c.trace.map((t) => t.label)).toEqual(expect.arrayContaining(["Map: tag x", "Filter: phone", "Limit 1"]));
  });
  it("compose() is right-to-left", async () => {
    const order: string[] = [];
    const mark = (n: string) => (c: ReturnType<typeof stub>) => makeConnector(n, n, "map", "", async (qq, cc) => { order.push(n); return c.run(qq, cc); });
    await compose(mark("outer"), mark("inner"))(stub("s", [])).run(q, ctx());
    expect(order).toEqual(["outer", "inner"]);
  });
  it("merge unions results and tolerates partial failure", async () => {
    const out = await merge(stub("a", [lead("A")]), stub("b", new Error("boom"))).run(q, ctx());
    expect(out.map((l) => l.name)).toEqual(["A"]);
    await expect(merge(stub("a", new Error("x")), stub("b", new Error("y"))).run(q, ctx())).rejects.toThrow(/all sources failed/);
  });
  it("fallback uses the first non-empty source", async () => {
    expect((await fallback(stub("a", new Error("down")), stub("b", []), stub("c", [lead("C")])).run(q, ctx())).map((l) => l.name)).toEqual(["C"]);
    await expect(fallback(stub("a", new Error("down"))).run(q, ctx())).rejects.toThrow("down");
  });
  it("retry backs off then succeeds; cache serves repeats; rateLimit sleeps", async () => {
    let n = 0;
    const flaky = makeConnector("f", "f", "map", "", async () => {
      if (++n < 3) throw new Error("flaky");
      return [lead("ok")];
    });
    const sleeps: number[] = [];
    const c = ctx({ sleep: async (ms: number) => void sleeps.push(ms) });
    expect(await retry(3, 100)(flaky).run(q, c)).toHaveLength(1);
    expect(sleeps).toEqual([100, 200]);

    let calls = 0;
    const counted = makeConnector("c", "c", "map", "", async () => (calls++, [lead("x")]));
    const cached = cache(60)(counted);
    const c2 = ctx();
    await cached.run(q, c2);
    await cached.run(q, c2);
    expect(calls).toBe(1);

    let t = 1000;
    const slept: number[] = [];
    const rl = rateLimit(500)(stub("r", [lead("r")]));
    const c3 = ctx({ now: () => new Date(t), sleep: async (ms: number) => void slept.push(ms) });
    await rl.run(q, c3);
    t += 100;
    await rl.run(q, c3);
    expect(slept).toEqual([400]);
  });
  it("dedupeLeads removes duplicates across merged sources", async () => {
    const a = lead("Acme Gym", { website: "https://acme.example" });
    const b = lead("ACME Fitness", { website: "https://www.acme.example" });
    const out = await dedupeLeads()(merge(stub("a", [a]), stub("b", [b]))).run(q, ctx());
    expect(out).toHaveLength(1);
    // identical records from the same source collapse too, and gaps are filled from the duplicate
    const x = lead("Same", { website: "https://same.example" });
    const y = lead("Same", { website: "https://same.example", email: "hi@same.example" });
    const merged = await dedupeLeads()(merge(stub("a", [x]), stub("b", [y]))).run(q, ctx());
    expect(merged).toHaveLength(1);
    expect(merged[0]!.email).toBe("hi@same.example");
  });
});

describe("recipes", () => {
  it("validates shape and rejects unknown connectors / excessive size", () => {
    expect(validateRecipeShape({ op: "source", connector: "nope" })).toEqual(['unknown connector "nope"']);
    let deep: RecipeNode = { op: "source", connector: "sample.places" };
    for (let i = 0; i < 10; i++) deep = { op: "dedupe", of: deep };
    expect(validateRecipeShape(deep).join()).toMatch(/deeper/);
    expect(() => compileRecipe({ op: "source", connector: "nope" })).toThrow(/unknown connector/);
    expect(recipeNodeSchema.safeParse({ op: "limit", n: 9999, of: { op: "source", connector: "sample.places" } }).success).toBe(false);
  });
  it("all starter recipes parse", () => {
    for (const r of STARTER_RECIPES) expect(recipeNodeSchema.safeParse(r.recipe).success, r.key).toBe(true);
  });
  it("runs a composed recipe end-to-end with trace", async () => {
    const r = await runRecipe(
      { op: "limit", n: 5, of: { op: "filter", where: [{ field: "hasEmail", op: "eq", value: true }], of: { op: "merge", of: [{ op: "source", connector: "sample.places" }, { op: "source", connector: "sample.social" }] } } },
      q,
      ctx(),
    );
    expect(r.error).toBeUndefined();
    expect(r.leads.length).toBeLessThanOrEqual(5);
    expect(r.trace.length).toBeGreaterThan(3);
  });
  it("captures failures instead of throwing", async () => {
    const r = await runRecipe({ op: "source", connector: "google.places" }, q, ctx());
    expect(r.error).toMatch(/GOOGLE_PLACES_API_KEY/);
    expect(r.trace.at(-1)?.error).toBeDefined();
  });
});

describe("real-world connectors (mocked network)", () => {
  it("OSM: builds QL and maps elements", async () => {
    expect(buildOverpassQuery("dentist", 30.2, -97.7, 3000, 20)).toContain('nwr["amenity"="dentist"][name](around:3000,30.2,-97.7);');
    expect(() => buildOverpassQuery("spaceship", 0, 0, 1, 1)).toThrow(/unsupported/);
    const fetchMock = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("nominatim")) return new Response(JSON.stringify([{ lat: "30.27", lon: "-97.74" }]), { status: 200 });
      return new Response(
        JSON.stringify({ elements: [{ type: "node", id: 1, lat: 30.27, lon: -97.74, tags: { name: "Real Dental", phone: "+1 512 555 0100", website: "realdental.example", "addr:street": "Main", "addr:housenumber": "1", "addr:city": "Austin" } }, { type: "node", id: 2, tags: {} }] }),
        { status: 200 },
      );
    });
    const out = await osmOverpass.run(q, ctx({ fetch: fetchMock as unknown as typeof fetch }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: "Real Dental", city: "Austin", address: "1 Main, Austin" });
    expect(out[0]!.source.license).toMatch(/ODbL/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("Google Places: needs key, sends field mask, maps results", async () => {
    await expect(googlePlaces.run(q, ctx())).rejects.toThrow(/not configured/);
    const fetchMock = vi.fn(async (_u: string | URL, init?: RequestInit) => {
      expect((init!.headers as Record<string, string>)["X-Goog-FieldMask"]).toContain("places.displayName");
      return new Response(JSON.stringify({ places: [{ id: "g1", displayName: { text: "G Dental" }, internationalPhoneNumber: "+1 512 555 0101", rating: 4.8, userRatingCount: 12, location: { latitude: 30.2, longitude: -97.7 } }] }), { status: 200 });
    });
    const out = await googlePlaces.run(q, ctx({ env: { GOOGLE_PLACES_API_KEY: "k" }, fetch: fetchMock as unknown as typeof fetch }));
    expect(out[0]).toMatchObject({ name: "G Dental", rating: 4.8, lat: 30.2 });
    expect(out[0]!.source.externalId).toBe("g1");
  });
  it("http.json: disabled by default, SSRF-guarded, header secrets restricted", async () => {
    const params = httpJsonParamsSchema.parse({ url: "https://api.dir.example/v1/biz", itemsPath: "data.items", fieldMap: { name: "title", phone: "tel", lat: "geo.lat" }, headers: { Authorization: "env:CONNECTOR_SECRET_DIR" } });
    await expect(httpJsonConnector(params).run(q, ctx())).rejects.toThrow(/disabled/);
    expect(() => assertAllowedUrl("http://api.dir.example/x", ["api.dir.example"])).toThrow(/https/);
    expect(() => assertAllowedUrl("https://127.0.0.1/x", ["127.0.0.1"])).toThrow(/IP/);
    expect(() => assertAllowedUrl("https://evil.example/x", ["api.dir.example"])).toThrow(/allow-listed/);
    const leaky = httpJsonParamsSchema.parse({ url: "https://api.dir.example/v1", headers: { "X-Key": "env:JWT_ACCESS_SECRET" } });
    await expect(httpJsonConnector(leaky).run(q, ctx({ env: { HTTP_CONNECTOR_ALLOWED_HOSTS: "api.dir.example", JWT_ACCESS_SECRET: "s" } }))).rejects.toThrow(/CONNECTOR_SECRET_/);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { items: [{ title: "Dir Biz", tel: "+1 512 555 0111", geo: { lat: "30.1" } }, { nope: 1 }] } }), { status: 200 }));
    const out = await httpJsonConnector(params).run(q, ctx({ env: { HTTP_CONNECTOR_ALLOWED_HOSTS: "api.dir.example", CONNECTOR_SECRET_DIR: "tok" }, fetch: fetchMock as unknown as typeof fetch }));
    expect(out).toEqual([expect.objectContaining({ name: "Dir Biz", phone: "+1 512 555 0111", lat: 30.1 })]);
    expect((fetchMock.mock.calls[0] as unknown[])[1]).toMatchObject({ headers: { Authorization: "tok" } });
  });
  it("only exposes whitelisted env to connectors", () => {
    const e = pickConnectorEnv({ JWT_ACCESS_SECRET: "x", DATABASE_URL: "y", GOOGLE_PLACES_API_KEY: "k", CONNECTOR_SECRET_A: "a" });
    expect(Object.keys(e).sort()).toEqual(["CONNECTOR_SECRET_A", "GOOGLE_PLACES_API_KEY"]);
    const info = describeConnectors({});
    expect(info.find((i) => i.id === "google.places")!.available).toBe(false);
    expect(info.find((i) => i.id === "sample.places")!.available).toBe(true);
  });
});
