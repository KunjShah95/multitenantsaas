import { z } from "zod";
import { conditionSchema, evalAll, type Condition } from "./conditions.js";

export const scoreRuleSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().min(1).max(120),
  when: z.array(conditionSchema).min(1).max(6),
  points: z.number().int().min(-100).max(100),
});
export type ScoreRule = z.infer<typeof scoreRuleSchema>;

export const scoreProfileSchema = z.object({
  baseline: z.number().int().min(0).max(100).default(0),
  rules: z.array(scoreRuleSchema).max(40),
});
export type ScoreProfile = z.infer<typeof scoreProfileSchema>;

export interface ScoreBreakdownItem {
  ruleId: string;
  label: string;
  points: number;
}
export interface ScoreResult {
  score: number;
  grade: "A" | "B" | "C" | "D";
  breakdown: ScoreBreakdownItem[];
}

/** Facts the rules can reference. Flat on purpose so the UI can offer a field picker. */
export interface ScoreFacts {
  category: string | null;
  city: string | null;
  country: string | null;
  hasWebsite: boolean;
  hasEmail: boolean;
  emailRoleBased: boolean;
  hasPhone: boolean;
  hasGeo: boolean;
  rating: number | null;
  reviewCount: number | null;
  socialCount: number;
  signalCount: number;
  maxIntent: number;
  tags: string[];
  source: string;
  stage?: string;
}

export const SCORE_FIELDS: Array<{ field: keyof ScoreFacts; type: "bool" | "number" | "text" | "list"; hint: string }> = [
  { field: "hasWebsite", type: "bool", hint: "Business has a website" },
  { field: "hasEmail", type: "bool", hint: "A usable email was found" },
  { field: "emailRoleBased", type: "bool", hint: "Email is info@/sales@ style" },
  { field: "hasPhone", type: "bool", hint: "A valid phone was found" },
  { field: "hasGeo", type: "bool", hint: "Has map coordinates" },
  { field: "rating", type: "number", hint: "Map rating 0–5" },
  { field: "reviewCount", type: "number", hint: "Number of reviews" },
  { field: "socialCount", type: "number", hint: "Linked social profiles" },
  { field: "signalCount", type: "number", hint: "Social posts captured" },
  { field: "maxIntent", type: "number", hint: "Strongest buying intent 0–100" },
  { field: "category", type: "text", hint: "Business category" },
  { field: "city", type: "text", hint: "City" },
  { field: "country", type: "text", hint: "ISO country" },
  { field: "tags", type: "list", hint: "Tags" },
  { field: "source", type: "text", hint: "Connector that found it" },
];

export const DEFAULT_PROFILE: ScoreProfile = {
  baseline: 10,
  rules: [
    { id: "has_email", label: "Reachable by email", when: [{ field: "hasEmail", op: "eq", value: true }], points: 15 },
    { id: "named_email", label: "Personal (non-role) email", when: [{ field: "hasEmail", op: "eq", value: true }, { field: "emailRoleBased", op: "eq", value: false }], points: 10 },
    { id: "has_phone", label: "Has phone number", when: [{ field: "hasPhone", op: "eq", value: true }], points: 10 },
    { id: "has_website", label: "Has website", when: [{ field: "hasWebsite", op: "eq", value: true }], points: 10 },
    { id: "good_rating", label: "Rating 4.2+", when: [{ field: "rating", op: "gte", value: 4.2 }], points: 8 },
    { id: "social_presence", label: "2+ social profiles", when: [{ field: "socialCount", op: "gte", value: 2 }], points: 7 },
    { id: "intent_high", label: "Strong buying intent (70+)", when: [{ field: "maxIntent", op: "gte", value: 70 }], points: 30 },
    { id: "intent_mid", label: "Some buying intent (40–69)", when: [{ field: "maxIntent", op: "gte", value: 40 }, { field: "maxIntent", op: "lte", value: 69 }], points: 15 },
    { id: "inbound", label: "Inbound (captured via form/webhook)", when: [{ field: "source", op: "in", value: ["capture:form", "capture:webhook"] }], points: 20 },
  ],
};

export function scoreFacts(f: ScoreFacts, profile: ScoreProfile = DEFAULT_PROFILE): ScoreResult {
  const breakdown: ScoreBreakdownItem[] = [];
  let total = profile.baseline;
  if (profile.baseline) breakdown.push({ ruleId: "baseline", label: "Baseline", points: profile.baseline });
  for (const r of profile.rules) {
    if (evalAll(f, r.when as Condition[])) {
      total += r.points;
      breakdown.push({ ruleId: r.id, label: r.label, points: r.points });
    }
  }
  const score = Math.max(0, Math.min(100, total));
  const grade = score >= 75 ? "A" : score >= 55 ? "B" : score >= 35 ? "C" : "D";
  return { score, grade, breakdown };
}
