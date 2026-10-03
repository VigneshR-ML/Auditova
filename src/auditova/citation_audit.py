"""Citation audit v2 for canonical, evidence-bounded courtroom reports."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from .courtroom.v2 import MAX_EVIDENCE_EXCERPT_CHARS

FOREIGN_EVIDENCE = "foreign_evidence"
UNKNOWN_EVIDENCE = "unknown_evidence"
POLICY_INVALID_EVIDENCE = "policy_invalid_evidence"
UNATTRIBUTED_EVIDENCE = "unattributed_evidence"
OVERSIZED_EVIDENCE = "oversized_evidence"
UNVERIFIED_COMPETITOR_PRICE = "unverified_competitor_price"
UNSOURCED_MARKET_FIGURE = "unsourced_market_figure"
UNSUPPORTED_CLAIM = "unsupported_claim"


def _mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def _text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _as_list(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    if isinstance(value, tuple):
        return list(value)
    return [] if value is None else [value]


@dataclass(frozen=True)
class CitationAuditFailure:
    code: str
    path: str
    message: str
    evidence_id: str | None = None

    def as_dict(self) -> dict[str, str | None]:
        return {
            "code": self.code,
            "path": self.path,
            "message": self.message,
            "evidence_id": self.evidence_id,
        }


@dataclass(frozen=True)
class CitationAuditResult:
    coverage_bps: int
    claim_count: int
    supported_claim_count: int
    failures: tuple[CitationAuditFailure, ...] = ()
    evidence_count: int = 0

    @property
    def passed(self) -> bool:
        return not self.failures and (self.claim_count == 0 or self.coverage_bps == 10_000)

    def as_dict(self) -> dict[str, Any]:
        return {
            "coverage_bps": self.coverage_bps,
            "claim_count": self.claim_count,
            "supported_claim_count": self.supported_claim_count,
            "evidence_count": self.evidence_count,
            "passed": self.passed,
            "failures": [failure.as_dict() for failure in self.failures],
        }


class CitationAuditV2:
    """Audit canonical IDs and report every publication-blocking evidence defect."""

    def __init__(self, *, max_evidence_chars: int = MAX_EVIDENCE_EXCERPT_CHARS):
        if max_evidence_chars < 1:
            raise ValueError("max_evidence_chars must be positive.")
        self.max_evidence_chars = max_evidence_chars

    def audit(self, report: Mapping[str, Any]) -> CitationAuditResult:
        scopes = list(self._scopes(report))
        catalog = self._catalog(report, scopes)
        policies = self._policies(report)
        failures: list[CitationAuditFailure] = []
        total_claims = 0
        supported_claims = 0
        evidence_count = 0
        for scope_path, scope in scopes:
            packet = self._packet(scope)
            for evidence_id in self._declared_ids(packet):
                if evidence_id not in catalog:
                    failures.append(
                        CitationAuditFailure(
                            UNKNOWN_EVIDENCE,
                            f"{scope_path}.evidence_packet.evidence_ids",
                            "Packet references an unknown canonical evidence ID.",
                            evidence_id,
                        )
                    )
            allowed_ids = self._allowed_ids(packet, catalog)
            evidence_count += len(allowed_ids)
            invalid_ids = self._audit_evidence(allowed_ids, catalog, policies, scope_path, failures)
            claims, supported = self._audit_claims(
                scope,
                scope_path,
                allowed_ids,
                catalog,
                invalid_ids,
                failures,
            )
            total_claims += claims
            supported_claims += supported
            self._audit_competitor_prices(
                scope, packet, scope_path, allowed_ids, catalog, invalid_ids, failures
            )
            self._audit_market_figures(
                scope, packet, scope_path, allowed_ids, catalog, invalid_ids, failures
            )
        coverage_bps = round(supported_claims * 10_000 / total_claims) if total_claims else 0
        return CitationAuditResult(
            coverage_bps=coverage_bps,
            claim_count=total_claims,
            supported_claim_count=supported_claims,
            failures=tuple(failures),
            evidence_count=evidence_count,
        )

    def _scopes(self, report: Mapping[str, Any]) -> Iterable[tuple[str, Mapping[str, Any]]]:
        ranked = report.get("top5", report.get("ranked"))
        if isinstance(ranked, list):
            for index, item in enumerate(ranked):
                if isinstance(item, Mapping):
                    yield f"top5[{index}]", item
            return
        yield "report", report

    def _catalog(
        self,
        report: Mapping[str, Any],
        scopes: Sequence[tuple[str, Mapping[str, Any]]],
    ) -> dict[str, Mapping[str, Any]]:
        catalog: dict[str, Mapping[str, Any]] = {}
        for key in ("canonical_evidence", "evidence_catalog", "evidence_registry"):
            for raw in self._record_values(report.get(key)):
                self._add_record(catalog, raw)
        for _, scope in scopes:
            packet = self._packet(scope)
            for raw in self._records(packet):
                self._add_record(catalog, raw)
        return catalog

    def _add_record(self, catalog: dict[str, Mapping[str, Any]], raw: Any) -> None:
        record = _mapping(raw)
        evidence_id = _text(record.get("evidence_id") or record.get("id"))
        if evidence_id and evidence_id not in catalog:
            catalog[evidence_id] = record

    def _record_values(self, value: Any) -> list[Any]:
        if isinstance(value, Mapping):
            if _text(value.get("evidence_id") or value.get("id")):
                return [value]
            return list(value.values())
        return _as_list(value)

    def _policies(self, report: Mapping[str, Any]) -> dict[str, Mapping[str, Any]]:
        raw_policies = report.get("source_policies", {})
        if isinstance(raw_policies, Mapping):
            return {str(source): _mapping(policy) for source, policy in raw_policies.items()}
        policies: dict[str, Mapping[str, Any]] = {}
        for raw in _as_list(raw_policies):
            policy = _mapping(raw)
            source = _text(policy.get("source"))
            if source:
                policies[source] = policy
        return policies

    def _packet(self, scope: Mapping[str, Any]) -> Mapping[str, Any]:
        for key in ("evidence_packet", "packet"):
            value = scope.get(key)
            if isinstance(value, Mapping):
                return value
        evidence = scope.get("evidence")
        if isinstance(evidence, Mapping) and (
            "evidence_ids" in evidence or "items" in evidence or "evidence" in evidence
        ):
            return evidence
        return {}

    def _records(self, packet: Mapping[str, Any]) -> list[Any]:
        for key in ("evidence", "items", "records"):
            value = packet.get(key)
            if isinstance(value, list):
                return value
        return []

    def _allowed_ids(
        self, packet: Mapping[str, Any], catalog: Mapping[str, Mapping[str, Any]]
    ) -> set[str]:
        selected = self._declared_ids(packet)
        record_ids = {
            _text(_mapping(record).get("evidence_id") or _mapping(record).get("id"))
            for record in self._records(packet)
        }
        allowed = selected | {evidence_id for evidence_id in record_ids if evidence_id}
        return {evidence_id for evidence_id in allowed if evidence_id in catalog}

    def _declared_ids(self, packet: Mapping[str, Any]) -> set[str]:
        return {
            _text(value)
            for key in ("evidence_ids", "allowed_citation_ids", "citation_ids")
            for value in _as_list(packet.get(key))
            if _text(value)
        }

    def _audit_evidence(
        self,
        allowed_ids: set[str],
        catalog: Mapping[str, Mapping[str, Any]],
        policies: Mapping[str, Mapping[str, Any]],
        scope_path: str,
        failures: list[CitationAuditFailure],
    ) -> set[str]:
        invalid: set[str] = set()
        for evidence_id in sorted(allowed_ids):
            record = catalog[evidence_id]
            source = _text(record.get("source"))
            url = _text(record.get("canonical_url") or record.get("url"))
            if not source or not url.startswith(("https://", "http://")):
                failures.append(
                    CitationAuditFailure(
                        UNATTRIBUTED_EVIDENCE,
                        f"{scope_path}.evidence[{evidence_id}]",
                        "Evidence requires a source and canonical HTTP URL.",
                        evidence_id,
                    )
                )
                invalid.add(evidence_id)
            policy = policies.get(source, {})
            policy_status = str(record.get("policy_status", policy.get("status", ""))).lower()
            if (
                record.get("policy_valid") is False
                or policy.get("valid") is False
                or policy.get("allowed") is False
                or policy.get("production_enabled") is False
                or policy_status in {"invalid", "blocked", "disabled"}
            ):
                failures.append(
                    CitationAuditFailure(
                        POLICY_INVALID_EVIDENCE,
                        f"{scope_path}.evidence[{evidence_id}]",
                        "Evidence is not valid under its source policy.",
                        evidence_id,
                    )
                )
                invalid.add(evidence_id)
            for key in ("excerpt", "snippet", "content", "text", "content_text"):
                content = record.get(key)
                if isinstance(content, str) and len(content) > self.max_evidence_chars:
                    failures.append(
                        CitationAuditFailure(
                            OVERSIZED_EVIDENCE,
                            f"{scope_path}.evidence[{evidence_id}].{key}",
                            f"Evidence text exceeds {self.max_evidence_chars} characters.",
                            evidence_id,
                        )
                    )
                    invalid.add(evidence_id)
                    break
        return invalid

    def _audit_claims(
        self,
        scope: Mapping[str, Any],
        scope_path: str,
        allowed_ids: set[str],
        catalog: Mapping[str, Mapping[str, Any]],
        invalid_ids: set[str],
        failures: list[CitationAuditFailure],
    ) -> tuple[int, int]:
        claim_count = 0
        supported = 0
        for argument_path, argument in self._arguments(scope):
            for claim_index, claim in enumerate(self._claims(argument)):
                text = _text(claim.get("text") or claim.get("claim"))
                if (
                    not text
                    or claim.get("unknown") is True
                    or claim.get("status") == "unknown"
                    or claim.get("claim_status") == "unknown"
                ):
                    continue
                claim_count += 1
                valid_citation = False
                for evidence_id in self._citation_ids(claim, argument):
                    if evidence_id not in catalog:
                        failures.append(
                            CitationAuditFailure(
                                UNKNOWN_EVIDENCE,
                                f"{scope_path}.{argument_path}.claims[{claim_index}]",
                                "Citation does not identify canonical evidence.",
                                evidence_id or None,
                            )
                        )
                    elif evidence_id not in allowed_ids:
                        failures.append(
                            CitationAuditFailure(
                                FOREIGN_EVIDENCE,
                                f"{scope_path}.{argument_path}.claims[{claim_index}]",
                                "Citation belongs to a different evidence packet.",
                                evidence_id,
                            )
                        )
                    elif evidence_id not in invalid_ids:
                        valid_citation = True
                if valid_citation:
                    supported += 1
                else:
                    failures.append(
                        CitationAuditFailure(
                            UNSUPPORTED_CLAIM,
                            f"{scope_path}.{argument_path}.claims[{claim_index}]",
                            "A non-unknown claim needs a valid packet citation.",
                        )
                    )
        return claim_count, supported

    def _arguments(self, scope: Mapping[str, Any]) -> Iterable[tuple[str, Mapping[str, Any]]]:
        seen: set[int] = set()
        arguments = scope.get("arguments")
        if isinstance(arguments, Mapping):
            for key, value in arguments.items():
                if isinstance(value, Mapping):
                    seen.add(id(value))
                    yield f"arguments.{key}", value
        for key in ("prosecution", "prosecutor", "defense"):
            value = scope.get(key)
            if isinstance(value, Mapping) and id(value) not in seen:
                seen.add(id(value))
                yield key, value
        claims = scope.get("claims")
        if isinstance(claims, list):
            yield "claims", {"claims": claims}

    def _claims(self, argument: Mapping[str, Any]) -> list[Mapping[str, Any]]:
        raw_claims = argument.get("claims")
        if isinstance(raw_claims, list):
            return [_mapping(claim) for claim in raw_claims]
        return [argument] if _text(argument.get("claim") or argument.get("text")) else []

    def _citation_ids(self, claim: Mapping[str, Any], argument: Mapping[str, Any]) -> list[str]:
        raw = claim.get("citations", argument.get("citations", []))
        values = _as_list(raw)
        identifiers: list[str] = []
        for value in values:
            if isinstance(value, Mapping):
                value = value.get("evidence_id") or value.get("id")
            identifiers.append(_text(value))
        return identifiers

    def _audit_competitor_prices(
        self,
        scope: Mapping[str, Any],
        packet: Mapping[str, Any],
        scope_path: str,
        allowed_ids: set[str],
        catalog: Mapping[str, Mapping[str, Any]],
        invalid_ids: set[str],
        failures: list[CitationAuditFailure],
    ) -> None:
        competitors = (
            _as_list(scope.get("competitors"))
            + _as_list(scope.get("pricing"))
            + _as_list(packet.get("competitors"))
            + _as_list(packet.get("pricing"))
        )
        for index, raw in enumerate(competitors):
            competitor = _mapping(raw)
            has_price = any(
                competitor.get(key) not in (None, "", [])
                for key in ("price", "price_amount", "price_range", "pricing")
            )
            if not has_price:
                continue
            evidence_id = _text(
                competitor.get("price_evidence_id")
                or competitor.get("evidence_id")
                or competitor.get("citation_id")
            )
            if not evidence_id:
                citations = self._citation_ids(competitor, competitor)
                evidence_id = citations[0] if citations else ""
            verified = competitor.get("price_verified") is True
            if not (
                verified
                and evidence_id in allowed_ids
                and evidence_id in catalog
                and evidence_id not in invalid_ids
            ):
                failures.append(
                    CitationAuditFailure(
                        UNVERIFIED_COMPETITOR_PRICE,
                        f"{scope_path}.competitors[{index}]",
                        "Competitor pricing requires a verified in-packet evidence ID.",
                        evidence_id or None,
                    )
                )

    def _audit_market_figures(
        self,
        scope: Mapping[str, Any],
        packet: Mapping[str, Any],
        scope_path: str,
        allowed_ids: set[str],
        catalog: Mapping[str, Mapping[str, Any]],
        invalid_ids: set[str],
        failures: list[CitationAuditFailure],
    ) -> None:
        figures = _as_list(scope.get("market_stats")) + _as_list(scope.get("market_figures"))
        figures += _as_list(packet.get("market_stats")) + _as_list(packet.get("market_figures"))
        for index, raw in enumerate(figures):
            figure = _mapping(raw)
            if figure.get("unknown") is True:
                continue
            evidence_ids = self._citation_ids(figure, figure)
            evidence_id = _text(figure.get("evidence_id")) or (
                evidence_ids[0] if evidence_ids else ""
            )
            if not (
                evidence_id in allowed_ids
                and evidence_id in catalog
                and evidence_id not in invalid_ids
            ):
                failures.append(
                    CitationAuditFailure(
                        UNSOURCED_MARKET_FIGURE,
                        f"{scope_path}.market_figures[{index}]",
                        "Market figures require a valid in-packet evidence ID.",
                        evidence_id or None,
                    )
                )


def has_v2_citation_data(report: Mapping[str, Any]) -> bool:
    """Return whether a report carries canonical evidence IDs suitable for v2 auditing."""
    if any(
        key in report for key in ("canonical_evidence", "evidence_catalog", "evidence_registry")
    ):
        return True
    scopes = report.get("top5", report.get("ranked", [report]))
    if not isinstance(scopes, list):
        scopes = [report]
    for scope in scopes:
        value = _mapping(scope)
        for key in ("evidence_packet", "packet"):
            packet = _mapping(value.get(key))
            if packet and (
                "evidence_ids" in packet
                or any("evidence_id" in _mapping(item) for item in _as_list(packet.get("evidence")))
            ):
                return True
    return False


def audit_citations_v2(
    report: Mapping[str, Any], *, max_evidence_chars: int = MAX_EVIDENCE_EXCERPT_CHARS
) -> CitationAuditResult:
    return CitationAuditV2(max_evidence_chars=max_evidence_chars).audit(report)


def citation_audit_v2(report: Mapping[str, Any]) -> int:
    """Drop-in basis-point form for code that stores only the legacy audit integer."""
    return audit_citations_v2(report).coverage_bps
