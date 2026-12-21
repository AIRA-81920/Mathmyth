import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import initSqlJs from 'sql.js';
import { DatabaseEngine } from '../src/core/db/engine.js';
import { createSkeleton } from '../src/core/skeleton/index.js';
import { locateEdges } from '../src/core/ai/locate.js';
import { validateQuestionRoutes, routePresentation, routeScenarioIds } from '../src/core/chat/questionRoutes.js';
import { answerRouteSnapshots } from '../src/core/chat/answerRoutes.js';
import { clear, readAll } from '../src/core/queue/diagnostics.js';
import { examples, responseFor, first, split, last, sourceFor } from './fixtures/integral-decisions.mjs';

function load(subject) {
  const dir = new URL('../src/assets/' + (subject === 'advanced' ? 'skeleton/' : 'skeleton-hs/'), import.meta.url);
  return Object.assign(createSkeleton(Object.fromEntries(readdirSync(dir).filter(f => f.endsWith('.json'))
    .map(f => [f, JSON.parse(readFileSync(new URL(f, dir), 'utf8'))]))), { subject });
}
const skeleton = load('advanced');
const source = sourceFor(examples[0]);
const config = { apiBase: 'https://qa.invalid/v1', apiKey: 'fake-key', model: 'fake' };
const validate = (data, input = source) => validateQuestionRoutes(data.routes, data.encounters, input)[0];
const operations = route => routePresentation(route, skeleton).paths.flatMap(p => p.stages.flatMap(s => s.operations));
async function locate(data, input = source, options = {}) {
  const original = globalThis.fetch;
  globalThis.fetch = async (_, request) => {
    options.inspect?.(JSON.parse(request.body));
    const content = options.truncated ? JSON.stringify(data).split('"paths"')[0] : JSON.stringify(data);
    return Response.json({ choices: [{ message: { content }, finish_reason: options.truncated ? 'length' : 'stop' }] });
  };
  try {
    return await locateEdges({ config, source: input, skeleton: options.skeleton ?? skeleton, blockIds: options.blocks ?? ['B.indefint'] });
  } finally { globalThis.fetch = original; }
}

for (const e of examples) test(e.question + (e.expected ? ' · 提示' + e.expected : ' · 不补步'), async () => {
  const input = sourceFor(e);
  const result = await locate(responseFor(), input);
  const route = validate(result, input);
  assert.deepEqual(route, result.routes[0]);
  assert.deepEqual(routeScenarioIds(route), [first.scenario_id, last.scenario_id]);
  assert.equal(result.encounters.length, 2);
  assert.equal(operations(route).length, 2);
  const notes = operations(route).flatMap(o => o.note ? [o.note] : []);
  assert.deepEqual(notes.map(n => n.label), e.expected ? [e.expected] : []);
  if (e.expected) assert.ok(input.answer.includes(notes[0].evidence));
});

