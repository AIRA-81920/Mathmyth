import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import initSqlJs from 'sql.js';
import { DatabaseEngine } from '../src/core/db/engine.js';
import { routeContext, pendingQuotes } from '../src/core/chat/answerSegments.js';
import { checkRouteResult } from '../src/core/chat/routeConsistency.js';
import { validateQuestionRoutes, routePresentation } from '../src/core/chat/questionRoutes.js';
import { advanced, locate, option } from './fixtures/route-location.mjs';

function input(question, answer) {
  return { userQuestion:question, userMessageId:'u', question, followup:question, answer,
    questionMessages:[{messageId:'u',question}],answers:[],
    context:[{role:'user',messageId:'u',content:question},{role:'assistant',messageId:'a',content:answer}] };
}
const edge = (scene,method,evidence) => ({ scenario_id:'S.'+scene,method_id:'M.'+method,evidence });
function reply(...paths) {
  const encounters = paths.flat().map(({scenario_id,method_id},i)=>({scenario_id,method_id,is_main:i===0}));
  return { encounters,routes:[{user_message_id:'u',question_index:1,paths:paths.map(steps=>({steps}))}] };
}
function check(source,block,raw,blocked) {
  const routes = validateQuestionRoutes(raw.routes,raw.encounters,source);
  const result = checkRouteResult({...raw,routes},routeContext(source,[block]));
  if (blocked) {
    assert.equal(result.routeRecovery,'unlinked');
    assert.deepEqual(result.encounters,[]);
    assert.deepEqual(result.routes,[]);
    assert.ok(pendingQuotes(source,result.pendingLines,[block]).length);
  } else {
    assert.deepEqual(result.routes,routes);
    assert.deepEqual(result.encounters,raw.encounters);
  }
}

test('明确的步骤编号约束顺序，但先概述结论、重复引文和多解各自编号不强排',()=>{
  const q='求极限';
  const a=edge('limit.0over0','factor_cancel','先约去公因式');
  const b=edge('limit.0over0','lhopital','再用洛必达');
  const s=input(q,'**第一步：**先约去公因式。第二步：再用洛必达。');
  check(s,'B.limit',reply([a,b]),false);
  check(s,'B.limit',reply([b,a]),true);
  for (const text of ['结论是再用洛必达。先约去公因式。','第一步：先约去公因式。第二步：再用洛必达。先约去公因式。',
    '第一步：先约去公因式。第二步：再用洛必达。第一步：另设变量。']) {
    check(input(q,text),'B.limit',reply([b,a]),false);
  }
});

test('同一句的换序、换元可分步，只有明确执行时才要求后续换元',()=>{
  const s=input('计算二重积分','换序得 ∫x³cos(x²)dx，令 t=x² 得 1/2∫t cos(t)dt。');
  const order=edge('multiint.change_order','change_order','换序得 ∫x³cos(x²)dx');
  const sub=edge('defint.newton_leibniz_calc','first_substitution','令 t=x²');
  check(s,'B.multiint',reply([order,sub]),false);
  check(s,'B.multiint',reply([sub,order]),true);
  check(s,'B.multiint',reply([order]),true);
  check(s,'B.multiint',reply([order,{...sub,evidence:order.evidence}]),true);
  check(input(s.question,'换序得 ∫x³cos(x²)dx。另解：令 t=x² 得 1/2∫t cos(t)dt。'),
    'B.multiint',reply([order]),false);
});

test('分离变量不能换成齐次方程法，零解不生成虚构方法',()=>{
  const s=input('求通解','先单列 y=0。对 y≠0 分离得 dy/y²=3x dx。');
  const sep=edge('ode.separable','separation_of_variables','分离得 dy/y²=3x dx');
  const wrong=edge('ode.homogeneous_first_order','homogeneous_equation_first_order',sep.evidence);
  check(s,'B.ode',reply([sep]),false);
  check(s,'B.ode',reply([wrong]),true);
  check(s,'B.ode',reply([sep,wrong]),true);
});

