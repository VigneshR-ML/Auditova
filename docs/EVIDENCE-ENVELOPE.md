# The Evidence Envelope (`auditova.evidence-envelope/v1`)

Every sealed Auditova hearing can be exported as a **verifiable Evidence Envelope** — a single JSON document that binds each claim in the report to the exact quote that supports it and to a SHA-256 hash of the source document it came from. Anyone can re-check an export offline, with no database, no network and no Auditova account.

The format borrows the manifest-plus-hash pattern from the open-evidence-standard ("Citation is Sovereign") and wraps it in an envelope schema owned by Auditova. Exports are available on the **Pro** and **Ultra** plans; Free accounts receive `402 UPGRADE_REQUIRED`.

```bash
# while signed in to the app
curl -b cookies.txt -o envelope.json \
  "http://localhost:3000/api/runs/<run-id>/export"

curl -b cookies.txt -o claims.csv \
  "http://localhost:3000/api/runs/<run-id>/export?format=csv"
```

`GET /api/runs/:id/export` accepts `?format=envelope` (default), `format=json` (alias), or `format=csv`. Anything else is `400 INVALID_FORMAT`. The route returns `404 NOT_FOUND` for unknown runs or runs owned by someone else, `409 RUN_NOT_COMPLETE` before the verdict is sealed, and `402 UPGRADE_REQUIRED` on Free. Every successful download records an `export_downloaded` product event.

---

## 1. Top-level shape

```jsonc
{
  "oes_version": "1.0",
  "schema": "auditova.evidence-envelope/v1",
  "metadata": { /* … */ },
  "source_manifest": [ /* one entry per retrieved source document */ ],
  "evidence":        [ /* one entry per claim → citation pair */ ],
  "claims":          [ /* one entry per report claim */ ],
  "assessment":      { /* verdict, score, 14 dimensions, citation metrics */ }
}
```

### `metadata`

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | The hearing (run) UUID. |
| `created_at` | ISO-8601 string | When the report was sealed (`audit_reports.created_at`), or the report's `generated_at` when built outside a stored report. |
| `generator` | string | `Auditova Evidence Courtroom v1.0`. |
| `case_title` | string | The idea's title. |
| `engine` | string | Human label of the engine that actually produced the report (e.g. `Rules engine · deterministic, keyless`). |
| `integrity_hash` | 64-char hex | SHA-256 over the canonical integrity payload (see §4). |
| `signature` | object, optional | `{ "alg": "HMAC-SHA256", "value": "<64-char hex>" }`. Present only when `ENVELOPE_SIGNING_SECRET` is set on the server at export time. |

### `source_manifest[]`

One entry per source document retained for the hearing (`evidence_documents` row).

| Field | Notes |
| --- | --- |
| `file_id`, `evidence_code` | The exhibit code shown in the report (`EV-01`, `EV-02`, …). Both fields carry the same value. |
| `file_name` | Document title (falls back to the URL). |
| `url` | The URL the document was retrieved from. |
| `source` | Internal source id (`hn`, `github`, `wikipedia`, `arxiv`, `producthunt`, `reddit`, `reddit_archive`, `web_search:exa` / `:tavily` / `:brave` / `:serper`, `user_link`, …). |
| `source_label` | Display label (e.g. `Hacker News`). |
| `author` | Author handle, or `null`. |
| `published_at` | ISO-8601 string, or `null`. |
| `retrieved_at` | ISO-8601 timestamp of retrieval. |
| `file_hash` | SHA-256 of the stored document text (`content` as persisted, trimmed). |

The hash is computed over the text Auditova retrieved and stored — not over the live web page. Pages change; the manifest lets a recipient compare the stored text's hash against a re-fetch if they want, and guarantees the exported claims all point at one immutable snapshot inside the envelope.

### `claims[]`

Every claim produced by the hearing, in deterministic order:

