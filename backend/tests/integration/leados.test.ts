import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import * as dotenv from "dotenv";
import { eq } from "drizzle-orm";
import { createApp } from "../../src/app.js";
import { closeDb, getDb } from "../../src/db/connection.js";
import * as schema from "../../src/db/schema/index.js";
import { __setEmailAdapter } from "../../src/integrations/email/index.js";
import { signBody } from "../../src/leados/capture.js";
import { closeRuntimeDb } from "./helpers.js";

dotenv.config();
const app = createApp();
const PW = "DemoPass123!";
const RUN = Date.now();

/** Each run gets brand-new tenants + users, so the suite is repeatable and isolated from seed data. */
async function provision(slug: string, users: Array<{ key: string; role: "admin" | "rep" | "viewer" }>) {
  const db = getDb();
  const [org] = await db.insert(schema.organizations).values({ slug, name: slug }).returning();
  const [alice] = await db.select().from(schema.users).where(eq(schema.users.email, "alice@acme.test")).limit(1);
  const out: Record<string, { token: string; tenantId: string; userId: string }> = {};
  for (const u of users) {
    const email = `${u.key}-${slug}@lt.test`;
    const [row] = await db.insert(schema.users).values({ email, name: u.key, passwordHash: alice!.passwordHash }).returning();
    await db.insert(schema.memberships).values({ tenantId: org!.id, userId: row!.id, role: u.role });
    const r = await request(app).post("/api/v1/auth/login").send({ email, password: PW, organizationSlug: slug });
    expect(r.status).toBe(200);
    out[u.key] = { token: r.body.data.accessToken, tenantId: org!.id, userId: row!.id };
  }
  return out;
}
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

