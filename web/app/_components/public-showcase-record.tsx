"use client";

import { useEffect, useState } from "react";
import { publicApi } from "@/lib/public-api";
import { ApiError } from "@/lib/api";

type Showcase = {
  slug: string;
  content: { title: string; summary: string; tags?: string[]; publicLink?: string };
  publishedAt: string;
};

export function PublicShowcaseRecord({ slug }: { slug: string }) {
  const [entry, setEntry] = useState<Showcase | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void publicApi<Showcase>(`showcase/${slug}`).then((data) => {
      if (active) setEntry(data);
    }).catch((requestError: unknown) => {
      if (active) setError(requestError instanceof ApiError ? requestError.message : "Public record unavailable.");
    });
    return () => { active = false; };
  }, [slug]);

  if (!entry) return <main className="auditova-root public-page public-case-page"><p className={error ? "auth-error" : "section-intro"} role={error ? "alert" : undefined}>{error || "Loading public record..."}</p></main>;
  return <main className="auditova-root public-page public-case-page"><section className="public-case-header"><span>COURT RECORDS / PUBLIC PROJECTION</span><h1>{entry.content.title}</h1><p>Published {new Intl.DateTimeFormat("en", { month: "long", day: "numeric", year: "numeric" }).format(new Date(entry.publishedAt))}</p></section><section className="public-case-body"><div className="public-case-intro"><p>{entry.content.summary}</p>{entry.content.tags?.length ? <div className="state-line">{entry.content.tags.map((tag) => <span className="mark mark-research" key={tag}>{tag}</span>)}</div> : null}{entry.content.publicLink && <p><a href={entry.content.publicLink} target="_blank" rel="noreferrer">Open related public link</a></p>}</div></section></main>;
}
