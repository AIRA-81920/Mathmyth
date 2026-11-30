import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronRight } from 'lucide-react';
import { useAppStore } from '../store/appStore.js';
import { loadSkeleton } from '../core/skeleton/load.js';
import { loadTrail, onDatabaseChange } from '../core/db/database.js';
import QuestionLink from '../components/QuestionLink.jsx';
import MethodChat from '../components/MethodChat.jsx';
import PracticeReview from '../components/PracticeReview.jsx';
import QuestionSnapshot from '../components/QuestionSnapshot.jsx';
import MathMarkdown from '../components/MathMarkdown.jsx';
import KnowledgePatterns from '../components/KnowledgePatterns.jsx';
import DisclosureSection from '../components/DisclosureSection.jsx';
import AnimatedDisclosure from '../components/AnimatedDisclosure.jsx';
import useKnowledgeExposure from '../components/useKnowledgeExposure.js';
import PracticeShortcut from '../components/PracticeShortcut.jsx';
import { methodConnections } from '../core/knowledge/index.js';
import { patternsForMethod } from '../core/knowledge/patterns.js';
import { knowledgeMarkdown, methodLearningContent } from '../core/skeleton/content.js';
import { readKnowledgeView, saveKnowledgeView } from '../core/skeleton/viewState.js';
import '../styles/scenario-content.css';

