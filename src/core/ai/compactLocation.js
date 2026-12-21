import { crossBlockCandidate, normalizeCrossSteps, resolveConicDefinition } from '../chat/crossBlockDecisions.js';
import { checkRouteResult } from '../chat/routeConsistency.js';
import { routeContext } from '../chat/answerSegments.js';
import { integralLocationHint } from '../chat/integralDecisions.js';

const task = '只整理这一题的公开解答。先按解法找出实际做过的选择，再为各步选择目录中最贴切的情景和方法。按原文分步，不能按目录顺序选。核对定积分与不定积分、使用与未使用、分段与直接去绝对值。结构变化后重新判断。使下一步成立的变形要单列，普通算术、回代、否定、验算和未执行的备选不要列入步骤。';
const format = '只输出 JSON，格式 {"steps":[{"line":1,"move":"原文动作","code":"method@2","path":1}],"main":1}。line 为解答片段号，同一句可有多步。move 先摘录这里实际动作的短语（原文连续2至12个字，如“逐项积分”），无短语写空串。再独立为动作选择最贴切的代码，不把上一步的方法沿用到下一步。code 必须照抄目录中的方法名@情景号，没有匹配写 "?"，不要猜。path 从 1 开始，每条完整独立解法各用一个号，不把两种解法串联。最多 3 解，每解至多 8 步。仅解释而未执行的知识可另放在 also 数组，每项只写 line 和 code。main 是 steps 后接 also 的所有记录中唯一的主步骤序号，从 1 起。无记录时 steps 为空数组，main 为 0。多题请只返回 {"multiple":true}。';

export function compactLocation(source, skeleton, blockIds, candidates, context = routeContext(source, blockIds)) {
  if (!context?.checks.length || context.explicit || context.headers || context.excluded.length) return null;
  const block = blockIds.length === 1 ? blockIds[0] : null;
  const integral = skeleton.subject === 'advanced' && ['B.indefint', 'B.defint'].includes(block);
  if (!integral && !blockIds.some(id => ['B.series', 'B.hs_analytic', 'B.mvt'].includes(id))) return null;
  const { parts } = context;
  const cross = !integral && crossBlockCandidate(parts, skeleton, blockIds, candidates, source.userQuestion);
  const checks = integral ? context.checks : cross ? [cross.check] : [];
  if (!checks.length) return null;
  if (cross?.scene) candidates = [...candidates, cross.scene];
  const codes = new Map();
  const catalog = candidates.map((scene, i) => {
    const methods = scene.methods.map(edge => {
      const code = edge.method_id.slice(2) + '@' + (i + 1);
      codes.set(code, { scenario_id: scene.id, method_id: edge.method_id });
      const label = code + ' ' + skeleton.methodById.get(edge.method_id).name;
      codes.set(label, codes.get(code));
      return label;
    });
    return '[' + (i + 1) + '] ' + scene.name + '：' + methods.join(' ｜ ');
  });
  const hint = skeleton.subject !== 'high_school' && blockIds.includes('B.indefint') ? integralLocationHint : '';
  const focus = cross ? '只整理同一题的公开解答。按原文顺序提取实际发生的关键动作。不要把所有步骤都归在同一个情景。第' +
    cross.check.line + '段出现“' + cross.check.name + '”，确认已使用才单列为 ' +
    cross.check.method.slice(2) + '@' + cross.number + '。本题还要核对 ' + cross.companion +
    '。每个方法必须有本段依据。普通运算、只提及和验算不要列入。' +
    (cross.check.primary === 'M.rolle_theorem' ? '若构造辅助函数要单列。求导收尾无需标方法。没有单调性结论不要选单调性。' : '') : task + hint;
  return { parts, codes, checks, cross: cross?.check, answer: source.answer, block, system: focus + format, content: {
    catalog, source: { userQuestion: source.userQuestion, answer: Object.fromEntries(parts.map((p, i) => [i + 1, p.evidence])) },
  } };
}

// Either restore a complete route or keep the cited passages separately.
// Never skip an unresolved step and connect the two sides of a gap.
export function expandLocation(value, compact, userMessageId) {
  const { steps, main, also = [] } = value;
  if (value.multiple || !Array.isArray(steps) || steps.length > 24 || !Array.isArray(also) ||
      also.length > 8 || !Number.isInteger(main)) throw new Error('本题路径分组无效。');
  const rows = [...steps, ...also];
  const paths = [], encounters = [];
  let unresolved = false;
  const lastLine = new Map();
  for (const [index, row] of rows.entries()) {
    if (!Number.isInteger(row?.line) || row.line < 1 || row.line > compact.parts.length ||
        typeof row.code !== 'string' || !row.code) throw new Error('解答片段编号无效。');
    // Tolerate spaces around display-name hyphens only. Keep the identifier exact.
    const display = row.code.indexOf(' ');
    let edge = compact.codes.get(row.code);
    if (!edge && display > 0) {
      const label = row.code.slice(display + 1).replace(/ *- */g, '-');
      edge = compact.codes.get(row.code.slice(0, display + 1) + label);
    }
    if (compact.cross) edge = resolveConicDefinition(compact, edge);
    const check = compact.checks.filter(c => c.line === row.line);
    // The explicit nonlinear substitution and differential resolve this one
    // known duplicate edge. The canonical pair must still be in the catalog.
    if (edge?.scenario_id === 'S.indefint.basic_formula' && edge.method_id === 'M.first_substitution' &&
        check.some(c => c.action === 'differential')) {
      edge = [...compact.codes.values()].find(e => e.scenario_id === 'S.indefint.first_substitution'
        && e.method_id === 'M.first_substitution');
    }
    if (!edge) unresolved = true;
    else encounters.push({ ...edge, is_main: index + 1 === main });
    if (index >= steps.length) continue;
    const n = row.path;
    if (!Number.isInteger(n) || n < 1 || n > 3 || n > paths.length + 1) throw new Error('并列解法无效。');
    if (row.line < lastLine.get(n)) unresolved = true;
    lastLine.set(n, row.line);
    const path = paths[n - 1] ??= { steps: [] };
    if (path.steps.length >= 8) throw new Error('本题路径步骤无效。');
    const part = compact.parts[row.line - 1];
    const prior = path.steps.at(-1);
    // The comparison and its resulting split can cite the same operation.
    // Only combine contiguous evidence for this one confirmed sign change.
    if (edge?.method_id === 'M.split_interval' && prior?.method_id === edge.method_id &&
        prior.scenario_id === edge.scenario_id && check.some(c => c.action === 'split_interval') &&
        steps[index - 1]?.path === n && steps[index - 1].line === row.line - 1 &&
        /大小.*符号/.test(prior.evidence) && !/分段/.test(prior.evidence) &&
        part.end - compact.parts[row.line - 2].start <= 500) {
      prior.evidence = compact.answer.slice(compact.parts[row.line - 2].start, part.end);
    } else path.steps.push({ ...edge, evidence: part.evidence });
  }
  if (!rows.length && main !== 0) throw new Error('归位主线不明确。');
  if (paths.length !== 1 || also.length) unresolved = true;
  if (compact.cross && !unresolved) {
    paths[0].steps = normalizeCrossSteps(compact.cross, paths[0].steps, main);
  }
  const decoded = { encounters, routes: [{ user_message_id: userMessageId, question_index: 1, paths }] };
  if (unresolved || main < 1 || main > rows.length ||
      checkRouteResult(decoded, compact).routeRecovery) {
    return { encounters: [], routes: [], pendingLines: [...new Set([...rows, ...compact.checks].map(r => r.line))], routeRecovery: 'unlinked' };
  }
  return decoded;
}
