import { annotateIntegralPath, decisionLabel } from './integralDecisions.js';
import { singleAnswerSegments } from './answerSegments.js';
import { zeroSolutionFinding, zeroSolutionLabel } from './explicitDecisions.js';
import { publicEvidenceMatcher, questionSections } from './routeEvidence.js';

const isSeparation = step => step.scenario_id === 'S.ode.separable' && step.method_id === 'M.separation_of_variables';

// Route labels are always resolved from canonical knowledge IDs by the UI.
export function validateQuestionRoutes(routes, encounters, source) {
  if (routes == null) return [];
  if (!Array.isArray(routes) || routes.length > 12) throw new Error('本题路径分组无效。');
  // 路径只能挂到「这条回答对应的用户消息」或「被判定为数学题的原题消息」上。
  // context 里其余用户消息属于别的对话轮次，不该被当成这道题的原题。
  const users = new Set([source.userMessageId, ...(source.questionMessages ?? []).map(m => m.messageId)].filter(Boolean));
  // 路径挂到哪道题，证据就只能来自那道题自己的解答。
  // 当前回答属于 source.userMessageId；追问时原题的解答随任务存在 source.answers 里。
  // 早先把 context 里所有历史回答都算作证据来源，会让一道题的路径引用另一道题的解法。
  const answerByUser = new Map((source.answers ?? []).filter(a => a?.userMessageId && typeof a.content === 'string')
    .map(a => [a.userMessageId, a]));
  const edges = new Set(encounters.map(e => `${e.scenario_id}:${e.method_id ?? ''}`));
  const seen = new Set();
  return routes.map((route, routeIndex) => {
    const anchor = route.user_message_id;
    if (!users.has(anchor) || !Number.isInteger(route.question_index) || route.question_index < 1 || route.question_index > 12) throw new Error('本题路径来源无效。');
    const key = `${anchor}:${route.question_index}`;
    if (seen.has(key)) throw new Error('本题路径重复。');
    seen.add(key);
    // 这条路径的证据范围：它声称归属的那道题的解答，加上当前这条回答。
    // 追问时 AI 返回该题更新后的完整 paths，原题步骤的证据在原题回答里、新增步骤的证据在当前回答里，
    // 两者都要认；而 context 里别的题的回答一律不算，避免一道题的路径引用另一道题的解法。
    const answers = [{ id: source.answerMessageId, content: source.answer }];
    const original = answerByUser.get(anchor);
    if (anchor !== source.userMessageId && original) answers.push({ id: original.messageId, content: original.content });
    const publicAnswers = answers.filter(a => typeof a.content === 'string').flatMap(a => {
      const sections = questionSections(a.content);
      if (!sections) return [a];
      const section = sections.get(route.question_index);
      return section ? [{ id: a.id, offset: section.start, content: a.content.slice(section.start, section.end) }] : [];
    });
    const matchEvidence = publicEvidenceMatcher(publicAnswers.map(a => a.content));
    function validateSteps(steps, pathIndex = 0) {
      if (!Array.isArray(steps) || !steps.length || steps.length > 16) throw new Error('本题路径步骤无效。');
      return steps.map((step, stepIndex) => {
        const supplied = typeof step?.evidence === 'string' ? step.evidence.trim() : '';
        const evidence = matchEvidence(supplied);
        const edgePresent = Boolean(step && edges.has(`${step.scenario_id}:${step.method_id ?? ''}`));
        if (!edgePresent || !evidence) throw Object.assign(new Error('本题路径缺少解答依据。'), {
          location: { routeIndex, pathIndex, stepIndex, edgePresent, evidenceMatched: Boolean(evidence), evidenceLength: supplied.length },
        });
        return { scenario_id: step.scenario_id, method_id: step.method_id ?? null, evidence };
      });
    }
    if (route.paths != null) {
      if (!Array.isArray(route.paths) || !route.paths.length || route.paths.length > 6) throw new Error('并列解法无效。');
      const paths = route.paths.map((path, pathIndex) => annotateIntegralPath(validateSteps(path?.steps, pathIndex), publicAnswers));
      const [first] = paths;
      if (routes.length === 1 && route.question_index === 1 && paths.length === 1 &&
          first.steps.every(isSeparation)) {
        const finding = zeroSolutionFinding(singleAnswerSegments(source), first.steps, source);
        if (finding) first.audit = { version: 1, findings: [finding] };
      }
      return { user_message_id: anchor, question_index: route.question_index, steps: paths[0].steps, paths };
    }
    return { user_message_id: anchor, question_index: route.question_index, steps: validateSteps(route.steps) };
  });
}

export function routePaths(route) {
  return route?.paths?.length ? route.paths : [{ steps: route?.steps ?? [] }];
}

export function routeScenarioIds(route) {
  return [...new Set(routePaths(route).flatMap(path => path.steps.map(step => step.scenario_id)))];
}

