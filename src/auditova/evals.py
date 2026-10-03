"""Local golden-set loading and evaluation utilities.

Golden sets are test fixtures supplied by the operator.  This module deliberately does not
ship or label a generated fixture as a public benchmark.
"""

from __future__ import annotations

import inspect
import json
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


def _mapping(value: Any) -> Mapping[str, Any]:
    if isinstance(value, Mapping):
        return value
    if hasattr(value, "as_dict"):
        candidate = value.as_dict()
        return candidate if isinstance(candidate, Mapping) else {}
    if hasattr(value, "model_dump"):
        candidate = value.model_dump(mode="json")
        return candidate if isinstance(candidate, Mapping) else {}
    return {}


@dataclass(frozen=True)
class GoldenCase:
    case_id: str
    input: Mapping[str, Any]
    expected: Mapping[str, Any]
    tags: tuple[str, ...] = ()


@dataclass(frozen=True)
class GoldenSet:
    name: str
    cases: tuple[GoldenCase, ...]
    metadata: Mapping[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class GoldenCaseEvaluation:
    case_id: str
    passed: bool
    checks: Mapping[str, bool]
    actual: Mapping[str, Any]


@dataclass(frozen=True)
class GoldenEvaluation:
    suite: str
    target: str
    evaluator_version: str
    cases: tuple[GoldenCaseEvaluation, ...]

    @property
    def pass_count(self) -> int:
        return sum(case.passed for case in self.cases)

    @property
    def pass_rate(self) -> float:
        return self.pass_count / len(self.cases) if self.cases else 0.0

    def metrics(self) -> dict[str, Any]:
        return {
            "caseCount": len(self.cases),
            "passCount": self.pass_count,
            "passRate": round(self.pass_rate, 4),
        }


def load_golden_set(path: str | Path) -> GoldenSet:
    """Load a local JSON or JSONL fixture without claiming benchmark provenance."""
    fixture_path = Path(path)
    if str(path).startswith(("http://", "https://")):
        raise ValueError("Golden sets must be loaded from a local fixture path.")
    text = fixture_path.read_text(encoding="utf-8")
    if fixture_path.suffix.lower() == ".jsonl":
        payload: Any = {"cases": [json.loads(line) for line in text.splitlines() if line.strip()]}
    else:
        payload = json.loads(text)
    if isinstance(payload, list):
        payload = {"cases": payload}
    root = _mapping(payload)
    metadata = _mapping(root.get("metadata"))
    provenance = str(metadata.get("provenance", root.get("provenance", ""))).lower()
    if metadata.get("public_benchmark") is True or provenance.startswith("public"):
        raise ValueError("Golden-set fixtures cannot be represented as a public benchmark.")
    raw_cases = root.get("cases")
    if not isinstance(raw_cases, list) or not raw_cases:
        raise ValueError("Golden set requires a non-empty cases list.")
    cases: list[GoldenCase] = []
    seen: set[str] = set()
    for index, raw in enumerate(raw_cases):
        item = _mapping(raw)
        case_id = str(item.get("id", item.get("case_id", ""))).strip()
        if not case_id:
            raise ValueError(f"Golden case at index {index} requires id.")
        if case_id in seen:
            raise ValueError(f"Golden case ID is duplicated: {case_id}")
        seen.add(case_id)
        case_input = _mapping(item.get("input"))
        expected = _mapping(item.get("expected"))
        if not expected:
            raise ValueError(f"Golden case {case_id} requires expected checks.")
        tags = tuple(str(tag) for tag in item.get("tags", []) if isinstance(tag, str))
        cases.append(
            GoldenCase(case_id=case_id, input=dict(case_input), expected=dict(expected), tags=tags)
        )
    return GoldenSet(
        name=str(root.get("name") or fixture_path.stem),
        cases=tuple(cases),
        metadata=dict(metadata),
    )


GoldenRunner = Callable[[Mapping[str, Any]], Mapping[str, Any] | Awaitable[Mapping[str, Any]] | Any]


async def evaluate_golden_set(
    golden_set: GoldenSet | str | Path,
    runner: GoldenRunner,
    *,
    target: str = "courtroom-v2",
    evaluator_version: str = "1",
) -> GoldenEvaluation:
    """Run caller-provided fixture cases and return explicit, reproducible pass/fail checks."""
    suite = load_golden_set(golden_set) if isinstance(golden_set, (str, Path)) else golden_set
    results: list[GoldenCaseEvaluation] = []
    for case in suite.cases:
        output = runner(case.input)
        resolved = await output if inspect.isawaitable(output) else output
        actual = dict(_mapping(resolved))
        checks = _evaluate_expected(case.expected, actual)
        results.append(
            GoldenCaseEvaluation(
                case_id=case.case_id,
                passed=all(checks.values()),
                checks=checks,
                actual=actual,
            )
        )
    return GoldenEvaluation(
        suite=suite.name,
        target=target,
        evaluator_version=evaluator_version,
        cases=tuple(results),
    )


def _number(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _value(actual: Mapping[str, Any], key: str) -> Any:
    if key == "confidence":
        return _mapping(actual.get("confidence")).get("confidence")
    if key == "citation_audit_bps":
        audit = _mapping(actual.get("citation_audit"))
        return audit.get("coverage_bps", audit.get("citation_audit_bps"))
    if key == "verdict":
        return actual.get("verdict", actual.get("choice"))
    if key in actual:
        return actual[key]
    return None


def _evaluate_expected(expected: Mapping[str, Any], actual: Mapping[str, Any]) -> dict[str, bool]:
    checks: dict[str, bool] = {}
    for key, expected_value in expected.items():
        if key.startswith("minimum_"):
            actual_value = _number(_value(actual, key.removeprefix("minimum_")))
            threshold = _number(expected_value)
            checks[key] = (
                actual_value is not None and threshold is not None and actual_value >= threshold
            )
        elif key.startswith("maximum_"):
            actual_value = _number(_value(actual, key.removeprefix("maximum_")))
            threshold = _number(expected_value)
            checks[key] = (
                actual_value is not None and threshold is not None and actual_value <= threshold
            )
        elif key == "required_failure_codes":
            failures = _mapping(actual.get("citation_audit")).get(
                "failures", actual.get("failures", [])
            )
            actual_codes = {
                str(_mapping(failure).get("code"))
                for failure in failures
                if isinstance(failure, Mapping)
            }
            checks[key] = {str(code) for code in expected_value} <= actual_codes
        else:
            checks[key] = _value(actual, key) == expected_value
    return checks
