import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import initSqlJs from 'sql.js';
import { DatabaseEngine } from '../src/core/db/engine.js';
import { actionPairs } from '../src/core/chat/actionEvidence.js';
import { routeContext } from '../src/core/chat/answerSegments.js';
import { locationScenarios } from '../src/core/knowledge/index.js';
import { routeChoices } from '../src/core/ai/routeChoices.js';
import { advanced, highSchool, sourceFor, locate, normalReply, step } from './fixtures/route-location.mjs';

const graph = block => block.startsWith('B.hs_') ? highSchool : advanced;
test('修订知识库后，逐项报告短解答规则中不再可选的配对', () => {
  const missing = [];
  for (const { block, scene, method } of actionPairs()) {
    const skeleton = graph(block);
    const candidate = locationScenarios(skeleton, [block]).find(s => s.id === scene);
    if (!skeleton.methodById.has(method) || !candidate?.methods.some(e => e.method_id === method)) {
      missing.push({ block, scene, method });
    }
  }
  assert.deepEqual(missing, []);
});

const fixtures = [
  ['hs_deriv', '求曲线 y=x² 在点 (3,9) 处的切线方程', "y'=2x，k=6。切线为 y-9=6(x-3)。",
    'hs_derivative_rules hs_tangent'],
  ['hs_prob', '从六本书随机取两本，恰好取到指定两本的概率？', '基本事件总数 C_6^2=15，概率 P=1/15。',
    'hs_combination hs_classical'],
  ['mvt', '证明 2x-1 在 (0,1) 有根', "设 F(x)=x²-x。F(0)=F(1)=0。由罗尔定理得 F'(ξ)=2ξ-1=0。",
    'construct_auxiliary_function rolle_theorem'],
  ['defint', '求 $\\frac{d}{dx}\\int_1^x\\sin t dt$', '正弦连续，微积分基本定理给出 $D[\\int_1^x\\sin t dt]=\\sin x$。',
    'variable_limit_integral'],
  ['defint', '已知 $f(x)=x-3\\int_0^1f(t)dt$，求 f(x)',
    '设 $A=\\int_0^1f(t)dt$，则 f(x)=x-3A；两边积分 A=1/2-3A，A=1/8。故 f(x)=x-3/8。', 'integral_constant_equation'],
  ['vecalg', '求过 (1,0,0),(0,1,0),(0,0,1) 的平面方程',
    '两方向的叉积为 (1,1,1)。点法式 (x-1)+y+z=0。', 'cross_product plane_point_normal'],
  ['multivar', 'z=uv,u=t,v=t² 求 dz/dt', "dz/dt=z_u u'+z_v v'=3t²。", 'multivar_chain_rule'],
  ['line_surface', '求单位圆正向 $\\oint_L x dy$', '用格林公式。$Q_x-P_y=1$，故为 $\\iint_D 1dA=π$。', 'green_theorem'],
  ['line_surface', '求单位圆正向 $\\oint_L x dy$', '令 $x=\\cos t,y=\\sin t$，$t:0\\to2π$。得 $\\int_0^{2π}\\cos^2 t dt=π$。',
    'parametric_curve_integral'],
  ['hs_func', 'A={x|x^2-9<0},B={0,4}，求 A\\cap B', 'x^2-9<0 得 -3<x<3。故 A\\cap B={0}。',
    'hs_quadratic_inequality hs_set_operation'],
  ['hs_geom', '求三棱锥 P-ABC 的体积，PA 垂直于 AB、AC，PA=3，底面积为 2', 'PA\\perp 平面ABC，S_triangle ABC=2，V=\\frac13×2×3=2。',
    'hs_geometric_perp hs_volume_formula'],
  ['hs_analytic', '向量 (a-b)\\perp b，|a|=3|b|>0，求夹角', '由 (a-b)\\cdot b=0 得 a\\cdot b=|b|²，故 cos theta=\\frac13。',
    'hs_vector_relation hs_dot_product'],
];

