// 本题路径第二阶段回归测试（正式）。
// 只使用真实 createSkeleton / locationScenarios / locateEdges，模拟 fetch 并 finally 恢复。
// 每次归位断言恰好 1 个请求；首次与 legacy=true 的回包按截获到的实际格式构造。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import initSqlJs from 'sql.js';
import { DatabaseEngine } from '../src/core/db/engine.js';
import { advanced, highSchool, sourceFor, locate, step, normalReply } from './fixtures/route-location.mjs';
import { compactLocation } from '../src/core/ai/compactLocation.js';
import { locationScenarios } from '../src/core/knowledge/index.js';

const routesOf = (result) => (result.routes ?? []).flatMap((r) => (r.paths?.length ? r.paths : [r]));
const methodIds = (result) => routesOf(result).flatMap((p) => p.steps.map((s) => s.method_id));
const accepted = (result) => result.routeRecovery !== 'unlinked';

function compactFor(skeleton, source, blockIds) {
  const compact = compactLocation(source, skeleton, blockIds, locationScenarios(skeleton, blockIds));
  assert.ok(compact, '这些源码应当启用紧凑试点。');
  const code = (method, scene) => {
    const hit = [...compact.codes].find(([, e]) => e.method_id === method && (!scene || e.scenario_id === scene));
    assert.ok(hit, `紧凑目录缺少 ${method}${scene ? '@' + scene : ''}`);
    return hit[0];
  };
  return { compact, code };
}

// ============ 1 原始不定积分 ============

const balanceAnswer = '令 u=x²，则 x dx=du/2，得到 u/√(1+u)。写成 u=(1+u)-1，拆项。逐项积分再回代。';
const distributionAnswer = '令 v=1+x²，x dx=dv/2。被积式变为 (v-1)/√v，按分配律拆开。逐项积分。';
const directAnswer = '令 v=1+x²，x dx=dv/2。对 1/√v 套幂函数积分公式。';
const integralQuestion = '求 ∫ x³/√(1+x²) dx';

test('不定积分：两种换元各自保留拆项依据，直接积分不添拆项', async () => {
  for (const [answer, label] of [[balanceAnswer, 'split_balance'], [distributionAnswer, 'split_distribute']]) {
    const source = sourceFor(integralQuestion, answer);
    const { compact, code } = compactFor(advanced, source, ['B.indefint']);
    const reply = { steps: [
      { line: 1, code: code('M.first_substitution', 'S.indefint.basic_formula'), path: 1 },
      { line: 2, code: code('M.add_subtract_split', 'S.indefint.sqrt_integrand'), path: 1 },
      { line: 3, code: code('M.basic_integral_formula', 'S.indefint.basic_formula'), path: 1 }], main: 2 };
    const { result, request } = await locate({ skeleton: advanced, source, blockIds: ['B.indefint'],
      replyFor: () => reply });
    assert.equal(request.mode, 'compact');
    assert.ok(accepted(result));
    const path = routesOf(result)[0];
    assert.equal(path.steps.length, 3);
    assert.equal(path.steps[1].action, label);
    assert.ok(answer.includes(path.steps[1].evidence));
    assert.equal(result.encounters.filter((e) => e.is_main).length, 1);
  }
  // 直接积分：两步，无拆项，无 audit
  const source = sourceFor(integralQuestion, directAnswer);
  const { code } = compactFor(advanced, source, ['B.indefint']);
  const { result } = await locate({ skeleton: advanced, source, blockIds: ['B.indefint'],
    replyFor: () => ({ steps: [
      { line: 1, code: code('M.first_substitution', 'S.indefint.basic_formula'), path: 1 },
      { line: 2, code: code('M.basic_integral_formula', 'S.indefint.basic_formula'), path: 1 }], main: 1 }) });
  assert.ok(accepted(result));
  const path = routesOf(result)[0];
  assert.deepEqual(path.steps.map((s) => s.method_id), ['M.first_substitution', 'M.basic_integral_formula']);
  assert.equal(path.audit, undefined);
  assert.equal((result.routes ?? []).flatMap((r) => (r.paths ?? []))
    .flatMap((p) => p.audit?.findings ?? []).length, 0);
});

