// The answer can nominate one missing edge. This does not certify that it
// belongs on the path: the model must cite the same action on a valid route.
const rules = [
  {
    subject: 'high_school', from: 'B.hs_analytic', scene: 'S.hs_trig.sine_cosine_rule',
    method: 'M.hs_cosine_rule', name: '余弦定理',
    matches: (before, after) => /[用由据按与]$/.test(before) &&
      /^[^。；]{0,50}=/.test(after) && /(?:²|\^2).{0,60}[−-]/.test(after) &&
      (after.match(/²|\^2/g) ?? []).length >= 2,
  },
  {
    subject: 'advanced', from: 'B.series', scene: 'S.indefint.trig_mixed_frequency',
    method: 'M.trig_product_to_sum', name: '积化和差',
    matches: (before, after) => {
      if (!/(?:用|由|据|按|作)$/.test(before)) return false;
      const [product, sum] = after.split('=');
      return /(?:sin|cos).{1,24}(?:sin|cos)/.test(product) &&
        /(?:sin|cos).{1,40}[+−-].{0,12}(?:sin|cos)/.test(sum ?? '');
    },
  },
  {
    subject: 'advanced', from: 'B.mvt', scene: 'S.defint.integral_mean_value',
    method: 'M.integral_mean_value_theorem', name: '积分中值定理',
    matches: (before, after) => /^[，,]?(?:给|可得|得|知|存在)/.test(after) &&
      /(?:∈|\\in|\bexists\b|存在)/.test(after) && /[a-zA-Z]\([^)]+\)=/.test(after),
  },
];

function formula(text) {
  return text.replace(/[\s$*{}]/g, '').replace(/\\(sin|cos|left|right)/g,
    (_, op) => op === 'left' || op === 'right' ? '' : op);
}

const ambiguous = /另(?:一|解|由|用)|或(?:者)?用|仅举例|误写|错解|未曾|并不|勿用|原本|改用|别用|仅供参考|解法|方法[一二三123]|假设|备选|如果|若|也可|可(?:以|用|采用)|不(?:用|能|需|要|必|宜|应|可|是|采用)|无须|无需|没有|并非|并未|未(?:使|采)?用|错误|误用|反例|例如|假如|验算|检验|[?？]/;