test('连续引用相邻条件只核对目标句内的动作，跨句复用也不能伪造伯努利代换',()=>{
  const quote='先单列 $y=0$。对 $y≠0$ 分离得 $dy/y^{2}=2x dx$';
  const solution=input('求通解',quote+'，积分 $-1/y=x^{2}+C$，故 $y=-1/(x^{2}+C)$。');
  const sep=text=>edge('ode.separable','separation_of_variables',text);
  const raw=reply([sep(quote),sep('积分 $-1/y=x^{2}+C$'),sep('故 $y=-1/(x^{2}+C)$')]);
  raw.encounters=raw.encounters.slice(0,1);
  check(solution,'B.ode',raw,false);
  const [route]=validateQuestionRoutes(raw.routes,raw.encounters,solution);
  assert.equal(route.paths[0].steps.length,3);
  const view=routePresentation(route,advanced);
  assert.equal(view.kind,'single');
  const [op]=view.paths[0].stages[0].operations;
  assert.equal(op.evidence,quote.split('。')[1]);
  assert.deepEqual(op.extraEvidence,route.steps.slice(1).map(s=>s.evidence));
  assert.equal(op.note.label,'先单列零解');
  check(solution,'B.ode',reply([sep(quote),edge('ode.bernoulli','bernoulli_substitution',quote)]),true);
  check(input('求通解','准备分离变量。'+quote.split('。')[1]+'。'),'B.ode',
    reply([sep('准备分离变量。对 $y≠0$')]),true);
});

test('同一方法下的计算和验算共用一个入口，零解原文只展示一次',()=>{
  const quotes=['对 $y≠0$ 积分 $dy/y=2x dx$','$\\ln |y|=x^{2}+C$','连同零解统一写为 $y=C \\exp (x^{2})$',"求导得到 $y'=2xy$"];
  const source=input('求通解',quotes[0]+'，'+quotes[1]+'；'+quotes[2]+'，$C∈R$。'+quotes[3]+'。');
  const raw=reply(quotes.map(text=>edge('ode.separable','separation_of_variables',text)));
  const [route]=validateQuestionRoutes(raw.routes,raw.encounters.slice(0,1),source);
  const {operations}=routePresentation(route,advanced).paths[0].stages[0];
  assert.equal(operations.length,1);
  assert.equal(operations[0].note.label,'零解并入通解');
  assert.deepEqual(operations[0].extraEvidence,[quotes[1],quotes[3]]);
  assert.equal(route.paths[0].steps.length,4);
});

test('仅给区域与数值时，数值不能作为额外的积分过程，写出累次积分则保留',()=>{
  const domain='区域 $0≤x≤1,x^{1/3}≤y≤1$ 可写为 $0≤y≤1,0≤x≤y^{3}$。';
  const change=edge('multiint.double_cartesian','change_order',domain);
  for(const [text,blocked] of [['故 $I=(\\sin 1+\\cos 1-1)/2$。',true],['故 $I=∫∫f(x,y)dxdy$。',false]]){
    const source=input('计算二重积分',domain+text);
    check(source,'B.multiint',reply([change]),false);
    check(source,'B.multiint',reply([change,edge('multiint.double_cartesian','cartesian_iterated_integral',text)]),blocked);
  }
});

test('264、265 的零解处理按原文展示，首次归位与重试都只记分离变量',async()=>{
  const separate = '对 $y≠0$ 分离得 $dy/y^{2}=2x dx$';
  const integrate = '对 $y≠0$ 积分 $dy/y=2x dx$';
  const before = '先单列 $y=0$。';
  const after = '连同零解统一写为 $y=C \\exp (x^{2})$，$C∈R$。';
  for (const [quote,answer,label,evidence] of [
    [separate,before+separate+'，积分 $-1/y=x^{2}+C$。','先单列零解',before],
    [integrate,integrate+'，$\\ln |y|=x^{2}+C$；'+after,'零解并入通解',after],
    [integrate,integrate+'。无需单列零解。'],
    [separate,before+before+separate+'。'],
    [separate,before+'另解：'+separate+'。'],
    [integrate,integrate+'。'+after+'另题：求通解。'],
    [integrate,integrate+'。'+after.replace('∈R','≠0')],
  ]) for (const legacy of [false,true]) {
    const source = input('求通解',answer);
    const raw = reply([edge('ode.separable','separation_of_variables',quote)]);
    raw.routes[0].paths[0].audit = {version:1,findings:[{afterStep:0,action:'include_zero',evidence:'伪造'}]};
    const {result} = await locate({source,skeleton:advanced,blockIds:['B.ode'],legacy,replyFor:(mode,c)=>{
      if(mode!=='choices')return raw;
      const pick=option(c,'可分离变量方程 → 分离变量法');
      return {picks:[pick],main:pick};
    }});
    assert.equal(result.encounters.length,1);
    const view = routePresentation(result.routes[0],advanced);
    assert.equal(view.kind,'single');
    assert.deepEqual(view.paths[0].stages[0].operations[0].note,label ? {label,evidence} : undefined);
  }
});

