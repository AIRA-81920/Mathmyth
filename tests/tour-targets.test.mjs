import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('引导只指向核心链路上的真实控件', async () => {
  const tour = await read('../src/components/AppTour.jsx');
  const ask = await read('../src/pages/Ask.jsx');
  const routePanel = await read('../src/components/QuestionRoutePanel.jsx');
  const outline = await read('../src/components/TrailOutline.jsx');
  const sources = [ask, routePanel, outline].join('\n');

  const targets = [...tour.matchAll(/target: '([^']+)'/g)].map((match) => match[1]);
  assert.equal(targets.length, 4, '首启只保留四步');

  // 每个选择器依赖的标记必须真的在源码里，改 aria-label / class 就会让这一步失效。
  const dependencies = [
    ['.composer .send-button', 'className="composer"'],
    ['.answer-learning .question-route-toggle', 'question-route-toggle'],
    ['.question-route-locate', 'question-route-locate'],
    ['.trail-outline', 'trail-outline'],
  ];
  for (const [selector, token] of dependencies) {
    assert.ok(targets.includes(selector), '引导里少了这一步：' + selector);
    assert.ok(sources.includes(token), selector + ' 依赖的标记找不到了：' + token);
  }

  // 设置页、附件、抽屉、色温这些低频或通用的东西不再进入首启。
  for (const gone of ['添加附件', 'drawer-settings', 'settings-about-summary', 'data-theme-value']) {
    assert.equal(tour.includes(gone), false, '首启不该再讲：' + gone);
  }
});

