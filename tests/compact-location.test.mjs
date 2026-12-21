import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import initSqlJs from 'sql.js';
import { DatabaseEngine } from '../src/core/db/engine.js';
import { createSkeleton } from '../src/core/skeleton/index.js';
import { locateEdges } from '../src/core/ai/locate.js';
import { locationScenarios } from '../src/core/knowledge/index.js';
import { compactLocation, expandLocation } from '../src/core/ai/compactLocation.js';
import { answerSegments, singleAnswerSegments } from '../src/core/chat/answerSegments.js';
import { validateQuestionRoutes } from '../src/core/chat/questionRoutes.js';

const base = new URL('../src/assets/skeleton/', import.meta.url);
const skeleton = Object.assign(createSkeleton(Object.fromEntries(fs.readdirSync(base).filter(f => f.endsWith('.json'))
  .map(f => [f, JSON.parse(fs.readFileSync(new URL(f, base)))]))), { subject: 'advanced' });
const question = '求 ∫ x³/√(1+x²) dx';
const balance = '令 u=x²，则 x dx=du/2，得到 u/√(1+u)。写成 u=(1+u)-1，拆项。逐项积分再回代。';
const distribution = '令 v=1+x²，x dx=dv/2。被积式变为 (v-1)/√v，按分配律拆开。逐项积分。';
const sign = '本题开方得到绝对值。差非负，直接去掉绝对值。代入上下限。';
const indefinite = ['B.indefint'], definite = ['B.defint'];
function sourceFor(answer = balance, q = question) {
  return { question:q, followup:q, userQuestion:q, userMessageId:'u', answer,
    questionMessages:[{messageId:'u',question:q}],answers:[],
    context:[{role:'user',messageId:'u',content:q},{role:'assistant',messageId:'a',content:answer}] };
}
function prepare(source = sourceFor(), blocks = indefinite) {
  return compactLocation(source, skeleton, blocks, locationScenarios(skeleton, blocks));
}
const step = (line, code, path = 1) => ({ line, code, path });
function actionSteps(compact) {
  const code = (method, scene) => [...compact.codes].find(([, e]) =>
    e.method_id === 'M.' + method && e.scenario_id === 'S.indefint.' + scene)[0];
  return [step(1, code('first_substitution','basic_formula')), step(2, code('add_subtract_split','sqrt_integrand')),
    step(3, code('basic_integral_formula','basic_formula'))];
}
async function locate(source, response, options = {}) {
  const orig = globalThis.fetch;
  let body, calls = 0;
  globalThis.fetch = async (_, request) => {
    body = JSON.parse(request.body);
    calls++;
    return Response.json({ choices: [{ message: { content: JSON.stringify(response) }, finish_reason:'stop' }] });
  };
  try {
    const result = await locateEdges({ config:{ apiBase:'https://qa.invalid/v1',apiKey:'test',model:'test' },
      skeleton, source, blockIds:indefinite, ...options });
    assert.equal(calls,1);
    return {result,body:JSON.parse(body.messages.at(-1).content)};
  } finally { globalThis.fetch = orig; }
}

test('原文编号保留公式、换行、重复句和原文位置', () => {
  const text = '先算。先算。\n$$a；b\nc$$。再用 \\(d；e\\)。末句';
  const parts = answerSegments(text);
  assert.equal(parts.length,5);
  assert.equal(parts[1].start,3);
  for (const p of parts) assert.equal(text.slice(p.start,p.end),p.evidence);
  for (const bad of ['x $unclosed','\\[y\\)','x'.repeat(501),'句。'.repeat(81),'\\begin{aligned}']) assert.equal(answerSegments(bad),null);
});

