import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createSkeleton } from '../src/core/skeleton/index.js';
import { practiceChoices, nextPreparedChoiceIndex } from '../src/core/mastery/choices.js';
import { prepareLocalRound, localTargets } from '../src/core/practice/bank.js';

const dir = new URL('../src/assets/skeleton/', import.meta.url);
const skeleton = createSkeleton(Object.fromEntries(await Promise.all((await readdir(dir)).filter((name) => name.endsWith('.json')).map(async (name) => [name, JSON.parse(await readFile(new URL(name, dir), 'utf8'))]))));
const preparedEncounters = (await localTargets(skeleton)).map((target, index) => ({ id: `seen-${index}`, scenarioId: target.scenarioId, methodId: target.methodId, question: '已接触的题', occurredAt: '2026-10-12T00:00:00Z' }));
const choices = await practiceChoices(skeleton, { mastery: [], encounters: [...preparedEncounters] }, { includePrepared: true });

test('an installed question bank does not unlock any topics for a new learner', async () => {
  assert.deepEqual(await practiceChoices(skeleton, { mastery: [], encounters: [] }, { includePrepared: true }), []);
});

test('only valid encountered scenarios unlock recommendations and manual targets, not unrelated Fourier topics', async () => {
  const encounter = { id: 'limit-question', messageId: 'same-question', scenarioId: 'S.limit.0over0', methodId: 'M.important_limit', question: '求 sin(3x)/x 的极限', occurredAt: '2026-10-13T00:00:00Z' };
  const list = await practiceChoices(skeleton, { mastery: [], encounters: [encounter, { ...encounter, id: 'other-method', methodId: 'M.lhopital' }, { ...encounter, id: 'bad-pair', scenarioId: 'S.defint.physics_application' }] }, { includePrepared: true });
  assert.ok(list.length > 0); assert.ok(list.some(choice => choice.localReady));
  assert.ok(list.every(choice => choice.scenarioId === 'S.limit.0over0' && choice.count === 1));
  assert.ok(list.every(choice => !choice.scenarioName.includes('傅里叶')));
});

// 供题完整性与骨架覆盖分别检查。定积分任务层先落地、题库尚未补题的 11 个原子情景
// 明确列在这里；每补完一个情景的入口题，就从清单里删掉，最终应回到空数组。
const frameworkOnly = [
  'S.defint.inner_derivative', 'S.defint.product_by_parts', 'S.defint.radical_integrand',
  'S.defint.trig_power', 'S.defint.rational_integrand', 'S.defint.variable_limit_limit',
  'S.defint.integral_mean_value', 'S.defint.integral_existence', 'S.defint.integral_constant_equation',
  'S.defint.integral_param_value', 'S.defint.riemann_squeeze',
  // 极限板块新增/恢复的三个前置情境，暂无入口题
  'S.limit.epsilon_definition', 'S.limit.parameter_from_limit', 'S.limit.parametric_limit',
].sort();
test('every local pool stays ready with complete rounds across levels', async () => {
  const targets = await localTargets(skeleton);
  assert.ok(targets.length >= 26);
  const missing = [...skeleton.scenarioById.keys()].filter(id => !targets.some(t => t.scenarioId === id)).sort();
  assert.deepEqual(missing, frameworkOnly);
  for (const target of targets) {
    assert.equal(target.localReady, true);
    assert.ok(target.questionCount >= 1, `${target.scenarioId} 本地题池为空`);
    for (const level of ['single', 'multi', 'best']) {
      assert.equal((await prepareLocalRound(target, skeleton, level)).length, Math.min(3, target.questionCount));
    }
  }
});

test('shuffle always lands on another ready pool from any current index', () => {
  assert.ok(choices.every((choice) => choice.localReady === true));
  for (const currentIndex of [0, choices.length - 1]) for (const value of [0, .1, .5, .999]) {
    const next = nextPreparedChoiceIndex(choices, currentIndex, () => value);
    assert.equal(choices[next].localReady, true); assert.notEqual(next, currentIndex);
  }
});

test('a sole ready pool is reachable from an unavailable choice and stays stable when already selected', () => {
  const list = [{ key: 'ready', localReady: true }, { key: 'missing' }];
  assert.equal(nextPreparedChoiceIndex(list, 1), 0);
  assert.equal(nextPreparedChoiceIndex(list, 0), 0);
  assert.equal(nextPreparedChoiceIndex([], 0), 0);
});