test('不定积分：首次紧凑与重试完整协议都保留正确三步链', async () => {
  const source = sourceFor(integralQuestion, balanceAnswer);
  const { compact, code } = compactFor(advanced, source, ['B.indefint']);
  const compactRun = await locate({ skeleton: advanced, source, blockIds: ['B.indefint'],
    replyFor: () => ({ steps: [
      { line: 1, code: code('M.first_substitution', 'S.indefint.basic_formula'), path: 1 },
      { line: 2, code: code('M.add_subtract_split', 'S.indefint.sqrt_integrand'), path: 1 },
      { line: 3, code: code('M.basic_integral_formula', 'S.indefint.basic_formula'), path: 1 }], main: 2 }) });
  assert.equal(compactRun.request.mode, 'compact');
  const fullRun = await locate({ skeleton: advanced, source, blockIds: ['B.indefint'], legacy: true,
    replyFor: (mode) => {
      assert.equal(mode, 'full');
      return normalReply([[step('S.indefint.basic_formula', 'M.first_substitution', '令 u=x²，则 x dx=du/2'),
        step('S.indefint.sqrt_integrand', 'M.add_subtract_split', '写成 u=(1+u)-1，拆项'),
        step('S.indefint.basic_formula', 'M.basic_integral_formula', '逐项积分再回代')]]);
    } });
  for (const run of [compactRun, fullRun]) {
    assert.ok(accepted(run.result));
    assert.deepEqual(methodIds(run.result),
      ['M.first_substitution', 'M.add_subtract_split', 'M.basic_integral_formula']);
    assert.equal(run.result.encounters.filter((e) => e.is_main).length, 1);
  }
});

test('不定积分：删去原文明确需要的拆项后，首次与重试都不写足迹', async () => {
  const source = sourceFor(integralQuestion, balanceAnswer);
  const { code } = compactFor(advanced, source, ['B.indefint']);
  const omittedCompact = await locate({ skeleton: advanced, source, blockIds: ['B.indefint'],
    replyFor: () => ({ steps: [
      { line: 1, code: code('M.first_substitution', 'S.indefint.basic_formula'), path: 1 },
      { line: 3, code: code('M.basic_integral_formula', 'S.indefint.basic_formula'), path: 1 }], main: 1 }) });
  assert.equal(omittedCompact.result.routeRecovery, 'unlinked');
  assert.deepEqual(omittedCompact.result.encounters, []);
  assert.deepEqual(omittedCompact.result.routes, []);
  const omittedFull = await locate({ skeleton: advanced, source, blockIds: ['B.indefint'], legacy: true,
    replyFor: () => normalReply([[step('S.indefint.basic_formula', 'M.first_substitution', '令 u=x²，则 x dx=du/2'),
      step('S.indefint.basic_formula', 'M.basic_integral_formula', '逐项积分再回代')]]) });
  assert.equal(omittedFull.result.routeRecovery, 'unlinked');
  assert.deepEqual(omittedFull.result.encounters, []);
  // 用合法的分部积分配对替换拆项同样被拦
  const replaced = await locate({ skeleton: advanced, source, blockIds: ['B.indefint'], legacy: true,
    replyFor: () => normalReply([[step('S.indefint.basic_formula', 'M.first_substitution', '令 u=x²，则 x dx=du/2'),
      step('S.indefint.by_parts_product', 'M.integration_by_parts', '写成 u=(1+u)-1，拆项'),
      step('S.indefint.basic_formula', 'M.basic_integral_formula', '逐项积分再回代')]]) });
  assert.equal(replaced.result.routeRecovery, 'unlinked');
  assert.deepEqual(replaced.result.encounters, []);
});

// ============ 2 并列极限解法 ============

const limitAnswer = '解法一：因式分解约去 x−1，得到 x+1，极限为 2。解法二：用洛必达法则，得到 2x，极限为 2。';
const factorStep = step('S.limit.0over0', 'M.factor_cancel', '因式分解约去 x−1，得到 x+1');
const lhopitalStep = step('S.limit.0over0', 'M.lhopital', '用洛必达法则，得到 2x');

