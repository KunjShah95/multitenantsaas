import { pgTable, uuid, text, timestamp, integer, boolean, jsonb, doublePrecision, real, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizations } from "./organizations.js";
import { users } from "./users.js";

const tenant = () => uuid("tenant_id").notNull().references(() => organizations.id, { onDelete: "cascade" });
const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    contactName: text("contact_name"),
    category: text("category"),
    website: text("website"),
    domain: text("domain"),
    email: text("email"),
    emailRoleBased: boolean("email_role_based").notNull().default(false),
    phone: text("phone"),
    address: text("address"),
    city: text("city"),
    region: text("region"),
    country: text("country"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    rating: real("rating"),
    reviewCount: integer("review_count"),
    social: jsonb("social").notNull().default({}),
    tags: text("tags").array().notNull().default(sql`ARRAY[]::text[]`),
    notes: text("notes"),
    stage: text("stage").notNull().default("new"),
    score: integer("score").notNull().default(0),
    grade: text("grade").notNull().default("D"),
    scoreBreakdown: jsonb("score_breakdown").notNull().default([]),
    intent: integer("intent").notNull().default(0),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    sources: jsonb("sources").notNull().default([]),
    primarySource: text("primary_source").notNull().default("manual"),
    dedupeKeys: text("dedupe_keys").array().notNull().default(sql`ARRAY[]::text[]`),
    attribution: jsonb("attribution").notNull().default({}),
    consentBasis: text("consent_basis").notNull().default("public_business_listing"),
    consentText: text("consent_text"),
    consentAt: timestamp("consent_at", { withTimezone: true }),
    doNotContact: boolean("do_not_contact").notNull().default(false),
    createdAt: created(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    index("leads_tenant_stage_idx").on(t.tenantId, t.stage),
    index("leads_tenant_score_idx").on(t.tenantId, t.score),
    index("leads_tenant_created_idx").on(t.tenantId, t.createdAt),
    index("leads_dedupe_keys_idx").using("gin", t.dedupeKeys),
    check("leads_stage_check", sql`${t.stage} IN ('new','contacted','engaged','qualified','won','lost')`),
    check("leads_consent_check", sql`${t.consentBasis} IN ('public_business_listing','legitimate_interest','consent','contract')`),
    check("leads_name_check", sql`char_length(${t.name}) > 0`),
  ],
);

export const leadActivities = pgTable(
  "lead_activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    body: text("body"),
    meta: jsonb("meta"),
    actorId: uuid("actor_id"),
    createdAt: created(),
  },
  (t) => [index("lead_activities_lead_idx").on(t.leadId, t.createdAt), index("lead_activities_tenant_idx").on(t.tenantId)],
);

export const leadTasks = pgTable(
  "lead_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    kind: text("kind").notNull().default("task"),
    body: text("body"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    doneAt: timestamp("done_at", { withTimezone: true }),
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("lead_tasks_tenant_due_idx").on(t.tenantId, t.doneAt, t.dueAt), index("lead_tasks_lead_idx").on(t.leadId)],
);

export const finderRecipes = pgTable(
  "finder_recipes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    name: text("name").notNull(),
    description: text("description"),
    recipe: jsonb("recipe").notNull(),
    createdBy: uuid("created_by"),
    createdAt: created(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("finder_recipes_tenant_name_unique").on(t.tenantId, t.name)],
);

export const finderRuns = pgTable(
  "finder_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    recipeId: uuid("recipe_id").references(() => finderRecipes.id, { onDelete: "set null" }),
    query: jsonb("query").notNull(),
    recipe: jsonb("recipe").notNull(),
    status: text("status").notNull(),
    stats: jsonb("stats").notNull().default({}),
    trace: jsonb("trace").notNull().default([]),
    error: text("error"),
    createdBy: uuid("created_by"),
    createdAt: created(),
  },
  (t) => [index("finder_runs_tenant_created_idx").on(t.tenantId, t.createdAt), check("finder_runs_status_check", sql`${t.status} IN ('ok','error','preview')`)],
);

export const captureForms = pgTable(
  "capture_forms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("form"),
    fields: jsonb("fields").notNull().default([]),
    consentText: text("consent_text"),
    successMessage: text("success_message").notNull().default("Thanks! We'll be in touch."),
    allowedOrigins: text("allowed_origins").array().notNull().default(sql`ARRAY[]::text[]`),
    tags: text("tags").array().notNull().default(sql`ARRAY[]::text[]`),
    sequenceId: uuid("sequence_id"),
    active: boolean("active").notNull().default(true),
    submissionCount: integer("submission_count").notNull().default(0),
    createdAt: created(),
  },
  (t) => [uniqueIndex("capture_forms_tenant_name_unique").on(t.tenantId, t.name), check("capture_forms_kind_check", sql`${t.kind} IN ('form','webhook')`)],
);

/** Public-key → tenant lookup for unauthenticated capture endpoints. No PII; intentionally not RLS-protected. */
export const captureKeys = pgTable(
  "capture_keys",
  {
    publicKey: text("public_key").primaryKey(),
    tenantId: tenant(),
    formId: uuid("form_id").notNull().references(() => captureForms.id, { onDelete: "cascade" }),
    webhookSecret: text("webhook_secret").notNull(),
    createdAt: created(),
  },
  (t) => [index("capture_keys_form_idx").on(t.formId)],
);

export const socialSignals = pgTable(
  "social_signals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    signalKey: text("signal_key").notNull(),
    platform: text("platform").notNull(),
    handle: text("handle").notNull(),
    displayName: text("display_name"),
    url: text("url"),
    text: text("text").notNull(),
    intent: integer("intent").notNull().default(0),
    matched: text("matched").array().notNull().default(sql`ARRAY[]::text[]`),
    status: text("status").notNull().default("new"),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex("social_signals_tenant_key_unique").on(t.tenantId, t.signalKey),
    index("social_signals_tenant_intent_idx").on(t.tenantId, t.status, t.intent),
    check("social_signals_status_check", sql`${t.status} IN ('new','promoted','dismissed')`),
  ],
);

export const sequences = pgTable(
  "sequences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    name: text("name").notNull(),
    steps: jsonb("steps").notNull().default([]),
    active: boolean("active").notNull().default(true),
    createdAt: created(),
  },
  (t) => [uniqueIndex("sequences_tenant_name_unique").on(t.tenantId, t.name)],
);

export const sequenceEnrollments = pgTable(
  "sequence_enrollments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
    sequenceId: uuid("sequence_id").notNull().references(() => sequences.id, { onDelete: "cascade" }),
    stepIndex: integer("step_index").notNull().default(0),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("active"),
    stopReason: text("stop_reason"),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex("sequence_enrollments_lead_seq_unique").on(t.leadId, t.sequenceId),
    index("sequence_enrollments_due_idx").on(t.tenantId, t.status, t.nextRunAt),
    check("sequence_enrollments_status_check", sql`${t.status} IN ('active','completed','stopped')`),
  ],
);

export const suppressions = pgTable(
  "suppressions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    kind: text("kind").notNull(),
    valueHash: text("value_hash").notNull(),
    reason: text("reason").notNull().default("manual"),
    createdAt: created(),
  },
  (t) => [uniqueIndex("suppressions_unique").on(t.tenantId, t.kind, t.valueHash), check("suppressions_kind_check", sql`${t.kind} IN ('email','domain','phone')`)],
);

export const scoringProfiles = pgTable("scoring_profiles", {
  tenantId: uuid("tenant_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  profile: jsonb("profile").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
