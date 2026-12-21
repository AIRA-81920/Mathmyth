import test from 'node:test';
import assert from 'node:assert/strict';
import { advanced, highSchool, sourceFor, locate, step, normalReply, option } from './fixtures/route-location.mjs';
import { pendingQuotes } from '../src/core/chat/answerSegments.js';

// Replay exactly the same text at first classification and on retry.
async function compare(skeleton, block, source, valid, invalid) {
  const blockIds = [block];
  for (const legacy of [false, true]) {
    const run = steps => locate({skeleton, source, blockIds, legacy, replyFor: (mode,c) => {
      if (legacy) return normalReply([steps]);
      assert.equal(mode,'choices');
      const picks=steps.map(s=>option(c,skeleton.scenarioById.get(s.scenario_id).name+' → '+skeleton.methodById.get(s.method_id).name));
      return {picks,main:picks[0]};
    }});
    // On the first pass the model cannot reorder quotations. A repeated
    // selection for one decision is invalid. Full retries still carry both.
    for (const steps of legacy ? valid : [valid.at(-1)]) {
      const {result,request} = await run(steps);
      assert.equal(request.mode, legacy?'full':'choices');
      const saved=result.routes[0].paths[0].steps;
      assert.deepEqual(saved.map(s=>s.method_id),steps.map(s=>s.method_id));
      if(legacy) assert.deepEqual(saved.map(s=>s.evidence),steps.map(s=>s.evidence));
      else for(const s of saved)assert.ok(source.answer.includes(s.evidence));
    }
    const {result,request} = await run(invalid);
    assert.equal(request.mode,legacy?'full':'choices');
    assert.equal(result.routeRecovery, 'unlinked');
    assert.deepEqual(result.encounters, []);
    assert.deepEqual(result.routes, []);
    const quotes = pendingQuotes(source, result.pendingLines, blockIds);
    assert.ok(quotes.length > 0);
    for (const q of quotes) assert.equal(q.evidence, source.answer.slice(q.start,q.end));
  }
}

test('完整协议：独立的否定附注不能让已经执行的拆项消失', async () => {
  const question = '求 ∫ x³/√(1+x²) dx';
  const answer = '令 u=x²，则 x dx=du/2，得到 u/√(1+u)。写成 u=(1+u)-1，拆项。逐项积分再回代。';
  const a = step('S.indefint.basic_formula','M.first_substitution','令 u=x²，则 x dx=du/2');
  const b = step('S.indefint.sqrt_integrand','M.add_subtract_split','写成 u=(1+u)-1，拆项');
  const c = step('S.indefint.basic_formula','M.basic_integral_formula','逐项积分再回代');
  for (const note of ['无需使用其他方法。','这里没有使用分部积分法。']) {
    await compare(advanced,'B.indefint',sourceFor(question,answer+note),[[a,b,c]],[a,c]);
  }
});

test('完整协议：数列基本量与代入可以合并，分开引用不能先代入再求公比和首项', async () => {
  const given = '$q=\\frac{1}{2}$，$a_{1}=96$';
  const result = '$a_{6}=96\\times\\left(\\frac{1}{2}\\right)^{5}=3$';
  const source = sourceFor('已知等比数列前三项和为 168，a₂−a₅=42，求 a₆。',
    given+'，'+result+'，选 D。');
  const basic = evidence => step('S.hs_seq.arithmetic_geometric','M.hs_basic_quantity',evidence);
  const a = basic(given), b = basic(result);
  await compare(highSchool,'B.hs_seq',source,[[a,b],[a],[basic(given+'，'+result)]],[b,a]);
});

test('完整协议：分离变量的等式不能复用作伯努利代换的依据', async () => {
  const quote = '对 $y≠0$ 分离得 $dy/y^{2}=2x dx$';
  const source = sourceFor('求 dy/dx=2xy² 的解',
    '先单列 $y=0$。'+quote+'，积分 $-1/y=x^{2}+C$，故 $y=-1/(x^{2}+C)$，在分母不为零的区间取解。');
  const a = step('S.ode.separable','M.separation_of_variables',quote);
  const b = step('S.ode.bernoulli','M.bernoulli_substitution',quote);
  await compare(advanced,'B.ode',source,[[a]],[a,b]);
});