test('并列极限解法：两个 paths 在首次与重试都保留', async () => {
  const source = sourceFor('求 x→1 时 (x²−1)/(x−1) 的极限。', limitAnswer);
  for (const legacy of [false, true]) {
    const { result, request } = await locate({ skeleton: advanced, source, blockIds: ['B.limit'], legacy,
      replyFor: () => normalReply([[factorStep], [lhopitalStep]]) });
    assert.equal(request.mode, legacy ? 'full' : 'shared');
    assert.ok(accepted(result));
    const paths = routesOf(result);
    assert.equal(paths.length, 2);
    assert.deepEqual(paths.map((p) => p.steps.map((s) => s.method_id)),
      [['M.factor_cancel'], ['M.lhopital']]);
    assert.equal(result.encounters.length, 2);
  }
});

test('把两解连成一个 path（只改分组）在首次与重试都被拒绝', async () => {
  const source = sourceFor('求 x→1 时 (x²−1)/(x−1) 的极限。', limitAnswer);
  const parallel = normalReply([[factorStep], [lhopitalStep]]);
  const joined = normalReply([[factorStep, lhopitalStep]]);
  assert.deepEqual(joined.encounters, parallel.encounters, '只允许分组不同。');
  for (const legacy of [false, true]) {
    const { result } = await locate({ skeleton: advanced, source, blockIds: ['B.limit'], legacy,
      replyFor: () => joined });
    assert.equal(result.routeRecovery, 'unlinked');
    assert.deepEqual(result.encounters, []);
    assert.deepEqual(result.routes, []);
  }
});

// ============ 3 相邻反例 ============

test('同一解法的多步、同一行两个动作、同一方法重复都不被拒绝', async () => {
  const blockIds = ['B.limit'];
  const chain = await locate({ skeleton: advanced, blockIds,
    source: sourceFor('求极限。', '第一步先整理。第二步用等价无穷小替换。第三步代入求值。'),
    replyFor: () => normalReply([[step('S.limit.0over0', 'M.factor_cancel', '第一步先整理'),
      step('S.limit.0over0', 'M.equiv_infinitesimal', '第二步用等价无穷小替换'),
      step('S.limit.0over0', 'M.rationalization', '第三步代入求值')]]) });
  assert.ok(accepted(chain.result));
  assert.equal(routesOf(chain.result)[0].steps.length, 3);
  assert.deepEqual(methodIds(chain.result),
    ['M.factor_cancel', 'M.equiv_infinitesimal', 'M.rationalization']);

  const sameLine = await locate({ skeleton: advanced, blockIds,
    source: sourceFor('求极限。', '先因式分解约分，再用等价无穷小替换求值。'),
    replyFor: () => normalReply([[step('S.limit.0over0', 'M.factor_cancel', '先因式分解约分'),
      step('S.limit.0over0', 'M.equiv_infinitesimal', '再用等价无穷小替换求值')]]) });
  assert.ok(accepted(sameLine.result));
  const sameLineSteps = routesOf(sameLine.result)[0].steps;
  assert.equal(sameLineSteps.length, 2);
  assert.ok('先因式分解约分，再用等价无穷小替换求值。'.includes(sameLineSteps[0].evidence));
  assert.ok('先因式分解约分，再用等价无穷小替换求值。'.includes(sameLineSteps[1].evidence));
  assert.notEqual(sameLineSteps[0].evidence, sameLineSteps[1].evidence);

  const repeated = await locate({ skeleton: advanced, blockIds,
    source: sourceFor('求极限。', '先求导一次得到比值。再求导一次得到常数。'),
    replyFor: () => normalReply([[step('S.limit.inf_over_inf', 'M.lhopital', '先求导一次'),
      step('S.limit.inf_over_inf', 'M.lhopital', '再求导一次')]]) });
  assert.ok(accepted(repeated.result));
  assert.equal(routesOf(repeated.result)[0].steps.length, 2);
  assert.equal(repeated.result.encounters.length, 1);
});