1. the 14 dimensions (`where: "dimension:<key>"`, e.g. `dimension:pain_intensity`),
2. exhibits (`where: "exhibit:<id>"`, e.g. `exhibit:EX-01`),
3. debate points (`where: "debate.opening.prosecution"`, `"debate.opening.defense"`, `"debate.round1.prosecution"`, …),
4. the judge's reasons (`where: "ruling"`).

| Field | Notes |
| --- | --- |
| `claim_id` | `CLM-001`, `CLM-002`, … in order. |
| `where` | Surface the claim came from (above). |
| `text` | The claim as displayed (e.g. `Pain Intensity: <rationale>` for dimensions, `<title> — <detail>` for exhibits and reasons). |
| `grounded` | `true` only when the claim survived the Citation-Faithfulness Guard with ≥ 1 citation and every citation verified or fuzzy. |
| `citations[]` | Each: `{ evidence_code, quote, status, similarity, matched_text?, source_url? }`. `status` is `verified`, `fuzzy`, `unverified` or `missing_source`; `similarity` is 0–1. The guard strips rejected citations from every claim before the report is sealed, so in a normal export every citation is `verified` or `fuzzy` — and an ungrounded claim has an empty `citations` array. |

### `evidence[]`

A flat, auditable binding list: one item per `(claim, citation)` pair whose document is present in the manifest.

| Field | Notes |
| --- | --- |
| `evidence_id` | `EV-0001`, `EV-0002`, … (distinct from the exhibit code prefix). |
| `file_id` | The `evidence_code` of the cited document; always present in `source_manifest`. |
| `content.snippet` | Stored snippet (falls back to the title), truncated to 1,000 characters. |
| `location` | `{ source_url, quote, match_status, similarity, matched_text? }` — the exact pointer and the guard's verdict on the quote. |
| `analysis` | `{ where, claim, grounded }` — the claim being supported (claim text truncated to 1,000 characters) and whether this citation verified. |

### `assessment`

| Field | Notes |
| --- | --- |
| `verdict` | `BUILD`, `PIVOT` or `KILL` (a pure function of the capped weighted score: BUILD ≥ 68, PIVOT 45–67.9, KILL < 45). |
| `score` | Final evidence-capped weighted score (one decimal). |
| `raw_score` | Score before external-evidence caps. |
| `confidence` | `high`, `medium` or `low`. |
| `dimensions[]` | All 14: `{ key, name, weight, raw_score, score, cap_applied, grounded, evidence_codes[] }`. Weights sum to 100. A dimension that requires external evidence and has none verified is capped at 30 and shows `cap_applied: true` with its `raw_score` preserved. |
| `grounding_rate` | Grounded claims ÷ total claims (3 decimals). |
| `citation_accuracy` | (verified + fuzzy citations) ÷ all citations. |

---

## 2. Canonical JSON and the integrity hash

`metadata.integrity_hash` is the SHA-256 hex digest of the **canonical JSON** of exactly these five keys:

```jsonc
{ "schema", "source_manifest", "evidence", "claims", "assessment" }
```

