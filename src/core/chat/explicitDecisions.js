// These constraints only check actions whose operands occur in the public
// solution. They do not manufacture steps or add candidates to the catalog.
const plain = text => text.replace(/[\s$\\{}]/g, '');

export function zeroSolutionLabel(action) {
  if (action === 'separate_zero') return '先单列零解';
  if (action === 'include_zero') return '零解并入通解';
}

// A quotation attached to the separation step never changes route acceptance.
export function zeroSolutionFinding(parts, steps, source) {
  if (!parts || parts.length > 8) return;
  const text = parts.map(p => plain(p.evidence));
  const answer = text.join('\n');
  if (answer.length > 1600 || /另解|另题|解法|方法[一二12]|假设|如果|若|备选|错解|误写|错误|反例|例如|[?？]/.test(answer)) return;
  const divisions = text.map((line,i) => /^对y(?:≠|neq?)0(?:分离(?:变量)?(?:得到|得)?|积分)(?:dy\/y|fracdyy)(?:²|\^2)?=[^=，,]{1,40}dx/.test(line) ? i : -1)
    .filter(i => i >= 0);
  if (divisions.length !== 1) return;
  const i = divisions[0];
  // Several citations can describe one separation, integration and check.
  // Keep the ordered steps intact. Group only uniquely located quotations.
  const {answer:original, answerMessageId:answerId} = source;
  let end = 0;
  for (const [index,{evidence}] of steps.entries()) {
    const start = original.indexOf(evidence);
    if (start < end || original.indexOf(evidence,start+1) !== -1) return;
    end = start + evidence.length;
    if (!index) {
      const anchor = original.slice(Math.max(start,parts[i].start), Math.min(end,parts[i].end));
      if (!/分离|dy/.test(plain(anchor))) return;
    }
  }
  const mentions = text.map((line,j) => /零解|y=0/.test(line) ? j : -1).filter(j => j >= 0);
  if (mentions.length !== 1) return;
  const j = mentions[0];
  let action;
  if (j === i-1 && /^先(?:单列(?:零解)?y=0|验证y=0是一个解)[。；.]?$/.test(text[j])) {
    action = 'separate_zero';
  } else if ((j === i || j === i+1) &&
      /(?:^|[，,])(?:连同零解统一写为|零解可?并入参数族[，,]写[成为])y=C[^，,]{1,80}[，,]C(?:∈|in)(?:mathbb)?R[。；.]?$/.test(text[j])) {
    action = 'include_zero';
  }
  if (!action || steps[0].evidence.includes('零解')) return;
  const quote = parts[j];
  return { afterStep: 0, action, evidence: quote.evidence,
    ...(answerId && { anchor: { answerId, start: quote.start, end: quote.end } }) };
}