test('拆项只接受本解实际使用的完整等式，不能命中错误等式的前半段', () => {
  function inspect(sentence, quotient = 'u/√(1+u)') {
    const answer = '凑微分，令 u=x²，得到 ' + quotient + '。' + sentence + '最后逐项积分。';
    return operations(validate(responseFor(), { ...source, answer }))[0].note?.label;
  }
  for (const sentence of [
    '被开式与分子相差 1，写成 u=(1+u)-1，逐项计算。', '这里把分子凑成 u=(1+u)-1，然后化为两个幂再积分。',
    '写成 u=(u+1)−1。', '分子写成 u=1+u−1，分别处理。', '写成 \\(u=(1+u)-1\\)，得两项。',
  ]) assert.equal(inspect(sentence), '加减凑拆', sentence);
  for (const sentence of [
    '因此直接得到原函数。', '若有人说 u=(1+u)-1，那是另一种思路。本解再次换元。',
    '旁注：上一道题曾写过 u=(1+u)-1。', '这里没有使用 u=(1+u)-1。', '读者问为什么要写 u=(1+u)-1？',
    '上次误写 u=(1+u)-1，此处采用别的解法。', '这里写成 u=(1+u)-10。', '写成 u=(1+u)-1/2，再积分。',
    '写成 u=(1+u)-1+t。', '原式另设 t=√(1+u)。前面例题里有 u=(1+u)-1。', '因此可积。第二问，写成 u=(1+u)-1。',
    '写分子 t=(1+t)-1。', '写成 2u=(1+u)-1。', '写成 u=1+u-1.5。', '加一减一得到 u=(1+u)-10。',
    '写成 √(1+u)-1/√(1+u)+3。', '写成 u=(1+u)-1\\cdot 2。', '写成 u=1+u-10。',
  ]) assert.equal(inspect(sentence), undefined, sentence);
  assert.equal(inspect('等于 √u-1/√u+2。', '(u-1)/√u'), undefined);
  assert.equal(inspect('按分配律拆开为 √u-1/√u+2。', '(u-1)/√u'), undefined);
  assert.equal(inspect('没有按分配律拆开。', '(u-1)/√u'), undefined);
  assert.equal(inspect('分子加一减一。令 v=1+u。'), '加减凑拆');
  assert.equal(inspect('按分配律拆开。', '(u-1)/√u'), '分配律拆项');
});

test('正式三步展示动作，忽略模型自报动作和伪造的核验结果', async () => {
  for (const [e, evidence] of [[examples[0], split.evidence], [examples[1], '按分配律拆成两项']]) {
    const data = responseFor([first, { ...split, evidence, action: 'unknown' }, last]);
    data.routes[0].paths[0].audit = { version: 1, findings: [{ afterStep: 0, evidence: '伪造' }] };
    const result = await locate(data, sourceFor(e));
    const route = validate(result, sourceFor(e));
    assert.equal(route.paths[0].audit, undefined);
    assert.equal(operations(route)[1].action, e.expected);
    assert.equal(routeScenarioIds(route)[1], split.scenario_id);
  }
});

test('两条并列解法分别取证，不能从另一个解法拼接', () => {
  const data = responseFor();
  data.routes[0].paths.push({ steps: [{ ...first, evidence: '改令' }, { ...last, evidence: '直接积分' }] });
  const route = validate(data, { ...source, answer: source.answer + '解法二，改令 v=1+x²，(v-1)/√v 按分配律拆开，直接积分。' });
  assert.equal(routePresentation(route, skeleton).kind, 'parallel');
  assert.deepEqual(operations(route).filter(o => o.note).map(o => o.note.label), ['加减凑拆', '分配律拆项']);
});

test('不扫描证据范围外的例子、追问不同回答或旧无序步骤', () => {
  const data = responseFor();
  const answer = '举例 u/√(1+u)，u=(1+u)-1。凑微分得到 1/√v，逐项积分。';
  assert.equal(validate(data, { ...source, answer }).paths[0].audit, undefined);
  const followup = { userMessageId: 'other', answer: '现在逐项积分', questionMessages: [{ messageId: 'u' }],
    answers: [{ userMessageId: 'u', content: source.answer.split('逐项积分')[0] }] };
  assert.equal(validate(data, followup).paths[0].audit, undefined);
  data.routes[0].steps = data.routes[0].paths[0].steps;
  delete data.routes[0].paths;
  assert.equal(validate(data).paths, undefined);
});

test('只给高数不定积分发送拆项对照，高中骨架拒绝高数 ID', async () => {
  const inspect = expected => body => assert.equal(body.messages[0].content.includes('M.add_subtract_split'), expected);
  await locate(responseFor(), source, { inspect: inspect(true) });
  const hs = load('high_school');
  await assert.rejects(locate(responseFor(), source, { skeleton: hs, blocks: [hs.blocks[0].id], inspect: inspect(false) }), /骨架/);
});

