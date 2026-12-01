# Teaching guide

LeadOS is designed to be read and run. The web app's **Learn** section has eight lessons; each "Try it" calls `POST /finder/run` in preview mode, so students see real traces and scores without saving anything.

| # | Lesson | Backend file(s) to read alongside | Exercise |
| --- | --- | --- | --- |
| 1 | Life of a lead | `service/leads.service.ts` | Add a log line per door; predict the stats for a re-run. |
| 2 | Map connectors | `connectors/samplePlaces.ts`, `osmOverpass.ts`, `googlePlaces.ts` | Add `foursquare.places` following `docs/connectors.md`. |
| 3 | Composing connectors | `connectors/compose.ts` | Write `race(a, b)` returning whichever resolves first; test it. |
| 4 | Decorators | `compose.ts`, `recipe.ts` | Add a `jitter` decorator and a recipe op for it. |
| 5 | Normalise & dedupe | `normalize.ts`, `dedupe.ts`, `similarity.ts` | Add a rule so `+44 20…` and `020…` match; add a failing test first. |
| 6 | Explainable scoring | `scoring.ts`, UI → Scoring | Create a rule set for a gym chain; compare grades before/after. |
| 7 | Social listening | `signals.ts` | Add a "competitor mention" pattern; measure false positives on sample data. |
| 8 | Capture & compliance | `capture.ts`, `capture.routes.ts`, `outreach.service.ts` | Embed the form on a static page; send a signed webhook with curl; unsubscribe and re-import. |

## Suggested sessions
* **90 min workshop**: lessons 1–3 live, then students compose a recipe in the Composer and compare traces.
* **Course module (4 × 2 h)**: lessons 1–2 → 3–4 → 5–6 → 7–8 + capstone below.
* **Capstone**: build a connector for a local open dataset (CSV/JSON), a scoring profile for a chosen niche, one capture form and a three-step sequence; present funnel metrics and a compliance walkthrough.

## Why synthetic data
Sample businesses use `.example` domains and fictional phone ranges; sample social posts are generated. Learners experience dedupe, intent and consent mechanics with zero risk of contacting real people.
