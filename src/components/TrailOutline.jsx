import { useAppStore } from '../store/appStore.js';
import { ChevronDown, ChevronRight } from 'lucide-react';
import useHoldToOpen, { HOLD_WAVE_MS } from './useHoldToOpen.js';
import MathMarkdown from './MathMarkdown.jsx';
import { knowledgeMarkdown } from '../core/skeleton/content.js';
import '../styles/scenario-content.css';
import { trailIdentity, trailBranchPath, trailExpansionKey } from '../core/skeleton/trailLocation.js';

// 方法行不套 .trail-title：引导第 6 步用 `.trail-row.trail-title` 定位情景那一行。
// 方法是最小分支，不展开、不显示三角形，也不挂题目条目。
function Branch({ node, onMethod, onScenario, active, parentPath = '' }) {
  const path = trailBranchPath(parentPath, node);
  const key = trailExpansionKey(parentPath, node);
  const open = useAppStore((state) => Boolean(state.preferences.trailExpanded[key]));
  const toggle = useAppStore((state) => state.toggleTrailNode);
  const state = node.mastery?.state;
  const isMethod = node.kind === 'method';
  const isScenario = node.kind === 'scenario';
  // 板块与任务只做结构导航：点击展开、长按进详情。
  const isStructural = node.kind === 'block' || node.kind === 'group';
  // 两态：独立做对过 → mastered；其余（含历史上的 consolidating）都算"做过"。
  const intensity = isStructural ? 'structure' : state === 'mastered' ? 'mastered' : 'exposed';
  // 方法是最小分支：不展开、不显示题目条目，也不显示展开三角形。
  const items = isMethod ? [] : node.children;
  const actionable = !isMethod && items.length > 0;
  // 板块/任务/情景：点击展开，长按进详情；方法：点击直接进方法详情。
  const holdAction = isMethod ? null : (onScenario ? () => onScenario({ id: node.id, kind: node.kind }) : null);
  const hold = useHoldToOpen({ enabled: active && !isMethod && Boolean(holdAction), onOpen: holdAction, onKeyOpen: holdAction });
  const interactive = isMethod ? Boolean(onMethod) : Boolean(onScenario);
  const ariaLabel = isMethod
    ? `查看${node.name}的方法详情`
    : `${actionable ? `${open ? '收起' : '展开'}${node.name}` : node.name}，长按查看详情`;

  return (
    <li className={`trail-node trail-${intensity}`} data-node-key={trailIdentity(node)} data-view-key={path}>
      <div className="trail-row-actions">
        <button type="button"
          className={`trail-row${isMethod ? '' : ' trail-title'}${open ? ' is-open' : ''}`}
          disabled={!actionable && !interactive}
          aria-expanded={isMethod ? undefined : (actionable ? open : undefined)}
          aria-label={ariaLabel}
          {...(isMethod ? {} : hold.handlers)}
          onClick={(event) => {
            if (isMethod) { onMethod?.(node.id); return; }
            // 长按抬手后浏览器仍会补一次 click，先吞掉它再判断真实点击意图。
            if (hold.consumeClick()) { event.preventDefault(); return; }
            if (actionable) toggle(key);
            else if (isScenario) onScenario?.({ id: node.id, kind: 'scenario' });
          }}>
          {!isMethod && hold.charging && <span className="trail-hold-wave" aria-hidden="true" style={{ animationDuration: `${HOLD_WAVE_MS}ms` }} />}
          {isMethod
            ? <span className="trail-arrow-space" aria-hidden="true" />
            : actionable ? open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" /> : <span className="trail-arrow-space" aria-hidden="true" />}
          <span className="trail-label">{node.name}</span>
        </button>
      </div>
      {isMethod && <div className="trail-condition muted"><MathMarkdown>{knowledgeMarkdown(node.whenToPrefer)}</MathMarkdown></div>}
      {!isMethod && open && <ul className="trail-children">
        {items.map((child) => <Branch key={child.id} node={child} onMethod={onMethod} onScenario={onScenario} active={active} parentPath={path} />)}
      </ul>}
    </li>
  );
}

export default function TrailOutline({ nodes, onMethod, onScenario, active = true }) {
  return <ul className="trail-outline">{nodes.map((node) => <Branch key={node.id} node={node} onMethod={onMethod} onScenario={onScenario} active={active} />)}</ul>;
}
