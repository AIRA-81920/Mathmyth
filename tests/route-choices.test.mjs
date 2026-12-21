import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import initSqlJs from 'sql.js';
import { DatabaseEngine } from '../src/core/db/engine.js';
import { pendingQuotes } from '../src/core/chat/answerSegments.js';
import { advanced, sourceFor, locate, option } from './fixtures/route-location.mjs';

const question='计算二重积分';
const answer='区域由积分限确定。换序得 ∫x³cos(x²)dx，令 t=x² 得 1/2∫t cos(t)dt。';
const source=sourceFor(question,answer);
const blockIds=['B.multiint'];
const choose=reply=>locate({skeleton:advanced,source,blockIds,replyFor:(mode,c)=>{
  assert.equal(mode,'choices');
  assert.deepEqual(c.decisions.map(d=>d.line),[2,2]);
  const a=option(c,'需要交换积分次序 → 交换积分次序');
  const b=option(c,'基础可积（公式收尾） → 凑微分');
  const wrong=Object.keys(c.options).find(k=>c.options[k].includes('极坐标')&&c.options[k].includes('→ 凑微分'));
  assert.ok(wrong);
  return reply(a,b,wrong);
}});

test('两次判断引用同一句，程序恢复配对、主线和原文',async()=>{
  const {result}=await choose((a,b)=>({picks:[a,b],main:b}));
  const {steps}=result.routes[0].paths[0];
  assert.deepEqual(steps.map(s=>s.method_id),['M.change_order','M.first_substitution']);
  assert.deepEqual(result.encounters.map(e=>e.is_main),[false,true]);
  for(const step of steps)assert.equal(step.evidence,answer.slice(answer.indexOf('换序')));
});

test('删步、错序、错情景、未知编号、无效主线、额外字段和弃判都不能产生部分足迹',async()=>{
  for(const reply of [
    a=>({picks:[a],main:a}), (a,b)=>({picks:[b,a],main:a}),
    (a,b,c)=>({picks:[a,c],main:a}), a=>({picks:[a,'K9999'],main:a}),
    (a,b,c)=>({picks:[a,b],main:c}), (a,b)=>({picks:[a,b],main:a,evidence:'假引文'}),
    ()=>({uncertain:true}), (a,b)=>({picks:[a,b,a],main:a}),
  ]){
    const {result}=await choose(reply);
    assert.equal(result.routeRecovery,'unlinked');
    assert.deepEqual(result.encounters,[]);
    assert.deepEqual(result.routes,[]);
    assert.deepEqual(pendingQuotes(source,result.pendingLines,blockIds).map(q=>q.line),[2]);
  }
});

test('数据库重验单行的两项选择，篡改换元情景时保留原句并阻止写入',async t=>{
  const db=new DatabaseEngine({SQL:await initSqlJs(),
    schemaSql:fs.readFileSync(new URL('../src/core/db/schema.sql',import.meta.url),'utf8'),
    storage:{load:async()=>null,commit:async(_,rev)=>rev+1}});
  t.after(()=>db.close());
  const {learnerId}=await db.initializeDatabase();
  const createdAt=new Date().toISOString();
  await db.saveChanges({learnerId,modelConfig:{},conversations:[{id:'c',createdAt,updatedAt:createdAt,title:question,
    messages:[{id:'u',role:'user',content:question,status:'complete',createdAt},
      {id:'a',role:'assistant',content:answer,status:'complete',createdAt}]}]});
  const claim=await db.claimNextJob();
  await db.checkpointJob(claim,blockIds,{isMathQuestion:true});
  const {result}=await choose((a,b)=>({picks:[a,b],main:a}));
  result.encounters[1].scenario_id='S.multiint.polar';
  result.routes[0].paths[0].steps[1].scenario_id='S.multiint.polar';
  await db.completeJob(claim,result);
  assert.equal(db.loadTrail().encounters.length,0);
  assert.equal(db.loadAnswerQuestionRoutes('c')[0].pendingQuotes[0].line,2);
});

test('复杂文本、追问、额外判断与重试保留原协议',async()=>{
  for(const [input,legacy] of [[source,true],[{...source,followup:'再解释一次'},false],
    [sourceFor(question,answer+'再用分部积分。'),false],[sourceFor(question,answer+'另解：换元。'),false]]){
    const {request}=await locate({skeleton:advanced,source:input,blockIds,legacy,
      replyFor:()=>({encounters:[],routes:[]})});
    assert.equal(request.mode,'full');
  }
});
