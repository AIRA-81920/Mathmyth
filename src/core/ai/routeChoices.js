import { checkpointLabel } from '../chat/integralDecisions.js';

export function canChoose(context) {
  if (!context?.checks.length || context.headers || context.cross || context.parts.length > 8) return false;
  // Keep the established compact integral protocol unless a separate negative
  // postscript forced it off. Only use slots for a single, bounded derivation.
  if (context.explicit) {
    // Set operations share method names across different goals. Keep the
    // original scenario descriptions and check the resulting steps as usual.
    if (context.closed && context.block === 'B.hs_func') return false;
    if (/另(?:一|法)|小问|可用|还可以|备选|方法[一二12]|再用|再由|分段|对称性/.test(context.answer)) return false;
    if (context.checks.some(c => c.method === 'M.change_order') && /分部|拆项|极坐标|对称/.test(context.answer)) return false;
    return true;
  }
  return context.block === 'B.indefint' && context.excluded.length > 0;
}

// One local key represents one legal pair, scoped to this request.
export function routeChoices(source, skeleton, candidates, context) {
  const { parts, checks } = context;
  const codes = new Map();
  const options = {};
  for (const scene of candidates) for (const edge of scene.methods) {
    const key = 'K' + (101 + codes.size);
    const method = skeleton.methodById.get(edge.method_id);
    codes.set(key, { scenario_id: scene.id, method_id: edge.method_id });
    options[key] = scene.name + ' → ' + method.name +
      (edge.when_to_prefer ? '（' + edge.when_to_prefer + '）' : '');
  }
  const decisions = checks.map(({line,method,action}) => ({
    line, focus: method ? skeleton.methodById.get(method)?.name : checkpointLabel(action),
  }));
  const system = '数学解法选择题。根据解答原文复核 decisions 中的每个动作，按顺序各选一个最符合当时情景与方法的 K 号。每个 K 号代表一个合法的情景与方法配对。注意变形前后的结构和积分类型，凑微分优先对应内层导数存在。不得用验算、条件或最终数值猜方法。如果动作没有执行、缺少关键步骤、还有其他解法或目录无匹配，返回 {"uncertain":true}。只输出 JSON {"picks":["K编号"],"main":"K编号"}，picks 与 decisions 等长，同一行可有多个动作，main 照抄其中最关键的一个 K 号。';
  const answer = Object.fromEntries(parts.map((p, i) => [i + 1, p.evidence]));
  return { parts, codes, system, content: { options, source: { userQuestion: source.userQuestion, answer }, decisions } };
}

// All evidence, IDs, path boundaries and flags are reconstructed locally.
// A missing or conflicting selection defers the entire path.
export function decodeChoices(value, catalog, context, userMessageId) {
  const pending = { encounters: [], routes: [], routeRecovery: 'unlinked',
    pendingLines: [...new Set(context.checks.map(c => c.line))] };
  const { picks, main } = value;
  if (value.uncertain || Object.keys(value).some(k => k !== 'picks' && k !== 'main') ||
      !Array.isArray(picks) || picks.length !== context.checks.length || !picks.includes(main)) return pending;
  const steps = [], encounters = [];
  for (const [i, key] of picks.entries()) {
    const pair = catalog.codes.get(key);
    if (!pair) return pending;
    const { line } = context.checks[i];
    steps.push({ ...pair, evidence: context.parts[line-1].evidence });
    encounters.push({ ...pair, is_main: key === main });
  }
  return { encounters, routes: [{ user_message_id: userMessageId, question_index: 1, paths: [{ steps }] }] };
}