test('多题、追问、重检和不在试点内的学科及题型保留原协议', () => {
  const source = sourceFor();
  for (const other of [sourceFor(balance, '第一题\n第二题'),sourceFor('1. 甲\n2. 乙'),
    {...source,answers:[{content:'历史'}]}, {...source,context:[...source.context, ...source.context]},
    {...source,selectedAnswer:'检查'}, {...source,imageId:'old'}, {...source,question:'旧题'}]) {
    assert.equal(singleAnswerSegments(other),null);
  }
  assert.equal(compactLocation(source,{...skeleton,subject:'high_school'},indefinite,[]),null);
  assert.equal(prepare(source,['B.limit']),null);
  assert.equal(prepare(source,['B.defint','B.indefint']),null);
  assert.equal(prepare(sourceFor('先凑微分，做换元。查表。')),null);
  assert.equal(prepare(sourceFor(balance+'另解：另一种方法。')),null);
});

for (const [answer,label] of [[balance,'split_balance'],[distribution,'split_distribute']]) {
  test('只传一份题面和解答，从本地恢复三步 · '+label,async()=>{
    const source=sourceFor(answer), compact=prepare(source);
    const steps=actionSteps(compact);
    steps[1].move='模型伪造的理由';
    const {result,body}=await locate(source,{steps,main:2});
    assert.ok(body.catalog.length);
    assert.deepEqual(Object.values(body.source.answer),compact.parts.map(p=>p.evidence));
    assert.equal(JSON.stringify(body).split(question).length,2);
    const path=result.routes[0].paths[0];
    assert.equal(path.steps[0].scenario_id,'S.indefint.first_substitution');
    assert.equal(path.steps[1].action,label);
    assert.equal(result.encounters.filter(e=>e.is_main).length,1);
    assert.deepEqual(path.steps.map(s=>s.evidence),Object.values(body.source.answer));
    assert(!JSON.stringify(result).includes('伪造'));
    assert.deepEqual(validateQuestionRoutes(result.routes,result.encounters,source),result.routes);
  });
}

test('删步、倒序、无对应边、错主线都不能写入足迹或拼接出完整路线',async()=>{
  const source=sourceFor(), compact=prepare(source), [a,b,c]=actionSteps(compact);
  for(const [steps,main] of [[[a,c],1],[[b,a,c],1],[[a,step(2,'?'),c],1],[[a,step(2,'forged@3'),c],1],
    [[a,b,c],9],[[a,b,{...c,path:2}],1],[[a,b,{...a,line:3}],1]]) {
    const {result}=await locate(source,{steps,main});
    assert.deepEqual(result.encounters,[]);
    assert.deepEqual(result.routes,[]);
    assert.equal(result.routeRecovery,'unlinked');
    assert.deepEqual([...result.pendingLines].sort(),[1,2,3]);
  }
  for(const invalid of [0,4,'1',1.5])assert.throws(()=>expandLocation({steps:[step(invalid,a.code)],main:1},compact,'u'),/片段/);
  assert.throws(()=>expandLocation({steps:[{...a,path:2}],main:1},compact,'u'),/解法/);
  assert.throws(()=>expandLocation({multiple:true},compact,'u'),/分组/);
});

test('整段非负时保留判断，但不能新增分段或对称性足迹',async()=>{
  const source=sourceFor(sign,'求定积分'),compact=prepare(source,definite);
  for(const method of ['split_interval','symmetry']){
    const code=[...compact.codes].find(([,e])=>e.method_id==='M.'+method)[0];
    const {result}=await locate(source,{steps:[step(2,code)],main:1},{blockIds:definite});
    assert.deepEqual(result.encounters,[]);
    assert.deepEqual(result.pendingLines,[2]);
  }
});