// 这一页只回答三个问题，其余都点开才给：
//   ① 它是什么 / 什么时候用得上（判断该不该用它）
//   ② 我练到哪了（要不要现在练一次）
//   ③ 它在哪些情景里用得上、细节怎么推（想深入时再看）
// 之前这里是十几段同权重的 h2 平铺，等于把数据表整个导出来。
export default function Method({ onScenario }) {
  const exposure = useKnowledgeExposure();
  const exposureClass = (kind, id) => exposure.ready && !(kind === 'method' ? exposure.methods : exposure.scenarios).has(id) ? ' knowledge-unseen' : '';
  const methodId = useAppStore((state) => state.methodId);
  const viewEpoch = useAppStore((state) => state.trailEpoch);
  const route = useAppStore((state) => state.route);
  const close = useAppStore((state) => state.closeMethod);
  const selectConversation = useAppStore((state) => state.selectConversation);
  const [content, setContent] = useState(null);
  const [error, setError] = useState('');
  const viewKey = `method:${methodId}`;
  // 折叠状态按"哪一段"记，不按段落的数组下标：换方法、换学科都能各自记住。
  const [sections, setSections] = useState(() => readKnowledgeView(viewKey, viewEpoch).sections ?? {});
  const folded = (name) => Boolean(sections[name]);
  const toggleFold = (name) => setSections((prev) => ({ ...prev, [name]: !prev[name] }));
  const body = useRef(null);
  const [reviewId, setReviewId] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const closeReview = useCallback(() => setReviewId(null), []);
  useEffect(() => { saveKnowledgeView(viewKey, viewEpoch, { sections }); }, [viewKey, viewEpoch, sections]);
  useLayoutEffect(() => {
    if (content && body.current && route === 'method') body.current.scrollTop = readKnowledgeView(viewKey, viewEpoch).scroll ?? 0;
  }, [content?.method.id, route, viewKey, viewEpoch]);
  useEffect(() => {
    let live = true, request = 0;
    const remembered = readKnowledgeView(viewKey, viewEpoch);
    setContent(null); setSections(remembered.sections ?? {});
    async function refresh() {
      const owner = ++request;
      try {
        const [skeleton, data] = await Promise.all([loadSkeleton(), loadTrail()]);
        const method = skeleton.methodById.get(methodId);
        if (!method) throw new Error();
        const mastery = new Map(data.mastery.map((row) => [`${row.targetType}:${row.targetId}`, row]));
        const touched = new Set(data.encounters.map((entry) => entry.scenarioId));
        const applies = skeleton.scenariosForMethod.get(methodId).map((id) => skeleton.scenarioById.get(id));
        const seen = new Set();
        const questions = data.encounters.filter((entry) => {
          if (entry.methodId !== methodId || !(entry.conversationId || entry.practiceItemId || entry.question)) return false;
          const key = entry.practiceItemId || entry.conversationId || entry.question;
          if (seen.has(key)) return false;
          seen.add(key); return true;
        });
        const connections = methodConnections(skeleton, methodId);
        if (live && request === owner) { setContent({ method, mastery, touched, applies, questions, connections, skeleton, patterns: patternsForMethod(skeleton, methodId) }); setError(''); }
      } catch { if (live && request === owner) setError('方法页暂时没能读出来，请重新打开这里。'); }
    }
    refresh();
    const unsubscribe = onDatabaseChange((event) => {
      if (['completeJob','deleteConversation','gradePracticeItem','revealPracticeItem'].includes(event.method)) refresh();
    });
    return () => { live = false; unsubscribe(); };
  }, [methodId, viewEpoch]);
  const execution = content?.mastery.get(`method:${methodId}`)?.state;
  const learning = content && methodLearningContent(content.method);
  const explore = onScenario ?? ((node) => useAppStore.getState().openScenario(node));
  const walked = content ? content.applies.filter((scenario) => exposure.scenarios.has(scenario.id)).length : 0;
  // 首屏之外的条目：展开后一次给全，顺序仍然是"特征在前、先决条件在后"。
  const show = (list, head) => folded('when') ? list : list.slice(0, head);
  const hiddenWhen = learning ? Math.max(0, learning.signals.length - 2) + Math.max(0, learning.conditions.length - 1) : 0;
  const hasDetails = Boolean(learning && (learning.steps.length || learning.examples.length || learning.principle || learning.pitfalls.length));
  return <div className="method-page">
    <header className="page-header"><button type="button" className="icon-button" aria-label="返回足迹" onClick={close}><ArrowLeft size={20} /></button>
      <h1 className="page-title">{content?.method.name || '方法'}</h1>
      {content?.method.scope === 'extension' ? <span className="muted">高中拓展</span> : <span className="header-spacer" />}</header>
    <main ref={body} className="method-content" onScroll={(event) => { if (content?.method.id === methodId && event.currentTarget.clientHeight > 0 && route === 'method') saveKnowledgeView(viewKey, viewEpoch, { scroll: event.currentTarget.scrollTop }); }}>
      {error ? <p className="muted" role="status">{error}</p> : !content ? <p className="muted">正在读取…</p> : <>
        <section className="method-section method-learning"><h2>它做什么</h2><MathMarkdown>{knowledgeMarkdown(learning.definition)}</MathMarkdown></section>

        {/* 判断该不该用它：认得出来（特征）+ 用得住（先决条件），合成一块。
            原来分成"看到这些特征"和"使用前先检查"两段，读的人得自己拼。
            首屏只留最典型的两条特征 + 一条先决条件，其余点开——这一块最容易长回
            "一屏六条"，所以在渲染时就把条数限死。 */}
        {(!!learning.signals.length || !!learning.conditions.length) && <section className="method-section method-learning"><h2>什么时候用得上</h2>
          {!!learning.signals.length && <ul>{show(learning.signals, 2).map((signal, index) => <li key={`signal-${index}`}><MathMarkdown>{knowledgeMarkdown(signal)}</MathMarkdown></li>)}</ul>}
          {!!learning.conditions.length && <>
            <p className="knowledge-note">用之前先确认</p>
            <ul>{show(learning.conditions, 1).map((condition, index) => <li key={`condition-${index}`}><MathMarkdown>{knowledgeMarkdown(condition)}</MathMarkdown></li>)}</ul>
          </>}
          {hiddenWhen > 0 && <button type="button" className="practice-text-button method-more" aria-expanded={folded('when')} onClick={() => toggleFold('when')}>
            {folded('when') ? '收起到三条' : `还有 ${hiddenWhen} 条`}
          </button>}
        </section>}

        {/* 复习型用户的唯一诉求：我现在什么水平，要不要练一次。 */}
        <section className="method-section"><div className="method-execution"><h2>我练到哪了</h2>
          <span className={`trail-${execution === 'mastered' ? 'mastered' : 'exposed'}`}>{execution === 'mastered' ? (content.patterns.length ? '已有独立成功记录' : '独立做对过') : execution ? '做过' : '还没练过'}</span></div>
          {exposure.methods.has(methodId) && <PracticeShortcut key={methodId} methodId={methodId} scenarioIds={content.applies.map((scenario) => scenario.id)}>练一下</PracticeShortcut>}
          {content.questions.length > 0 && <>
            <button type="button" className={`method-disclosure${folded('questions') ? ' is-open' : ''}`} aria-expanded={folded('questions')} aria-controls="method-questions" onClick={() => toggleFold('questions')}>
              <span>碰过的题 · {content.questions.length}</span>{folded('questions') ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}</button>
            <AnimatedDisclosure open={folded('questions')} id="method-questions">
              {content.questions.map((item) => <QuestionLink key={item.id} item={item} onClick={() => item.practiceItemId ? setReviewId(item.practiceItemId) : item.conversationId ? selectConversation(item.conversationId) : setSnapshot(item.question)} />)}
            </AnimatedDisclosure>
          </>}
        </section>

        {!!content.patterns.length && <KnowledgePatterns key={`${viewEpoch}:${viewKey}`} patterns={content.patterns} skeleton={content.skeleton} viewKey={viewKey} viewEpoch={viewEpoch} methodId={methodId} onScenario={explore} onMethod={(id) => useAppStore.getState().openMethod(id)} />}

        {/* 想搞懂的人才需要：一次读完整的推导，而不是四块并列。 */}
        {hasDetails && <DisclosureSection title="细节：步骤 · 例子 · 为什么成立 · 坑" open={folded('details')} onToggle={() => toggleFold('details')} id="method-details">
          {!!learning.steps.length && <div className="method-detail-block"><h3>常见步骤</h3><ol className="method-step-list">{learning.steps.map((step, index) => <li key={index}><MathMarkdown>{knowledgeMarkdown(step)}</MathMarkdown></li>)}</ol></div>}
          {!!learning.examples.length && <div className="method-detail-block"><h3>典型例子</h3>{learning.examples.map((example, index) => <div className="knowledge-item" key={index}><MathMarkdown>{knowledgeMarkdown(example.statement)}</MathMarkdown><MathMarkdown>{knowledgeMarkdown(example.answer_sketch)}</MathMarkdown></div>)}</div>}
          {learning.principle && <div className="method-detail-block"><h3>为什么成立</h3><MathMarkdown>{learning.principle}</MathMarkdown>
            {learning.basis && <p className="knowledge-note">{learning.basis}</p>}
            {learning.source && <a className="knowledge-source" href={learning.source.url} target="_blank" rel="noreferrer">{learning.source.title} · 通俗转述</a>}</div>}
          {!!learning.pitfalls.length && <div className="method-detail-block"><h3>容易踩的坑</h3><ul>{learning.pitfalls.slice(0, 3).map((pitfall, index) => <li key={index}><MathMarkdown>{knowledgeMarkdown(pitfall)}</MathMarkdown></li>)}</ul></div>}
        </DisclosureSection>}

        {/* 一个入口顶掉原来两段：「接触过的情景」和「这招还能用在这些地方」本来是同一个集合，
            前者是后者的子集——走过的那些不灰、没走过的灰掉，一个列表就说完了。
            「接下来」也并进来：它问的是同一件事的另一头。 */}
        {!!content.applies.length && <DisclosureSection title={`它在 ${content.applies.length} 个情景里用得上${walked ? ` · 走过 ${walked}` : ''}`} open={folded('coverage')} onToggle={() => toggleFold('coverage')} id="method-coverage">
          <div className="method-scenarios method-coverage">
            {content.applies.map((scenario) => <button key={scenario.id} type="button" className={`knowledge-link${exposureClass('scenario', scenario.id)}`} onClick={() => explore({ id: scenario.id, kind: 'scenario' })}><span>{scenario.name}</span><ArrowUpRight size={15} aria-hidden="true" /></button>)}
          </div>
          {!!content.connections.length && <><h3 className="method-detail-title">这些情景之后常接到</h3>
            {content.connections.map((connection) => <div className="knowledge-item" key={connection.id}>
              <button type="button" className={`knowledge-link${exposureClass(connection.to.kind, connection.to.id)}`} onClick={() => connection.to.kind === 'scenario' ? explore({ kind: 'scenario', id: connection.to.id }) : useAppStore.getState().openMethod(connection.to.id)}><span>{connection.name}</span><ArrowUpRight size={15} aria-hidden="true" /></button>
              <MathMarkdown>{knowledgeMarkdown(connection.output)}</MathMarkdown><ul>{connection.conditions.map((condition, index) => <li key={index}><MathMarkdown>{knowledgeMarkdown(condition)}</MathMarkdown></li>)}</ul>
              <p className="knowledge-note">{connection.boundary}</p></div>)}
          </>}
        </DisclosureSection>}
      </>}
    </main>
    {content && <MethodChat method={content.method} />}
    {reviewId && <PracticeReview itemId={reviewId} onClose={closeReview} />}
    {snapshot && <QuestionSnapshot question={snapshot} onClose={() => setSnapshot(null)} />}
  </div>;
}
