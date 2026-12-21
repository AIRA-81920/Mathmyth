// A finding is a quotation from the solution, never a new encounter.
// Only the two supported radical quotients are checked. Ambiguous spans abstain.
const splitMethod = 'M.add_subtract_split';
const splitScene = 'S.indefint.sqrt_integrand';
const labels = new Map([['split_balance', '加减凑拆'], ['split_distribute', '分配律拆项'],
  ['fixed_sign', '整段去绝对值'], ['split_interval', '按变号点分段'],
  ['differential', '凑微分'], ['basic_integral', '基本积分公式']]);
export const checkpointLabel = action => labels.get(action);
export const decisionLabel = action => action === 'split_balance' || action === 'split_distribute' ? labels.get(action) : undefined;

export const integralLocationHint = '先识别解答中实际发生的判断，再逐个映射到情景和方法。同一方法可重复。凑微分止于得到新积分；若分子需加减同一项凑出被开式，或已有两项按分配律拆开，单列 M.add_subtract_split，evidence 摘录凑项恒等式或拆项原句。只有各项已能直接积分才记查表。例：u/√(1+u) 经 u=(1+u)-1 是加减凑拆；(v-1)/√v 是分配律拆项；1/√v 可直接积分，无需拆项。不要把备选、否定、验算列入主解。';

function compact(text) {
  return text.replace(/\\(?:left|right|displaystyle)\b|\\[,!:;]|[\s$]/g, '')
    .replace(/[−－]/g, '-').replace(/（/g, '(').replace(/）/g, ')')
    .replace(/\\[dt]frac/g, '\\frac')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)').replace(/\\sqrt([a-z])/g, '√($1)')
    .replace(/\\frac\{([a-z]|\d+)\}\{(√\([^)]+\))\}/g, '$1/$2')
    .replace(/\\frac\{([a-z][+-]\d+)\}\{(√\([^)]+\))\}/g, '($1)/$2')
    .replace(/\\frac([a-z]|\d)\{(√\([^)]+\))\}/g, '$1/$2')
    .replace(/√\(([a-z])\)/g, '√$1')
    .replace(/\^\{(-?)\\frac\{?1\}?\{?2\}?\}/g, (_, sign) => '^{' + sign + '1/2}');
}

