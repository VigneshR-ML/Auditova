from __future__ import annotations

from ..models import EvidencePack, PainCandidate


async def gather_evidence(pain: PainCandidate, max_results: int = 5) -> EvidencePack:
    facts, comps = [], []
    seen_urls: set[str] = set()
    # The pain's own source records are first-class evidence. Registering them
    # here keeps deterministic citations inside the citation audit's allowlist.
    for url in dict.fromkeys(pain.evidence_urls):
        if (
            isinstance(url, str)
            and url.startswith(("https://", "http://"))
            and url not in seen_urls
        ):
            seen_urls.add(url)
            fact: dict[str, str] = {
                "claim": pain.title,
                "url": url,
                "snippet": pain.description[:500],
            }
            collected_at = pain.evidence_dates.get(url)
            if collected_at:
                fact["collected_at"] = collected_at
            facts.append(fact)
    # naive competitor parse from solutions mentioned; each entry carries the
    # proof excerpt and source so the brief shows the alternative and its basis.
    proof = pain.description[:300]
    for s in pain.current_solutions_mentioned[:5]:
        comps.append(
            {
                "name": s,
                "note": "mentioned by users as incumbent/workaround",
                "proof": proof,
                "url": pain.post_url,
            }
        )
    pricing = [{"note": f.get("snippet", "")[:200], "url": f.get("url", "")} for f in facts[:3]]
    return EvidencePack(pain_id=pain.pain_id, competitors=comps, pricing=pricing, facts=facts[:8])
