import Link from "next/link";
import { Logo } from "./components/shell";

const FEATURES = [
  ["Composable connectors", "Maps (OpenStreetMap, Google Places), social listening and any JSON API snap together with pipe, merge, fallback, cache and retry."],
  ["Capture OS", "Embeddable forms with consent, honeypots and UTM tracking, plus signed webhooks for social lead ads."],
  ["Explainable scoring", "Every point on every score is shown. Edit the rules, re-score instantly."],
  ["Social intent inbox", "Spot people publicly asking for what you sell, ranked by buying intent, promoted with one click."],
  ["Outreach that behaves", "Sequences stop on reply, respect suppression and carry a one-click unsubscribe."],
  ["Built to teach", "Eight hands-on lessons run the real engine so you see every normalise, dedupe and score step."],
];

export default function Home() {
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a><header className="topbar"><Logo /><div className="topbar-right"><Link className="btn primary" href="/signin">Sign in</Link></div></header>
      <main id="main">
        <section className="hero">
          <h1>Find leads. Capture leads. Keep them clean.</h1>
          <p>LeadOS is a multi-tenant lead operating system you can read end to end: connectors for maps and social, an inbound capture layer, scoring, outreach and compliance, with a built-in course on how it all works.</p>
          <div className="row" style={{ justifyContent: "center" }}><Link className="btn primary" href="/signin">Open the demo workspace</Link><Link className="btn" href="/signin?next=/learn">Start learning</Link></div>
        </section>
        <section className="feature-grid" aria-label="Features">
          {FEATURES.map(([t, d]) => <div className="card card-pad" key={t}><h3>{t}</h3><p className="subtle" style={{ marginTop: 6 }}>{d}</p></div>)}
        </section>
      </main>
    </>
  );
}