test('先总结后推导、否定句不被引用时都不阻止正常解法', async () => {
  const summary = await locate({ skeleton: advanced, blockIds: ['B.limit'],
    source: sourceFor('求极限。', '极限为 2。推导：先因式分解约去公因子。再代入求值。'),
    replyFor: () => normalReply([[step('S.limit.0over0', 'M.factor_cancel', '先因式分解约去公因子'),
      step('S.limit.0over0', 'M.important_limit', '再代入求值')]]) });
  assert.ok(accepted(summary.result));
  assert.equal(routesOf(summary.result)[0].steps.length, 2);

  const negation = sourceFor('求极限。', '先整理表达式。无需使用洛必达法则。直接代入求值。');
  const cited = await locate({ skeleton: advanced, blockIds: ['B.limit'], source: negation,
    replyFor: () => normalReply([[step('S.limit.0over0', 'M.factor_cancel', '先整理表达式'),
      step('S.limit.inf_over_inf', 'M.lhopital', '无需使用洛必达法则')]]) });
  assert.equal(cited.result.routeRecovery, 'unlinked');
  assert.deepEqual(cited.result.pendingLines, [2]);
  const notCited = await locate({ skeleton: advanced, blockIds: ['B.limit'], source: negation,
    replyFor: () => normalReply([[step('S.limit.0over0', 'M.factor_cancel', '先整理表达式'),
      step('S.limit.0over0', 'M.rationalization', '直接代入求值')]]) });
  assert.ok(accepted(notCited.result));
  assert.equal(routesOf(notCited.result)[0].steps.length, 2);
});

test('不同题目之间证据隔离：无依据的那条被丢弃并留下原因，不影响另一条', async () => {
  const answer = '第1题 先整理表达式。\n第2题 只有题面';
  const source = { ...sourceFor('求极限。', answer), answers: [] };
  const { result } = await locate({ skeleton: advanced, blockIds: ['B.limit'], source,
    replyFor: () => ({ encounters: [{ scenario_id: 'S.limit.0over0', method_id: 'M.factor_cancel', is_main: true }],
      routes: [
        { user_message_id: 'u', question_index: 1, paths: [{ steps: [step('S.limit.0over0', 'M.factor_cancel', '先整理表达式')] }] },
        { user_message_id: 'u', question_index: 2, paths: [{ steps: [step('S.limit.0over0', 'M.factor_cancel', '不存在的句子')] }] },
      ] }) });
  assert.ok(accepted(result));
  assert.equal(result.routes.length, 1);
  assert.equal(result.routes[0].question_index, 1);
  assert.equal(result.dropped.length, 1);
  assert.equal(result.dropped[0].questionIndex, 2);
  assert.ok(!JSON.stringify(result.dropped).includes('不存在的句子'));
});

test('追问：原题回答可以作为证据；当前回答引用别的回答会被拒绝', async () => {
  const follow = { userMessageId: 'u2', userQuestion: '为什么？', question: '为什么？', followup: '为什么？',
    answer: '因为分子分母都趋于零。',
    answers: [{ userMessageId: 'u1', messageId: 'a1', content: '原题解答：先因式分解约去公因子。' }],
    questionMessages: [{ messageId: 'u1', question: '求极限。' }, { messageId: 'u2', question: '为什么？' }],
    context: [{ role: 'user', messageId: 'u1', content: '求极限。' },
      { role: 'assistant', messageId: 'a1', content: '原题解答：先因式分解约去公因子。' }] };
  const reply = (anchor, evidence) => ({
    encounters: [{ scenario_id: 'S.limit.0over0', method_id: 'M.factor_cancel', is_main: true }],
    routes: [{ user_message_id: anchor, question_index: 1, paths: [{ steps: [step('S.limit.0over0', 'M.factor_cancel', evidence)] }] }] });
  const ok = await locate({ skeleton: advanced, blockIds: ['B.limit'], source: follow,
    replyFor: () => reply('u1', '先因式分解约去公因子') });
  assert.ok(accepted(ok.result));
  await assert.rejects(
    () => locate({ skeleton: advanced, blockIds: ['B.limit'], source: follow,
      replyFor: () => reply('u2', '原题解答：先因式分解约去公因子') }),
    (error) => error?.location?.evidenceMatched === false);
});

// ============ 4 既有试点 ============

