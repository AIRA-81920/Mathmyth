import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useAppStore } from '../store/appStore.js';
import { clearPendingGuide } from '../core/onboarding/questionPool.js';

// 只跑一次的标记放在 localStorage：它属于"这台设备的界面状态"，
// 不该进数据库、也不该跟着备份跑到另一台机器上。
// 跳过和看完分开记：两个状态都停止主动重复引导，但含义不同，将来要靠它
// 决定"是不是该换个时机再带一次"。
const KEY = 'mathmyth.tour.v2';
// 上一版是 7 步讲解（v1）。已经跑过旧版的人不再被新版推一遍：
// 新版只对"刚配置完、第一次进来"的人生效，其他人从设置里重看。
const LEGACY_KEY = 'mathmyth.tour.v1';

export const tourStatus = () => {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return localStorage.getItem(LEGACY_KEY) === 'done' ? 'done' : null;
    const value = JSON.parse(raw);
    return value?.status === 'done' || value?.status === 'skipped' ? value.status : null;
  } catch { return 'done'; /* 隐私模式下读不到偏好：当作已经看过，不打扰 */ }
};
export const tourDone = () => tourStatus() !== null;
export const resetTour = () => {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(LEGACY_KEY);
  } catch { /* 隐私模式：跳过即可 */ }
};
const markTour = (status) => {
  try { localStorage.setItem(KEY, JSON.stringify({ version: 2, status, at: Date.now() })); } catch { /* 同上 */ }
};

const state = () => useAppStore.getState();
const messages = () => state().conversations.find((one) => one.id === state().currentConversationId)?.messages ?? [];
const userCount = () => messages().filter((message) => message.role === 'user').length;

// 引导只讲"不教就会漏掉核心价值"的四件事：发题、看路径、放进足迹、看懂足迹的链。
// 设置页、附件、收藏、版本、色温这些要么通用、要么低频，一律不再进入首启。
// 每一步都带 area：用户滑去别的分区时，提示自动静默，不追着他跑。
const STEPS = [
  {
    id: 'send', kind: 'action', area: 'ask', target: '.composer .send-button', place: 'above',
    title: '把这道示例题发出去',
    body: '输入框里已经放好一道题，点右边的发送就行。',
    plain: { body: '先发一道你自己的题，我们边走边看。' },
    waiting: '点右下角的发送按钮，这道示例题就发出去了。',
    pill: '发一道示例题',
    done: (base) => userCount() > base.users || state().streamingCount > 0,
  },
  {
    // 气泡放上方：路径卡片是往下长的，气泡压在下方正好盖住下一步的按钮。
    id: 'routes', kind: 'action', area: 'ask', target: '.answer-learning .question-route-toggle', place: 'above',
    title: '答案下面这一条，是这道题的路径',
    body: '它把这题归进一个情景，再往下串方法。点开看看。',
    waiting: '答案写完这里会多出「查看本题路径」，到时候点开就行。',
    pill: '答案写完，点开本题路径',
    done: () => Boolean(document.querySelector('.answer-learning .question-route-toggle[aria-expanded="true"]')),
  },
  {
    id: 'locate', kind: 'action', area: 'ask', target: '.question-route-locate',
    title: '把它放进足迹',
    body: '点这个，这道题走过的路就记进足迹，以后还能找回来。',
    pill: '把这道题放进足迹',
    done: (base) => state().activeArea === 'trail' && Boolean(state().trailFocus) && state().trailFocus !== base.trailFocus,
  },
  {
    // 用户点「在足迹中定位」后已经站在足迹页了，这一步只补一句心智模型。
    id: 'trail', kind: 'note', area: 'trail', target: '.trail-outline', place: 'below',
    title: '足迹是长出来的，不是搜出来的',
    body: '一个情景往下接方法，方法再落到新的情景。复习就从这条链上找。',
    note: '引导到这里就结束了——刚才那道题和它的记录会被清掉。',
    pill: '足迹是怎么长出来的',
  },
];

