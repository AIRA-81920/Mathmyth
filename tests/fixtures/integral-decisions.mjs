// One public solution fragment per case. Model output deliberately omits the middle operation.
const add = '加减凑拆', distribute = '分配律拆项';
const raw = String.raw;
export const examples = [
  ['∫ x³/√(1+x²) dx', raw`令 $u=x^2$，得到 $\frac12\int\frac{u}{\sqrt{1+u}}\,du$，分子写为 $u=(1+u)-1$`, add],
  ['∫ x³/√(1+x²) dx（另一换元）', raw`令 $v=1+x^2$，得到 $\frac{v-1}{\sqrt{v}}$，按分配律拆成两项`, distribute],
  ['∫ x³/√(4+x²) dx', raw`令 $t=x^2$，得到 $\dfrac{t}{\sqrt{4+t}}$，写成 $t=\left(4+t\right)-4$`, add],
  ['∫ x³/√(x²+9) dx', '令 z=x²，z/√(z+9)，z=(z+9)−9', add],
  ['∫ x⁵/√(x³+1) dx', '令 w=x³，w/√(w+1)，w=w+1-1', add],
  ['∫ x⁷/√(x⁴+1) dx', '令 t=x⁴，t/√(t+1)=√(t+1)-1/√(t+1)', add],
  ['∫ x³/√(x²+2) dx', raw`令 $u=x^2+2$，$\frac{u-2}{\sqrt u}=u^{1/2}-2u^{-1/2}$`, distribute],
  ['∫ x³/√(x²−3) dx', '令 u=x²−3，(u+3)/√u=√u+3/√u', distribute],
  ['∫ 2x³/√(x²+5) dx', '令 v=x²+5，(v-5)/√v，拆开分别计算', distribute],
  ['∫ sin x cos x/√(1+sin x) dx', raw`令 $u=\sin x$，$\frac{u}{\sqrt{1+u}}=(1+u)^{1/2}-(1+u)^{-1/2}$`, add],
  ['∫ e²ˣ/√(1+eˣ) dx', raw`令 $u=e^x$，$\frac{u}{\sqrt{1+u}}$，分子加一减一`, add],
  ['∫ ln x/(x√(ln x+2)) dx', '令 t=ln x，t/√(t+2)，写成 t=(t+2)-2', add],
  ['∫ x/√(1+x²) dx', '令 u=1+x²，得到 1/√u'],
  ['∫ 2x/√(1+x²) dx', '令 u=x²，得到 1/√(1+u)，无需拆项'],
  ['∫ sin x/√(1+cos x) dx', '令 u=1+cos x，得到 −1/√u'],
  ['∫ x cos(x²) dx', '令 u=x²，得到 cos u'],
  ['∫ x√(1+x²) dx', '令 u=1+x²，把 √u 写成分数指数幂'],
  ['∫ dx/(x ln x)', '令 u=ln x，剩下 1/u'],
  ['∫ eˣ/√(eˣ+1) dx', '令 t=eˣ+1，得到 1/√t'],
  ['∫ x³/√(1+x²) dx（未给出拆项）', '令 u=x²，得到 u/√(1+u)'],
  ['∫ x³/√(1+x²) dx（否定）', '令 u=x²，得到 u/√(1+u)，不要误写 u=(1+u)-1 为积分结果'],
  ['∫ x/√(1+x²) dx（第二题干扰）', '令 t=1+x²，得到 1/√t。第二题 u/√(1+u)，u=(1+u)-1'],
  ['∫ x³/√(1+x²) dx（另一解法干扰）', '令 t=1+x²，得到 (t-1)/√t。另解 u/√(1+u)，u=(1+u)-1'],
  ['∫ x³/√(1+x²) dx（变量不符）', '令 t=x²，得到 t/√(1+t)，旁注 u=(1+u)-1'],
  ['∫ x³/√(1+x²) dx（验算干扰）', '令 t=x²，得到 t/√(1+t)，验算 t=(1+t)-1'],
  ['∫ x³/√(1+x²) dx（证据重复）', '凑微分，令 t=x²，得到 t/√(1+t)，t=(1+t)-1'],
].map(([question, fragment, expected]) => ({ question, answer: '凑微分，' + fragment + '，逐项积分。', expected }));

export const first = { scenario_id: 'S.indefint.first_substitution', method_id: 'M.first_substitution', evidence: '凑微分' };
export const split = { scenario_id: 'S.indefint.sqrt_integrand', method_id: 'M.add_subtract_split', evidence: 'u=(1+u)-1' };
export const last = { scenario_id: 'S.indefint.basic_formula', method_id: 'M.basic_integral_formula', evidence: '逐项积分' };
export const sourceFor = example => ({ userMessageId: 'u', userQuestion: example.question, answer: example.answer });
export function responseFor(steps = [first, last]) {
  return { encounters: steps.map(({ scenario_id, method_id }, i) => ({ scenario_id, method_id, is_main: i === 0 })),
    routes: [{ user_message_id: 'u', question_index: 1, paths: [{ steps }] }] };
}