const boundaries = /另解|另一种|解法[一二三\d]|方法[一二三\d]|第[一二三四五六七八九十\d]+[题问]|(?:^|\n)\s*(?:#{1,4}\s*)?\d+[、.]\s/;
const excluded = /不应|不宜|并非|切勿|别用|假如|若改用|也可|还可|可以考虑|不必|不用|不要|不能(?!直接约|直接积|直接查|直接套)|不可|无需|不需|错误|反例|例如|举例|若用|假设|验算|检验|对照/;
const commentary = /旁注|例题|上(?:一(?:道)?)?题|别的解法|误写|并未|未曾|(?:没有|未)(?:用|使用|采用|按|拆|进行|做|把|将)|[?？]/;

// A literal prefix such as u=(1+u)-1 is also present in u=(1+u)-10.
// Match a whole displayed expression or abstain on further arithmetic.
function wholeExpression(text, expression) {
  const start = text.indexOf(expression);
  if (start < 0) return false;
  const left = text.slice(0, start);
  const right = text.slice(start + expression.length);
  return (!left || /[，。；：、,;:=\u4e00-\u9fff]$/.test(left) || left.endsWith('\\(') || left.endsWith('\\[')) &&
    (!right || /^[，。；：、,;:\u4e00-\u9fff]/.test(right) || right.startsWith('\\)') || right.startsWith('\\]'));
}

// A verbal cue may stand alone. When it introduces a calculation, require
// that calculation to match instead of trusting the word "拆开".
function verbalCue(text, quotient) {
  const after = text.slice(quotient.index + quotient[0].length).replace(/^[。；;]/, '').split(/[。；;]/, 1)[0];
  return /[=√]|\\frac|[+-]\d/.test(after) ? '' : after;
}

function detectSplit(span) {
  if (span.length > 900 || excluded.test(span) || boundaries.test(span) || commentary.test(span)) return;
  const text = compact(span);
  // Match only a single quotient family in this interval, not an unrelated identity.
  const balanced = /([a-z])\/√\((\d+\+\1|\1\+\d+)\)/.exec(text);
  const distributed = /\(([a-z])([+-])(\d+)\)\/√\1/.exec(text);
  if (balanced && distributed) return;
  if (balanced) {
    const [, v, base] = balanced;
    const n = base.match(/\d+/)[0];
    const forms = [v + '+' + n, n + '+' + v];
    if (forms.some(b => wholeExpression(text, v + '=(' + b + ')-' + n) ||
        wholeExpression(text, v + '=' + b + '-' + n) ||
        wholeExpression(text, '√(' + b + ')-' + n + '/√(' + b + ')') ||
        wholeExpression(text, '(' + b + ')^{1/2}-' + (n === '1' ? '' : n) + '(' + b + ')^{-1/2}'))) return 'split_balance';
    const cue = verbalCue(text, balanced);
    if (/加减凑拆|加减常数拆项|加一项减同一项/.test(cue) ||
        (n === '1' && /加一减一|加1减1/.test(cue))) return 'split_balance';
  }
  if (distributed) {
    const [, v, sign, n] = distributed;
    const coefficient = n === '1' ? '' : n;
    if (/按分配律|分配律拆|拆成|拆项|拆开/.test(verbalCue(text, distributed)) ||
        wholeExpression(text, '√' + v + sign + n + '/√' + v) ||
        wholeExpression(text, v + '^{1/2}' + sign + coefficient + v + '^{-1/2}')) return 'split_distribute';
  }
}

function position(evidence, answers) {
  let found;
  for (const { content, id, offset = 0 } of answers) {
    const start = content.indexOf(evidence);
    if (start < 0) continue;
    if (found || content.lastIndexOf(evidence) !== start) return;
    found = { content, id, offset, start, end: start + evidence.length };
  }
  return found;
}

// A short excerpt may begin in a formula. Move the edges to the matching
// delimiters before passing the quotation to MathMarkdown. Never add text.
function quotation(content, start, end) {
  let open;
  for (const token of content.matchAll(/\$\$?|\\[()[\]]/g)) {
    const at = token.index, mark = token[0];
    if (!open && at >= end) break;
    if (!open) {
      if (mark === '\\)' || mark === '\\]') continue;
      open = { at, close: mark === '\\(' ? '\\)' : mark === '\\[' ? '\\]' : mark };
    } else if (open.close === mark) {
      const finish = at + mark.length;
      if (open.at < start && start < finish) start = open.at;
      if (open.at < end && end < finish) end = finish;
      open = undefined;
    }
  }
  if (open || end - start > 500) return;
  return { evidence: content.slice(start, end), start, end };
}

// Called after evidence validation, including the second validation on DB write.
// Never trust model-supplied action codes, offsets or audit conclusions.
export function annotateIntegralPath(steps, answers) {
  const path = { steps };
  if (!steps.some(s => s.scenario_id.startsWith('S.indefint.'))) return path;
  const positions = steps.map(s => position(s.evidence, answers));
  const findings = [];
  for (let i = 0; i < steps.length - 1; i++) {
    const start = steps[i];
    if (start.method_id !== 'M.first_substitution' || !start.scenario_id.startsWith('S.indefint.')) continue;
    const middle = steps[i + 1];
    const hasSplit = middle.scenario_id === splitScene && middle.method_id === splitMethod;
    const j = i + (hasSplit ? 2 : 1);
    if (steps[j]?.method_id !== 'M.basic_integral_formula' || !steps[j].scenario_id.startsWith('S.indefint.')) continue;
    const a = positions[i], b = positions[j];
    if (!a || !b || a.content !== b.content || a.end > b.start || b.end - a.start > 900) continue;
    const span = a.content.slice(a.start, b.end);
    const action = detectSplit(span);
    if (!action) continue;
    if (hasSplit) {
      const m = positions[i + 1];
      if (!m || m.content !== a.content || m.start < a.end || m.end > b.start ||
          !/拆|分配律|加减|加一|加1|=|−|-/.test(middle.evidence)) continue;
      middle.action = action;
      continue;
    }
    // Preserve whole formulas. Avoid cutting a quotation at a math delimiter.
    const inner = a.content.slice(a.end, b.start).trim().replace(/^[，。；、：\s]+|[，。；、：\s]+$/g, '');
    const useInner = inner && detectSplit(inner) === action;
    const begin = useInner ? a.content.indexOf(inner, a.end) : a.start;
    const quote = quotation(a.content, begin, useInner ? begin + inner.length : b.end);
    if (!quote || detectSplit(quote.evidence) !== action) continue;
    findings.push({ afterStep: i, action, evidence: quote.evidence,
      ...(a.id && { anchor: { answerId: a.id, start: a.offset + quote.start, end: a.offset + quote.end } }) });
  }
  if (findings.length) path.audit = { version: 1, findings };
  return path;
}

// Independent of model codes. Only opt into sentence references where the
// answer itself supplies a local check on the central choice.
export function integralCheckpoints(parts, block) {
  if (!parts || parts.length < 2 || parts.length > 8) return [];
  const answer = parts.map(p => p.evidence).join('\n');
  if (answer.length > 1600 || boundaries.test(answer) || excluded.test(answer) ||
      commentary.test(answer) || /另(?:一|设)|校验|验证|解法|备选|错解|或(?:者)?令/.test(answer)) return [];
  const checkpoints = [];
  const mark = (index, action) => checkpoints.push({ line: index + 1, action });
  if (block === 'B.defint') {
    if (/未变号|没有变号|不发生变号|不曾变号|不必分段|若|假如|并不|不是|是否/.test(answer)) return [];
    parts.forEach(({ evidence }, index) => {
      if (!/分段|分成|分区间/.test(answer) && /(?:非负|非正|不变号|恒正|恒负).{0,22}(?:去掉?|去除)绝对值/.test(evidence)) mark(index, 'fixed_sign');
      else if (/(?:变号|大小关系反转).{0,30}分段/.test(evidence) && !/不变号|不分段|并未分段/.test(evidence)) mark(index, 'split_interval');
    });
    return checkpoints.length === 1 ? checkpoints : [];
  }
  if (block !== 'B.indefint' || !/√|\\sqrt/.test(answer)) return [];
  const substitution = parts.findIndex(p => /令\s*[$\\(]*\s*[a-z]\s*=/.test(p.evidence));
  const terminal = parts.findIndex(p => /逐项积分|套(?:用)?幂函数积分公式|逐项查表/.test(p.evidence));
  if (substitution < 0 || terminal <= substitution || (answer.match(/令/g) ?? []).length !== 1) return [];
  const start = compact(parts[substitution].evidence).replace(/\\[()\[\]]/g, '');
  const variable = /令([a-z])=/.exec(start)?.[1];
  const dx = start.replace(/\\frac\{d([a-z])\}\{?2\}?/g, 'd$1/2').replace(/\\frac\{?1\}?\{?2\}?d([a-z])/g, 'd$1/2');
  if (!variable || !(wholeExpression(dx, 'xdx=d' + variable + '/2') || wholeExpression(dx, 'd' + variable + '=2xdx')) ||
      !/令[a-z]=(?:\d+\+)?x(?:²|\^2|\^\{2\})(?:\+\d+)?(?:[，,。；]|$)/.test(start)) return [];
  mark(substitution, 'differential');
  for (let index = substitution; index <= terminal; index++) {
    const first = parts[substitution].start;
    const span = parts.slice(substitution, index + 1).map(p => p.evidence).join('\n');
    if (parts[index].end - first > 900) return [];
    const action = detectSplit(span);
    if (action) { mark(index, action); break; }
  }
  mark(terminal, 'basic_integral');
  return checkpoints;
}