const PAD = 8;
const CALLOUT_WIDTH = 300;
const CALLOUT_GAP = 12;
// 目标 8 秒没等到、用户也没动手，就把气泡缩成底部胶囊：
// 不挡内容、不拦操作，等目标真的出现或用户点它时再展开。
const COLLAPSE_MS = 8000;
// 整段引导最多陪 5 分钟。再久就是用户自己干别的去了，
// 留着提示反而变成幽灵，也会把示例会话一直挂在历史里。
const EXPIRE_MS = 5 * 60 * 1000;

function targetOf(step) {
  if (!step?.target) return null;
  return document.querySelector(step.target);
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

// 气泡绝不许压在它正指的那个控件上：.tour-callout 是 pointer-events: auto，
// 压上去就等于把那一步的按钮吃掉。先按每步声明的方向放，放不下就换另一边，
// 两边都压着目标时选压得少的。
function placeCallout(ring, height, viewport, prefer) {
  const maxLeft = Math.max(12, viewport.width - CALLOUT_WIDTH - 12);
  const maxTop = Math.max(12, viewport.height - height - 12);
  if (!ring) return { left: clamp(viewport.width / 2 - CALLOUT_WIDTH / 2, 12, maxLeft), top: clamp(viewport.height / 2 - height / 2, 12, maxTop) };
  const left = clamp(ring.left + ring.width / 2 - CALLOUT_WIDTH / 2, 12, maxLeft);
  const below = { left, top: clamp(ring.top + ring.height + CALLOUT_GAP, 12, maxTop) };
  const above = { left, top: clamp(ring.top - height - CALLOUT_GAP, 12, maxTop) };
  const covers = (spot) => spot.left < ring.left + ring.width && spot.left + CALLOUT_WIDTH > ring.left
    && spot.top < ring.top + ring.height && spot.top + height > ring.top;
  const order = prefer === 'above' ? [above, below] : [below, above];
  const fits = order.find((spot) => !covers(spot));
  if (fits) return fits;
  const overlap = (spot) => Math.max(0, Math.min(spot.top + height, ring.top + ring.height) - Math.max(spot.top, ring.top));
  return overlap(above) <= overlap(below) ? above : below;
}

function boxOf(element) {
  if (!element) return null;
  const box = element.getBoundingClientRect();
  if (!box.width && !box.height) return null;
  return { x: box.left, y: box.top, w: box.width, h: box.height };
}

export default function AppTour({ onDone, startAt = 0 }) {
  const [index, setIndex] = useState(startAt);
  const [rect, setRect] = useState(null);
  // 用户当前所在分区。引导只在"这一步所属的分区"里出现，
  // 他滑去别处就静默，回来再接着显示——绝不把人拽回来。
  const [area, setArea] = useState(() => state().activeArea);
  const [collapsed, setCollapsed] = useState(false);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  // 目标在不在页面里、滚动之后会不会变，都得跟着走，所以把"当前步骤"放进 ref：
  // 轮询和订阅回调里读到的必须是最新值。
  const indexRef = useRef(startAt);
  indexRef.current = index;
  // 每一步最多滚 3 次：一次可能落在"页面还在长高"的中间态，滚完目标仍在遮挡里。
  const scrollTriesRef = useRef({ index: -1, count: 0 });
  const calloutRef = useRef(null);
  const [calloutHeight, setCalloutHeight] = useState(200);
  const advanceGuard = useRef(0);
  const finishedRef = useRef(false);

  const step = STEPS[index];
  const inArea = area === step.area;

  // 引导开始那一刻的基线：只认"这次引导之后发生的事"。
  // 否则从设置里重看引导时，历史会话里早就有用户消息，第一步会瞬间跳过。
  const baseline = useRef({ users: userCount(), trailFocus: state().trailFocus });
  const guidedRef = useRef(Boolean(state().guidedComposer));
  const guidedIdRef = useRef(state().currentConversationId);

  // 目标可能在折叠线以下，也可能要等回答写完才挂出来。测量和事件判定放在
  // 同一条 160ms 的循环里，才不会出现"该亮的地方一直不亮，用户只能自己猜着点"。
  const measure = useCallback(() => {
    const current = STEPS[indexRef.current];
    // 不在这一步的分区就别测、也别滚：用户正在别处操作，动他的视口很粗暴。
    if (state().activeArea !== current?.area) { setRect(null); return; }
    const element = targetOf(current);
    const box = boxOf(element);
    if (!box) { setRect(null); return; }
    // 输入框是常驻在底部的：目标落在它后面等于看不见，所以可用区要把它减掉。
    const composer = document.querySelector('.composer');
    const panel = document.querySelector('#attachment-panel.is-open');
    const composerHeight = (composer ? composer.getBoundingClientRect().height : 0)
      + (panel ? panel.getBoundingClientRect().height : 0);
    const usableBottom = window.innerHeight - Math.min(composerHeight, window.innerHeight * .5) - 12;
    const outside = box.y < 64 || box.y + box.h > usableBottom;
    const tries = scrollTriesRef.current;
    if (tries.index !== indexRef.current) { tries.index = indexRef.current; tries.count = 0; }
    if (outside && tries.count < 3) {
      tries.count += 1;
      element.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
    // 位置没变就保持同一个对象：每帧都造一个新 rect 会让气泡每帧重排一次。
    setRect((prev) => prev && Math.abs(prev.x - box.x) < .5 && Math.abs(prev.y - box.y) < .5
      && Math.abs(prev.w - box.w) < .5 && Math.abs(prev.h - box.h) < .5 ? prev : box);
  }, []);

  useEffect(() => {
    measure();
    const onResize = () => { setViewport({ width: window.innerWidth, height: window.innerHeight }); measure(); };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.removeEventListener('scroll', measure, true);
    };
  }, [measure]);

  useEffect(() => { scrollTriesRef.current = { index: -1, count: 0 }; }, [index]);
  useEffect(() => { if (calloutRef.current) setCalloutHeight(calloutRef.current.offsetHeight || 200); }, [index, rect]);

  // 8 秒没动作就缩成胶囊。目标从"不存在"变成"存在"时重新计时，
  // 这样"答案写完、路径刚出现"不会立刻被收掉。
  const hasTarget = Boolean(rect);
  useEffect(() => {
    setCollapsed(false);
    const timer = setTimeout(() => setCollapsed(true), COLLAPSE_MS);
    return () => clearTimeout(timer);
  }, [index, hasTarget]);

  // onDone 是父组件里的一次性回调（每次渲染都是新函数）。放进 ref 里存着，
  // finish / advance 才是稳定引用；否则每次父组件渲染都会重装一遍事件轮询。
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const finish = useCallback((status) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    try { STEPS[indexRef.current]?.leave?.(); } catch { /* 收尾失败不该拦住结束 */ }
    markTour(status);
    clearPendingGuide();
    const guidedId = guidedIdRef.current;
    const wasGuided = guidedRef.current;
    state().setGuidedComposer(null);
    // 预置题的文本留在输入框里的话，引导结束它就成了"用户自己写了一半的草稿"，
    // 一不小心会被当成他的问题发出去。锁一解开就一起清掉。
    if (guidedId) state().setChatDraft(guidedId, '');
    onDoneRef.current?.();
    if (!wasGuided || !guidedId) return;
    // 引导是"真实使用"：这道题的会话、本题路径和练习卡都真写进了库，
    // 所以收尾必须真的删掉——不删就等于把一个练习用的对话塞进了历史。
    // 但不能在设置页里删：删会话会顺手新建一个会话、把路由拉回问答区。
    // 所以最多等 14 秒（用户从设置页回来通常够用），超时就放弃删除，
    // 绝不无限轮询、也绝不越等越久。
    let tries = 0;
    const remove = () => {
      if (useAppStore.getState().route !== 'main') {
        if (++tries < 20) setTimeout(remove, 700);
        return;
      }
      // deep=true：这次引导产生的练习记录也一起删掉，
      // 否则"引导里做对一道题"会留在真实学习记录里。
      Promise.resolve(useAppStore.getState().deleteConversation(guidedId, true, true)).catch(() => {})
        // 会话没了，指着它的"回到题目"焦点也要一起清掉，否则足迹顶上会留一颗
        // 点不动、也回不去的按钮。
        .then(() => useAppStore.setState({ trailFocus: null, questionFocus: null }))
        .catch(() => {});
    };
    remove();
  }, []);

  const advance = useCallback(() => {
    // 一次事件只能推进一步：订阅回调和轮询可能在同一帧里都判定为"完成"。
    const now = Date.now();
    if (now - advanceGuard.current < 240) return;
    advanceGuard.current = now;
    if (indexRef.current >= STEPS.length - 1) { finish('done'); return; }
    try { STEPS[indexRef.current]?.leave?.(); } catch { /* 收拾失败也继续 */ }
    setCollapsed(false);
    setIndex(indexRef.current + 1);
  }, [finish]);

  // 整段引导的超时：用户自己去用了，就不再打扰他。
  // 走 finish 而不是只清 guidedComposer：标记要落下、示例会话也要跟着删。
  useEffect(() => {
    const timer = setTimeout(() => finish('skipped'), EXPIRE_MS);
    return () => clearTimeout(timer);
  }, [index, finish]);

  // 事件驱动：不是"用户点了下一步"，而是"真实状态满足了才走"。
  // 但它只是三条推进路径之一：用户也可以点「知道了」直接过，
  // 或者干脆不管——8 秒后提示自己缩成胶囊，不挡任何操作。
  useEffect(() => {
    const check = () => {
      measure();
      const nextArea = state().activeArea;
      setArea((prev) => (prev === nextArea ? prev : nextArea));
      const current = STEPS[indexRef.current];
      if (!current?.done) return;
      let done = false;
      try { done = current.done(baseline.current); } catch { done = false; }
      if (done) advance();
    };
    check();
    const timer = setInterval(check, 160);
    const unsubscribe = useAppStore.subscribe(check);
    return () => { clearInterval(timer); unsubscribe(); };
  }, [advance, measure]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); finish('skipped'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finish]);

  // 不在这一步的分区：整个引导静默（不是结束），等用户自己滑回来。
  if (!inArea) return null;

  const ring = rect ? { left: rect.x - PAD, top: rect.y - PAD, width: rect.w + PAD * 2, height: rect.h + PAD * 2 } : null;
  const plain = guidedRef.current ? null : step.plain;
  const waiting = !rect && step.waiting;
  const bodyText = waiting ? step.waiting : (plain?.body ?? step.body);
  const noteText = plain?.note ?? step.note;
  const placement = placeCallout(ring, calloutHeight, viewport, step.place);
  const last = index >= STEPS.length - 1;

  return <div className="tour-root">
    {/* 只有一圈描边 + 四周压暗（box-shadow 铺满屏幕），整层 pointer-events: none。
        这样视觉上仍然聚焦目标，但页面任何地方都能点、能滑——不拦路。 */}
    {ring && <div className="tour-ring" style={ring} aria-hidden="true" />}

    {collapsed
      ? <div className="tour-pill">
        <button type="button" className="tour-pill-main" onClick={() => setCollapsed(false)}>
          <span>{step.pill || step.title}</span>
        </button>
        <button type="button" className="tour-pill-close" aria-label="结束引导" onClick={() => finish('skipped')}><X size={14} aria-hidden="true" /></button>
      </div>
      : <div className="tour-callout" ref={calloutRef} role="dialog" aria-labelledby="tour-title" style={placement}>
        <div className="tour-head">
          <p className="tour-progress">第 {index + 1} / {STEPS.length} 步</p>
          <button type="button" className="tour-close" aria-label="结束引导" onClick={() => finish('skipped')}><X size={15} aria-hidden="true" /></button>
        </div>
        <h2 id="tour-title">{step.title}</h2>
        <p className="tour-body">{bodyText}</p>
        {noteText && <p className="tour-note">{noteText}</p>}
        <div className="tour-actions">
          <span className="tour-hint muted">
            {rect ? '点一下高亮的控件，或者直接点右边。' : '等它出现，或者直接点右边。'}
          </span>
          <button type="button" className="button button-primary" onClick={advance}>{last ? '完成' : '知道了'}</button>
        </div>
      </div>}
  </div>;
}