test('定积分试点：同号与变号的正确对照被接受，真实但明显不符的替代被拒', async () => {
  const fixedSource = sourceFor('求定积分', '本题开方得到绝对值。差非负，直接去掉绝对值。代入上下限。');
  const fixed = compactFor(advanced, fixedSource, ['B.defint']);
  assert.deepEqual(fixed.compact.checks.map((c) => c.action), ['fixed_sign']);
  const fixedPositive = await locate({ skeleton: advanced, blockIds: ['B.defint'], source: fixedSource,
    replyFor: () => ({ steps: [{ line: 2, code: fixed.code('M.radical_simplify'), path: 1 },
      { line: 3, code: fixed.code('M.newton_leibniz'), path: 1 }], main: 1 }) });
  assert.ok(accepted(fixedPositive.result));
  const fixedWrong = await locate({ skeleton: advanced, blockIds: ['B.defint'], source: fixedSource,
    replyFor: () => ({ steps: [{ line: 2, code: fixed.code('M.split_interval'), path: 1 },
      { line: 3, code: fixed.code('M.newton_leibniz'), path: 1 }], main: 1 }) });
  assert.equal(fixedWrong.result.routeRecovery, 'unlinked', '明显不符的分段替代必须被拦。');

  const changeSource = sourceFor('求定积分', '先化简。差变号，因此分段。代入上下限。');
  const change = compactFor(advanced, changeSource, ['B.defint']);
  assert.deepEqual(change.compact.checks.map((c) => c.action), ['split_interval']);
  const changePositive = await locate({ skeleton: advanced, blockIds: ['B.defint'], source: changeSource,
    replyFor: () => ({ steps: [{ line: 2, code: change.code('M.split_interval'), path: 1 },
      { line: 3, code: change.code('M.newton_leibniz'), path: 1 }], main: 1 }) });
  assert.ok(accepted(changePositive.result));
  const changeWrong = await locate({ skeleton: advanced, blockIds: ['B.defint'], source: changeSource,
    replyFor: () => ({ steps: [{ line: 2, code: change.code('M.symmetry'), path: 1 },
      { line: 3, code: change.code('M.newton_leibniz'), path: 1 }], main: 1 }) });
  assert.equal(changeWrong.result.routeRecovery, 'unlinked', '漏掉分段必须被拦。');
});

const pilots = [
  ['余弦定理', highSchool, ['B.hs_analytic'],
    sourceFor('求解下题', '由椭圆定义得两段长度之和为 10。用余弦定理得 4²=3²+5²−2×3×5cos C，求出角 C。'),
    { home: 'M.hs_ellipse', cross: 'M.hs_cosine_rule' }, { method: 'M.hs_ellipse', scene: 'S.hs_analytic.ellipse' },
    'S.hs_trig.sine_cosine_rule'],
  ['积化和差', advanced, ['B.series'],
    sourceFor('求傅里叶级数', '先计算傅里叶系数。用积化和差得 sin(2x)cos(5x)=(sin(7x)−sin(3x))/2。'),
    { home: 'M.fourier_series_expansion', cross: 'M.trig_product_to_sum' },
    { method: 'M.fourier_series_expansion', scene: 'S.series.fourier_series' }, 'S.indefint.trig_mixed_frequency'],
  ['积分中值定理接罗尔', advanced, ['B.mvt'],
    sourceFor('证明题', '令 F(x)=xf(x)，于是 F(1)=∫₀¹ F(x)dx。由积分中值定理，存在 t∈[0,1] 使 F(t)=F(1)。罗尔定理得 F′(c)=0。'),
    { home: 'M.construct_auxiliary_function', cross: 'M.integral_mean_value_theorem' }, null,
    'S.defint.integral_mean_value'],
];
for (const [label, skeleton, blockIds, source, positive, wrong, crossScene] of pilots) {
  test('跨板块试点：' + label + ' 正确对照被接受，真实但明显不符的替代被拒', async () => {
    const { compact, code } = compactFor(skeleton, source, blockIds);
    const entry = (line, method, scene) => ({ line, code: code(method, scene), path: 1 });
    const positiveSteps = label === '积分中值定理接罗尔'
      ? [entry(1, positive.home), entry(2, positive.cross), entry(3, 'M.rolle_theorem')]
      : [entry(1, positive.home), entry(2, positive.cross)];
    const ok = await locate({ skeleton, source, blockIds,
      replyFor: () => ({ steps: positiveSteps, main: 1 }) });
    assert.ok(accepted(ok.result));
    const wrongCode = wrong
      ? code(wrong.method, wrong.scene)
      : [...compact.codes].find(([k]) => k.startsWith('monotonicity'))?.[0];
    assert.ok(wrongCode, '替代方法必须真实存在于本次目录。');
    assert.notEqual(wrongCode, positiveSteps[1].code);
    const rejected = await locate({ skeleton, source, blockIds,
      replyFor: () => ({ steps: positiveSteps.map((s, i) => i === 1 ? { ...s, code: wrongCode } : s), main: 1 }) });
    assert.equal(rejected.result.routeRecovery, 'unlinked');
    assert.deepEqual(rejected.result.encounters, []);
    // 重试目录没有跨板块边：语义相同的回包不可表达，不造边。
    const retry = await locate({ skeleton, source, blockIds, legacy: true,
      replyFor: () => ({ encounters: [], routes: [] }) });
    assert.equal(retry.request.mode, 'full');
    const offered = retry.request.content.scenarios.some((s) => s.id === crossScene);
    assert.equal(offered, false, '重试目录不得凭空出现跨板块情景。');
  });
}

