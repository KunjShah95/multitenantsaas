import type { Connector, ConnectorContext } from "../types.js";
import { googlePlaces } from "./googlePlaces.js";
import { osmOverpass, OSM_CATEGORIES } from "./osmOverpass.js";
import { samplePlaces } from "./samplePlaces.js";
import { sampleSocial } from "./sampleSocial.js";
import { CATEGORIES } from "./sampleData.js";

export const CONNECTORS: Record<string, Connector> = {
  [samplePlaces.id]: samplePlaces,
  [sampleSocial.id]: sampleSocial,
  [osmOverpass.id]: osmOverpass,
  [googlePlaces.id]: googlePlaces,
};

const ALLOWED_ENV = ["GOOGLE_PLACES_API_KEY", "OSM_USER_AGENT", "OVERPASS_URL", "HTTP_CONNECTOR_ALLOWED_HOSTS"];

/** Only hand connectors the env vars they legitimately need — never the whole process env. */
export function pickConnectorEnv(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) if (ALLOWED_ENV.includes(k) || k.startsWith("CONNECTOR_SECRET_")) out[k] = v;
  return out;
}

export function createContext(overrides: Partial<ConnectorContext> = {}): ConnectorContext {
  return {
    fetch: globalThis.fetch,
    env: pickConnectorEnv(process.env),
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    cache: processCache,
    trace: [],
    ...overrides,
  };
}

const processCache: ConnectorContext["cache"] = new Map();

export interface ConnectorInfo {
  id: string;
  label: string;
  kind: string;
  description: string;
  available: boolean;
  reason?: string;
  categories: string[];
  needs?: string;
}

export function describeConnectors(env: Record<string, string | undefined>): ConnectorInfo[] {
  const e = pickConnectorEnv(env);
  const infos: ConnectorInfo[] = [
    { ...pick(samplePlaces), available: true, categories: [...CATEGORIES] },
    { ...pick(sampleSocial), available: true, categories: [...CATEGORIES] },
    { ...pick(osmOverpass), available: true, categories: OSM_CATEGORIES, needs: "Network access to overpass-api.de + nominatim.openstreetmap.org" },
    { ...pick(googlePlaces), available: !!e.GOOGLE_PLACES_API_KEY, reason: e.GOOGLE_PLACES_API_KEY ? undefined : "Set GOOGLE_PLACES_API_KEY", categories: [], needs: "GOOGLE_PLACES_API_KEY" },
    {
      id: "http.json",
      label: "HTTP JSON (field-mapped)",
      kind: "http",
      description: "Pull leads from any allow-listed official JSON API using a field map.",
      available: !!e.HTTP_CONNECTOR_ALLOWED_HOSTS,
      reason: e.HTTP_CONNECTOR_ALLOWED_HOSTS ? undefined : "Operator must set HTTP_CONNECTOR_ALLOWED_HOSTS",
      categories: [],
      needs: "HTTP_CONNECTOR_ALLOWED_HOSTS",
    },
  ];
  return infos;
}

const pick = (c: Connector) => ({ id: c.id, label: c.label, kind: c.kind, description: c.description });
