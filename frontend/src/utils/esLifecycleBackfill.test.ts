// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLifecycleExplain, parseLifecyclePolicies, parseComponentTemplates } from './esLifecycle.ts';
import { buildEsBackfillBulk, buildEsBackfillSearch } from './esBackfill.ts';
test('returns null / empty on empty responses', () => {
    assert.equal(parseLifecycleExplain(null, 'logs', false), null);
    assert.equal(parseLifecycleExplain({ indices: {} }, 'logs', false), null);
    assert.deepEqual(parseLifecyclePolicies({}, false), []);
    assert.deepEqual(parseComponentTemplates({ component_templates: [] }), []);
    assert.deepEqual(parseComponentTemplates(null), []);
  });
test('parses ILM explain with active policy and failed step', () => {
    const r = parseLifecycleExplain(
      {
        indices: {
          logs: {
            index: 'logs',
            managed: true,
            policy: 'p1',
            phase: 'hot',
            action: 'rollover',
            step: 'ERROR',
            failed_step: 'check-rollover-ready',
            step_info: { type: 'illegal_argument_exception', reason: 'no alias' },
          },
        },
      },
      'logs',
      false
    );
    assert.equal(r?.policy, 'p1');
    assert.equal(r?.phase, 'hot');
    assert.equal(r?.failedStep, 'check-rollover-ready');
    assert.equal(r?.errorMessage, 'no alias');
  });
test('parses ILM policies and ISM policies', () => {
    assert.deepEqual(parseLifecyclePolicies({ b: { policy: {} }, a: { policy: {} } }, false).map((p) => p.name), ['a', 'b']);
    assert.equal(parseLifecyclePolicies({ policies: [{ _id: 'x', policy: { policy_id: 'x' } }] }, true)[0].name, 'x');
  });
test('parses component templates', () => {
    const r = parseComponentTemplates({
      component_templates: [{ name: 'c1', component_template: { template: { mappings: {}, settings: {} } } }],
    });
    assert.equal(r.length, 1);
    assert.partialDeepStrictEqual(r[0], { name: 'c1', hasMappings: true, hasSettings: true, hasAliases: false });
});
test('builds _search with must_not exists and source filter', () => {
    const cmd = buildEsBackfillSearch('my idx', 'vec', ['title', 'body'], 20, '{"term":{"s":"a"}}', ['9']);
    const [line, json] = cmd.split('\n');
    assert.equal(line, 'POST /my%20idx/_search');
    const body = JSON.parse(json);
    assert.deepEqual(body._source, ['title', 'body']);
    assert.equal(body.size, 20);
    assert.deepEqual(body.query.bool.must_not, [{ exists: { field: 'vec' } }, { ids: { values: ['9'] } }]);
    assert.deepEqual(body.query.bool.filter, [{ term: { s: 'a' } }]);
  });
test('rejects invalid filter JSON', () => {
    assert.throws(() => buildEsBackfillSearch('i', 'v', ['t'], 5, '{bad'), /Invalid filter JSON/);
  });
test('builds _bulk update NDJSON', () => {
    const cmd = buildEsBackfillBulk('idx', 'vec', [{ id: '1', index: 'idx-1', vector: [0.1, 0.2] }]);
    const lines = cmd.split('\n');
    assert.equal(lines[0], 'POST /idx/_bulk?refresh=true');
    assert.deepEqual(JSON.parse(lines[1]), { update: { _index: 'idx-1', _id: '1' } });
    assert.deepEqual(JSON.parse(lines[2]), { doc: { vec: [0.1, 0.2] } });
    assert.equal(cmd.endsWith('\n'), true);
});