// Scope the decision to an unambiguous, self-contained answer, even during
// the second pass in the DB worker, where only the original text is available.
export function crossBlockDecision(parts, blockIds, question) {
  // A proof using both theorems may already have both chapters selected.
  const dual = blockIds?.length === 2 && blockIds.includes('B.mvt') && blockIds.includes('B.defint');
  if (!dual && blockIds?.length !== 1) return null;
  const block = dual ? 'B.mvt' : blockIds[0];
  if (!parts?.length || parts.length > 12 || typeof question !== 'string') return null;
  const rule = rules.find(r => r.from === block);
  if (!rule) return null;
  const answer = parts.map(p => p.evidence).join('\n');
  if (answer.length > 4000 || !answer.includes(rule.name) || ambiguous.test(answer.replace(/\s/g, '')) ||
      answer.indexOf(rule.name) !== answer.lastIndexOf(rule.name)) return null;
  const index = parts.findIndex(p => p.evidence.includes(rule.name));
  const [before, after] = formula(parts[index].evidence).split(rule.name);
  if (!rule.matches(before, after)) return null;
  const context = question + '\n' + answer;
  const check = { line: index + 1, method: rule.method, scene: rule.scene, subject: rule.subject, name: rule.name };
  if (block === 'B.hs_analytic') {
    if (/椭圆/.test(context) === /双曲线/.test(context)) return null;
    const curve = /椭圆/.test(context) ? 'ellipse' : 'hyperbola';
    return { ...check, host: 'S.hs_analytic.' + curve, primary: 'M.hs_' + curve };
  }
  if (block === 'B.series') {
    if (!/傅里叶|Fourier|[ab]_\{?n/i.test(context)) return null;
    return { ...check, host: 'S.series.fourier_series', primary: 'M.fourier_series_expansion' };
  }
  if (!/罗尔|罗耳|Rolle/i.test(answer.slice(answer.indexOf(rule.name))) || !/∫|\\int/.test(context)) return null;
  return { ...check, host: 'S.mvt.rolle_equality', primary: 'M.rolle_theorem' };
}

export function crossBlockCandidate(parts, skeleton, blockIds, candidates, question) {
  const check = crossBlockDecision(parts, blockIds, question);
  if (!check || skeleton.subject !== check.subject) return null;
  const host = candidates.findIndex(s => s.id === check.host && s.methods.some(e => e.method_id === check.primary));
  if (host < 0) return null;
  const companion = check.primary.slice(2) + '@' + (host + 1);
  const scene = skeleton.scenarioById.get(check.scene);
  const edge = scene?.methods.find(e => e.method_id === check.method);
  if (!edge || skeleton.methodById.get(check.method)?.name !== check.name) return null;
  if (blockIds.length === 2) {
    const index = candidates.findIndex(s => s.id === scene.id);
    return index < 0 ? null : { check, companion, number: index + 1 };
  }
  if (candidates.some(s => s.id === check.scene || s.methods.some(e => e.method_id === check.method))) return null;
  return { check, companion, number: candidates.length + 1, scene: { ...scene, methods: [edge] } };
}

// Both conic sections list the same definition method. Only resolve this
// ambiguity if the text names exactly one curve and that edge was offered.
export function resolveConicDefinition(compact, edge) {
  if (!compact.cross || edge?.method_id !== 'M.hs_conic_def' ||
      !['S.hs_analytic.ellipse','S.hs_analytic.hyperbola'].includes(edge.scenario_id) ||
      edge.scenario_id === compact.cross.host) return edge;
  return [...compact.codes.values()].find(e => e.method_id === edge.method_id &&
    e.scenario_id === compact.cross.host);
}

// Identical adjacent references have no distinct content. Keep distinct
// citations and never bridge an unknown middle step.
export function normalizeCrossSteps(check, steps, main) {
  const unique = steps.filter((s,i) => !i || s.method_id !== steps[i-1].method_id ||
    s.scenario_id !== steps[i-1].scenario_id || s.evidence !== steps[i-1].evidence);
  const [first, theorem, rolle, tail] = unique;
  // Reusing F to evaluate F' after Rolle is not constructing F again.
  // Only suppress a trailing duplicate of the first pair, never a new edge.
  if (check.primary === 'M.rolle_theorem' && unique.length === 4 &&
      theorem.method_id === check.method && rolle.method_id === check.primary &&
      first.method_id === 'M.construct_auxiliary_function' && tail.method_id === first.method_id &&
      tail.scenario_id === first.scenario_id && tail.evidence !== first.evidence &&
      !(steps[main-1]?.method_id === tail.method_id && steps[main-1].evidence === tail.evidence)) {
    const name = /([A-Z])\([a-z]\)=/.exec(formula(first.evidence))?.[1];
    const last = formula(tail.evidence);
    if (name && (last.includes(name+"'") || last.includes(name+'′')) &&
        !/[A-Z]\([a-z]\)=|另设|构造|重新/.test(last)) unique.pop();
  }
  return unique;
}

// Verify the surrounding operations too. A genuine theorem name on one
// line cannot justify labelling a different line or an unrelated method.
export function supportedCrossRoute(check, steps, parts) {
  const at = steps.findIndex(s => s.method_id === check.method);
  // The proof may use the same theorem under the equality-proof scene
  // when that pair was actually offered by the two-block catalog.
  const equalityProof = check.primary === 'M.rolle_theorem' &&
    steps[at]?.scenario_id === 'S.defint.integral_inequality' &&
    /[a-zA-Z]\([^)]+\)=/.test(formula(steps[at].evidence));
  if (at < 0 || (steps[at].scenario_id !== check.scene && !equalityProof) ||
      steps[at].evidence !== parts[check.line - 1].evidence ||
      steps.filter(s => s.method_id === check.method).length !== 1) return false;
  const rest = steps.filter((_, i) => i !== at);
  if (!rest.length) return false;
  if (check.primary === 'M.rolle_theorem') {
    // A derivative evaluated at the end does not imply a monotonicity test.
    const rolle = steps[at + 1];
    if (at !== steps.length - 2 || at > 1 || rolle.method_id !== check.primary ||
        ![check.host, check.scene].includes(rolle.scenario_id) ||
        !/罗尔|罗耳|Rolle/i.test(rolle.evidence)) return false;
    const defines = text => /(?:设|令|构造|取)?[A-Z]\([a-z]\)=/.test(formula(text));
    if (at === 0) return !parts.slice(0,check.line-1).some(p => defines(p.evidence));
    const first = steps[0];
    return [check.host,check.scene].includes(first.scenario_id) &&
      first.method_id === 'M.construct_auxiliary_function' && defines(first.evidence);
  }
  if (check.primary === 'M.fourier_series_expansion') {
    return rest.every(s => s.scenario_id === check.host && s.method_id === check.primary &&
      /傅里叶|Fourier|[ab]_\{?[0n]|系数|级数|周期延拓|\\sum|∑/i.test(s.evidence));
  }
  return rest.every(s => [check.host,'S.hs_analytic.conic_focal'].includes(s.scenario_id) &&
    [check.primary,'M.hs_conic_def'].includes(s.method_id) &&
    /椭圆|双曲线|长轴|实轴|定义|焦点|焦距|离心率|渐近线|PF|F[_₁₂12]|[abc]\s*(?:=|²|\^)/.test(s.evidence));
}

export const crossBlockLabel = action => rules.find(r => r.method === action)?.name;