test('推进有三条路：事件、知道了、自动收起，且绝不拦点击', async () => {
  const tour = await read('../src/components/AppTour.jsx');
  const css = await read('../src/styles/app.css');

  // 只剩三个"动手"节点：发题、看路径、放进足迹。
  const blocks = tour.split(/\n  \{\n/).slice(1);
  const actions = blocks.filter((block) => block.includes("kind: 'action'"));
  assert.equal(actions.length, 3, '动作步只该剩三个');
  for (const block of actions) assert.match(block, /done: \(/, '动手节点缺少事件判据');

  // 事件仍是主推进源，但它不再是唯一出路。
  assert.match(tour, /setInterval\(check/);
  assert.match(tour, /useAppStore\.subscribe\(check\)/);
  assert.match(tour, /done = current\.done\(baseline\.current\)/, '事件判据仍是主推进源');

  // 每步都能直接点「知道了」过去，最后一步收尾。
  assert.match(tour, /\{last \? '完成' : '知道了'\}/, '每步都要有直接向前的出口');
  // 右上角 × 结束整段，不再藏在左下角小字里。
  assert.match(tour, /aria-label="结束引导"/);
  // 8 秒没动作缩成胶囊：不挡内容、不拦操作。
  assert.match(tour, /COLLAPSE_MS = 8000/);
  assert.match(tour, /className="tour-pill"/);

  // 整屏挡板彻底消失：聚光改由 box-shadow 画，根节点完全不接点击。
  assert.equal(tour.includes('tour-mask'), false, '不许再用整屏挡板');
  assert.equal(css.includes('.tour-mask'), false, '挡板样式要一起删掉');
  assert.match(css, /\.tour-root \{ position: fixed; inset: 0; z-index: 90; pointer-events: none; \}/);
  assert.match(css, /0 0 0 9999px var\(--tour-scrim\)/, '暗角要用不拦点击的 box-shadow');

  // 用户滑去别的分区就静默，绝不把人拽回来。
  assert.match(tour, /if \(!inArea\) return null/);
  assert.match(tour, /activeArea !== current\?\.area/);
});

test('跳过与看完分开记，重看入口仍然可用', async () => {
  const tour = await read('../src/components/AppTour.jsx');
  const app = await read('../src/app/App.jsx');
  const settings = await read('../src/pages/Settings.jsx');
  assert.match(tour, /const KEY = 'mathmyth\.tour\.v2'/);
  assert.match(tour, /status === 'done' \|\| value\?\.status === 'skipped'/);
  assert.match(tour, /finish\('skipped'\)/);
  assert.match(tour, /finish\('done'\)/);
  assert.match(app, /if \(route !== 'main' \|\| !onboarded \|\| !storageInitialized \|\| tourDone\(\)\) return/);
  assert.match(app, /window\.addEventListener\('mathmyth:tour', replay\)/);
  // 重看引导也要把题填好、回到问答区，不能让人对着空输入框
  assert.match(app, /const replay = \(\) => \{ resetTour\(\); primeTour\(\); setTourStart\(0\); setTourOpen\(true\) \}/);
  assert.match(settings, /resetTour\(\); closeSettings\(\); window\.dispatchEvent\(new Event\('mathmyth:tour'\)\)/);
  assert.match(settings, /重新观看使用引导/);
});

test('引导被打断后能接上，且不会无限等待', async () => {
  const tour = await read('../src/components/AppTour.jsx');
  const app = await read('../src/app/App.jsx');
  const actions = await read('../src/store/tourActions.js');
  const pool = await read('../src/core/onboarding/questionPool.js');
  // 记下"这次引导发的是哪道题"
  assert.match(pool, /localStorage\.setItem\(PENDING_KEY/);
  assert.match(actions, /writePendingGuide\(question\)/);
  // 下次进来：库里已经有这条用户消息，就从"看路径"接着走，不逼人重发
  assert.match(app, /readPendingGuide\(\)/);
  assert.match(app, /message\.content === pending\.question/);
  assert.match(app, /setTourStart\(sent \? 1 : 0\)/);
  assert.match(tour, /startAt = 0/);
  assert.match(tour, /clearPendingGuide\(\)/);
  // 目标长期不出现：气泡先缩胶囊，整段最多陪 5 分钟。
  assert.match(tour, /EXPIRE_MS = 5 \* 60 \* 1000/);
  assert.match(tour, /setTimeout\(\(\) => finish\('skipped'\), EXPIRE_MS\)/);
  assert.equal(tour.includes('setStalled'), false, '旧版的 30 秒兜底文案已废弃');
});

test('引导是真实使用：预置题面、默认开思考、结束时删掉这次的数据', async () => {
  const tour = await read('../src/components/AppTour.jsx');
  const onboarding = await read('../src/pages/Onboarding.jsx');
  const ask = await read('../src/pages/Ask.jsx');
  const store = await read('../src/store/appStore.js');
  const pool = await read('../src/core/onboarding/questionPool.js');
  const actions = await read('../src/store/tourActions.js');

  // 题池分学科，且题面是固定的（不靠 AI 现编）
  assert.match(pool, /advanced: \[/);
  assert.match(pool, /high_school: \[/);
  assert.match(pool, /export function pickTourQuestion/);
  assert.ok((pool.match(/question:/g) ?? []).length >= 6, '两个学科各要有几道验证过的题');

  // 首启：主题可选；开场（预置题 + 思考开 + 新会话）只有一处实现
  assert.match(onboarding, /ThemeSettings/);
  assert.match(onboarding, /import \{ primeTour \} from '..\/store\/tourActions.js'/);
  assert.match(onboarding, /primeTour\(\)/);
  assert.match(actions, /pickTourQuestion\(fresh\.preferences\?\.subject\)/);
  assert.match(actions, /fresh\.setAnswerThinking\('enabled'\)/);
  assert.match(actions, /setGuidedComposer\(question, fresh\.currentConversationId\)/);
  assert.match(actions, /newConversation\(\)/, '开场必须开一个新会话：引导结束要整段删掉');
  assert.match(actions, /writePendingGuide\(question\)/);

  // 输入框锁住预置题，发送后解锁
  assert.match(ask, /readOnly=\{lockedComposer\}/);
  assert.match(ask, /setGuidedComposer\(null\)/);
  assert.match(store, /setGuidedComposer: \(text, conversationId\) =>/);

  // 收尾把这次引导写进去的数据删干净（deep：连掌握度一起），并把预置题的草稿清掉
  assert.match(tour, /deleteConversation\(guidedId, true, true\)/);
  assert.match(tour, /setChatDraft\(guidedId, ''\)/);
});

test('收尾删会话有上限，不会无限轮询', async () => {
  const tour = await read('../src/components/AppTour.jsx');
  assert.match(tour, /if \(\+\+tries < 20\) setTimeout\(remove, 700\)/);
});

test('练习页入口有一次性提示，两个学科共用', async () => {
  const practice = await read('../src/pages/Practice.jsx');
  const css = await read('../src/styles/app.css');
  assert.match(practice, /PRACTICE_TIP_KEY = 'mathmyth\.tip\.practice\.v1'/);
  assert.match(practice, /function PracticeTip\(\)/);
  assert.match(practice, /<PracticeTip \/>/);
  assert.match(css, /\.practice-tip/);
});

test('回答期间允许准备下一问：附件与思考开关不再被 busy 拦住', async () => {
  const ask = await read('../src/pages/Ask.jsx');
  assert.match(ask, /disabled=\{blocked \|\| Boolean\(writing\)\} aria-label="添加附件"/);
  assert.match(ask, /disabled=\{!thinking\.switchable \|\| blocked\}/);
  // 发送仍然拦住：回答中点不到第二条发送
  assert.match(ask, /\{busy \? <button key="stop"/);
});

test('附件面板只因用户动手才关闭，不因输入框拿到焦点就收起', async () => {
  const ask = await read('../src/pages/Ask.jsx');
  // 系统权限弹窗回来时 WebView 可能把焦点还给输入框：按 focus 关面板会把刚打开的
  // 图片面板收掉（4.3.2 实机反馈：同意权限后面板自己没了）。改成真实按下的动作。
  assert.equal(ask.includes('onFocus={() => setPickerOpen(false)}'), false, '不许按 focus 关附件面板');
  assert.match(ask, /onPointerDown=\{\(\) => setPickerOpen\(false\)\}/);
  assert.match(ask, /aria-label="关闭附件面板"/);
});

test('主题控件只有一份实现，首启与设置共用', async () => {
  const settings = await read('../src/pages/Settings.jsx');
  const onboarding = await read('../src/pages/Onboarding.jsx');
  const theme = await read('../src/components/ThemeSettings.jsx');
  assert.match(settings, /import ThemeSettings from '\.\.\/components\/ThemeSettings\.jsx'/);
  assert.match(onboarding, /import ThemeSettings from '\.\.\/components\/ThemeSettings\.jsx'/);
  assert.match(theme, /export default function ThemeSettings/);
  // 长按「浅色」调色温是设置页的能力：控件本身仍然要存在（不再由首启引导去教）
  assert.match(theme, /data-theme-value=\{value\}/);
  assert.match(theme, /light-temperature-dialog/);
});

test('气泡不许盖住这一步的目标，脚本从不替用户点目标', async () => {
  const tour = await read('../src/components/AppTour.jsx');
  // 位置算法必须带"压没压住目标"的判定，而不是简单的上/下二选一。
  assert.match(tour, /function placeCallout\(ring, height, viewport, prefer\)/);
  assert.match(tour, /const covers = \(spot\) =>/);
  assert.match(tour, /placeCallout\(ring, calloutHeight, viewport, step\.place\)/);
  // 点开之后往下长内容的步骤（本题路径），气泡固定放上方。
  const blocks = tour.split(/\n  \{\n/).slice(1);
  const routes = blocks.find((entry) => entry.includes("id: 'routes'"));
  assert.ok(routes, '找不到本题路径这一步');
  assert.match(routes, /place: 'above'/, '路径卡往下长，气泡得放上方');
  // 引导绝不替用户点这一步的目标控件。
  assert.equal(/targetOf\(step\)[^;]*\.click\(/.test(tour), false, '引导不允许替用户点目标控件');
  // 推进与跳过都要收掉上一步留下的浮层。
  assert.match(tour, /STEPS\[indexRef\.current\]\?\.leave\?\.\(\)/, '推进与跳过都要收掉上一步的浮层');
});
