// Narrow, single-derivation patterns. A question identifies the goal, never
// the method. Each operation also needs a witness in the public answer.
// Keep the original sentence offsets for the model and both validation passes.
const families = {
  'B.hs_deriv': [{
    goal: /在点.*处的?切线方程/,
    skip: /奇函数|偶函数|法线|参数|公切线/,
    when: [/(?:y|f)'(?:\(x\))?=/, /k=/, /切线/],
    steps: [
      ['S.hs_deriv.tangent', 'M.hs_derivative_rules', /(?:y|f)'(?:\(x\))?=/],
      ['S.hs_deriv.tangent', 'M.hs_tangent', /切线(?:方程)?为y[^，。；]{0,20}=/],
    ],
  }],
  'B.hs_prob': [{
    goal: /(?:随机取|任取|抽取).*概率/,
    skip: /条件概率|已知|放回|mid|独立|分布列/,
    steps: [
      ['S.hs_prob.classical', 'M.hs_combination', /(?:总的等可能取法有|基本事件总数|总取法|frac)(?:mathrm)?C_\d+\^\d+/],
      ['S.hs_prob.classical', 'M.hs_classical', /(?:概率|P=).{0,10}(?:frac\d+\d|\d+\/\d+)|C_\d+\^\d+=d?frac\d+\d/],
    ],
  }],
  'B.mvt': [{
    goal: /证明.*(?:有根|有一个根)/,
    when: [/F\(0\)=F\(1\)/, /罗尔定理/, /F'\(.{1,8}\)/, /=0/],
    steps: [
      ['S.mvt.rolle_equality', 'M.construct_auxiliary_function', /(?:构造|设)F\(x\)=/],
      ['S.mvt.rolle_equality', 'M.rolle_theorem', /罗尔定理/],
    ],
  }],
  'B.defint': [{
    goal: /fracddxint_[0-9]\^x/,
    skip: /lim|换元|分部|分段|变号/,
    when: /连续.*微积分基本定理.*(?:D\[|fracddx)int_\d\^x[^x=]+dt\]?=[^，。]*x/,
    steps: [
      ['S.defint.variable_limit_derivative', 'M.variable_limit_integral', /微积分基本定理|(?:D\[|fracddx)int_\d\^x/],
    ],
  }, {
    goal: /f\(x\).*int_\d\^\d+f\(/,
    skip: /int_[a-z]|int_\d\^[a-z]|B=int/,
    when: [/A=int_\d\^\d+f\(([a-z])\)d\1/, /f\(x\)=[^。；]*A[；。]/, /A=[^。；]*A，A=/],
    steps: [
      ['S.defint.integral_constant_equation', 'M.integral_constant_equation', /A=int_\d\^\d+f\(/],
    ],
  }],
  'B.vecalg': [{
    goal: /平面方程/,
    skip: /面积|距离|夹角|方程组/,
    steps: [
      ['S.vecalg.plane_equation', 'M.cross_product', /(?:叉积(?:为)?|(?:×|times)[A-Z]{2}=)\(-?\d+,-?\d+,-?\d+\)/],
      ['S.vecalg.plane_equation', 'M.plane_point_normal', /(?:点法式|平面)[^，；。]*x[^，；。]*y[^，；。]*z[^，；。]*=0/],
    ],
  }],
  'B.multivar': [{
    goal: /u=.*v=.*(?:fracdzdt|dz\/dt)/,
    skip: /全微分|偏导|二阶/,
    steps: [
      ['S.multivar.composite_derivative', 'M.multivar_chain_rule', /(?:fracdzdt|dz\/dt)=z_uu'(?:\(t\))?\+z_vv'/],
    ],
  }],
  'B.line_surface': [{
    goal: /oint/,
    when: /格林公式.*(?:Q_x-P_y|partialQpartialx-d?fracpartialPpartialy).*iint/,
    skip: /极坐标|补线|奇点|挖去|分割/,
    steps: [
      ['S.line_surface.green_theorem', 'M.green_theorem', /格林公式/],
    ],
  }, {
    goal: /^(?=.*圆).*int_[A-Z].*d[xy]/,
    skip: /格林|极坐标|分段|弧长|ds/,
    when: [/x=(\w?)cost.{0,12}y=\1sint/, /(?:leq?t|t:0to)/, /int_0\^.{1,60}dt=/],
    steps: [
      ['S.line_surface.curve_integral_second_kind', 'M.parametric_curve_integral', /x=(\w?)cost.*y=\1sint/],
    ],
  }],
  'B.hs_func': [{
    goal: /x\^2.*<0.*[A-Z]cap[A-Z]/,
    skip: /补集|并集|参数/,
    when: /x\^2[^，。；]*<0.*(?:<x<|=\(-?\d+,-?\d+\))/,
    steps: [
      ['S.hs_func.set_operation', 'M.hs_quadratic_inequality', /x\^2[^，。；]*<0/],
      ['S.hs_func.set_operation', 'M.hs_set_operation', /[A-Z]cap[A-Z]=/],
    ],
  }],
  'B.hs_geom': [{
    goal: /三棱[锥雉].*的体积/,
    when: /perp平面.*S_triangle.*V=frac13/,
    steps: [
      ['S.hs_geom.volume', 'M.hs_geometric_perp', /perp平面[A-Z]{3}/],
      ['S.hs_geom.volume', 'M.hs_volume_formula', /V=frac13/],
    ],
  }],
  'B.hs_analytic': [{
    goal: /向量.*perp.*夹角/,
    steps: [
      ['S.hs_analytic.vector_product', 'M.hs_vector_relation', /(?:perp|cdotb=0).*cdot(?:boldsymbol)?b=/],
      ['S.hs_analytic.vector_product', 'M.hs_dot_product', /costheta=(?:d?frac|\|)/],
    ],
  }],
};

const compact = text => text.replace(/[\s$\\{}]/g, '');

// Never backtrack through earlier operands looking for a later result.
function matches(text, pattern) {
  if (!Array.isArray(pattern)) return pattern.test(text);
  for (const anchor of pattern) {
    const match = anchor.exec(text);
    if (!match) return false;
    text = text.slice(match.index + match[0].length);
  }
  return true;
}

// The catalog test checks these references against each subject's real
// candidate graph. Changing a question or renaming a label needs no mapping.
export function* actionPairs() {
  for (const [block, rules] of Object.entries(families)) {
    for (const { steps } of rules) for (const [scene, method] of steps) {
      yield { block, scene, method };
    }
  }
}

export function actionEvidence(block, question, parts) {
  const rules = families[block];
  if (!Array.isArray(rules) || parts.length > 5 || question.length > 800) return [];
  const goal = compact(question);
  const lines = parts.map(p => compact(p.evidence));
  const answer = lines.join('');
  if (answer.length > 900 ||
      /另解|另法|另一|也可|还可|或者|备选|例如|若|如果|反例|假设|解法|方法[一二12]|[?？]/.test(answer) ||
      /无需|不用|不能|不应|不宜|未用|没有用|(?:没有|未|不)(?:使用|采用)|不必用|不适用|并非|错误|错解/.test(answer)) return [];
  for (const rule of rules) {
    if (!matches(goal, rule.goal) || rule.skip?.test(goal + answer) || (rule.when && !matches(answer, rule.when))) continue;
    const checks = [];
    for (const [scene, method, anchor] of rule.steps) {
      const index = lines.findIndex(line => anchor.test(line));
      if (index < 0 || lines.some((line, i) => i !== index && anchor.test(line))) break;
      const previous = checks.at(-1);
      if (previous && (index + 1 < previous.line || (index + 1 === previous.line &&
          lines[index].search(anchor) < lines[index].search(previous.anchor)))) break;
      checks.push({ line: index + 1, scenes: [scene], method, anchor });
    }
    if (checks.length === rule.steps.length) return checks;
  }
  return [];
}
