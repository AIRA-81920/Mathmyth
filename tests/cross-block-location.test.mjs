import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createSkeleton } from '../src/core/skeleton/index.js';
import { locationScenarios } from '../src/core/knowledge/index.js';
import { compactLocation, expandLocation } from '../src/core/ai/compactLocation.js';
import { locateEdges } from '../src/core/ai/locate.js';
import { pendingQuotes } from '../src/core/chat/answerSegments.js';
import { routePresentation, validateQuestionRoutes } from '../src/core/chat/questionRoutes.js';

function load(subject) {
  const url = new URL('../src/assets/' + (subject === 'advanced' ? 'skeleton' : 'skeleton-hs') + '/', import.meta.url);
  const files = readdirSync(url).filter(f => f.endsWith('.json'));
  return Object.assign(createSkeleton(Object.fromEntries(files.map(f =>
    [f, JSON.parse(readFileSync(new URL(f, url), 'utf8'))]))),{subject});
}
const adv=load('advanced'), hs=load('high_school');
function input(answer, question='求解下题') {
  return {userMessageId:'u', userQuestion:question, question, followup:question, answer, answers:[],
    questionMessages:[{messageId:'u',question}],
    context:[{role:'user',messageId:'u',content:question},{role:'assistant',messageId:'a',content:answer}]};
}
const triangle = '由椭圆定义得两段长度之和为 10。用余弦定理得 4²=3²+5²−2×3×5cos C，求出角 C。';
const proof = '令 F(x)=xf(x)，于是 F(1)=∫₀¹ F(x)dx。由积分中值定理，存在 t∈[0,1] 使 F(t)=F(1)。罗尔定理得 F′(c)=0。';
const series = '先计算傅里叶系数。用积化和差得 sin(2x)cos(5x)=(sin(7x)−sin(3x))/2。';
const cosine = ['B.hs_analytic'], mvt=['B.mvt'], fourier=['B.series'];
function prep(skeleton,blocks,source) {
  return compactLocation(source,skeleton,blocks,locationScenarios(skeleton,blocks));
}
function entry(c,line,method,scene) {
  const code=[...c.codes].find(([,e])=>e.method_id===method && (!scene || e.scenario_id===scene))?.[0];
  assert.ok(code,method);
  return {line,code,path:1};
}
function decode(c,steps,main=1) {return expandLocation({steps,main},c,'u')}
const samples=[
  [hs,cosine,triangle,'M.hs_cosine_rule','S.hs_trig.sine_cosine_rule','M.hs_ellipse'],
  [adv,fourier,series,'M.trig_product_to_sum','S.indefint.trig_mixed_frequency','M.fourier_series_expansion'],
  [adv,mvt,proof,'M.integral_mean_value_theorem','S.defint.integral_mean_value','M.construct_auxiliary_function'],
];
for(const [skeleton,blocks,answer,method,scene,home] of samples) {
  test('只补一个真实配对，原目录不变，证据可再次验证 · '+method,()=>{
    const base=locationScenarios(skeleton,blocks), snapshot=structuredClone(base);
    const source=input(answer), c=prep(skeleton,blocks,source);
    assert.equal(c.content.catalog.length,base.length+1);
    const extras=[...c.codes].filter(([k,v])=>!k.includes(' ')&&v.scenario_id===scene);
    assert.deepEqual(extras.map(([,e])=>e.method_id),[method]);
    const steps=[entry(c,1,home),entry(c,2,method)];
    if (blocks===mvt) steps.push(entry(c,3,'M.rolle_theorem'));
    const result=decode(c,steps);
    assert.equal(result.routes.length,1);
    assert.equal(result.routes[0].paths[0].steps[1].evidence,c.parts[1].evidence);
    const checked=validateQuestionRoutes(result.routes,result.encounters,source);
    assert.equal(checked[0].steps[1].scenario_id,scene);
    assert.deepEqual(locationScenarios(skeleton,blocks),snapshot);
  });
}
test('两板块已经入选时沿用全部原有情景，编号指向实际条目',()=>{
  for (const blocks of [['B.mvt','B.defint'],['B.defint','B.mvt']]){
    const c=prep(adv,blocks,input(proof));
    assert.equal(c.content.catalog.length,locationScenarios(adv,blocks).length);
    const e=entry(c,2,'M.integral_mean_value_theorem','S.defint.integral_mean_value');
    assert.ok(c.system.includes(e.code+'。'));
  }
  assert.equal(prep(adv,['B.mvt','B.limit'],input(proof)),null);
});
test('已知跨板块动作不可漏掉、跨句重复、错引或拿同情景的另一方法代替',()=>{
  const source=input(triangle), c=prep(hs,cosine,source);
  const home=entry(c,1,'M.hs_ellipse'), cross=entry(c,2,'M.hs_cosine_rule');
  for(const steps of [[home],[home,{...cross,line:1},cross],[home,{...cross,line:1}],
      [home,{...cross,code:cross.code.replace('cosine','sine')}],[home,{...cross,path:2}]]){
    const r=decode(c,steps);
    assert.equal(r.routeRecovery,'unlinked');
    assert.deepEqual(r.encounters,[]);
    assert.deepEqual(r.routes,[]);
    const quotes=pendingQuotes(source,r.pendingLines,cosine);
    assert.equal(quotes.find(q=>q.line===2).evidence,source.answer.slice(c.parts[1].start));
  }
  assert.throws(()=>pendingQuotes(source,[1],cosine));
  assert.throws(()=>pendingQuotes(source,[2],mvt));
});
test('多题、追问、引用历史和错误学科均不启用',()=>{
  const s=input(triangle);
  for (const t of [input(triangle,'第一题和第二题'),{...s,context:s.context.concat(s.context)},
      {...s,answers:[{content:'曾用余弦定理'}]},{...s,selectedAnswer:'另一个答案'}]) {
    assert.equal(prep(hs,cosine,t),null);
  }
  assert.equal(prep(adv,mvt,s),null);
  assert.equal(prep(hs,cosine,input('先化简。再计算。','请用余弦定理')),null);
});
test('提及、否定和未执行的备选不扩大候选',()=>{
  for(const lead of ['无需','不必','另一种解法是','也可','错误尝试是','验算时可','没有','未用','假设','不应']){
    assert.equal(prep(hs,cosine,input(triangle.replace('用余弦',lead+'用余弦'))),null,lead);
  }
  assert.equal(prep(hs,cosine,input('可以讨论余弦定理。')),null);
  assert.equal(prep(adv,fourier,input('用积化和差会怎么样？')),null);
  assert.equal(prep(adv,mvt,input('考虑积分中值定理。')),null);
  assert.equal(prep(hs,cosine,input(triangle+triangle)),null);
});

