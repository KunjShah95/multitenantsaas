import { and, eq, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../db/connection.js";
import * as schema from "../../db/schema/index.js";
import { getEmailAdapter } from "../../integrations/email/index.js";
import { unsubscribeSig } from "../capture.js";
import { addActivity, isSuppressed, type IngestContext } from "./leads.service.js";

export const stepSchema = z.object({
  offsetDays: z.number().min(0).max(365),
  channel: z.enum(["email", "task", "call", "dm"]),
  subject: z.string().max(200).optional(),
  body: z.string().min(1).max(4000),
});
export const stepsSchema = z.array(stepSchema).min(1).max(12);
export type Step = z.infer<typeof stepSchema>;

const DAY = 86_400_000;

/** `{{name}}`-style merge fields. Unknown fields render empty; values are plain text. */
export function renderTemplate(tpl: string, vars: Record<string, string | null | undefined>): string {
  return tpl.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, k: string) => vars[k.toLowerCase()] ?? "");
}

export async function enrollLead(tx: Db, ctx: IngestContext, leadId: string, sequenceId: string, now = new Date()) {
  const [seq] = await tx.select().from(schema.sequences).where(and(eq(schema.sequences.id, sequenceId), eq(schema.sequences.tenantId, ctx.tenantId))).limit(1);
  if (!seq || !seq.active) throw new Error("sequence not found or inactive");
  const steps = stepsSchema.parse(seq.steps);
  const [lead] = await tx.select().from(schema.leads).where(and(eq(schema.leads.id, leadId), eq(schema.leads.tenantId, ctx.tenantId))).limit(1);
  if (!lead) throw new Error("lead not found");
  if (lead.doNotContact) throw new Error("lead is marked do-not-contact");
  const res = await tx
    .insert(schema.sequenceEnrollments)
    .values({ tenantId: ctx.tenantId, leadId, sequenceId, stepIndex: 0, nextRunAt: new Date(now.getTime() + steps[0]!.offsetDays * DAY) })
    .onConflictDoNothing()
    .returning({ id: schema.sequenceEnrollments.id });
  if (res.length) await addActivity(tx, ctx, leadId, "enrolled", `Enrolled in "${seq.name}"`);
  return res.length > 0;
}

export interface RunStats {
  processed: number;
  emailsSent: number;
  tasksCreated: number;
  stopped: number;
  completed: number;
}

/** Process due enrollments. Compliance gate runs before every send: suppression, do-not-contact, missing email. */
export async function runDueEnrollments(tx: Db, ctx: IngestContext, opts: { now?: Date; publicApi: string; pepper: string; limit?: number }): Promise<RunStats> {
  const now = opts.now ?? new Date();
  const stats: RunStats = { processed: 0, emailsSent: 0, tasksCreated: 0, stopped: 0, completed: 0 };
  const due = await tx
    .select()
    .from(schema.sequenceEnrollments)
    .where(and(eq(schema.sequenceEnrollments.tenantId, ctx.tenantId), eq(schema.sequenceEnrollments.status, "active"), lte(schema.sequenceEnrollments.nextRunAt, now)))
    .limit(opts.limit ?? 100);
  if (!due.length) return stats;
  const seqs = new Map((await tx.select().from(schema.sequences).where(inArray(schema.sequences.id, [...new Set(due.map((d) => d.sequenceId))]))).map((s) => [s.id, s]));
  for (const e of due) {
    stats.processed++;
    const seq = seqs.get(e.sequenceId);
    const [lead] = await tx.select().from(schema.leads).where(eq(schema.leads.id, e.leadId)).limit(1);
    const stop = async (reason: string) => {
      await tx.update(schema.sequenceEnrollments).set({ status: "stopped", stopReason: reason }).where(eq(schema.sequenceEnrollments.id, e.id));
      stats.stopped++;
    };
    if (!seq || !seq.active || !lead || lead.archivedAt) {
      await stop("sequence_or_lead_unavailable");
      continue;
    }
    if (lead.doNotContact) {
      await stop("do_not_contact");
      continue;
    }
    if (["won", "lost"].includes(lead.stage)) {
      await stop(`stage_${lead.stage}`);
      continue;
    }
    const steps = stepsSchema.parse(seq.steps);
    const step = steps[e.stepIndex];
    if (!step) {
      await tx.update(schema.sequenceEnrollments).set({ status: "completed" }).where(eq(schema.sequenceEnrollments.id, e.id));
      stats.completed++;
      continue;
    }
    const unsub = `${opts.publicApi}/api/v1/public/unsubscribe?tenant=${ctx.tenantId}&lead=${lead.id}&sig=${unsubscribeSig(opts.pepper, ctx.tenantId, lead.id)}`;
    const vars = { name: lead.name, contact: lead.contactName ?? lead.name, city: lead.city, category: lead.category, unsubscribe_url: unsub };
    if (step.channel === "email") {
      if (!lead.email || (await isSuppressed(tx, ctx.tenantId, { email: lead.email, domain: lead.domain, phone: null }))) {
        await stop(lead.email ? "suppressed" : "no_email");
        continue;
      }
      const text = `${renderTemplate(step.body, vars)}\n\n--\nDon't want these emails? Unsubscribe: ${unsub}`;
      await getEmailAdapter().send({ to: lead.email, subject: renderTemplate(step.subject ?? "Hello", vars), text });
      await addActivity(tx, ctx, lead.id, "email_sent", renderTemplate(step.subject ?? "Hello", vars), { step: e.stepIndex });
      if (lead.stage === "new") await tx.update(schema.leads).set({ stage: "contacted", updatedAt: now }).where(eq(schema.leads.id, lead.id));
      stats.emailsSent++;
    } else {
      await tx.insert(schema.leadTasks).values({ tenantId: ctx.tenantId, leadId: lead.id, title: `${step.channel === "call" ? "Call" : step.channel === "dm" ? "Send DM to" : "Follow up with"} ${lead.name}`, kind: step.channel === "task" ? "task" : step.channel, body: renderTemplate(step.body, vars), dueAt: now, assigneeId: lead.ownerId });
      stats.tasksCreated++;
    }
    const next = steps[e.stepIndex + 1];
    if (next) {
      await tx.update(schema.sequenceEnrollments).set({ stepIndex: e.stepIndex + 1, nextRunAt: new Date(now.getTime() + (next.offsetDays - step.offsetDays) * DAY) }).where(eq(schema.sequenceEnrollments.id, e.id));
    } else {
      await tx.update(schema.sequenceEnrollments).set({ stepIndex: e.stepIndex + 1, status: "completed" }).where(eq(schema.sequenceEnrollments.id, e.id));
      stats.completed++;
    }
  }
  return stats;
}