test('题号明确时只丢弃无依据的整条解法，诊断不保存正文', async () => {
  const data = responseFor();
  data.routes.push({ user_message_id: 'u', question_index: 2, paths: [{ steps: [{ ...first, evidence: '不应记录的原文' }] }] });
  const result = await locate(data, { ...source, answer: '第1题 ' + source.answer + '\n第2题 只有题面' });
  assert.equal(result.routes.length, 1);
  assert.equal(result.dropped[0].questionIndex, 2);
  assert.ok(!JSON.stringify(result.dropped).includes('不应记录'));
  clear();
  await assert.rejects(locate({ ...data, routes: data.routes.slice(1) }));
  assert.ok(!JSON.stringify(readAll()).includes('不应记录'));
});

test('同边复跑发现缺口，快照能区分来源，重复结果不刷屏', () => {
  const route = validate(responseFor());
  const plain = validate(responseFor(), sourceFor(examples[12]));
  const records = [plain, route, route].map((r, i) => ({ seq: i, source_message_id: 'a' + i, status: 'done',
    payload: JSON.stringify({ source: { userMessageId: i ? 'f' : 'u' }, questionRoutes: [r] }) }));
  const entries = answerRouteSnapshots(records, [{ id: 'u' }, { id: 'f' }], [], 0, new Map([['u','a0']]));
  assert.deepEqual(entries.map(e => e.sourceAnswerId), ['a0','a1']);
});

const SQL = await initSqlJs();
const make = () => new DatabaseEngine({ SQL, schemaSql: readFileSync(new URL('../src/core/db/schema.sql', import.meta.url), 'utf8'),
  storage: { load: async () => null, commit: async (_, revision) => revision + 1 } });
async function setup() {
  const db = make(), boot = await db.initializeDatabase();
  const stamp = new Date().toISOString();
  await db.saveChanges({ learnerId: boot.learnerId, modelConfig: {}, conversations: [{ id: 'c', title: '积分',
    createdAt: stamp, updatedAt: stamp, messages: [
      { id: 'u', role: 'user', content: source.userQuestion, status: 'complete', createdAt: stamp },
      { id: 'a', role: 'assistant', content: source.answer, status: 'complete', createdAt: stamp },
    ] }] });
  const claim = await db.claimNextJob();
  await db.checkpointJob(claim, ['B.indefint'], { isMathQuestion: true });
  return { db, claim };
}
test('原文位置、提示与正式接触边通过归档及真实 SQLite 导入导出', async t => {
  const { db, claim } = await setup(), copy = make();
  t.after(() => { db.close();copy.close(); });
  await db.completeJob(claim, await locate(responseFor()));
  const original = db.loadAnswerQuestionRoutes('c');
  db.db.run("DELETE FROM queue_job WHERE status='done'");
  assert.deepEqual(db.loadAnswerQuestionRoutes('c'), original);
  await copy.commitImport((await copy.prepareImport(await db.exportDatabase())).token);
  const route = copy.loadQuestionRoutes('c')[0].routes[0];
  assert.deepEqual(route, original[0].routes[0]);
  const { evidence, anchor } = route.paths[0].audit.findings[0];
  assert.equal(anchor.answerId, 'a');
  assert.equal(source.answer.slice(anchor.start, anchor.end), evidence);
  assert.equal(copy.loadTrail().encounters.length, 2);
});

for (const archived of [false, true]) test('截断救回足迹后可重试一次并恢复三步，归档=' + archived, async t => {
  const { db, claim } = await setup();
  t.after(() => db.close());
  await db.completeJob(claim, await locate(responseFor(), source, { truncated: true }));
  if (archived) db.db.run("DELETE FROM queue_job WHERE status='done'");
  const row = db.loadAnswerQuestionRoutes('c')[0];
  assert.equal(row.recovery, true);
  assert.equal(row.ordered, false);
  assert.equal(db.loadTrail().encounters.length, 2);
  assert.equal((await db.retryQuestionRoutes('u')).retried, 1);
  assert.equal((await db.retryQuestionRoutes('u')).retried, 0);
  const next = await db.claimNextJob();
  await db.checkpointJob(next, ['B.indefint']);
  await db.completeJob(next, await locate(responseFor([first, split, last])));
  const recovered = db.loadAnswerQuestionRoutes('c')[0];
  assert.ok(!recovered.recovery && recovered.ordered);
  assert.equal(operations(recovered.routes[0])[1].action, '加减凑拆');
  assert.equal(db.loadTrail().encounters.length, 3);
});