export function explicitDecisions(block, parts) {
  if (!['B.ode', 'B.multiint', 'B.hs_seq', 'B.indefint'].includes(block) || parts.length > 8) return [];
  const text = parts.map(p => plain(p.evidence));
  const answer = text.join('\n');
  if (answer.length > 1600 || /另解|另题|解法|方法[一二12]|备选|例如|假设|如果|也可|改用|无需|不必|不用|未用|并未|未使用|没有使用|不采用|错误|反例|[?？]/.test(answer)) return [];
  function unique(pattern) {
    const index = text.findIndex(s => pattern.test(s));
    return index < 0 || text.slice(index + 1).some(s => pattern.test(s)) ? 0 : index + 1;
  }
  // Restrict single-decision assignments to a derivation followed at most
  // by a derivative check. A second choice needs the full route protocol.
  if (block === 'B.indefint' && text.length <= 2 && (!text[1] || /^(求导|导数|验证)/.test(text[1])) &&
      !/另|也可|再令|然后|拆|递推|第二类|代换|部分分式|不分部|不是|不需|未使用/.test(answer)) {
    const first = text[0];
    if (/^(?:取|令)?u=[^，,]{1,40}[，,]dv=[^，,]{1,40}dx|^分部(?:积分)?(?:两次|一次)?[：:]/.test(first) &&
        /(?:int|∫)/.test(first) && !/du=|换元/.test(first)) {
      return [{ line:1, method:'M.integration_by_parts', anchor:/分部|dv=/,
        scenes:/ln|log|arc/.test(first) ? ['S.indefint.by_parts_product','S.indefint.by_parts_log_inverse'] : ['S.indefint.by_parts_product'] }];
    }
    if (/[，,](?:令|取)?u=(?:sinx[，,]du=cosx|cosx[，,]du=[−-]sinx)dx/.test(first) &&
        !/分部|dv=/.test(first)) {
      return [{ line:1, method:'M.first_substitution', anchor:/u=(?:sin|cos)x|du=/,
        scenes:['S.indefint.first_substitution'] }];
    }
  }
  if (block === 'B.ode') {
    // After separating dy/y^k, checking y=0 is a condition, not a second
    // method. Do not infer a named integration technique from the result.
    const line = unique(/对y(?:≠|neq?)0分离(?:变量)?(?:得|得到)?(?:dy\/y|fracdyy)(?:²|\^2)?=[^=]{1,40}dx/);
    if (line && !/令|代换|伯努利|齐次/.test(answer)) {
      return [{ line, method: 'M.separation_of_variables', anchor: /分离|dy/,
        scenes: ['S.ode.separable'],
        // The separation clause alone cannot also document a substitution.
        exclusive: /^(?:对y(?:≠|neq?)0)?分离(?:变量)?(?:得到|得)?(?:dy\/y|fracdyy)[^，,。；;]{0,60}dx[，,。；;]?$/,
        excludes: ['M.homogeneous_equation_first_order', 'M.characteristic_equation'] }];
    }
  }
  if (block === 'B.multiint') {
    if (/^(?:用)?柱坐标[：:]/.test(text[0]) && /dV=r|x\^2\+y\^2=r\^2/.test(text[0]) &&
        text.length <= 4 && !/换序|分部|换元|对称|极坐标|球坐标|奇偶|再令|另/.test(answer)) {
      return [{ line:1, method:'M.cylindrical_transform', anchor:/柱坐标|dV=r|x\^2\+y\^2=r\^2/,
        scenes:['S.multiint.cylindrical'] }];
    }
    // Both choices can share a single sentence. Preserve their dependency
    // even when the model also labeled the preceding change of region.
    const order = unique(/^(?:再|先)?(?:换序|交换积分次序)(?:得|得到|后)?[^。]{0,16}(?:int|∫)/);
    const sub = unique(/令[a-z]=[xy](?:²|\^2)(?:得|，|,)[^。]{0,50}(?:int|∫)/);
    if (order && sub >= order && !/极坐标|柱坐标|球坐标/.test(answer)) {
      return [{ line: order, method: 'M.change_order', anchor: /换序|交换积分次序/,
          scenes:['S.multiint.change_order','S.multiint.double_cartesian'] },
        { line: sub, method: 'M.first_substitution', anchor: /[a-z]=[xy](?:²|\^2)/,
          scenes: ['S.defint.newton_leibniz_calc'],
          excludes: /对称|奇偶/.test(answer) ? [] : ['M.symmetry'] }];
    }
  }
  if (block === 'B.hs_seq') {
    // Calculating successive terms from a known ratio need not produce
    // two copies of the same method. A sum by grouping is a different act.
    const line = unique(/q=[^，,、]{1,30}[，,、](?:首项)?a_1=[^，,、]{1,20}[，,、](?:故)?a_[2-9]=[^，。]{1,60}(?:\^|²|³)/);
    if (line && !/求和|分组|S_|前.{1,8}项和/.test(answer)) {
      return [{ line, method: 'M.hs_basic_quantity', anchor: /q=|公比|a_\d=/,
        scenes:['S.hs_seq.arithmetic_geometric','S.hs_seq.sum_formula','S.hs_seq.an_sn'],
        dependency: { inputs: /q=|公比|a_1=/, output: /a_[2-9]=/ },
        excludes: ['M.hs_sum_group','M.hs_mismatch'] }];
    }
  }
  return [];
}
