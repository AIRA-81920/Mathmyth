import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { loadSkeleton } from '../core/skeleton/load.js';
import { getKnowledgeNode, knowledgeMarkdown } from '../core/skeleton/content.js';
import { readKnowledgeView, saveKnowledgeView } from '../core/skeleton/viewState.js';
import { useAppStore } from '../store/appStore.js';
import MathMarkdown from '../components/MathMarkdown.jsx';
import KnowledgePatterns from '../components/KnowledgePatterns.jsx';
import DisclosureSection from '../components/DisclosureSection.jsx';
import useKnowledgeExposure from '../components/useKnowledgeExposure.js';
import PracticeShortcut from '../components/PracticeShortcut.jsx';
import '../styles/scenario-content.css';

const kinds = { scenario: '情景', group: '情景组', block: '板块' };
// 定积分等板块的中间层已经改造成「任务」，标题回退时按任务显示。
const kindLabel = (node, kind) => node?.layer === 'task' ? '任务' : kinds[kind] || '情景';

// 这一页只回答一个问题：看到这种题，我该试哪几招。
// 所以定义、特征、方法留在台面上；长相、相近情景、子情景这些"补充读物"收进细节。
export default function Scenario({ nodeRef, onBack, onMethod, onScenario }) {
  const exposure = useKnowledgeExposure();
  const unseen = (kind, id) => exposure.ready && !(kind === 'method' ? exposure.methods : exposure.scenarios).has(id) ? ' knowledge-unseen' : '';
  const [node, setNode] = useState(null), [skeleton, setSkeleton] = useState(null), [error, setError] = useState('');
  const body = useRef(null);
  const viewEpoch = useAppStore((state) => state.trailEpoch);
  const viewKey = `${nodeRef?.kind}:${nodeRef?.id}`;
  const [sections, setSections] = useState(() => readKnowledgeView(viewKey, viewEpoch).sections ?? {});
  const folded = (name) => Boolean(sections[name]);
  const toggleFold = (name) => setSections((prev) => ({ ...prev, [name]: !prev[name] }));
  const openScenario = onScenario ?? ((ref) => useAppStore.getState().openScenario(ref));
  const openMethod = onMethod ?? ((id) => useAppStore.getState().openMethod(id));
  useEffect(() => { saveKnowledgeView(viewKey, viewEpoch, { sections }); }, [viewKey, viewEpoch, sections]);
  useEffect(() => {
    let live = true;
    setNode(null); setError(''); setSections(readKnowledgeView(viewKey, viewEpoch).sections ?? {});
    loadSkeleton().then((skeleton) => {
      const next = getKnowledgeNode(skeleton, nodeRef);
      if (!live) return;
      if (next) { setNode(next); setSkeleton(skeleton); } else setError('这个情景已不存在，请返回重新选择。');
    }).catch(() => { if (live) setError('情景资料暂时没能读出来，请重新打开。'); });
    return () => { live = false; };
  }, [nodeRef?.id, nodeRef?.kind]);
  useLayoutEffect(() => {
    if (node?.id === nodeRef?.id && node?.kind === nodeRef?.kind && body.current) body.current.scrollTop = readKnowledgeView(viewKey, viewEpoch).scroll ?? 0;
  }, [node?.id, viewKey, viewEpoch]);
  const hasDetails = Boolean(node && (node.examples.length || node.boundaries.length || (!node.tasks?.length && node.children.length)));
  return <div className="knowledge-page">
    <header className="page-header"><button className="icon-button" type="button" aria-label="返回上一页" onClick={onBack ?? (() => useAppStore.getState().closeScenario())}><ArrowLeft size={20} /></button>
      <h1 className="page-title">{node?.name || kindLabel(node, nodeRef?.kind)}</h1><span className="header-spacer" /></header>
    <main ref={body} className="knowledge-content" onScroll={(event) => { if (node?.id === nodeRef?.id && node?.kind === nodeRef?.kind && event.currentTarget.clientHeight > 0) saveKnowledgeView(viewKey, viewEpoch, { scroll: event.currentTarget.scrollTop }); }}>
      {error ? <p className="muted" role="status">{error}</p> : !node ? <p className="muted" role="status">正在读取…</p> : <>
        {(node.parent || node.group) && <nav className="knowledge-path" aria-label="知识层级">
          {node.parent && <button type="button" onClick={() => openScenario(node.parent)}>{node.parent.name}</button>}
          {node.group && <button type="button" onClick={() => openScenario(node.group)}>{node.group.name}</button>}
        </nav>}

        <section className="knowledge-section"><h2>这是什么</h2><MathMarkdown>{knowledgeMarkdown(node.definition)}</MathMarkdown>
          {node.note && <div className="knowledge-note"><MathMarkdown>{knowledgeMarkdown(node.note)}</MathMarkdown></div>}</section>

        {!!node.signals.length && <section className="knowledge-section"><h2>看到哪些特征可以想到它</h2><ul>{node.signals.map((signal, index) => <li key={index}><MathMarkdown>{knowledgeMarkdown(signal)}</MathMarkdown></li>)}</ul></section>}

        {/* 这一页的正题：这个情景里有哪几招可选，以及各自什么时候优先。
            之前它排在"常见长相""相近情景"后面，得先读三段才有答案。 */}
        {!!node.methods.length && <section className="knowledge-section"><h2>可以考虑的方法</h2>{node.methods.map((method) => <div className="knowledge-item" key={method.id}>
          <button type="button" className={`knowledge-link${unseen('method', method.id)}`} onClick={() => openMethod(method.id)}><span>{method.name}</span><ArrowUpRight size={15} aria-hidden="true" /></button>
          <MathMarkdown>{knowledgeMarkdown(method.condition)}</MathMarkdown></div>)}</section>}

        {!!node.tasks?.length && <section className="knowledge-section"><h2>这一板块的考法</h2>{node.tasks.map((task) => <div className="knowledge-item" key={task.id}>
          <button type="button" className="knowledge-link" onClick={() => openScenario({ kind: 'group', id: task.id })}><span>{task.name}</span><ArrowUpRight size={15} aria-hidden="true" /></button>
          {task.goal ? <p className="muted">{task.goal}</p> : null}
          <p className="muted">{task.children.length} 个情景</p>
        </div>)}</section>}

        {node.kind === 'scenario' && exposure.scenarios.has(node.id) && <PracticeShortcut key={node.id} scenarioId={node.id}>练这个情景</PracticeShortcut>}

        {!!node.patterns?.length && <KnowledgePatterns key={`${viewEpoch}:${viewKey}`} patterns={node.patterns} skeleton={skeleton} viewKey={viewKey} viewEpoch={viewEpoch} onScenario={openScenario} onMethod={openMethod} />}

        {hasDetails && <DisclosureSection className="knowledge-section" title="细节：常见长相 · 相近情景 · 具体情景" open={folded('details')} onToggle={() => toggleFold('details')} id="scenario-details">
          {!!node.examples.length && <div className="method-detail-block"><h3>常见长相</h3>{node.examples.map((example, index) => <div className="knowledge-item" key={index}><MathMarkdown>{knowledgeMarkdown(example)}</MathMarkdown></div>)}</div>}
          {!!node.boundaries.length && <div className="method-detail-block"><h3>和相近情景怎样区分</h3>{node.boundaries.map((entry) => <div className="knowledge-item" key={entry.scenarioId}>
            <button type="button" className={`knowledge-link${unseen('scenario', entry.scenarioId)}`} onClick={() => openScenario({ kind: 'scenario', id: entry.scenarioId })}><span>{entry.name}</span><ArrowUpRight size={15} aria-hidden="true" /></button>
            <MathMarkdown>{knowledgeMarkdown(entry.how)}</MathMarkdown></div>)}</div>}
          {!!node.children.length && !node.tasks?.length && <div className="method-detail-block"><h3>具体情景</h3>{node.children.map((scenario) => <div className="knowledge-item" key={scenario.id}>
            <button type="button" className={`knowledge-link${unseen('scenario', scenario.id)}`} onClick={() => openScenario({ kind: 'scenario', id: scenario.id })}><span>{scenario.name}</span><ArrowUpRight size={15} aria-hidden="true" /></button>
            <MathMarkdown>{knowledgeMarkdown(scenario.definition)}</MathMarkdown></div>)}</div>}
        </DisclosureSection>}
      </>}
    </main>
  </div>;
}
