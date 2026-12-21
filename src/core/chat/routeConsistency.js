import { supportedCrossRoute } from './crossBlockDecisions.js';

// Evidence has already passed validateQuestionRoutes. A repeated substring
// does not establish which step or solution the model meant.
function span(answer, parts, evidence) {
  const start = answer.indexOf(evidence);
  if (start < 0 || answer.indexOf(evidence, start + 1) >= 0) return null;
  const end = start + evidence.length;
  const first = parts.findIndex(p => p.start <= start && start < p.end);
  const last = parts.findIndex(p => p.start < end && end <= p.end);
  return first < 0 || last < first ? null : { first: first + 1, last: last + 1, start, end };
}

function outlineConflict(headers, spans) {
  const section = line => headers.findLast(h => h.line <= line);
  let prior;
  for (const ref of spans) {
    if (!ref) continue;
    const a = section(ref.first), b = section(ref.last);
    if (!a || !b) continue;
    if (a.kind === 'solution' && a !== b) return [a.line, b.line];
    if (prior && (prior.line > a.line || (a.kind === 'solution' && prior !== a))) {
      return [prior.line, a.line];
    }
    prior = a;
  }
  return null;
}

const required = {
  differential: 'M.first_substitution', basic_integral: 'M.basic_integral_formula',
  split_balance: 'M.add_subtract_split', split_distribute: 'M.add_subtract_split',
  split_interval: 'M.split_interval', fixed_sign: 'M.radical_simplify',
};

function supported(context, steps, spans) {
  const { checks, parts, cross, block } = context;
  if (context.explicit) {
    // A full retry cannot append unsupported actions to a bounded selection.
    if (context.closed && steps.length !== checks.length) return false;
    let previous = -1;
    for (const { line, method, scenes, anchor, excludes, exclusive, dependency } of checks) {
      if (excludes && steps.some(s => excludes.includes(s.method_id))) return false;
      // Only the intersection with the checked sentence can establish the
      // operation. A citation can also include an adjacent condition.
      const part = parts[line-1];
      const quotes = spans.map(ref => {
        if (!ref || ref.first > line || ref.last < line || ref.last - ref.first > 1 ||
            (context.headers && ref.first !== ref.last)) return '';
        return context.answer.slice(Math.max(ref.start,part.start), Math.min(ref.end,part.end))
          .replace(/[\s$\\{}]/g, '');
      });
      if (exclusive && steps.some((s,i) => s.method_id !== method &&
        exclusive.test(quotes[i]))) return false;
      // Only order separately established operands and results. One combined
      // quotation is valid, as are repeated uses of the same method.
      if (dependency) {
        let usedResult = false;
        for (const [i, step] of steps.entries()) {
          if (!quotes[i] || step.method_id !== method) continue;
          const input = dependency.inputs.test(quotes[i]);
          const output = dependency.output.test(quotes[i]);
          if (input && !output && usedResult) return false;
          if (output && !input) usedResult = true;
        }
      }
      const index = steps.findIndex((s,i) => i > previous && s.method_id === method &&
        (!scenes || scenes.includes(s.scenario_id)) && anchor.test(quotes[i]));
      if (index < 0) return false;
      previous = index;
    }
    return true;
  }
  if (spans.some((s, i) => !s || (i && s.first < spans[i - 1].first))) return false;
  const cites = (index, line) => spans[index].first <= line && spans[index].last >= line;
  if (cross) {
    // A full-format retry can quote only a fragment of the same sentence.
    const at = steps.findIndex(s => s.method_id === cross.method);
    if (at < 0 || !cites(at, cross.line) || !steps[at].evidence.includes(cross.name)) return false;
    const located = steps.map((s,i) => i === at ? { ...s, evidence: parts[cross.line-1].evidence } : s);
    return supportedCrossRoute(cross, located, parts);
  }
  if (block === 'B.indefint') {
    return steps.length === checks.length && checks.every(({line,action},i) =>
      cites(i,line) && steps[i].method_id === required[action] &&
      !steps[i].scenario_id.startsWith('S.defint.') &&
      (required[action] !== 'M.add_subtract_split' || steps[i].scenario_id === 'S.indefint.sqrt_integrand'));
  }
  const [{line,action}] = checks;
  return steps.some((s,i) => s.method_id === required[action] && cites(i,line)) &&
    steps.every((s,i) => {
      const text = parts[spans[i].first - 1].evidence;
      if (s.method_id === 'M.split_interval') return action === 'split_interval' && cites(i,line);
      if (s.method_id === 'M.radical_simplify') return /半角|根式|开方|平方|配方/.test(text) ||
        (action === 'fixed_sign' && cites(i,line));
      return s.method_id === 'M.newton_leibniz' && /原函数|上下限|牛顿/.test(text);
    });
}

function pending(lines) {
  return { encounters: [], routes: [], routeRecovery: 'unlinked', pendingLines: [...new Set(lines)] };
}

// Never infer a missing mathematical step from prose order alone. Apply
// stronger checks only to the narrowly recognized, single-solution families.
export function checkRouteResult(result, context) {
  if (!context || result.routeRecovery === 'unlinked') return result;
  const { parts, headers, checks, excluded } = context;
  const paths = result.routes.flatMap(route => route.paths ?? [route]);
  const references = path => path.steps.map(s => span(context.answer, parts, s.evidence));
  if (headers || excluded?.length) {
    for (const path of paths) {
      const refs = references(path);
      const denied = refs.find(r => r && r.first === r.last && excluded?.includes(r.first));
      if (denied) return pending([denied.first]);
      const conflict = headers && outlineConflict(headers, refs);
      if (conflict) return pending([...conflict, ...refs.filter(Boolean).map(r => r.first)]);
    }
    if (!checks.length) return result;
  }
  const steps = paths.length === 1 ? paths[0].steps : [];
  const anchored = result.encounters.every(e => steps.some(s =>
    s.scenario_id === e.scenario_id && s.method_id === e.method_id));
  if (!anchored || !steps.length || !supported(context, steps, references(paths[0]))) {
    return pending(checks.map(c => c.line));
  }
  return result;
}