test('完整协议：B.multiint 追加与引文明显不符的步骤时被拒', async () => {
  const source = sourceFor('计算二重积分 $\\int_{0}^{1} d x \\int_{\\sqrt[3]{x}}^{1} \\cos y^{2} d y$。',
    '区域$0≤x≤1,x^{1/3}≤y≤1$等价$0≤y≤1,0≤x≤y^{3}$。换序 $I=\\int _{0}^{1}y^{3}\\cos (y^{2})dy$，令$u=y^{2}$得$(1/2)\\int _{0}^{1}u \\cos  u du=(\\sin 1+\\cos 1-1)/2$。');
  const q = {
    region: '区域$0≤x≤1,x^{1/3}≤y≤1$等价$0≤y≤1,0≤x≤y^{3}$',
    order: '换序 $I=\\int _{0}^{1}y^{3}\\cos (y^{2})dy$',
    sub: '令$u=y^{2}$得$(1/2)\\int _{0}^{1}u \\cos  u du=(\\sin 1+\\cos 1-1)/2$',
    result: '=(\\sin 1+\\cos 1-1)/2$',
  };
  const steps = [
    step('S.multiint.change_order', 'M.change_order', q.region),
    step('S.multiint.change_order', 'M.change_order', q.order),
    step('S.defint.newton_leibniz_calc', 'M.first_substitution', q.sub),
    step('S.defint.newton_leibniz_calc', 'M.integration_by_parts', q.result),
  ];
  const positive = await locate({ legacy:true, skeleton: advanced, source, blockIds: ['B.multiint'],
    replyFor: () => normalReply([steps]) });
  assert.ok(accepted(positive.result), '阳性对照必须先被接受。');
  assert.deepEqual(methodIds(positive.result),
    ['M.change_order', 'M.change_order', 'M.first_substitution', 'M.integration_by_parts']);
  const wrongScene = await locate({ legacy:true, skeleton: advanced, source, blockIds: ['B.multiint'],
    replyFor: () => normalReply([steps.map((s,i)=>i===2 ? {...s,scenario_id:'S.multiint.polar'} : s)]) });
  assert.equal(wrongScene.result.routeRecovery,'unlinked','换序得到的一元积分换元不能借用极坐标情景');
  const appended = await locate({ legacy:true, skeleton: advanced, source, blockIds: ['B.multiint'],
    replyFor: () => normalReply([[...steps, step('S.multiint.symmetry_simplify', 'M.symmetry', q.region)]]) });
  assert.equal(appended.result.routeRecovery, 'unlinked',
    'symmetry 与该句“换序/换元”明显不符，完整协议不得接受。');
});