test('共用方法说明仍能恢复所有候选及其偏好，重试可切回完整输入',async()=>{
  const source=sourceFor('先做分部积分。');
  const empty={encounters:[],routes:[]};
  const {body}=await locate(source,empty,{blockIds:definite});
  const {body:old}=await locate(source,empty,{legacy:true,blockIds:definite});
  assert(JSON.stringify(body).length<JSON.stringify(old).length);
  const restored=body.scenarios.map(s=>({...s,methods:s.methods.map(m=>({...m,...body.methodDescriptions[m.method_id]}))}));
  assert.deepEqual(restored,old.scenarios);
  const prior={...source,answers:[{content:'历史解答'}]};
  assert.deepEqual((await locate(prior,empty)).body.source,prior);
  assert.ok((await locate(sourceFor(),empty,{legacy:true})).body.scenarios);
});

const SQL=await initSqlJs();
const make=()=>new DatabaseEngine({SQL,schemaSql:fs.readFileSync(new URL('../src/core/db/schema.sql',import.meta.url),'utf8'),
  storage:{load:async()=>null,commit:async(_,revision)=>revision+1}});
for(const archived of [false,true])test('待关联片段重取原文、无足迹、可重新整理 · 归档='+archived,async t=>{
  const db=make(),copy=make();
  t.after(()=>{db.close();copy.close()});
  const boot=await db.initializeDatabase(),createdAt=new Date().toISOString();
  await db.saveChanges({learnerId:boot.learnerId,modelConfig:{},conversations:[{id:'c',title:'积分',createdAt,updatedAt:createdAt,
    messages:[{id:'u',role:'user',content:question,status:'complete',createdAt},{id:'a',role:'assistant',content:balance,status:'complete',createdAt}]}]});
  const claim=await db.claimNextJob();
  await db.checkpointJob(claim,indefinite,{isMathQuestion:true});
  const source=claim.payload.source;
  const [a,b,c]=actionSteps(prepare(source));
  const {result}=await locate(source,{steps:[a,step(2,'?'),c],main:1});
  assert.throws(()=>db.completeJob(claim,{...result,pendingLines:[4]}),/依据/);
  assert.throws(()=>db.completeJob(claim,{...result,encounters:[{scenario_id:'S.test',method_id:null,is_main:false}]}),/依据/);
  await db.completeJob(claim,{...result,pendingQuotes:[{evidence:'模型伪造'}]});
  if(archived)db.db.run("DELETE FROM queue_job WHERE status='done'");
  await copy.commitImport((await copy.prepareImport(await db.exportDatabase())).token);
  const [item]=copy.loadAnswerQuestionRoutes('c');
  assert(item.recovery&&!item.ordered);
  assert.equal(item.routes.length,0);
  assert.equal(copy.loadTrail().encounters.length,0);
  assert.deepEqual(item.pendingQuotes[1].actions,['split_balance']);
  for(const q of item.pendingQuotes)assert.equal(q.evidence,balance.slice(q.start,q.end));
  assert.equal((await copy.retryQuestionRoutes('u')).retried,1);
  assert.equal((await copy.retryQuestionRoutes('u')).retried,0);
  const next=await copy.claimNextJob();
  assert(next.payload.requeuedAt);
  await copy.checkpointJob(next,indefinite,{isMathQuestion:true});
  await copy.completeJob(next,(await locate(source,{steps:[a,b,c],main:2})).result);
  const [done]=copy.loadAnswerQuestionRoutes('c');
  assert(done.ordered&&!done.recovery&&!done.pendingQuotes);
  assert.equal(copy.loadTrail().encounters.length,3);
});

