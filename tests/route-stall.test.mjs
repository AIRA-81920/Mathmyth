import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import initSqlJs from 'sql.js';
import { DatabaseEngine } from '../src/core/db/engine.js';
import { requeueFailedLocations } from '../src/core/queue/dbJobs.js';
import { STALL_MS, answerRouteSnapshots } from '../src/core/chat/answerRoutes.js';

const SQL = await initSqlJs();
const schemaSql = await readFile(new URL('../src/core/db/schema.sql', import.meta.url), 'utf8');
const old = '2020-01-01T00:00:00.000Z';
const config = { providerId: 'custom', apiBase: 'https://t.example/v1', apiKey: 'k', model: 'm', supportsImage: false };

function storage() {
  return { record: null, async load() { return this.record && { bytes: this.record.bytes.slice(), revision: this.record.revision }; },
    async commit(bytes, expected) { this.record = { bytes: bytes.slice(), revision: expected + 1 }; return expected + 1; } };
}
async function fresh() {
  const engine = new DatabaseEngine({ SQL, schemaSql, storage: storage() });
  await engine.initializeDatabase();
  await engine.saveChanges({ modelConfig: config, onboarded: true, conversations: [{ id: 'c', title: 't', createdAt: old, updatedAt: old, messages: [
    { id: 'u', role: 'user', content: '求含参极限的间断点。', createdAt: old },
    { id: 'a', role: 'assistant', content: '固定 x 按模分类。', status: 'complete', createdAt: old },
  ] }] });
  return engine;
}
const jobRow = (engine) => engine.db.exec("SELECT status,attempts,payload FROM queue_job WHERE kind='locate'")[0]?.values?.[0];
const uiStatus = async (engine) => (await engine.loadAnswerQuestionRoutes('c')).map((item) => ({ status: item.status, stalled: item.stalled }));

// 取消来自用户正常操作（切会话、开始提问、导入数据），不是题目整理失败。
// 旧设计把取消累积到 6 次就写 failed，结果是用户越活跃，历史题目的路径越早"永远整理不出来"。
// 现在取消只延后，任务始终回到 pending；界面用 stalled 提示进度，但绝不判死。
test('反复被取消也不会判失败：取消只延后，任务始终回到 pending', async () => {
  const engine = await fresh();
  assert.equal((await uiStatus(engine))[0].status, 'pending');
  for (let i = 1; i <= 30; i += 1) {
    const claim = await engine.claimNextJob('2099-01-01T00:00:00.000Z');
    assert.ok(claim, '第 ' + i + ' 次仍应能取到任务');
    const result = await engine.failJob(claim, { cancelled: true });
    assert.equal(result.terminal, false, '取消不该终结任务');
    assert.equal(jobRow(engine)[0], 'pending', '取消后必须回到 pending');
  }
  assert.equal((await uiStatus(engine))[0].status, 'pending');
});

test('真失败仍然是 3 次上限，取消次数不占这 3 次预算', async () => {
  const engine = await fresh();
  // 先取消 2 次，再真失败 3 次：应到第 3 次真失败才判 failed
  for (let i = 0; i < 2; i += 1) await engine.failJob(await engine.claimNextJob('2099-01-01T00:00:00.000Z'), { cancelled: true });
  let claim = await engine.claimNextJob('2099-01-01T00:00:00.000Z');
  assert.equal((await engine.failJob(claim, {})).terminal, false);
  claim = await engine.claimNextJob('2099-01-01T00:00:00.000Z');
  assert.equal((await engine.failJob(claim, {})).terminal, false);
  claim = await engine.claimNextJob('2099-01-01T00:00:00.000Z');
  assert.equal((await engine.failJob(claim, {})).terminal, true);
});

test('启动自愈：历史失败任务会被放回队列，失败归档同步清掉', async () => {
  const engine = await fresh();
  // 打满 3 次真失败，落到 failed
  for (let i = 0; i < 3; i += 1) await engine.failJob(await engine.claimNextJob('2099-01-01T00:00:00.000Z'), {});
  assert.equal(jobRow(engine)[0], 'failed');
  assert.equal((await uiStatus(engine))[0].status, 'failed');
  const result = await requeueFailedLocations(engine);
  assert.equal(result.requeued, 1);
  assert.equal(jobRow(engine)[0], 'pending');
  assert.equal(jobRow(engine)[1], 0, 'attempts 必须归零');
  assert.ok(await engine.claimNextJob('2099-01-01T00:00:00.000Z'), '自愈后必须能重新领取');
  const archived = engine.db.exec("SELECT count(*) FROM classification_result WHERE status='failed'")[0].values[0][0];
  assert.equal(archived, 0, '失败归档不清掉，界面会继续读到旧的失败快照');
});

// 分类一旦落成 false（误判成非题），旧条件会让整块入口消失，用户连重试按钮都看不到。
test('任务失败时即使被误判成非题，也要留下"重新整理"入口', () => {
  const item = answerRouteSnapshots(
    [{ id: 'locate:a', payload: JSON.stringify({ source: { userMessageId: 'u' } }), status: 'failed', created_at: old, source_message_id: 'a', seq: 2 }],
    [{ id: 'u', is_math_question: 0 }], []);
  assert.equal(item.length, 1, '失败的题不能整块消失');
  assert.equal(item[0].status, 'failed');
  assert.equal(item[0].isMathQuestion, false);
});

test('pending 卡太久会标成 stalled，界面据此给出"重新整理"', async () => {
  const engine = await fresh();
  const now = Date.parse(old) + STALL_MS + 60_000;
  // fixture 的 created_at 是 2020 年，所以默认时钟下它本来就算"卡住"
  assert.deepEqual(await uiStatus(engine), [{ status: 'pending', stalled: true }]);
  const snapshots = answerRouteSnapshots(
    [{ id: 'locate:a', payload: JSON.stringify({ source: { userMessageId: 'u' } }), status: 'pending', created_at: old, source_message_id: 'a', seq: 2 }],
    [{ id: 'u', is_math_question: 1 }], [], now);
  assert.equal(snapshots[0].status, 'pending');
  assert.equal(snapshots[0].stalled, true);
  // 还没到时间的要保持 false
  const fresh2 = answerRouteSnapshots(
    [{ id: 'locate:a', payload: JSON.stringify({ source: { userMessageId: 'u' } }), status: 'pending', created_at: new Date().toISOString(), source_message_id: 'a', seq: 2 }],
    [{ id: 'u', is_math_question: 1 }], []);
  assert.equal(fresh2[0].stalled, false);
  // done / failed 永远不算 stalled
  for (const status of ['done', 'failed']) {
    const item = answerRouteSnapshots([{ id: 'locate:a', payload: JSON.stringify({ source: { userMessageId: 'u' } }), status, created_at: old, source_message_id: 'a', seq: 2 }], [{ id: 'u', is_math_question: 1 }], [], now);
    assert.equal(item[0].stalled, false);
  }
});

test('卡住的 pending 也能被"重新整理"救回来', async () => {
  const engine = await fresh();
  // 把任务改成"很久以前创建的 pending"，模拟卡住
  engine.db.run("UPDATE queue_job SET status='pending',attempts=0,created_at=? WHERE kind='locate'", [old]);
  const before = jobRow(engine);
  assert.equal(before[0], 'pending');
  const result = await engine.retryQuestionRoutes('u');
  assert.equal(result.retried, 1, '卡住的 pending 必须能被重排');
  assert.equal(jobRow(engine)[0], 'pending');
  assert.ok(await engine.claimNextJob('2099-01-01T00:00:00.000Z'), '重排后应当能再次被取到');
});