// Repeated use of one Fourier method can have different purposes. These
// captions describe the original excerpt; they never change a route ID.
function fourierCaption(step) {
  const text = step.evidence ?? '';
  if (/未用|无需|没有|不用|不能|错误|反例|另一种|备选/.test(text)) return;
  if (/端点|跳跃/.test(text) && /级数和|收敛/.test(text)) return '判断端点处的级数和';
  if (/周期延拓/.test(text)) return '作周期延拓';
  if (/[奇偶]函数/.test(text) && /[ab]_\{?[0n]\}?\s*=\s*0/.test(text)) return '用奇偶性确定零系数';
  if (/\\sum|∑/.test(text)) return '写出傅里叶级数';
  if (/b_\{?n\}?\s*=/.test(text)) return '求正弦系数';
  if (/a_\{?n\}?\s*=/.test(text)) return '求余弦系数';
}

export function routePresentation(route, skeleton, ordered = true) {
  // Only explicit paths establish the order of operations within one scene.
  // Older method lists remain associations, even when only one scene appears.
  const explicitPaths = ordered && Array.isArray(route.paths) && route.paths.length > 0;
  const paths = routePaths(route).map(path => {
    const stages = [];
    const hasProduct = explicitPaths && skeleton.subject === 'advanced' &&
      path.steps.some(s => s.method_id === 'M.trig_product_to_sum');
    for (const [index, step] of path.steps.entries()) {
      const scenario = skeleton.scenarioById.get(step.scenario_id);
      if (!scenario) continue;
      const method = step.method_id && skeleton.methodById.get(step.method_id);
      let stage = stages.at(-1);
      if (!stage || stage.scenarioId !== step.scenario_id) {
        stage = { scenarioId: step.scenario_id, scenario: scenario.name, methods: [],
          ...(explicitPaths ? { operations: [] } : {}) };stages.push(stage);
      }
      if (method && !stage.methods.includes(method.name)) stage.methods.push(method.name);
      if (explicitPaths) {
        const pilot = skeleton.subject !== 'high_school' && step.scenario_id.startsWith('S.indefint.');
        const label = hasProduct && step.method_id === 'M.fourier_series_expansion'
          ? fourierCaption(step) : pilot && step.method_id === 'M.add_subtract_split' && decisionLabel(step.action);
        const noteLabel = pilot ? decisionLabel : isSeparation(step) && zeroSolutionLabel;
        const note = noteLabel && path.audit?.version === 1 && Array.isArray(path.audit.findings)
          && path.audit.findings.find(f => f?.afterStep === index && noteLabel(f.action) && typeof f.evidence === 'string');
        if (index && isSeparation(step) && stage.operations[0]?.note && path.steps.every(isSeparation)) {
          const primary = stage.operations[0];
          if (step.evidence && !primary.note.evidence.includes(step.evidence)) {
            (primary.extraEvidence ??= []).push(step.evidence);
          }
          continue;
        }
        // Keep the zero-solution precondition in its own disclosure when
        // the model quotes it together with the separation equation.
        const evidence = note?.action === 'separate_zero' && step.evidence?.startsWith(note.evidence)
          ? step.evidence.slice(note.evidence.length).trim() || step.evidence : step.evidence;
        stage.operations.push({ method: method?.name ?? null, evidence: evidence ?? null,
          ...(label && { action: label }),
          ...(note && { note: { label: noteLabel(note.action), evidence: note.evidence } }) });
      }
    }
    return { stages };
  }).filter(path => path.stages.length);
  if (explicitPaths) return {
    // Independent solutions never become one chain just because they share a
    // scene. Consecutive operations can stay in that scene without new nodes.
    kind: paths.length > 1 ? 'parallel' : paths.some(path => path.stages.reduce((count, stage) => count + stage.operations.length, 0) > 1) ? 'chain' : 'single',
    paths,
  };
  const unique = new Map();
  for (const stage of paths.flatMap(path => path.stages)) {
    const previous = unique.get(stage.scenarioId);
    unique.set(stage.scenarioId, { ...stage, methods: [...new Set([...(previous?.methods ?? []), ...stage.methods])] });
  }
  if (unique.size <= 1 || !ordered) return {
    kind: unique.size === 1 ? 'single' : 'related',
    // Only methods evidenced for this question are collected above. Never
    // expand the scenario's full method catalogue into the question panel.
    paths: [{ stages: [...unique.values()].map(stage => ({ ...stage, methods: unique.size === 1 ? stage.methods : [] })) }],
  };
  // Do not draw a dependency between alternative solutions. Only the stages
  // within one solution receive arrows; a single-stage solution has no method.
  return { kind: paths.length > 1 ? 'parallel' : 'chain', paths: paths.map(path => ({
    stages: path.stages.map(stage => ({ ...stage, methods: path.stages.length > 1 ? stage.methods : [] })),
  })) };
}

export function routeLabels(route, skeleton) {
  return routePresentation(route, skeleton).paths.flatMap(path => path.stages.map(stage => ({ scenario: stage.scenario, method: stage.methods.join(' / ') || null })));
}

export function mergeQuestionRoute(previous, next) {
  if (!previous || next.paths?.length) return next;
  const oldEdges = new Set(routePaths(previous).flatMap(path => path.steps).map(step => `${step.scenario_id}:${step.method_id}`));
  if (next.steps.every(step => oldEdges.has(`${step.scenario_id}:${step.method_id}`))) return previous;
  // Legacy followups do not say how the new step depends on the original
  // solution. Keep paths separate rather than inventing a sequential edge.
  return { ...next, steps: previous.steps, paths: [...routePaths(previous), ...routePaths(next)] };
}
