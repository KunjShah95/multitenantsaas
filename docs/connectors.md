# Connectors and composition

## The interface

```ts
interface Connector {
  id: string; label: string; kind: 'map' | 'social' | 'composite' | 'http'; description: string;
  run(query: FinderQuery, ctx: ConnectorContext): Promise<RawLead[]>;
}
type Decorator = (c: Connector) => Connector;
```

`FinderQuery` is always `{ keywords?, category?, location?: { text? | lat,lng,radiusKm }, limit? }`, so connectors are interchangeable. `ConnectorContext` injects `fetch`, `env` (a **whitelist**, see security doc), `now`, `sleep`, a `cache` map and a `trace` array — which is why everything is testable offline.

## Shipped connectors

| id | kind | needs | notes |
| --- | --- | --- | --- |
| `sample.places` | map | nothing | Deterministic synthetic businesses in Austin, London, Berlin, Toronto. `.example` domains and fictional-range phone numbers. |
| `sample.social` | social | nothing | Synthetic public posts with intent language. |
| `osm.overpass` | map | network | Nominatim geocode + Overpass POIs. ODbL attribution recorded per lead. Follow the OSM usage policy; set `OSM_USER_AGENT`. |
| `google.places` | map | `GOOGLE_PLACES_API_KEY` | Places API (New) text search with a field mask. Check Google's storage terms. |
| `http.json` | http | `HTTP_CONNECTOR_ALLOWED_HOSTS` | Field-mapped pull from an allow-listed **https** JSON API. Disabled unless an operator allow-lists the host. |

## Composition toolkit (`connectors/compose.ts`)

| Combinator | Behaviour |
| --- | --- |
| `pipe(source, d1, d2…)` | Apply decorators left→right. `compose(d1, d2)` is right→left. |
| `merge(a, b…)` | Run in parallel, union results; one failing child is traced but tolerated; all failing throws. |
| `fallback(a, b…)` | First child that returns ≥1 lead wins; errors are traced and skipped. |
| `retry(n, base)` | Exponential back-off. |
| `cache(ttl)` | Memoise per query. |
| `rateLimit(ms)` | Minimum gap between calls. |
| `limit(n)` · `filterLeads(label, conditions)` · `dedupeLeads()` · `tagLeads(…)` · `setFields({…})` | Shape results. |

Order matters: `cache(retry(x))` caches only successes; `retry(cache(x))` retries misses.

## Recipes (declarative, stored per tenant)

A recipe is the JSON tree the Composer edits. `compileRecipe()` turns it into one Connector (max depth 8, 40 nodes).

```json
{ "op": "limit", "n": 25, "of": { "op": "dedupe", "of": { "op": "fallback", "of": [
  { "op": "source", "connector": "google.places" },
  { "op": "source", "connector": "osm.overpass" },
  { "op": "source", "connector": "sample.places" } ] } } }
```

Ops: `source`, `merge`, `fallback`, `filter`, `set`, `tag`, `dedupe`, `limit`, `retry`, `cache`, `rateLimit`. Run with `POST /api/v1/finder/run` in `preview` (nothing written) or `ingest` mode; the response includes a per-node **trace**.

## Writing your own connector

1. Create `backend/src/leados/connectors/myThing.ts` exporting `makeConnector(id, label, kind, description, async (q, ctx) => RawLead[])`. Wrap the body in `traced(...)` so it appears in traces, set `source.license`, and use `ctx.fetch`/`ctx.env` only.
2. Register it in `connectors/registry.ts` (`CONNECTORS` and `describeConnectors`).
3. Unit-test it with a mocked `fetch` (see `tests/unit/leados.connectors.test.ts`).
4. It is now usable in recipes, the Composer, the Finder and lessons.