for (const [block, question, answer, expected] of fixtures) {
  test(block + ' 首次和重试校验同一组操作 ' + expected, async () => {
    const blockIds = ['B.' + block], skeleton = graph(blockIds[0]);
    const source = sourceFor(question, answer);
    const context = routeContext(source, blockIds);
    assert.ok(context?.closed);
    const { checks, parts } = context;
    assert.deepEqual(checks.map(c => c.method), expected.split(' ').map(id => 'M.' + id));
    const { codes } = routeChoices(source, skeleton, locationScenarios(skeleton, blockIds), context);
    const picks = checks.map(c => [...codes].find(([, p]) =>
      p.method_id === c.method && p.scenario_id === c.scenes[0])[0]);
    const wrong = [...codes.keys()].find(k => !picks.includes(k));
    const submit = async (keys, legacy) => {
      const { result } = await locate({ skeleton, source, blockIds, legacy, replyFor: (mode) => {
        if (!legacy && block !== 'hs_func') {
          assert.equal(mode, 'choices');
          return { picks: keys, main: keys[0] };
        }
        assert.ok(mode === 'full' || (!legacy && mode === 'shared'));
        return normalReply([keys.map((key, i) => {
          const pair = codes.get(key);
          return step(pair.scenario_id, pair.method_id, parts[(checks[i] ?? checks[0]).line - 1].evidence);
        })]);
      } });
      return result;
    };
    for (const legacy of [false, true]) {
      assert.equal((await submit(picks, legacy)).routes.length, 1);
      const faults = [[wrong, ...picks.slice(1)], [...picks, wrong]];
      if (picks.length > 1) faults.push([picks[1]], [...picks].reverse());
      for (const keys of faults) {
        const result = await submit(keys, legacy);
        assert.equal(result.routeRecovery, 'unlinked');
        assert.deepEqual(result.encounters, []);
        assert.deepEqual(result.routes, []);
      }
    }
  });
}

test('近似题、引述、不同解法和追问不能照搬动作', () => {
  for (const [block, question, answer] of [
    ['hs_deriv', '求曲线在点 (3,9) 处的法线方程', "y'=2x，k=6。切线为 y-9=6(x-3)。"],
    ['vecalg', '求三角形面积', '两方向叉积为 (1,1,1)。点法式 x+y+z-1=0。'],
    ['vecalg', '求平面方程', '代入三点得方程组，解得平面 x+y+z-1=0。'],
    ['vecalg', '求平面方程', '点法式 x+y+z-1=0，验证两方向的叉积为 (1,1,1)。'],
    ['vecalg', '求平面方程', '如果两向量叉积为 (1,1,1)，用点法式 x+y+z-1=0。'],
    ['line_surface', '计算 $\\int_L(x^2+y^2)ds$，L 为单位圆',
      '令 $x=\\cos t,y=\\sin t$，$t:0\\to2π$。得 $\\int_0^{2π} dt=2π$。'],
    ['line_surface', '求单位圆正向 $\\oint_L x dy$', '不用格林公式。$Q_x-P_y=1$，$\\iint_D 1dA=π$。'],
    ['defint', '求 $\\frac{d}{dx}\\int_0^1 e^t dt$', '连续，由微积分基本定理先算积分得常数，导数为零。'],
  ]) assert.ok(!routeContext(sourceFor(question,answer), ['B.'+block])?.closed);
  const [, q, a] = fixtures.find(([block]) => block === 'vecalg');
  assert.ok(!routeContext(sourceFor(q,a+'另解：待定系数法。'), ['B.vecalg'])?.closed);
  assert.equal(routeContext({...sourceFor(q,a),followup:'为什么？'}, ['B.vecalg']), null);
});

test('内存库从原文重建固定积分条件，拒绝被篡改的变限积分足迹', async t => {
  const [, question, answer] = fixtures.find(([, , , methods]) => methods === 'integral_constant_equation');
  const db = new DatabaseEngine({ SQL: await initSqlJs(),
    schemaSql: fs.readFileSync(new URL('../src/core/db/schema.sql',import.meta.url),'utf8'),
    storage: { load: async () => null, commit: async (_, rev) => rev + 1 } });
  t.after(() => db.close());
  const { learnerId } = await db.initializeDatabase();
  const createdAt = new Date().toISOString();
  await db.saveChanges({ learnerId, modelConfig:{}, conversations:[{ id:'c', createdAt, updatedAt:createdAt,
    title:question, messages:[{ id:'u', role:'user', content:question, status:'complete', createdAt },
      { id:'a', role:'assistant', content:answer, status:'complete', createdAt }] }] });
  const claim = await db.claimNextJob();
  await db.checkpointJob(claim, ['B.defint'], {isMathQuestion:true});
  await db.completeJob(claim, normalReply([[step('S.defint.variable_limit_derivative',
    'M.variable_limit_integral', answer.split('；')[0])]]));
  assert.equal(db.loadTrail().encounters.length,0);
  assert.equal(db.loadAnswerQuestionRoutes('c')[0].pendingQuotes[0].line,1);
});