test('完整协议：B.hs_seq 替换或追加明显不符的方法时被拒', async () => {
  const source = sourceFor('已知等比数列 $\\left\\{a_{n}\\right\\}$ 的前 3 项和为 $168$，$a_{2}-a_{5}=42$，则 $a_{6}=()$\nA. $14$\nB. $12$\nC. $6$\nD. $3$',
    '$q=\\frac{1}{2}$，$a_{1}=96$，$a_{6}=96\\times\\left(\\frac{1}{2}\\right)^{5}=3$，选 D。');
  const q1 = '$q=\\frac{1}{2}$，$a_{1}=96$';
  const q2 = '$a_{6}=96\\times\\left(\\frac{1}{2}\\right)^{5}=3$';
  const good = step('S.hs_seq.arithmetic_geometric', 'M.hs_basic_quantity', q1);
  const good2 = step('S.hs_seq.arithmetic_geometric', 'M.hs_basic_quantity', q2);
  const worth = step('S.hs_seq.sum_mismatch', 'M.hs_mismatch', q1);
  const positive = await locate({ legacy:true, skeleton: highSchool, source, blockIds: ['B.hs_seq'],
    replyFor: () => normalReply([[good, good2]]) });
  assert.ok(accepted(positive.result), '阳性对照必须先被接受。');
  const replaced = await locate({ legacy:true, skeleton: highSchool, source, blockIds: ['B.hs_seq'],
    replyFor: () => normalReply([[worth, good2]]) });
  assert.equal(replaced.result.routeRecovery, 'unlinked', '错位相减法与原句不符。');
  const appended = await locate({ legacy:true, skeleton: highSchool, source, blockIds: ['B.hs_seq'],
    replyFor: () => normalReply([[good, good2, worth]]) });
  assert.equal(appended.result.routeRecovery, 'unlinked', '追加的错位相减法与原句不符。');
});

// ============ 5 入库（内存 sql.js，真实任务入口） ============

const SQL = await initSqlJs();
const schemaSql = readFileSync(new URL('../src/core/db/schema.sql', import.meta.url), 'utf8');
const makeDb = () => new DatabaseEngine({ SQL, schemaSql,
  storage: { load: async () => null, commit: async (_, revision) => revision + 1 } });
const balanceText = '令 u=x²，则 x dx=du/2，得到 u/√(1+u)。写成 u=(1+u)-1，拆项。逐项积分再回代。';

async function setup(db) {
  const boot = await db.initializeDatabase();
  const stamp = new Date().toISOString();
  await db.saveChanges({ learnerId: boot.learnerId, modelConfig: {}, conversations: [{
    id: 'c', title: '回归', createdAt: stamp, updatedAt: stamp, messages: [
      { id: 'u1', role: 'user', content: integralQuestion, status: 'complete', createdAt: stamp },
      { id: 'a1', role: 'assistant', content: balanceText, status: 'complete', createdAt: stamp }] }] });
  const claim = await db.claimNextJob();
  await db.checkpointJob(claim, ['B.indefint'], { isMathQuestion: true });
  return claim;
}

function dbLocate(source, reply, legacy = false) {
  return locate({ skeleton: advanced, source, blockIds: ['B.indefint'], legacy, replyFor: () => reply });
}

test('入库：正确路径写入足迹与有序路线', async (t) => {
  const db = makeDb();
  t.after(() => db.close());
  const claim = await setup(db);
  const source = claim.payload.source;
  const { code } = compactFor(advanced, source, ['B.indefint']);
  const run = await dbLocate(source, { steps: [
    { line: 1, code: code('M.first_substitution', 'S.indefint.basic_formula'), path: 1 },
    { line: 2, code: code('M.add_subtract_split', 'S.indefint.sqrt_integrand'), path: 1 },
    { line: 3, code: code('M.basic_integral_formula', 'S.indefint.basic_formula'), path: 1 }], main: 2 });
  assert.ok(accepted(run.result));
  await db.completeJob(claim, run.result);
  assert.equal(db.loadTrail().encounters.length, 3);
  const [row] = db.loadAnswerQuestionRoutes('c');
  assert.equal(row.ordered, true);
  assert.ok(!row.recovery);
  assert.equal(row.routes[0].paths[0].steps.length, 3);
});

