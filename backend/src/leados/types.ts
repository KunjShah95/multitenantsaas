/**
 * LeadOS core types.
 *
 * Everything that flows through the system starts life as a `RawLead` emitted by a
 * connector, gets cleaned into a `NormalizedLead`, and is then deduped, scored and stored.
 */
export const SOCIAL_PLATFORMS = [
  "linkedin",
  "x",
  "instagram",
  "facebook",
  "reddit",
  "tiktok",
  "youtube",
  "bluesky",
  "other",
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export type SocialHandles = Partial<Record<SocialPlatform, string>>;

/** Provenance: where did this fact come from? Required on every lead (compliance + teaching). */
export interface LeadSource {
  connector: string;
  externalId?: string;
  url?: string;
  fetchedAt: string;
  /** Licence / terms note shown to users, e.g. "ODbL © OpenStreetMap contributors". */
  license?: string;
}

export interface RawSignal {
  platform: SocialPlatform;
  handle: string;
  url?: string;
  text: string;
  postedAt?: string;
}

export interface RawLead {
  name: string;
  category?: string;
  website?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  region?: string;
  country?: string;
  lat?: number;
  lng?: number;
  rating?: number;
  reviewCount?: number;
  social?: SocialHandles;
  signals?: RawSignal[];
  tags?: string[];
  notes?: string;
  source: LeadSource;
}

export interface FinderLocation {
  /** Free text such as "Austin, TX". Resolved by each connector. */
  text?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
}

/** What the user asks the finder to look for. Every connector receives the same query shape. */
export interface FinderQuery {
  keywords?: string[];
  category?: string;
  location?: FinderLocation;
  limit?: number;
}

export type ConnectorKind = "map" | "social" | "composite" | "http";

export interface TraceEntry {
  node: string;
  label: string;
  inCount?: number;
  outCount: number;
  ms: number;
  error?: string;
  note?: string;
}

export interface ConnectorContext {
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  /** Shared cache for `cache()` decorators. */
  cache: Map<string, { expires: number; value: RawLead[] }>;
  trace: TraceEntry[];
}

/**
 * The single abstraction everything is built from. Sources, decorators and combinators all
 * produce a Connector, so they compose freely: `pipe(source, cache(60), limit(25))`.
 */
export interface Connector {
  readonly id: string;
  readonly label: string;
  readonly kind: ConnectorKind;
  readonly description: string;
  run(query: FinderQuery, ctx: ConnectorContext): Promise<RawLead[]>;
}

export type Decorator = (c: Connector) => Connector;

export const LEAD_STAGES = [
  "new",
  "contacted",
  "engaged",
  "qualified",
  "won",
  "lost",
] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export const CONSENT_BASES = [
  "public_business_listing",
  "legitimate_interest",
  "consent",
  "contract",
] as const;
export type ConsentBasis = (typeof CONSENT_BASES)[number];

export interface NormalizedLead {
  name: string;
  nameKey: string;
  category: string | null;
  website: string | null;
  domain: string | null;
  email: string | null;
  emailRoleBased: boolean;
  phone: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  lat: number | null;
  lng: number | null;
  rating: number | null;
  reviewCount: number | null;
  social: SocialHandles;
  signals: RawSignal[];
  tags: string[];
  notes: string | null;
  source: LeadSource;
  dedupeKeys: string[];
}
