# Notes ES-18 / ES-19 (no commit, left in working tree)

## ES-18 (ILM/ISM, component templates, rollover)
- ElasticsearchIndexModal.tsx (pre-existing uncommitted work: Lifecycle tab, explain badge, Rollover button) kept; only moved its pure parsers
  (parseLifecycleExplain, parseLifecyclePolicies, types) into new `frontend/src/utils/esLifecycle.ts` so they can be tested with node:test.
- ElasticsearchInfoModal.tsx: added Component Templates section (`GET /_component_template`) in "Templates & Pipelines" tab, and a new
  "ILM/ISM Policies" tab (`GET /_ilm/policy` or `GET /_plugins/_ism/policies` when root `version.distribution == opensearch`) showing policy JSON.
- `parseComponentTemplates` added in utils/esLifecycle.ts.

## ES-19 (EmbeddingBackfillModal for ES)
- New `frontend/src/utils/esBackfill.ts`: `buildEsBackfillSearch` (must_not exists + optional filter JSON + excluded ids, `_source` = source cols),
  `buildEsBackfillBulk` (NDJSON `update` + `doc`, `?refresh=true`).
- EmbeddingBackfillModal: new `driver` prop; ES path uses isVectorColumn, search/bulk loop, skips failed/empty docs via `ids` must_not
  (avoids infinite loop), counts bulk item errors. Filter input is Query DSL JSON for ES.
- VectorSearchPanel: button shown for postgres or elasticsearch when vectorColumns.length > 0; passes `driver` to modal.

## Verification
- `node --experimental-strip-types --test src/utils/esLifecycleBackfill.test.ts`: 7 pass, 0 fail.
- `npx tsc --noEmit -p .` (frontend): clean.
- Plan checkboxes for ES-18 and ES-19 marked [x] in docs/plans/plan_elasticsearch.md.
- No Go changes, no Wire change. Plan asked for Vitest; project has no vitest, used existing node:test convention.

## Deferred
- No UI-level/manual run against a live ES/OpenSearch cluster. Bulk item-error parsing depends on driver returning raw `_bulk` JSON in rows[0][0].
- Backfill modal heading text still says "Null Embeddings" for ES.