`metadata` itself (including `integrity_hash`, `signature`, `created_at`, `case_title`, `engine`) is **not** part of the hashed payload. See [Limitations](#7-limitations).

Canonical JSON rules (identical in `src/lib/utils/crypto.ts` and `scripts/verify-envelope.mjs`):

- Objects: keys sorted lexicographically (UTF-16 code-unit order, i.e. `Array.prototype.sort()`), no whitespace; object properties whose value is `undefined` are omitted.
- Arrays: order preserved; `undefined` elements become `null`.
- Primitives: `JSON.stringify` semantics (`null`, booleans, numbers, strings).
- The hash is `sha256(utf8(canonicalJson(payload)))` rendered as lowercase hex.

Because keys are sorted and whitespace is discarded, re-formatting or re-ordering keys in an exported file does not break verification — only changing values does.

The TypeScript helper `verifyEnvelope(envelope, secret?)` in `src/lib/courtroom/envelope.ts` performs the same check in-process and returns `{ ok, integrity_ok, signature_ok, errors }`; it is what the test suite uses, and the CLI matches it byte-for-byte for the hash.

## 3. HMAC signature

When `ENVELOPE_SIGNING_SECRET` is non-empty at export time, the server adds:

```json
"signature": { "alg": "HMAC-SHA256", "value": "<hex>" }
```

where `value = HMAC-SHA256(key = ENVELOPE_SIGNING_SECRET, message = integrity_hash_hex_string)` (the hex string of the integrity hash, UTF-8, not the raw digest bytes). The signature is computed over the integrity hash only, so it transitively covers the same five payload keys. Adding or removing the signature does not change `integrity_hash`.

- **Unsigned exports** are tamper-**evident**: any edit to the payload breaks the recomputed hash. But anyone can edit the payload and recompute a new matching hash.
- **Signed exports** are tamper-**proof to anyone without the secret**: re-sealing a modified payload produces a hash that no longer matches the HMAC, and the verifier fails.
- Rotating the secret invalidates verification of previously signed envelopes — keep old secrets if you need to verify archives.
- A signature does not encrypt anything; envelopes are plain JSON.

## 4. Verifying offline — `scripts/verify-envelope.mjs`

```bash
# npm alias
npm run verify:envelope -- envelope.json
npm run verify:envelope -- envelope.json --secret "$ENVELOPE_SIGNING_SECRET"
npm run verify:envelope -- envelope.json --json

# directly, no install needed beyond Node 22+
node scripts/verify-envelope.mjs envelope.json [--secret <secret> | --secret=<secret>] [--json]
cat envelope.json | node scripts/verify-envelope.mjs - --json
```

- The script loads `.env` / `.env.local` from the repository root if present, so `ENVELOPE_SIGNING_SECRET` is picked up automatically; `--secret` overrides it. `--help` / `-h` prints usage and exits 0.
- It needs no network, database, or npm install.

### Checks performed

| Check | What it proves |
| --- | --- |
| `schema` | The file is a JSON object with `schema === "auditova.evidence-envelope/v1"`. If not, no further checks run. |
| `structure` | `source_manifest`, `evidence`, `claims` are arrays and `assessment` is an object. If not, no further checks run. |
| `claim-sources-in-manifest` | Every citation on every claim references an `evidence_code` present in `source_manifest`. |
| `evidence-in-manifest` | Every evidence item's `file_id` is present in `source_manifest`. |
| `file-hashes-are-sha256` | Every manifest entry has a 64-character lowercase hex `file_hash`. (Format check only; the verifier has no source text to re-hash.) |
| `integrity-hash` | Recomputes the canonical-JSON SHA-256 and compares it to `metadata.integrity_hash`. |
| `hmac-signature` | If a signature is present and a secret is available: recomputes HMAC-SHA256 over `metadata.integrity_hash` and compares in constant time. |

### Signature states and `--json` output

`--json` prints the machine-readable result:

```json
{
  "ok": true,
  "checks": [{ "name": "schema", "ok": true, "detail": "found \"auditova.evidence-envelope/v1\"" }],
  "errors": [],
  "signature_state": "valid"
}
```

`signature_state` is one of:

| Value | Meaning | Effect on `ok` |
| --- | --- | --- |
| `absent` | No signature on the envelope (no check needed). | Passes. |
| `valid` | Signature present and matched the supplied secret. | Passes. |
| `invalid` | Signature present but wrong for the supplied secret (or malformed). | **Fails.** |
| `unverified` | Signature present but no secret supplied — the verifier refuses to claim more than it checked. | **Fails.** Supply `--secret` / `ENVELOPE_SIGNING_SECRET`. |
| `not_checked` | Schema/structure failed before signature evaluation. | Already failing. |

If a secret is supplied but the envelope is unsigned, the run still passes with `signature_state: "absent"` (the secret is simply unused). The human-readable mode prints a check table and `VERIFIED` / `FAILED`.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Every check passed and `ok` is true. (`--help` also exits 0.) |
| `1` | Verification failed, or the file could not be read, or the input is not valid JSON. |
| `2` | Usage error: missing file argument, or an unknown argument. |

## 5. CSV export

`?format=csv` renders the same envelope through `envelopeToCsv()` as a single flat table intended for spreadsheets:

- **Encoding**: UTF-8 with a leading BOM (`EF BB BF`), CRLF (`\r\n`) line endings after every row, including the last.
- **Header**:

  ```csv
  record_type,id,where,claim_or_title,grounded,evidence_code,quote,citation_status,similarity,source_url,source,file_hash
  ```

- **Claim rows** (`record_type = claim`): one row per citation. A claim with 2 citations appears twice with the same `id`/`text`; a claim with no citations appears once with the citation columns blank. `source_url` falls back to the manifest URL if the citation has none; `source` and `file_hash` come from the manifest entry.
- **Source rows** (`record_type = source`): one per manifest entry, after the claims. `id` = exhibit code, `claim_or_title` = document title, `source_url` = URL, `source` = display label, `file_hash` = document hash.
- **Formula-injection guard**: any cell whose text begins with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with a single quote (`'`), so opening the CSV in Excel / Numbers / Sheets cannot execute a cell as a formula. Quoting is RFC 4180 (`"` escaping, wrapping cells containing `,`, `"`, CR or LF).
- **The CSV is not itself hash-sealed or signed.** The JSON envelope is the verifiable artefact; the CSV is a convenience view of its claims and sources. Verify the JSON envelope; treat the CSV as presentation.

## 6. Where verification ends (scope of "verified")

The integrity hash and signature prove that **the exported file is exactly what the server sealed** — the claims, citations, scores, manifest and hashes are internally consistent and unmodified since export. They do **not** prove that:

- the cited web source is truthful, still online, or unchanged since retrieval (only that its stored snapshot has the hash in `file_hash`);
- the retrieval itself was correct or the search was exhaustive;
- the scoring weights or judgement are right for your market;
- a quote marked `fuzzy` is semantically equivalent — it passed a strict token-similarity threshold (≥ 0.90 for quotes of 8+ tokens, ≥ 0.95 for shorter), not human review.

The guard verifies *that quotes appear in the sources Auditova retrieved*. It does not verify that sources are correct. Reports and envelopes carry the limitation statements that applied when the hearing ran (rules engine, skipped sources, capped dimensions).

## 7. Limitations

- **Unsigned envelopes can be re-sealed.** Without `ENVELOPE_SIGNING_SECRET`, an attacker can edit a claim and recompute `integrity_hash`; only the HMAC signature ties the hash to the deployment. For externally shared or evidentiary use, configure signing and share the verification secret only with recipients you trust.
- **Metadata is outside the hash.** `case_title`, `engine`, `created_at`, `generator` and `id` are not covered by `integrity_hash` — the signature signs only the hash. Editing those fields alone is not detected by `integrity_hash`. Treat the envelope's claims/sources/assessment as the sealed content.
- **Canonicalisation caveats**: JSON numbers are hashed as produced by the server's `JSON.stringify` (e.g. `score: 59.9`). If you parse and re-serialise the JSON in a language with different number formatting (e.g. `59.90` or float width changes), recompute from the raw parsed value as JavaScript would; for byte-exact checks use the original JSON file. The CLI and the server share the same implementation and are tested for parity.
- **No source text is embedded.** Envelopes carry snippets and hashes, not full document bodies, to keep exports small and avoid redistributing copyrighted pages. The verifier can check the hash format and consistency but cannot re-hash the original document unless you have the stored text.
- **The HMAC is symmetric.** Anyone with `ENVELOPE_SIGNING_SECRET` can forge a signed envelope. There is no public-key option in v1.
- **Snippet and claim truncation.** `content.snippet` and `analysis.claim` are capped at 1,000 characters. Quotes extracted by the LLM path are capped at 400 characters; the rules engine cites excerpts bounded by its own extraction logic. The assessment and evidence arrays are complete.
- **Schema is v1 and versioned by string.** Structural changes will ship as `auditova.evidence-envelope/v2`; v1 envelopes remain verifiable by v1 tools.
