import { useId, useState } from 'react';
import { ChevronDown, ArrowUpRight } from 'lucide-react';
import AnimatedDisclosure from './AnimatedDisclosure.jsx';
import MathMarkdown from './MathMarkdown.jsx';
import { evidenceMarkdown } from './mathContent.js';
import { checkpointLabel } from '../core/chat/integralDecisions.js';
import { crossBlockLabel } from '../core/chat/crossBlockDecisions.js';
import { routePresentation } from '../core/chat/questionRoutes.js';
import { useAppStore } from '../store/appStore.js';
import { retryQuestionRoutes } from '../core/db/database.js';

const actionLabel = action => checkpointLabel(action) ?? crossBlockLabel(action);

// Keep KaTeX and Markdown off the collapsed answer's render path.
function Evidence({ text, note, extra }) {
  const [visible, setVisible] = useState(false);
  return <details className={note ? 'question-route-evidence question-route-note' : 'question-route-evidence'}
    onToggle={event => setVisible(event.currentTarget.open)}>
    <summary>{note ? '解答中还有一步 · ' + note : '解答依据'}</summary>
    {visible && <MathMarkdown>{evidenceMarkdown(text)}</MathMarkdown>}
    {visible && extra?.map((quote,i) => <MathMarkdown key={i}>{evidenceMarkdown(quote)}</MathMarkdown>)}
    {note && <span>这条提示来自解答原文，不会新增足迹。</span>}
  </details>;
}

export default function QuestionRoutePanel({ result, skeleton }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const id = useId();
  if (!result || !skeleton) return null;
  const retry = <button type="button" className="question-route-toggle" disabled={retrying} onClick={async () => {
    setRetrying(true);setError('');
    try {
      const outcome = await retryQuestionRoutes(result.messageId);
      if (!outcome.retried) setError('路径状态已变化，请稍后再试。');
    } catch { setError('暂时无法重新整理，请稍后再试。') }
    finally { setRetrying(false) }
  }}>{retrying ? '正在重新整理…' : '重新整理本题路径'}</button>;
  if (result.pendingQuotes?.length) return <div className="question-route" data-no-area-swipe>
    <button type="button" className="question-route-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      {open ? '收起' : '查看'}解答片段<ChevronDown size={14} className={open ? 'is-open' : ''} aria-hidden="true" />
    </button>
    <AnimatedDisclosure open={open} id={id}>
      <div className="question-route-card question-route-evidence">
        <p>暂未确认对应的知识点。以下摘自本题解答，未新增足迹。</p>
        {open && result.pendingQuotes.map(q => <div key={q.line}>
          {Array.isArray(q.actions) && q.actions.some(actionLabel) && <strong>{q.actions.map(actionLabel).filter(Boolean).join(' · ')}</strong>}
          <MathMarkdown>{evidenceMarkdown(q.evidence)}</MathMarkdown>
        </div>)}
        {retry}
        {error && <p role="alert">{error}</p>}
      </div>
    </AnimatedDisclosure>
  </div>;
  if (!result.routes?.length) return <div className="question-route question-route-status">
    {result.status === 'failed' || result.stalled || (result.status === 'done' && result.recovery)
      ? retry : <span>{result.status === 'done' ? '尚未匹配本题路径' : '本题路径整理中…'}</span>}
    {error && <span>{error}</span>}
  </div>;
  const ordered = result.ordered;
  const presentations = result.routes.map(route => routePresentation(route, skeleton, ordered));
  const hasChain = ordered && presentations.some(presentation => presentation.paths.some(path =>
    path.stages.length > 1 || path.stages.some(stage => stage.operations?.length > 1)));
  return <div className="question-route" data-no-area-swipe>
    <button type="button" className="question-route-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      {open ? '收起' : '查看'}本题{hasChain ? '路径' : ordered ? '情景' : '涉及知识'}<ChevronDown size={14} className={open ? 'is-open' : ''} aria-hidden="true" />
    </button>
    <AnimatedDisclosure open={open} id={id}>
      <div className="question-route-card">
        {result.routes.map((route, routeIndex) => <section className="question-route-group" key={route.question_index}>
          {result.routes.length > 1 && <h3>第 {route.question_index} 题</h3>}
          {presentations[routeIndex].paths.map((path, pathIndex) => <div className="question-route-solution" key={pathIndex}>
            {presentations[routeIndex].paths.length > 1 && <h4>解法 {pathIndex + 1}</h4>}
            <ol className={ordered && path.stages.length > 1 ? 'question-route-steps' : 'question-route-related'}
              aria-label={ordered && path.stages.length > 1 ? '本题路径' : '本题情景'}>
              {path.stages.map((item, index) => <li key={`${item.scenarioId}:${index}`}>
                <span>{item.scenario}</span>{item.operations?.length > 0 ? <ol className="question-route-operations" aria-label={item.operations.length > 1 ? '本情景内的操作顺序' : '本情景中的操作'}>
                  {item.operations.map((operation, operationIndex) => <li key={operationIndex}>
                    <span className={operation.method ? 'question-route-method' : 'question-route-method is-unmatched'}>{operation.action || operation.method || '系统未收录此动作'}</span>
                    {operation.action && <span className="question-route-method">{operation.method}</span>}
                    {operation.evidence && <Evidence text={operation.evidence} extra={operation.extraEvidence} />}
                    {operation.note && <Evidence text={operation.note.evidence} note={operation.note.label} />}
                  </li>)}
                </ol> : item.methods.length > 0 && (presentations[routeIndex].kind === 'single'
                  ? <ul className="question-route-method-tree" aria-label="本题记录的方法，未单独标注先后">{item.methods.map(method => <li key={method}>{method}</li>)}</ul>
                  : <span className="question-route-method">{item.methods.join(' / ')}</span>)}
              </li>)}
            </ol>
          </div>)}
          <button type="button" className="question-route-locate" onClick={async () => {
            setError('');
            try { await useAppStore.getState().locateQuestionRoute(route, result.messageId) }
            catch { setError('暂时无法定位，请重试。') }
          }}>在足迹中定位<ArrowUpRight size={14} aria-hidden="true" /></button>
        </section>)}
        {result.recovery && <div className="question-route-status">路径输出被截断，已保留涉及的知识。{retry}</div>}
        {error && <p className="muted">{error}</p>}
      </div>
    </AnimatedDisclosure>
  </div>;
}
