import { crossBlockDecision } from './crossBlockDecisions.js';
import { integralCheckpoints } from './integralDecisions.js';
import { explicitDecisions } from './explicitDecisions.js';
import { actionEvidence } from './actionEvidence.js';

// Stable 1-based sentence references are scoped to one public answer.
// Keep the original string (including punctuation) for both validation passes.
export function answerSegments(answer) {
  if (typeof answer !== 'string' || answer.length > 12000 || /`|\\(?:begin|end)\{/.test(answer)) return null;
  const parts = [];
  let start = 0, close = '';
  function finish(end) {
    const evidence = answer.slice(start, end).trim();
    if (evidence) {
      const offset = answer.indexOf(evidence, start);
      parts.push({ start: offset, end: offset + evidence.length, evidence });
    }
    start = end;
  }
  const closing = { '$': '$', '$$': '$$', '\\(': '\\)', '\\[': '\\]' };
  for (const token of answer.matchAll(/\\\\|\\\$|\$\$?|\\[()[\]]|[。！？；\n]/g)) {
    const mark = token[0];
    if (mark === '\\\\' || mark === '\\$') continue;
    if (close) {
      if (mark === close) close = '';
      else if (!/[。！？；\n]/.test(mark)) return null;
    } else if (closing[mark]) close = closing[mark];
    else if (mark === '\\)' || mark === '\\]') return null;
    else finish(token.index + 1);
  }
  if (close) return null;
  finish(answer.length);
  if (!parts.length || parts.length > 80 || parts.some(p => p.evidence.length > 500)) return null;
  return parts;
}

export function singleAnswerSegments(source) {
  const { userQuestion, question, followup, userMessageId, context, questionMessages, answers, answer } = source;
  if (!userMessageId || !userQuestion?.trim() || question !== userQuestion || followup !== userQuestion ||
      source.selectedAnswer || source.imageId || answers?.length || questionMessages?.length !== 1 ||
      questionMessages[0].messageId !== userMessageId || context?.length !== 2 ||
      context[0].role !== 'user' || context[0].messageId !== userMessageId || context[0].content !== userQuestion ||
      questionMessages[0].question !== userQuestion ||
      context[1].role !== 'assistant' || context[1].content !== answer) return null;
  const grouped = /第\s*[一二三四五六七八九十\d]+\s*[题问]|(?:^|\n)[ \t#*]*(?:[（(]\s*[1-9一二三四五六七八九十]+\s*[)）]|\d+[、.)）]|[①-⑫])|多道题|附件《|[（(][2二][）)]/;
  if (grouped.test(userQuestion) || grouped.test(answer)) return null;
  return answerSegments(answer);
}

// Only explicit section labels establish an order or separate solutions.
// A repeated numbering scheme, a comparison or a summary is not an outline.
function outline(parts) {
  const headers = [];
  for (const [index, part] of parts.entries()) {
    const text = part.evidence.replace(/^[#>*\s]+/, '').replace(/\*\*/g, '');
    if (/^(?:总结|小结|回顾|两种|比较|对比|共同|综上|注意|补充|验证|验算|反例|举例|说明|点评)/.test(text)) return null;
    if (index && /^另解\s*[:：]/.test(text)) {
      if (headers[0]?.kind === 'step') return null;
      if (!headers.length) headers.push({ kind: 'solution', line: 1 });
      headers.push({ kind: 'solution', line: index + 1 });
      continue;
    }
    const match = /^(解法|方法|法|第)\s*([一二三四五六七八九1-9])\s*(步)?\s*(?:[：:、.．]|$)/.exec(text);
    if (!match || (match[1] === '第') !== Boolean(match[3])) continue;
    const kind = match[3] ? 'step' : 'solution';
    const number = Number(match[2]) || '〇一二三四五六七八九'.indexOf(match[2]);
    if (number !== headers.length + 1 || (headers.length && headers[0].kind !== kind)) return null;
    headers.push({ kind, line: index + 1 });
  }
  return headers.length >= 2 ? headers : null;
}

// An entire sentence explicitly saying a method wasn't used cannot be the
// evidence for executing a step. Mixed statements are deliberately excluded.
function excludedLines(parts, block) {
  const lines = [];
  for (const [i, part] of parts.entries()) {
    const text = part.evidence.replace(/[\s*]/g, '');
    // With only a rewritten domain and a scalar result, the latter cannot
    // support a separate integration technique. Leave derivations alone.
    if (block === 'B.multiint' && parts.length === 2 && i === 1 &&
        /^区域/.test(parts[0].evidence) && /(?:可写为|等价|改写为)/.test(parts[0].evidence) &&
        /^(?:故|所以|因此)\$?I=[^=，,。；]{1,100}[。；.]?$/.test(text) &&
        !/∫|\\(?:int|iint|intop)|[xyz]|[\u4e00-\u9fa5]/.test(text.slice(text.indexOf('=')+1))) {
      lines.push(i+1);
    }
    if (/^(?:本题|这里|此处|这一步)?(?:未使用|没有使用|并未采用|无需使用|不必使用|未采用|不需要用)[\u4e00-\u9fa5]{2,20}[。！；.]?$/.test(text)
      && !/而|但|改用|直接|只需|即可|也能|也可|因此|得到|改为/.test(text)) lines.push(i + 1);
  }
  return lines;
}

// Rebuild the same constraints from public text in the network and DB workers.
export function routeContext(source, blockIds, parts = singleAnswerSegments(source)) {
  if (!parts) return null;
  const headers = outline(parts);
  const block = blockIds?.length === 1 ? blockIds[0] : null;
  const context = { answer: source.answer, parts, headers, excluded: excludedLines(parts, block), checks: [] };
  if (headers?.[0].kind === 'solution') return context;
  // A separate negative postscript must not disable checks on a completed
  // derivation. Keep its original line for citation checks and full requests.
  let end = parts.length;
  if (block === 'B.indefint') {
    while (context.excluded.includes(end) &&
      !/拆|换元|代换|凑|分配律|逐项|公式|查表|回代/.test(parts[end-1].evidence)) end--;
  }
  const checks = integralCheckpoints(end === parts.length ? parts : parts.slice(0,end), block);
  if (checks.length) return { ...context, checks, block };
  const cross = crossBlockDecision(parts, blockIds, source.userQuestion);
  if (cross) return { ...context, cross, checks: [{ line: cross.line, action: cross.method }] };
  const explicit = explicitDecisions(block, parts);
  if (explicit.length) return { ...context, checks: explicit, explicit: true };
  if (!headers && !context.excluded.length) {
    const actions = actionEvidence(block, source.userQuestion, parts);
    if (actions.length) return { ...context, block, checks: actions, explicit: true, closed: true };
  }
  if (block === 'B.multiint' && context.excluded.includes(2)) {
    const bounds = parts[0].evidence.replace(/[\s$]/g,'').replace(/\\leq?|<=/g,'≤');
    // Only two explicit sets of reversed bounds establish an order change.
    if (/^区域[^，,]{1,20}≤x≤[^，,]{1,20}[，,][^，,]{1,30}≤y≤[^，,]{1,20}(?:等价|可写为|改写为)[^，,]{1,20}≤y≤[^，,]{1,20}[，,][^，,]{1,30}≤x≤/.test(bounds)) {
      return { ...context, explicit:true, checks:[{ line:1, method:'M.change_order', anchor:/等价|可写为|改写为/,
        scenes:['S.multiint.change_order','S.multiint.double_cartesian'] }] };
    }
  }
  return headers || context.excluded.length ? context : null;
}

// Pending items are source references, never knowledge IDs or free-form model text.
export function pendingQuotes(source, lines, blockIds) {
  const context = routeContext(source, blockIds);
  const parts = context?.parts;
  if (!parts || !Array.isArray(lines) || !lines.length || lines.length > 32 ||
      !lines.every(n => Number.isInteger(n) && n > 0 && n <= parts.length)) throw new Error('解答片段编号无效。');
  const { checks, headers, excluded } = context;
  const supported = excluded?.some(line => lines.includes(line)) ||
    (headers && headers.filter(h => lines.includes(h.line)).length >= 2) ||
    (checks.length && checks.every(c => lines.includes(c.line)));
  if (!supported) throw new Error('没有可核对的判断。');
  return [...new Set(lines)].sort((a, b) => a - b).map(line => ({
    line, ...parts[line - 1], actions: checks.filter(c => c.line === line && c.action).map(c => c.action),
  }));
}
