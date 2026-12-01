import * as dotenv from "dotenv";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as argon2 from "argon2";
import * as schema from "./schema/index.js";
import { withTenantTransaction } from "./transaction.js";
import { closeDb } from "./connection.js";
import { createContext } from "../leados/connectors/registry.js";
import { runRecipe, STARTER_RECIPES, type RecipeNode } from "../leados/connectors/recipe.js";
import { DEFAULT_FIELDS, newPublicKey, newWebhookSecret } from "../leados/capture.js";
import { ingestLeads } from "../leados/service/leads.service.js";

if (process.env.NODE_ENV !== "production") dotenv.config();

const TENANTS = [
  { slug: "acme", name: "Acme Local Growth", city: "Austin, TX", category: "dentist" },
  { slug: "globex", name: "Globex Outreach", city: "London", category: "gym" },
] as const;

const USERS = [
  { email: "alice@acme.test", name: "Alice Admin", tenantSlug: "acme", role: "admin" as const },
  { email: "bob@acme.test", name: "Bob Rep", tenantSlug: "acme", role: "rep" as const },
  { email: "erin@acme.test", name: "Erin Viewer", tenantSlug: "acme", role: "viewer" as const },
  { email: "carol@globex.test", name: "Carol Admin", tenantSlug: "globex", role: "admin" as const },
  { email: "dave@globex.test", name: "Dave Rep", tenantSlug: "globex", role: "rep" as const },
] as const;

// Known demo password for dev/testing only — never use in production.
const DEMO_PASSWORD = "DemoPass123!";

async function seed() {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL_UNPOOLED or DATABASE_URL required for seed");
    process.exit(1);
  }
  const pool = new Pool({ connectionString: url, max: 1 });
  const db = drizzle(pool, { schema });

  console.log("[seed] tenants…");
  for (const t of TENANTS) {
    await db.insert(schema.organizations).values({ slug: t.slug, name: t.name }).onConflictDoUpdate({ target: schema.organizations.slug, set: { name: t.name } });
  }
  const orgs = new Map((await db.select().from(schema.organizations)).map((o) => [o.slug, o]));

  console.log("[seed] users + memberships…");
  const hash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });
  for (const u of USERS) {
    await db.insert(schema.users).values({ email: u.email, name: u.name, passwordHash: hash }).onConflictDoUpdate({ target: schema.users.email, set: { name: u.name, passwordHash: hash } });
  }
  const users = new Map((await db.select().from(schema.users)).map((u) => [u.email, u]));
  for (const u of USERS) {
    const org = orgs.get(u.tenantSlug)!;
    const user = users.get(u.email)!;
    await pool.query(`INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = EXCLUDED.role`, [org.id, user.id, u.role]);
  }

  for (const t of TENANTS) {
    const tenantId = orgs.get(t.slug)!.id;
    const ctx = { tenantId, actorId: users.get(USERS.find((u) => u.tenantSlug === t.slug && u.role === "admin")!.email)!.id };
    console.log(`[seed] ${t.slug}: connectors → leads…`);
    await withTenantTransaction(ctx, async (tx) => {
      // Recipes
      for (const s of STARTER_RECIPES.filter((r) => r.key !== "resilient-map" && r.key !== "maps-merge")) {
        await tx.insert(schema.finderRecipes).values({ tenantId, name: s.name, description: s.description, recipe: s.recipe, createdBy: ctx.actorId }).onConflictDoNothing();
      }
      // Leads from the offline connectors (the same code path a live run uses)
      const query = { category: t.category, location: { text: t.city }, limit: 14 };
      const places = await runRecipe(STARTER_RECIPES.find((r) => r.key === "local-basics")!.recipe as RecipeNode, query, createContext({ cache: new Map(), trace: [], env: {} }));
      await ingestLeads(tx, ctx, places.leads, { consent: { basis: "public_business_listing" } });
      const social = await runRecipe(STARTER_RECIPES.find((r) => r.key === "social-listening")!.recipe as RecipeNode, query, createContext({ cache: new Map(), trace: [], env: {} }));
      await ingestLeads(tx, ctx, social.leads, { consent: { basis: "legitimate_interest" } });

      // Sequence
      await tx
        .insert(schema.sequences)
        .values({
          tenantId,
          name: "Intro → follow-up → call",
          steps: [
            { offsetDays: 0, channel: "email", subject: "Quick idea for {{name}}", body: "Hi {{contact}},\n\nI noticed {{name}} in {{city}} and had an idea that could bring you more {{category}} customers. Open to a 10-minute chat?\n" },
            { offsetDays: 3, channel: "dm", body: "Hi {{contact}} — sent you an email about {{name}}. Happy to share details here if easier." },
            { offsetDays: 6, channel: "call", body: "Call {{name}} — reference the email and DM." },
          ],
        })
        .onConflictDoNothing();

      // Capture form + inbound webhook
      for (const kind of ["form", "webhook"] as const) {
        const name = kind === "form" ? "Website contact form" : "Social lead-ads webhook";
        const [f] = await tx
          .insert(schema.captureForms)
          .values({ tenantId, name, kind, fields: DEFAULT_FIELDS, consentText: kind === "form" ? "I agree to be contacted about my enquiry." : null, tags: ["inbound"] })
          .onConflictDoNothing()
          .returning();
        if (f) await tx.insert(schema.captureKeys).values({ publicKey: newPublicKey(), webhookSecret: newWebhookSecret(), tenantId, formId: f.id });
      }
    });
  }
  console.log("[seed] done. Login: alice@acme.test / DemoPass123!");
  await pool.end();
  await closeDb();
}

seed().catch((e) => {
  console.error("[seed] failed", e);
  process.exit(1);
});