test('微分等式必须完整，并与换元变量一致',()=>{
  for(const bad of ['x dx=du/20','2x dx=du/2','x dx=dv/2','x dx=du/2+1']) {
    assert.equal(prepare(sourceFor(balance.replace('x dx=du/2',bad))),null);
  }
  for(const good of ['\\(du=2x\\,dx\\)','$x\\,dx=\\frac{du}{2}$']) {
    assert.ok(prepare(sourceFor(balance.replace('x dx=du/2',good))));
  }
});
test('直接积分和无效的凑项等式不能凭方法代码生成拆项',()=>{
  for (const answer of ['令 v=1+x²，x dx=dv/2。对 1/√v 套幂函数积分公式。',balance.replace('u=(1+u)-1','u=(1+u)-10')]) {
    const compact=prepare(sourceFor(answer)),steps=actionSteps(compact);
    steps[2].line=compact.parts.length;
    const result=expandLocation({steps,main:1},compact,'u');
    assert.equal(result.routeRecovery,'unlinked');
  }
});
test('明确变号时不能漏掉分段，整段非负不能从局部非负推断',()=>{
  const compact=prepare(sourceFor('先化简。差变号，因此分段。代入上下限。'),definite);
  assert.equal(expandLocation({steps:[],main:0},compact,'u').routeRecovery,'unlinked');
  assert.equal(prepare(sourceFor('先分段。两段分别非负，去掉绝对值。'),definite),null);
});
test('小目录仍用完整输入', async()=>{
  const source=sourceFor('先做分部积分。'),empty={encounters:[],routes:[]};
  assert.deepEqual((await locate(source,empty)).body,(await locate(source,empty,{legacy:true})).body);
});

test('目录全名仅容忍连字符周围的空格，错误名称仍拒绝',()=>{
  const compact=prepare(sourceFor('先化简。差变号，因此分段。代入上下限。'),definite);
  const code=[...compact.codes.keys()].find(k=>k.startsWith('split_interval@'));
  const formula=[...compact.codes.keys()].find(k=>k.startsWith('newton_leibniz@') && k.includes('牛顿-'));
  const make=label=>expandLocation({steps:[step(2,code),step(3,label)],main:1},compact,'u');
  assert.equal(make(formula.replace('-',' - ')).routes.length,1);
  assert.equal(make(formula+'错误').routeRecovery,'unlinked');
});

test('完整协议重试也不能把整段非负写成分段',async()=>{
  const source=sourceFor(sign,'求定积分');
  const edge=[...prepare(source,definite).codes.values()].find(e=>e.method_id==='M.split_interval');
  const {result}=await locate(source,{encounters:[{...edge,is_main:true}],routes:[]},{legacy:true,blockIds:definite});
  assert.equal(result.routeRecovery,'unlinked');
  assert.deepEqual(result.encounters,[]);
});
test('一次大小比较与随后的分段引用相邻两句，合为一个动作',async()=>{
  const answer='大小由差的符号决定。\n差变号，因此分段。\n再用原函数积分。';
  const source=sourceFor(answer,'求定积分');
  const compact=prepare(source,definite);
  const code=[...compact.codes.keys()].find(k=>k.startsWith('split_interval@'));
  const formula=[...compact.codes.keys()].find(k=>k.startsWith('newton_leibniz@'));
  const {result}=await locate(source,{steps:[step(1,code),step(2,code),step(3,formula)],main:1},{blockIds:definite});
  assert.equal(result.routes[0].steps.length,2);
  assert.equal(result.routes[0].steps[0].evidence,answer.split('\n').slice(0,2).join('\n'));
  assert.equal(result.encounters.length,2);
});

test('同轮题面不一致、条件假设、未变号均不进入试点',()=>{
  const source=sourceFor();
  source.context[0].content='其他题目';
  assert.equal(prepare(source),null);
  for(const answer of ['先化简。若变号则分段。','先化简。未变号，讨论分段的必要性。']) {
    assert.equal(prepare(sourceFor(answer),definite),null);
  }
});
test('目录存在却与原句无关的方法不写入定积分足迹',()=>{
  const compact=prepare(sourceFor('先化简。差变号，因此分段。代入上下限。'),definite);
  const code=name=>[...compact.codes.keys()].find(k=>k.startsWith(name+'@'));
  const result=expandLocation({steps:[step(1,code('symmetry')),step(2,code('split_interval'))],main:2},compact,'u');
  assert.equal(result.routeRecovery,'unlinked');
  assert.deepEqual(result.encounters,[]);
});