test('双板块允许等式证明或积分中值情景，求导不能被标成单调性分析',()=>{
  const s=input('由积分中值定理，存在 t∈[0,1] 使 f(t)=∫₀¹ f(x)dx=f(5)。由罗尔定理得 f′(c)=0。');
  const c=prep(adv,['B.mvt','B.defint'],s);
  const rolle=entry(c,2,'M.rolle_theorem','S.defint.integral_mean_value');
  for(const scene of ['S.defint.integral_inequality','S.defint.integral_mean_value']){
    const a=entry(c,1,'M.integral_mean_value_theorem',scene);
    assert.equal(decode(c,[a,rolle]).routes.length,1);
    assert.equal(decode(c,[a,rolle,entry(c,2,'M.monotonicity_analysis')]).routeRecovery,'unlinked');
    assert.equal(decode(c,[a,{...rolle,line:1}]).routeRecovery,'unlinked');
  }
});
test('函数最后求导不重复记构造，另设函数和无依据的中间步骤整条待定',()=>{
  for (const end of ["F'(c)=0。","G(x)=x，G'(x)=1。"]){
    const c=prep(adv,mvt,input(proof+end));
    const first=entry(c,1,'M.construct_auxiliary_function');
    const mean=entry(c,2,'M.integral_mean_value_theorem');
    const rolle=entry(c,3,'M.rolle_theorem');
    const tail={...first,line:4};
    const result=decode(c,[first,mean,rolle,tail]);
    assert.equal(result.routes.length,end.startsWith('F')?1:0);
    if (result.routes.length) assert.equal(result.routes[0].paths[0].steps.length,3);
    assert.equal(decode(c,[first,mean,rolle,tail],4).routeRecovery,'unlinked');
    assert.equal(decode(c,[first,mean,{...tail,line:2},rolle]).routeRecovery,'unlinked');
  }
});
test('只有同一条定义边可以按题面消歧，不能把椭圆特有方法移植给双曲线',()=>{
  const c=prep(hs,cosine,input(triangle.replace('椭圆','双曲线')));
  const def=entry(c,1,'M.hs_conic_def','S.hs_analytic.ellipse');
  const rule=entry(c,2,'M.hs_cosine_rule');
  const result=decode(c,[def,def,rule]);
  assert.equal(result.routes[0].paths[0].steps.length,2);
  assert.equal(result.encounters[0].scenario_id,'S.hs_analytic.hyperbola');
  assert.equal(decode(c,[entry(c,1,'M.hs_ellipse'),rule]).routeRecovery,'unlinked');
  assert.equal(prep(hs,cosine,input(triangle,'比较双曲线与椭圆')),null);
});
test('同一傅里叶方法按本次依据区分动作，不改方法 ID',()=>{
  const s=input('按周期作周期延拓。奇函数，故 $a_n=0$。用积化和差得 sin(2x)cos(5x)=(sin(7x)−sin(3x))/2。傅里叶级数为 $\\sum b_n\\sin nx$。');
  const c=prep(adv,fourier,s);
  const f=i=>entry(c,i,'M.fourier_series_expansion');
  const result=decode(c,[f(1),f(2),entry(c,3,'M.trig_product_to_sum'),f(4)]);
  const operations=routePresentation(result.routes[0],adv).paths[0].stages.flatMap(x=>x.operations);
  assert.deepEqual(operations.map(o=>o.action),['作周期延拓','用奇偶性确定零系数',undefined,'写出傅里叶级数']);
  assert.equal(result.routes[0].paths[0].steps[3].method_id,'M.fourier_series_expansion');
});
test('真实 HTTP 适配器只请求一次，重试恢复原目录，伪造扩展连线无法入库',async t=>{
  const source=input(triangle), c=prep(hs,cosine,source);
  const calls=[];
  let reply={steps:[entry(c,1,'M.hs_ellipse'),entry(c,2,'M.hs_cosine_rule')],main:1};
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original});
  globalThis.fetch=async(_,request)=>{
    calls.push(JSON.parse(JSON.parse(request.body).messages.at(-1).content));
    return Response.json({choices:[{message:{content:JSON.stringify(reply)},finish_reason:'stop'}]});
  };
  const run=legacy=>locateEdges({skeleton:hs,source,blockIds:cosine,legacy,
    config:{apiBase:'https://qa.invalid/v1',apiKey:'test',model:'test'}});
  const accepted=await run(false);
  assert.equal(calls.length,1);
  assert.equal(accepted.routes[0].steps[1].method_id,'M.hs_cosine_rule');
  assert.equal(accepted.encounters.length,2);
  assert(calls[0].catalog.at(-1).includes('hs_cosine_rule'));
  reply={encounters:[accepted.encounters[1]],routes:[]};
  await assert.rejects(run(true),/骨架/);
  assert.equal(calls.length,2);
  assert(!calls[1].scenarios.some(s=>s.id==='S.hs_trig.sine_cosine_rule'));
});
