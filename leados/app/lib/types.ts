export type Stage = "new" | "contacted" | "engaged" | "qualified" | "won" | "lost";
export const STAGES: Stage[] = ["new", "contacted", "engaged", "qualified", "won", "lost"];

export interface Lead {
  id: string; name: string; contactName: string | null; category: string | null; website: string | null; domain: string | null; email: string | null; phone: string | null;
  address: string | null; city: string | null; region: string | null; country: string | null; lat: number | null; lng: number | null; rating: number | null; reviewCount: number | null;
  social: Record<string, string>; tags: string[]; notes: string | null; stage: Stage; score: number; grade: "A" | "B" | "C" | "D"; scoreBreakdown: Array<{ ruleId: string; label: string; points: number }>;
  intent: number; ownerId: string | null; sources: Array<{ connector: string; url?: string; license?: string; fetchedAt: string }>; primarySource: string; consentBasis: string; consentText: string | null;
  consentAt: string | null; doNotContact: boolean; attribution: Record<string, unknown>; createdAt: string; updatedAt: string;
}
export interface LeadDetail extends Lead {
  activities: Array<{ id: string; type: string; body: string | null; createdAt: string }>;
  tasks: Array<{ id: string; title: string; kind: string; body: string | null; dueAt: string | null; doneAt: string | null }>;
  signals: Signal[];
  enrollments: Array<{ id: string; sequenceId: string; status: string; stepIndex: number; stopReason: string | null; nextRunAt: string }>;
}
export interface Signal { id: string; platform: string; handle: string; displayName: string | null; url: string | null; text: string; intent: number; matched: string[]; status: string; leadId: string | null; postedAt: string | null }
export interface TraceEntry { node: string; label: string; inCount?: number; outCount: number; ms: number; error?: string; note?: string }
export type Recipe = { op: string; [k: string]: unknown };
export interface PreviewLead { name: string; category: string | null; city: string | null; email: string | null; phone: string | null; website: string | null; lat: number | null; lng: number | null; rating: number | null; score: number; grade: Lead["grade"]; scoreBreakdown: Lead["scoreBreakdown"]; status: "new" | "duplicate" | "suppressed" | "signal"; signalsDetail: Array<{ text: string; intent: number; matched: string[]; handle: string; platform: string }>; source: { connector: string; license?: string; url?: string } }
export interface RunResult { runId: string; found: number; stats: { created: number; merged: number; suppressed: number; skipped: number; signals: number }; trace: TraceEntry[]; error: string | null; preview: PreviewLead[] }
export interface ConnectorInfo { id: string; label: string; kind: string; description: string; available: boolean; reason?: string; categories: string[]; needs?: string }
export interface Catalog { connectors: ConnectorInfo[]; starters: Array<{ key: string; name: string; description: string; recipe: Recipe }>; sampleCategories: string[]; osmCategories: string[]; sampleCities: Array<{ key: string; name: string; country: string; lat: number; lng: number }>; scoreFields: Array<{ field: string; type: string; hint: string }>; defaultProfile: ScoreProfile; conditionFields: string[]; conditionOps: string[] }
export interface ScoreProfile { baseline: number; rules: Array<{ id: string; label: string; when: Array<{ field: string; op: string; value?: unknown }>; points: number }> }
export interface Me { user: { id: string; email: string; name: string | null }; organization: { id: string; slug: string; name: string }; membership: { role: string }; permissions: string[] }
