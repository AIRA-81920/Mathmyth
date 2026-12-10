import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import initSqlJs from 'sql.js';
import { DatabaseEngine } from '../src/core/db/engine.js';
import { fingerprintQuestion } from '../src/core/mastery/fingerprint.js';

// 熟练度系统已废除：这里只验证做题记录、足迹和备份恢复仍然可靠，
// 不再断言 mastery 状态、success_count 或 practice_credit 凭证。
const SQL = await initSqlJs();
const schemaSql = await readFile(new URL('../src/core/db/schema.sql', import.meta.url), 'utf8');
const methodId = 'M.lhopital', scenarioId = 'S.limit.0over0';
async function setup() {
  let record;
  const storage = { load: async () => record, commit: async (bytes, revision) => { record = { bytes, revision: revision + 1 }; return revision + 1; } };
  const engine = new DatabaseEngine({ SQL, schemaSql, storage });
  const { learnerId } = await engine.initializeDatabase();
  await engine.transaction((db) => db.run('INSERT INTO encounter(id,learner_id,scenario_id,method_id,is_main,source,occurred_at) VALUES(?,?,?,?,1,\'ask\',?)',
    ['seen', learnerId, scenarioId, methodId, new Date().toISOString()]));
  const items = await Promise.all(['sin','log','exp'].map(async (op, index) => {
    const base = { question: `求 ${op}(x)/x 的极限 ${index}`, variables: ['x'], structure: { op: 'divide', args: [{ op, args: [{ op: 'var' }] }, { op: 'var' }] } };
    return { ...base, solution: '先检查条件再求导，结果为1。', ...await fingerprintQuestion(base), coreMethodIds: [methodId], applicableMethodIds: [methodId], candidateMethodIds: [methodId], options: [{ id: methodId, name: '洛必达' }] };
  }));
  return { engine, items };
}
const selection = { mode: 'selection', selectedIds: [methodId] };
const steps = { mode: 'steps', steps: '先检查0/0及可导条件，然后对分子分母分别求导。', assessment: { outcome: 'right', methodIds: [methodId], feedback: '关键操作正确。' } };
test('first complete practice item is durable and can be answered while later items append', async () => {
  const { engine, items } = await setup();
  let run = await engine.createPracticeRun({ scenarioId,methodId,items:[items[0]] });
  assert.equal(run.generationStatus,'preparing'); assert.equal(run.items.length,1);
  await engine.gradePracticeItem(run.id,run.items[0].id,selection);
  run = await engine.appendPracticeItems(run.id,[items[1]]);
  assert.equal(run.items[0].answer.outcome,'right'); assert.equal(run.items.length,2);
  await assert.rejects(engine.appendPracticeItems(run.id,[],'complete'));
  run = await engine.appendPracticeItems(run.id,[items[2]],'complete');
  assert.equal(run.generationStatus,'complete'); assert.equal(run.items.length,3);
  const candidate = await engine.prepareImport(await engine.exportDatabase()); await engine.commitImport(candidate.token);
  assert.equal(engine.loadActivePractice().items[0].answer.outcome,'right'); engine.close();
});
test('interrupted generation keeps ready questions and allows ending a partial round', async () => {
  const { engine,items } = await setup();
  const run = await engine.createPracticeRun({ scenarioId,methodId,items:[items[0]] });
  const candidate = await engine.prepareImport(await engine.exportDatabase()); await engine.commitImport(candidate.token);
  assert.equal(engine.loadActivePractice().generationStatus,'failed');
  assert.ok((await engine.advancePracticeItem(run.id,run.items[0].id)).finishedAt); engine.close();
});
test('deleting chat during generation leaves a resumable failed round rather than a permanently preparing run', async () => {
  const {engine,items}=await setup(), timestamp=new Date().toISOString();
  await engine.saveChanges({conversations:[{id:'chat',title:'题目',createdAt:timestamp,updatedAt:timestamp,messages:[{id:'source-user',role:'user',content:'求极限',createdAt:timestamp}]}]});
  await engine.transaction(db=>db.run("UPDATE encounter SET conversation_id='chat' WHERE id='seen'"));
  const run=await engine.createPracticeRun({scenarioId,methodId,items:[items[0]]});
  await engine.deleteConversation('chat',false);
  assert.equal(engine.loadActivePractice().generationStatus,'failed');
  assert.ok((await engine.advancePracticeItem(run.id,run.items[0].id)).finishedAt);engine.close();
});
test('做题记录保留每次尝试和足迹，但不再写入 mastery 或 practice_credit', async () => {
  const { engine, items } = await setup();
  const run = await engine.createPracticeRun({ scenarioId, methodId, items });
  for (const item of run.items) await engine.gradePracticeItem(run.id, item.id, selection);
  // 同一题再次作答仍会追加尝试记录，只是不再产生「独立成功凭证」。
  await engine.gradePracticeItem(run.id, run.items[0].id, selection);
  const repeated = engine.loadPracticeItem(run.items[0].id);
  assert.equal(repeated.answer.outcome, 'right');
  assert.equal(repeated.answer.attemptHistory.length, 2);
  assert.equal(repeated.answer.attemptCounts.selection, 2);
  assert.deepEqual(engine.loadTrail().mastery, []);
  assert.equal(engine.db.exec('SELECT count(*) FROM mastery')[0].values[0][0], 0);
  assert.equal(engine.db.exec('SELECT count(*) FROM practice_credit')[0].values[0][0], 0);
  // 足迹仍然记录「这道题碰过哪些情景-方法边」。
  assert.ok(engine.loadTrail().encounters.some((row) => row.practiceItemId && row.question));
  for (const item of run.items.slice(0, 2)) await engine.gradePracticeItem(run.id, item.id, steps);
  const executed = engine.loadPracticeItem(run.items[1].id).answer;
  assert.equal(executed.attemptHistory.length, 2);
  assert.equal(executed.attemptHistory.at(-1).outcome, 'right');
  assert.equal(executed.attemptHistory.at(-1).independent, true);
  assert.deepEqual(engine.loadTrail().mastery, []);
  engine.close();
});
test('揭示答案后仍保留作答与尝试历史，后续尝试标记为非独立', async () => {
  const { engine, items } = await setup();
  const run = await engine.createPracticeRun({ scenarioId, methodId, items });
  await engine.gradePracticeItem(run.id, run.items[0].id, steps);
  await engine.revealPracticeItem(run.id, run.items[0].id);
  await engine.revealPracticeItem(run.id, run.items[1].id);
  const candidate = await engine.prepareImport(await engine.exportDatabase());
  await engine.commitImport(candidate.token);
  await engine.gradePracticeItem(run.id, run.items[1].id, steps);
  const restored = engine.loadPracticeItem(run.items[1].id);
  assert.equal(restored.answer.revealed, true);
  assert.equal(restored.answer.attemptHistory.length, 1);
  assert.equal(restored.answer.attemptHistory[0].independent, false);
  assert.equal(restored.answer.attemptHistory[0].revealed, true);
  assert.match(restored.answer.feedback, /这题已看过答案/);
  assert.deepEqual(engine.loadTrail().mastery, []);
  engine.close();
});
