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
            facts.append(
                {
                    "claim": pain.title,
                    "url": url,
                    "snippet": pain.description[:500],
                }
            )
    # naive competitor parse from solutions mentioned
    for s in pain.current_solutions_mentioned[:5]:
        comps.append({"name": s, "note": "mentioned by users as incumbent/workaround"})
    pricing = [{"note": f.get("snippet", "")[:200], "url": f.get("url", "")} for f in facts[:3]]
    return EvidencePack(pain_id=pain.pain_id, competitors=comps, pricing=pricing, facts=facts[:8])