test('原题完整解答，首尾摘录位于公式内部时显示完整公式', async () => {
  const answer = String.raw`把 $x^3$ 写成 $x^2\cdot x$。令 $u=x^2$，则 $du=2x\,dx$。
$$
I=\frac12\int\frac{u}{\sqrt{1+u}}\,du
$$
现在分子还不能直接约去。利用 $u=(1+u)-1$，得
$$
I=\frac12\int\left[(1+u)^{1/2}-(1+u)^{-1/2}\right]du
=\frac13(1+u)^{3/2}-\sqrt{1+u}+C
$$
最后回代 $u=x^2$ 得原函数。`;
  const data = responseFor([{ ...first, evidence: 'du=2x\\,dx' }, { ...last, evidence: '\\frac13(1+u)^{3/2}' }]);
  const route = (await locate(data, { ...source, answer })).routes[0];
  const note = operations(route)[0].note;
  assert.equal(note.label, '加减凑拆');
  assert.ok(answer.includes(note.evidence) && note.evidence.includes(split.evidence));
  assert.ok(note.evidence.startsWith('$du=') && note.evidence.endsWith('$$'));
});

test('题号范围内查原文和偏移，同一回答其他题的证据不能混用', () => {
  const answer = '第一题 凑微分得到 1/√u，逐项积分。\n第二题 ' + source.answer;
  const data = responseFor();
  data.routes.push({ ...data.routes[0], question_index: 2 });
  const routes = validateQuestionRoutes(data.routes, data.encounters, { ...source, answer, answerMessageId: 'a' });
  assert.equal(routes[0].paths[0].audit, undefined);
  const { evidence, anchor } = routes[1].paths[0].audit.findings[0];
  assert.ok(anchor.start > answer.indexOf('第二题'));
  assert.equal(answer.slice(anchor.start, anchor.end), evidence);
  assert.throws(() => validate(responseFor([first, split, last]), { ...source, answer }), /依据/);
});

test('分数指数、不同定界符和未闭合的公式', () => {
  const body = String.raw`\[\frac{v-1}{\sqrt{v}}=v^{\frac{1}{2}}-v^{-\frac{1}{2}}\]`;
  const read = formula => operations(validate(responseFor(), { ...source, answer: '凑微分，' + formula + '，逐项积分。' }))[0].note;
  assert.equal(read(body).label, '分配律拆项');
  assert.equal(read(body.slice(0, -2)), undefined);
});

test('68 道题库不定积分的真实解答，强制两端为换元和查表时也不凭相邻方法补拆项', () => {
  const dir = new URL('../src/assets/practice/question-banks/', import.meta.url);
  const questions = readdirSync(dir).filter(f => f.endsWith('.json'))
    .flatMap(f => JSON.parse(readFileSync(new URL(f, dir), 'utf8')).questions)
    .filter(q => q.entranceScenarioId.startsWith('S.indefint.'));
  assert.ok(questions.length >= 68);
  for (const q of questions) {
    const answer = '凑微分，' + q.solution + '，逐项积分。';
    const route = validate(responseFor(), { ...source, answer });
    // Keep this negative control stable when future banks add genuine split examples.
    if (q.routes.some(r => r.steps.some(s => s.methodId === split.method_id))) continue;
    assert.equal(route.paths[0].audit, undefined, q.metadata.motherId);
  }
});