test('入库从原文重建零解提示和偏移，忽略外部结论',async t=>{
  const db=new DatabaseEngine({SQL:await initSqlJs(),
    schemaSql:fs.readFileSync(new URL('../src/core/db/schema.sql',import.meta.url),'utf8'),
    storage:{load:async()=>null,commit:async(_,revision)=>revision+1}});
  t.after(()=>db.close());
  const {learnerId}=await db.initializeDatabase();
  const createdAt=new Date().toISOString();
  const quote='对 y≠0 分离得 dy/y²=2x dx';
  const answer='先单列 y=0。'+quote+'。';
  await db.saveChanges({learnerId,modelConfig:{},conversations:[{id:'c',title:'微分方程',createdAt,updatedAt:createdAt,
    messages:[{id:'u',role:'user',content:'求通解',status:'complete',createdAt},
      {id:'a',role:'assistant',content:answer,status:'complete',createdAt}]}]});
  const claim=await db.claimNextJob();
  await db.checkpointJob(claim,['B.ode'],{isMathQuestion:true});
  const raw=reply([edge('ode.separable','separation_of_variables',quote)]);
  raw.routes[0].paths[0].audit={version:1,findings:[{afterStep:0,action:'include_zero',evidence:'伪造'}]};
  await db.completeJob(claim,raw);
  const path=db.loadAnswerQuestionRoutes('c')[0].routes[0].paths[0];
  const [note]=path.audit.findings;
  assert.equal(note.action,'separate_zero');
  assert.equal(note.anchor.answerId,'a');
  assert.equal(answer.slice(note.anchor.start,note.anchor.end),'先单列 y=0。');
  assert.equal(path.steps.length,1);
  assert.equal(db.loadTrail().encounters.length,1);
});

test('公比代入可合并为一个基本量步骤，不能凭同一句另记分组求和',()=>{
  const s=input('求第七项','q=2，a_1=3，故 a_7=3×2^6=192。');
  const basic=edge('hs_seq.arithmetic_geometric','hs_basic_quantity','q=2，a_1=3');
  check(s,'B.hs_seq',reply([basic]),false);
  check(s,'B.hs_seq',reply([basic,{...basic,evidence:'a_7=3×2^6=192'}]),false);
  check(s,'B.hs_seq',reply([{...basic,method_id:'M.hs_sum_group'}]),true);
  check(s,'B.hs_seq',reply([edge('hs_seq.sum_mismatch','hs_mismatch',basic.evidence),
    {...basic,evidence:'a_7=3×2^6=192'}]),true);
});

test('只引用否定句不能当作执行过的方法，混合句保留明确执行的部分',()=>{
  const a=edge('limit.0over0','lhopital','洛必达法则');
  check(input('求极限','本题没有使用洛必达法则。用等价无穷小即可。'),'B.limit',reply([a]),true);
  check(input('求极限','未使用泰勒展开，而用洛必达法则。'),'B.limit',reply([a]),false);
});

test('绕开网络层直接入库，显式跨解串接不写足迹，重整后的独立解法可以写入',async t=>{
  const db=new DatabaseEngine({SQL:await initSqlJs(),
    schemaSql:fs.readFileSync(new URL('../src/core/db/schema.sql',import.meta.url),'utf8'),
    storage:{load:async()=>null,commit:async(_,revision)=>revision+1}});
  t.after(()=>db.close());
  const {learnerId}=await db.initializeDatabase();
  const createdAt=new Date().toISOString();
  const question='求 x→0 时 sin x / x 的极限';
  const answer='解法一：用重要极限得 1。解法二：由洛必达法则得 cos 0=1。';
  await db.saveChanges({learnerId,modelConfig:{},conversations:[{id:'c',title:'极限',createdAt,updatedAt:createdAt,
    messages:[{id:'u',role:'user',content:question,status:'complete',createdAt},
      {id:'a',role:'assistant',content:answer,status:'complete',createdAt}]}]});
  const a=edge('limit.0over0','important_limit','用重要极限得 1');
  const b=edge('limit.0over0','lhopital','由洛必达法则得 cos 0=1');
  async function save(result) {
    const claim=await db.claimNextJob();
    await db.checkpointJob(claim,['B.limit'],{isMathQuestion:true});
    await db.completeJob(claim,result);
    return db.loadAnswerQuestionRoutes('c')[0];
  }
  const pending=await save(reply([a,b]));
  assert.equal(db.loadTrail().encounters.length,0);
  assert.deepEqual(pending.pendingQuotes.map(q=>q.evidence),answer.match(/[^。]+。/g));
  assert.equal((await db.retryQuestionRoutes('u')).retried,1);
  const done=await save(reply([a],[b]));
  assert.equal(done.routes[0].paths.length,2);
  assert.equal(db.loadTrail().encounters.length,2);
});
