"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge, Card, PageHead } from "../../components/ui";
import { LESSONS } from "../../lib/lessons";

export default function Learn() {
  const [done, setDone] = useState<string[]>([]);
  useEffect(() => { try { setDone(JSON.parse(localStorage.getItem("leados-lessons") ?? "[]")); } catch { /* ignore */ } }, []);
  return (
    <>
      <PageHead title="Learn LeadOS" sub="Eight short lessons that run the real engine. Each “Try it” executes a live preview against your workspace — nothing is saved unless a lesson says so." />
      <div className="grid cols-2">
        {LESSONS.map((l) => (
          <Link key={l.slug} href={`/learn/${l.slug}`} style={{ textDecoration: "none", color: "inherit" }}>
            <Card title={l.title} actions={done.includes(l.slug) ? <Badge tone="green">done</Badge> : <Badge>{l.minutes} min</Badge>}>
              <p>{l.summary}</p><p className="subtle" style={{ marginTop: 8 }}>Goal: {l.goal}</p>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}