test('入库：首次待关联不写足迹，片段可从原文恢复', async (t) => {
  const db = makeDb();
  t.after(() => db.close());
  const claim = await setup(db);
  const source = claim.payload.source;
  const { code } = compactFor(advanced, source, ['B.indefint']);
  const run = await dbLocate(source, { steps: [
    { line: 1, code: code('M.first_substitution', 'S.indefint.basic_formula'), path: 1 },
    { line: 3, code: code('M.basic_integral_formula', 'S.indefint.basic_formula'), path: 1 }], main: 1 });
  assert.equal(run.result.routeRecovery, 'unlinked');
  await db.completeJob(claim, run.result);
  assert.equal(db.loadTrail().encounters.length, 0);
  const [row] = db.loadAnswerQuestionRoutes('c');
  assert.equal(row.recovery, true);
  assert.equal(row.routes.length, 0);
  assert.ok(row.pendingQuotes.length > 0);
  for (const quote of row.pendingQuotes) assert.equal(balanceText.slice(quote.start, quote.end), quote.evidence);
});

test('入库：同任务重试（legacy）删去必需拆项也不写足迹', async (t) => {
  const db = makeDb();
  t.after(() => db.close());
  const claim = await setup(db);
  await db.failJob(claim, { reason: '首轮失败' });
  const next = await db.claimNextJob(new Date(Date.now() + 60_000).toISOString());
  assert.equal(next.attempts, 2, '重试任务应带 attempts=2。');
  const legacy = next.attempts > 1 || Boolean(next.payload.requeuedAt);
  assert.equal(legacy, true);
  const source = next.payload.source;
  const run = await dbLocate(source, normalReply([[step('S.indefint.basic_formula', 'M.first_substitution',
    '令 u=x²，则 x dx=du/2'), step('S.indefint.basic_formula', 'M.basic_integral_formula', '逐项积分再回代')]], 0, 'u1'), legacy);
  assert.equal(run.result.routeRecovery, 'unlinked');
  await db.completeJob(next, run.result);
  assert.equal(db.loadTrail().encounters.length, 0);
  const [row] = db.loadAnswerQuestionRoutes('c');
  assert.equal(row.recovery, true);
  assert.equal(row.routes.length, 0);
});

test('入库：后续待关联/提交失败仍保留合法旧记录', async (t) => {
  const db = makeDb();
  t.after(() => db.close());
  const claim = await setup(db);
  const source = claim.payload.source;
  const { code } = compactFor(advanced, source, ['B.indefint']);
  const valid = await dbLocate(source, { steps: [
    { line: 1, code: code('M.first_substitution', 'S.indefint.basic_formula'), path: 1 },
    { line: 2, code: code('M.add_subtract_split', 'S.indefint.sqrt_integrand'), path: 1 },
    { line: 3, code: code('M.basic_integral_formula', 'S.indefint.basic_formula'), path: 1 }], main: 2 });
  await db.completeJob(claim, valid.result);
  assert.equal(db.loadTrail().encounters.length, 3);
  const ordered = db.loadAnswerQuestionRoutes('c');
  // 同一会话第二轮问答
  const stamp = new Date().toISOString();
  await db.saveChanges({ conversations: [{ id: 'c', title: '回归', createdAt: stamp, updatedAt: stamp, messages: [
    { id: 'u1', role: 'user', content: integralQuestion, status: 'complete', createdAt: stamp },
    { id: 'a1', role: 'assistant', content: balanceText, status: 'complete', createdAt: stamp },
    { id: 'u2', role: 'user', content: integralQuestion, status: 'complete', createdAt: stamp },
    { id: 'a2', role: 'assistant', content: balanceText, status: 'complete', createdAt: stamp }] }] });
  const second = await db.claimNextJob();
  await db.checkpointJob(second, ['B.indefint'], { isMathQuestion: true });
  await assert.rejects(async () => db.completeJob(second, { encounters: [{ scenario_id: 'S.x', method_id: null, is_main: false }],
    routes: [], routeRecovery: 'unlinked', pendingLines: [1] }), /依据/);
  await db.failJob(second, { reason: '模拟失败' });
  assert.equal(db.loadTrail().encounters.length, 3, '旧足迹必须保留。');
  const after = db.loadAnswerQuestionRoutes('c');
  assert.ok(after.some((r) => r.ordered && r.routes.length > 0), '旧的有序路线必须保留。');
  assert.equal(ordered[0].routes.length, 1);
});
