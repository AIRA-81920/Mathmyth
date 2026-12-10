import { publicEvidenceMatcher } from './routeEvidence.js';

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
  const answerByUser = new Map();
  if (typeof source.answer === 'string') answerByUser.set(source.userMessageId, source.answer);
  for (const entry of source.answers ?? []) {
    if (entry?.userMessageId && typeof entry.content === 'string') answerByUser.set(entry.userMessageId, entry.content);
  }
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
    const matchEvidence = publicEvidenceMatcher([answerByUser.get(anchor), source.answer].filter(value => typeof value === 'string'));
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
      const paths = route.paths.map((path, pathIndex) => ({ steps: validateSteps(path?.steps, pathIndex) }));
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

export function routePresentation(route, skeleton, ordered = true) {
  // Only explicit paths establish the order of operations within one scene.
  // Older method lists remain associations, even when only one scene appears.
  const explicitPaths = ordered && Array.isArray(route.paths) && route.paths.length > 0;
  const paths = routePaths(route).map(path => {
    const stages = [];
    for (const step of path.steps) {
      const scenario = skeleton.scenarioById.get(step.scenario_id);
      if (!scenario) continue;
      const method = step.method_id && skeleton.methodById.get(step.method_id);
      let stage = stages.at(-1);
      if (!stage || stage.scenarioId !== step.scenario_id) {
        stage = { scenarioId: step.scenario_id, scenario: scenario.name, methods: [],
          ...(explicitPaths ? { operations: [] } : {}) };stages.push(stage);
      }
      if (method && !stage.methods.includes(method.name)) stage.methods.push(method.name);
      if (explicitPaths) stage.operations.push({ method: method?.name ?? null, evidence: step.evidence ?? null });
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