describe("LeadOS API", () => {
  let admin: { token: string; tenantId: string };
  let rep: { token: string; tenantId: string };
  let viewer: { token: string; tenantId: string };
  let other: { token: string; tenantId: string };
  const sent: Array<{ to: string; subject: string; text: string }> = [];

  beforeAll(async () => {
    const a = await provision(`lt-a-${RUN}`, [{ key: "admin", role: "admin" }, { key: "rep", role: "rep" }, { key: "viewer", role: "viewer" }]);
    const b = await provision(`lt-b-${RUN}`, [{ key: "admin", role: "admin" }]);
    ({ admin, rep, viewer } = a as never);
    other = b.admin!;
    // seed a couple of leads in each tenant so isolation checks are meaningful
    await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: "Tenant A Lead" });
    await request(app).post("/api/v1/leads").set(as(other.token)).send({ name: "Tenant B Lead" });
    __setEmailAdapter({ send: async (p) => void sent.push(p) });
  });
  afterAll(async () => {
    __setEmailAdapter(null);
    await closeDb();
    await closeRuntimeDb();
  });

  describe("RBAC + tenancy", () => {
    it("viewer can read but not write", async () => {
      expect((await request(app).get("/api/v1/leads").set(as(viewer.token))).status).toBe(200);
      const w = await request(app).post("/api/v1/leads").set(as(viewer.token)).send({ name: "Nope Co" });
      expect(w.status).toBe(403);
      expect((await request(app).get("/api/v1/capture/forms").set(as(viewer.token))).status).toBe(403);
    });
    it("rep cannot delete or configure", async () => {
      expect((await request(app).post("/api/v1/capture/forms").set(as(rep.token)).send({ name: "x" })).status).toBe(403);
      const created = await request(app).post("/api/v1/leads").set(as(rep.token)).send({ name: `Del Test ${RUN}`, email: `del-${RUN}@del.example` });
      expect(created.status).toBe(201);
      expect((await request(app).delete(`/api/v1/leads/${created.body.data.id}`).set(as(rep.token))).status).toBe(403);
    });
    it("tenants never see each other's leads", async () => {
      const a = await request(app).get("/api/v1/leads?limit=100").set(as(admin.token));
      const b = await request(app).get("/api/v1/leads?limit=100").set(as(other.token));
      const idsA = new Set(a.body.data.map((l: { id: string }) => l.id));
      expect(b.body.data.some((l: { id: string }) => idsA.has(l.id))).toBe(false);
      const peek = await request(app).get(`/api/v1/leads/${a.body.data[0].id}`).set(as(other.token));
      expect(peek.status).toBe(404);
    });
  });

  describe("leads", () => {
    it("manual create → dedupes on website domain and enriches", async () => {
      const dom = `dedupe-${RUN}.example`;
      const one = await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: "Dedupe Dental", website: `https://www.${dom}` });
      expect(one.status).toBe(201);
      const two = await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: "Totally Different", website: dom, email: `hi@${dom}`, phone: "+1 512 555 0199" });
      expect(two.status).toBe(200);
      expect(two.body.meta.merged).toBe(true);
      expect(two.body.data.id).toBe(one.body.data.id);
      expect(two.body.data.email).toBe(`hi@${dom}`);
      const detail = await request(app).get(`/api/v1/leads/${one.body.data.id}`).set(as(admin.token));
      expect(detail.body.data.activities.map((a: { type: string }) => a.type)).toEqual(expect.arrayContaining(["merged", "found"]));
      expect(detail.body.data.scoreBreakdown.length).toBeGreaterThan(1);
    });
    it("stage change logs activity; reply stops sequences; validation errors are 400", async () => {
      const l = await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: `Stage ${RUN}`, email: `st-${RUN}@st.example` });
      const p = await request(app).patch(`/api/v1/leads/${l.body.data.id}`).set(as(admin.token)).send({ stage: "qualified" });
      expect(p.body.data.stage).toBe("qualified");
      expect((await request(app).patch(`/api/v1/leads/${l.body.data.id}`).set(as(admin.token)).send({ stage: "bogus" })).status).toBe(400);
      expect((await request(app).patch(`/api/v1/leads/${l.body.data.id}`).set(as(admin.token)).send({ ownerId: "00000000-0000-4000-8000-000000000000" })).status).toBe(400);
      const d = await request(app).get(`/api/v1/leads/${l.body.data.id}`).set(as(admin.token));
      expect(d.body.data.activities.some((a: { type: string }) => a.type === "stage_change")).toBe(true);
    });
    it("search, filter and sort", async () => {
      const r = await request(app).get("/api/v1/leads?q=dedupe&sort=name&minScore=0").set(as(admin.token));
      expect(r.status).toBe(200);
      expect(r.body.data.some((l: { name: string }) => l.name === "Dedupe Dental")).toBe(true);
      expect(r.body.page).toMatchObject({ limit: 25, offset: 0 });
      expect((await request(app).get("/api/v1/leads?limit=1000").set(as(admin.token))).status).toBe(400);
      expect((await request(app).get("/api/v1/leads?q=%25%25%25").set(as(admin.token))).status).toBe(200);
    });
    it("CSV import (dry-run then real) and safe export", async () => {
      const csv = `Business,Mail,Tel\n"=HYPERLINK(""http://evil"")",csv-${RUN}@csv.example,\n"Plain Co",plain-${RUN}@plain.example,+442079460123`;
      const body = { csv, mapping: { name: "Business", email: "Mail", phone: "Tel" }, defaultCountry: "GB" };
      const dry = await request(app).post("/api/v1/leads/import").set(as(admin.token)).send({ ...body, dryRun: true });
      expect(dry.body.data).toMatchObject({ rows: 2, created: 2, dryRun: true });
      const before = (await request(app).get(`/api/v1/leads?q=plain-${RUN}`).set(as(admin.token))).body.page.total;
      expect(before).toBe(0);
      const real = await request(app).post("/api/v1/leads/import").set(as(admin.token)).send(body);
      expect(real.body.data).toMatchObject({ created: 2 });
      const again = await request(app).post("/api/v1/leads/import").set(as(admin.token)).send(body);
      expect(again.body.data).toMatchObject({ created: 0, merged: 2 });
      const bad = await request(app).post("/api/v1/leads/import").set(as(admin.token)).send({ csv: "a,b\n1,2", mapping: {} });
      expect(bad.status).toBe(400);
      const exp = await request(app).get("/api/v1/leads-export.csv").set(as(admin.token));
      expect(exp.headers["content-type"]).toMatch(/text\/csv/);
      expect(exp.text).toContain("'=HYPERLINK");
      expect(exp.text).not.toMatch(/(^|,)=HYPERLINK/m);
    });
    it("auto-assign round-robins unowned leads", async () => {
      const r = await request(app).post("/api/v1/leads/auto-assign").set(as(admin.token)).send({ minScore: 0 });
      expect(r.status).toBe(200);
      const none = await request(app).get("/api/v1/leads?owner=none").set(as(admin.token));
      expect(none.body.page.total).toBe(0);
    });
  });

  describe("finder: connectors + composition", () => {
    const query = { category: "gym", location: { text: "Toronto" }, limit: 20 };
    it("lists connectors honestly (google needs a key)", async () => {
      const r = await request(app).get("/api/v1/finder/connectors").set(as(viewer.token));
      const g = r.body.data.connectors.find((c: { id: string }) => c.id === "google.places");
      expect(g.available).toBe(false);
      expect(r.body.data.starters.length).toBeGreaterThan(2);
    });
    it("preview writes nothing; ingest writes; re-ingest merges instead of duplicating", async () => {
      const recipe = { op: "dedupe", of: { op: "merge", of: [{ op: "source", connector: "sample.places" }, { op: "source", connector: "sample.places" }] } };
      const before = (await request(app).get("/api/v1/leads?category=gym&limit=1").set(as(admin.token))).body.page.total;
      const prev = await request(app).post("/api/v1/finder/run").set(as(admin.token)).send({ recipe, query, mode: "preview" });
      expect(prev.status).toBe(200);
      expect(prev.body.data.found).toBeGreaterThan(0);
      expect(prev.body.data.trace.length).toBeGreaterThan(2);
      expect(prev.body.data.preview[0]).toHaveProperty("scoreBreakdown");
      expect((await request(app).get("/api/v1/leads?category=gym&limit=1").set(as(admin.token))).body.page.total).toBe(before);
      const ing = await request(app).post("/api/v1/finder/run").set(as(rep.token)).send({ recipe, query, mode: "ingest" });
      expect(ing.body.data.stats.created).toBeGreaterThan(0);
      const ing2 = await request(app).post("/api/v1/finder/run").set(as(rep.token)).send({ recipe, query, mode: "ingest" });
      expect(ing2.body.data.stats.created).toBe(0);
      expect(ing2.body.data.stats.merged).toBe(ing.body.data.stats.created);
    });
    it("failures are reported with a trace, not a 500", async () => {
      const r = await request(app).post("/api/v1/finder/run").set(as(admin.token)).send({ recipe: { op: "source", connector: "google.places" }, query, mode: "preview" });
      expect(r.status).toBe(200);
      expect(r.body.data.error).toMatch(/GOOGLE_PLACES_API_KEY/);
      const fb = await request(app).post("/api/v1/finder/run").set(as(admin.token)).send({ recipe: { op: "fallback", of: [{ op: "source", connector: "google.places" }, { op: "source", connector: "sample.places" }] }, query, mode: "preview" });
      expect(fb.body.data.error).toBeNull();
      expect(fb.body.data.found).toBeGreaterThan(0);
    });
    it("rejects invalid or unknown recipes and viewers", async () => {
      expect((await request(app).post("/api/v1/finder/run").set(as(admin.token)).send({ recipe: { op: "source", connector: "nope" }, query })).status).toBe(422);
      expect((await request(app).post("/api/v1/finder/run").set(as(admin.token)).send({ recipe: { op: "boom" }, query })).status).toBe(400);
      expect((await request(app).post("/api/v1/finder/run").set(as(viewer.token)).send({ starter: "local-basics", query })).status).toBe(403);
    });
    it("saves, runs and deletes a recipe", async () => {
      const save = await request(app).post("/api/v1/finder/recipes").set(as(admin.token)).send({ name: `R ${RUN}`, recipe: { op: "limit", n: 3, of: { op: "source", connector: "sample.places" } } });
      expect(save.status).toBe(201);
      expect((await request(app).post("/api/v1/finder/recipes").set(as(admin.token)).send({ name: `R ${RUN}`, recipe: { op: "source", connector: "sample.places" } })).status).toBe(409);
      const run = await request(app).post("/api/v1/finder/run").set(as(admin.token)).send({ recipeId: save.body.data.id, query, mode: "preview" });
      expect(run.body.data.found).toBe(3);
      expect((await request(app).delete(`/api/v1/finder/recipes/${save.body.data.id}`).set(as(admin.token))).status).toBe(204);
    });
  });

  describe("social signals", () => {
    it("lands in the inbox ranked by intent, then promotes to a lead", async () => {
      const r = await request(app).post("/api/v1/finder/run").set(as(admin.token)).send({ starter: "social-listening", query: { category: "cafe", location: { text: "Berlin" }, limit: 15 }, mode: "ingest" });
      expect(r.body.data.stats.signals).toBeGreaterThan(0);
      const inbox = await request(app).get("/api/v1/signals").set(as(admin.token));
      const intents: number[] = inbox.body.data.map((s: { intent: number }) => s.intent);
      expect([...intents].sort((a, b) => b - a)).toEqual(intents);
      const top = inbox.body.data[0];
      expect(top.intent).toBeGreaterThanOrEqual(60);
      const pr = await request(app).post(`/api/v1/signals/${top.id}/promote`).set(as(rep.token));
      expect(pr.status).toBe(200);
      const lead = await request(app).get(`/api/v1/leads/${pr.body.data.leadId}`).set(as(rep.token));
      expect(lead.body.data.intent).toBe(top.intent);
      expect(lead.body.data.consentBasis).toBe("legitimate_interest");
      expect((await request(app).post(`/api/v1/signals/${top.id}/promote`).set(as(rep.token))).body.data.leadId).toBe(pr.body.data.leadId);
      const dis = inbox.body.data[1];
      expect((await request(app).post(`/api/v1/signals/${dis.id}/dismiss`).set(as(rep.token))).status).toBe(200);
    });
  });

  describe("capture: forms + webhooks", () => {
    let form: { id: string; publicKey: string; snippet: string };
    let hook: { id: string; publicKey: string; webhookSecret: string };
    it("creates a form with an embed snippet and a webhook endpoint", async () => {
      const f = await request(app).post("/api/v1/capture/forms").set(as(admin.token)).send({ name: `Form ${RUN}`, consentText: "I agree to be contacted", allowedOrigins: ["https://client.example"], tags: ["web"] });
      expect(f.status).toBe(201);
      form = f.body.data;
      expect(form.publicKey).toMatch(/^pk_/);
      expect(form.snippet).toContain(`/api/v1/public/forms/${form.publicKey}/submit`);
      expect(form.snippet).toContain('name="_hp"');
      const w = await request(app).post("/api/v1/capture/forms").set(as(admin.token)).send({ name: `Hook ${RUN}`, kind: "webhook" });
      hook = w.body.data;
      expect(hook.webhookSecret).toMatch(/^whsec_/);
    });
    it("public def is readable cross-origin without leaking tenant data", async () => {
      const r = await request(app).get(`/api/v1/public/forms/${form.publicKey}`).set("Origin", "https://anywhere.example");
      expect(r.status).toBe(200);
      expect(r.headers["access-control-allow-origin"]).toBe("*");
      expect(JSON.stringify(r.body)).not.toMatch(/tenant/i);
      expect((await request(app).get("/api/v1/public/forms/pk_doesnotexist12345")).status).toBe(404);
      expect((await request(app).get(`/api/v1/public/forms/${hook.publicKey}`)).status).toBe(404);
    });
    it("submission: validation, consent, origin, honeypot", async () => {
      const url = `/api/v1/public/forms/${form.publicKey}/submit`;
      const ok = { name: "Pat Example", email: `pat-${RUN}@inbound.example`, company: `Inbound ${RUN} Ltd`, consent: true, utm: { utm_source: "linkedin", utm_campaign: "spring", junk: "x" }, page: "https://client.example/landing" };
      const o = "https://client.example";
      expect((await request(app).post(url).set("Origin", o).send({ ...ok, email: "nope" })).status).toBe(422);
      expect((await request(app).post(url).set("Origin", o).send({ ...ok, consent: false })).status).toBe(422);
      expect((await request(app).post(url).set("Origin", "https://evil.example").send(ok)).status).toBe(403);
      const bot = await request(app).post(url).set("Origin", o).send({ ...ok, email: `bot-${RUN}@bot.example`, _hp: "gotcha" });
      expect(bot.status).toBe(200);
      const good = await request(app).post(url).set("Origin", o).send(ok);
      expect(good.status).toBe(201);
      const leads = await request(app).get(`/api/v1/leads?q=pat-${RUN}`).set(as(admin.token));
      expect(leads.body.page.total).toBe(1);
      const l = leads.body.data[0];
      expect(l).toMatchObject({ name: `Inbound ${RUN} Ltd`, contactName: "Pat Example", consentBasis: "consent", primarySource: "capture:form" });
      expect(l.attribution).toEqual({ utm_source: "linkedin", utm_campaign: "spring", page: "https://client.example/landing" });
      expect(l.tags).toEqual(expect.arrayContaining(["inbound", "web"]));
      expect(l.scoreBreakdown.some((b: { ruleId: string }) => b.ruleId === "inbound")).toBe(true);
      expect((await request(app).get(`/api/v1/leads?q=bot-${RUN}`).set(as(admin.token))).body.page.total).toBe(0);
      const list = await request(app).get("/api/v1/capture/forms").set(as(admin.token));
      expect(list.body.data.find((f: { id: string }) => f.id === form.id).submissionCount).toBe(1);
    });
    it("webhook: signature required; lead-ads payload normalised", async () => {
      const url = `/api/v1/public/webhooks/${hook.publicKey}`;
      const payload = JSON.stringify({ id: `lg-${RUN}`, platform: "instagram", handle: "@WebhookGym", field_data: [{ name: "full_name", values: ["Wendy Hook"] }, { name: "email", values: [`wendy-${RUN}@hook.example`] }, { name: "company_name", values: [`Hook Gym ${RUN}`] }], consent: true });
      expect((await request(app).post(url).set("Content-Type", "application/json").send(payload)).status).toBe(401);
      expect((await request(app).post(url).set("Content-Type", "application/json").set("X-LeadOS-Signature", signBody("whsec_wrong", payload)).send(payload)).status).toBe(401);
      const r = await request(app).post(url).set("Content-Type", "application/json").set("X-LeadOS-Signature", signBody(hook.webhookSecret, payload)).send(payload);
      expect(r.status).toBe(202);
      expect(r.body.data.created).toBe(1);
      const leads = await request(app).get(`/api/v1/leads?q=wendy-${RUN}`).set(as(admin.token));
      expect(leads.body.data[0]).toMatchObject({ contactName: "Wendy Hook", primarySource: "capture:webhook", consentBasis: "consent" });
      expect(leads.body.data[0].social).toEqual({ instagram: "webhookgym" });
      expect(leads.body.data[0].tags).toContain("via-instagram");
      const junk = JSON.stringify({ nothing: true });
      expect((await request(app).post(url).set("Content-Type", "application/json").set("X-LeadOS-Signature", signBody(hook.webhookSecret, junk)).send(junk)).status).toBe(422);
    });
  });

  describe("outreach + compliance", () => {
    let seqId: string;
    let leadId: string;
    const email = `seq-${RUN}@seq.example`;
    it("runs a sequence: email now, task later, with unsubscribe link", async () => {
      const s = await request(app).post("/api/v1/sequences").set(as(admin.token)).send({ name: `Seq ${RUN}`, steps: [{ offsetDays: 0, channel: "email", subject: "Hi {{name}}", body: "Hello {{contact}} from {{city}}" }, { offsetDays: 2, channel: "call", body: "Ring {{name}}" }] });
      expect(s.status).toBe(201);
      seqId = s.body.data.id;
      const l = await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: `Seq Lead ${RUN}`, contactName: "Sam", city: "Austin", email });
      leadId = l.body.data.id;
      expect((await request(app).post(`/api/v1/leads/${leadId}/enroll`).set(as(admin.token)).send({ sequenceId: seqId })).body.data.enrolled).toBe(true);
      expect((await request(app).post(`/api/v1/leads/${leadId}/enroll`).set(as(admin.token)).send({ sequenceId: seqId })).body.data.enrolled).toBe(false);
      const run = await request(app).post("/api/v1/outreach/run-due").set(as(admin.token));
      expect(run.body.data.emailsSent).toBeGreaterThanOrEqual(1);
      const mail = sent.find((m) => m.to === email)!;
      expect(mail.subject).toBe(`Hi Seq Lead ${RUN}`);
      expect(mail.text).toContain("Hello Sam from Austin");
      expect(mail.text).toMatch(/\/api\/v1\/public\/unsubscribe\?tenant=/);
      const d = await request(app).get(`/api/v1/leads/${leadId}`).set(as(admin.token));
      expect(d.body.data.stage).toBe("contacted");
      expect(d.body.data.enrollments[0]).toMatchObject({ status: "active", stepIndex: 1 });
    });
    it("unsubscribe link: GET confirms, POST suppresses and stops the sequence; bad sig rejected", async () => {
      const link = sent.find((m) => m.to === email)!.text.match(/(\/api\/v1\/public\/unsubscribe\?[^\s]+)/)![1]!;
      expect((await request(app).get(link.replace(/sig=\w+/, "sig=" + "0".repeat(64)))).status).toBe(400);
      const page = await request(app).get(link);
      expect(page.status).toBe(200);
      expect(page.text).toContain("Unsubscribe me");
      const post = await request(app).post(link).set("Accept", "application/json");
      expect(post.status).toBe(200);
      const d = await request(app).get(`/api/v1/leads/${leadId}`).set(as(admin.token));
      expect(d.body.data.doNotContact).toBe(true);
      expect(d.body.data.enrollments[0].status).toBe("stopped");
      const before = sent.length;
      await request(app).post("/api/v1/outreach/run-due").set(as(admin.token));
      expect(sent.length).toBe(before);
      // The address is now suppressed for every future ingest path.
      const again = await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: "Re-add", email });
      expect(again.status).toBe(422);
      const export_ = await request(app).get("/api/v1/leads-export.csv").set(as(admin.token));
      expect(export_.text).not.toContain(email);
    });
    it("a reply stops the sequence and moves the lead to engaged", async () => {
      const l = await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: `Reply ${RUN}`, email: `reply-${RUN}@reply.example` });
      await request(app).post(`/api/v1/leads/${l.body.data.id}/enroll`).set(as(admin.token)).send({ sequenceId: seqId });
      await request(app).post(`/api/v1/leads/${l.body.data.id}/activities`).set(as(rep.token)).send({ type: "email_reply", body: "Sounds good!" });
      const d = await request(app).get(`/api/v1/leads/${l.body.data.id}`).set(as(admin.token));
      expect(d.body.data.stage).toBe("engaged");
      expect(d.body.data.enrollments[0]).toMatchObject({ status: "stopped", stopReason: "replied" });
    });
    it("suppression list: hashed storage, blocks ingest, halts existing leads", async () => {
      const dom = `blocked-${RUN}.example`;
      const l = await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: "Blocked Biz", website: dom });
      const add = await request(app).post("/api/v1/compliance/suppressions").set(as(admin.token)).send({ kind: "domain", value: dom, reason: "asked to stop" });
      expect(add.status).toBe(201);
      expect((await request(app).post("/api/v1/compliance/suppressions").set(as(rep.token)).send({ kind: "domain", value: "x.example" })).status).toBe(403);
      const list = await request(app).get("/api/v1/compliance/suppressions").set(as(admin.token));
      expect(JSON.stringify(list.body)).not.toContain(dom);
      expect((await request(app).get(`/api/v1/leads/${l.body.data.id}`).set(as(admin.token))).body.data.doNotContact).toBe(true);
      expect((await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: "Other Name", email: `a@${dom}` })).status).toBe(422);
      const run = await request(app).post("/api/v1/finder/run").set(as(admin.token)).send({ recipe: { op: "source", connector: "sample.places" }, query: { category: "cafe", location: { text: "Austin" } }, mode: "preview" });
      expect(run.status).toBe(200);
    });
    it("DSAR erasure hard-deletes the lead and keeps only hashes", async () => {
      const em = `erase-${RUN}@erase.example`;
      const l = await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: `Erase ${RUN}`, email: em, phone: "+442079460999" });
      expect((await request(app).delete(`/api/v1/leads/${l.body.data.id}?erase=true`).set(as(admin.token))).status).toBe(204);
      expect((await request(app).get(`/api/v1/leads/${l.body.data.id}`).set(as(admin.token))).status).toBe(404);
      const rows = await getDb().select().from(schema.leads).where(eq(schema.leads.email, em));
      expect(rows).toHaveLength(0);
      expect((await request(app).post("/api/v1/leads").set(as(admin.token)).send({ name: "Back again", email: em })).status).toBe(422);
      const audit = await request(app).get("/api/v1/audit").set(as(admin.token));
      expect(audit.body.data.some((a: { action: string }) => a.action === "lead.erase")).toBe(true);
    });
  });

  describe("scoring + insights + events", () => {
    it("custom scoring profile re-scores every lead and is validated", async () => {
      const bad = await request(app).put("/api/v1/scoring").set(as(admin.token)).send({ baseline: 500, rules: [] });
      expect(bad.status).toBe(400);
      expect((await request(app).put("/api/v1/scoring").set(as(rep.token)).send({ baseline: 0, rules: [] })).status).toBe(403);
      const ok = await request(app).put("/api/v1/scoring").set(as(admin.token)).send({ baseline: 5, rules: [{ id: "web", label: "Has website", when: [{ field: "hasWebsite", op: "eq", value: true }], points: 40 }] });
      expect(ok.body.data.rescored).toBeGreaterThan(0);
      const top = await request(app).get("/api/v1/leads?sort=score&limit=1").set(as(admin.token));
      expect(top.body.data[0].score).toBeLessThanOrEqual(45);
      // restore defaults so other runs/tests are unaffected
      const def = (await request(app).get("/api/v1/finder/connectors").set(as(admin.token))).body.data.defaultProfile;
      await request(app).put("/api/v1/scoring").set(as(admin.token)).send(def);
    });
    it("insights overview aggregates the funnel", async () => {
      const r = await request(app).get("/api/v1/insights/overview").set(as(viewer.token));
      expect(r.status).toBe(200);
      expect(r.body.data.funnel.map((f: { stage: string }) => f.stage)).toEqual(["new", "contacted", "engaged", "qualified", "won", "lost"]);
      expect(r.body.data.totals.total).toBeGreaterThan(10);
      expect(r.body.data.sources.length).toBeGreaterThan(0);
      expect(r.body.data.forms.length).toBeGreaterThan(0);
    });
    it("SSE stream opens for the tenant", async () => {
      const r = await request(app).get("/api/v1/events").set(as(admin.token)).buffer(false).parse((res, cb) => {
        res.once("data", () => {
          res.destroy();
          cb(null, "");
        });
      });
      expect(r.status).toBe(200);
      expect(r.headers["content-type"]).toMatch(/text\/event-stream/);
    });
  });
});
