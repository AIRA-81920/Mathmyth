import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeMathContent, evidenceMarkdown, bareFormulaMarkdown } from '../src/components/mathContent.js'

test('common model delimiters render as inline and block math without changing LaTeX', () => {
  const value = normalizeMathContent(String.raw`因为 \(x\ne0\)，有 \[\frac{x}{x}=1\]。`)
  assert.ok(value.includes(String.raw`$x\ne0$`))
  assert.ok(value.includes(String.raw`$$
\frac{x}{x}=1
$$`))
})

test('code examples and existing dollar math are preserved', () => {
  const source = [
    String.raw`$x^2$ 与 \(x\)`,
    '',
    '`\\(literal\\)`',
    '',
    '~~~latex',
    String.raw`\[literal\]`,
    '~~~',
    '',
    String.raw`\[y=2\]`,
  ].join('\n')
  const value = normalizeMathContent(source)
  assert.ok(value.includes(String.raw`$x^2$ 与 $x$`))
  assert.ok(value.includes('`\\(literal\\)`'))
  assert.ok(value.includes('~~~latex\n\\[literal\\]\n~~~'))
  assert.ok(value.includes('$$\ny=2\n$$'))
})

// 归位摘录的解答依据常常丢了数学定界符，原文是 $$ 块、摘出来只剩裸 LaTeX。
test('摘录的裸 LaTeX 补上定界符，混排文本和已有定界符原样保留', () => {
  // 整段就是公式：补成块级公式
  assert.equal(evidenceMarkdown(String.raw`\frac12\int \frac{x^2}{\sqrt{1+x^2}}\,d(x^2)`),
    String.raw`$$\frac12\int \frac{x^2}{\sqrt{1+x^2}}\,d(x^2)$$`)
  assert.equal(evidenceMarkdown(String.raw`=\sqrt{1+u}-\frac{1}{\sqrt{1+u}}.`),
    String.raw`$$=\sqrt{1+u}-\frac{1}{\sqrt{1+u}}.$$`)
  // 已有定界符：原样交给 normalizeMathContent 处理
  assert.equal(evidenceMarkdown(String.raw`令 \[ t=\sqrt{1+x^2}\quad (t>0). \]`),
    String.raw`令 \[ t=\sqrt{1+x^2}\quad (t>0). \]`)
  assert.equal(evidenceMarkdown(String.raw`两个积分都凑 $d(1+x^2)=2x\,dx$`),
    String.raw`两个积分都凑 $d(1+x^2)=2x\,dx$`)
  // 混排或没有 LaTeX 命令：一律不猜，避免把普通文字塞进公式
  assert.equal(evidenceMarkdown('所以这里令 u=x^2'), '所以这里令 u=x^2')
  assert.equal(evidenceMarkdown(String.raw`令 u=x^2，其中 \alpha 是常数`),
    String.raw`令 u=x^2，其中 \alpha 是常数`)
  assert.equal(evidenceMarkdown(''), '')
})

// 用户从助手那里复制到的是裸 LaTeX。只有整条消息看起来就是公式时才补块级
// 定界符；混排、代码、Markdown 结构和已有定界符都不能猜。
test('用户气泡整条裸 LaTeX 补成块级公式，混排与代码不猜', () => {
  const raw = String.raw`\frac13(1+x^2)^{3/2}-(1+x^2)^{1/2}+C.`
  assert.equal(bareFormulaMarkdown(raw), '$$\n' + raw + '\n$$')
  assert.equal(bareFormulaMarkdown(String.raw`\alpha+\beta`), '$$\n\\alpha+\\beta\n$$')
  assert.equal(bareFormulaMarkdown('x^2+1'), '$$\nx^2+1\n$$')

  // 已有 $ / \[ / \( 定界符：原样交给后续渲染。
  assert.equal(bareFormulaMarkdown('$$x^2$$'), '$$x^2$$')
  assert.equal(bareFormulaMarkdown(String.raw`令 \[x=1\]`), String.raw`令 \[x=1\]`)
  // 中文、英文句子、标题列表结构、行内代码和代码块：不猜。
  assert.equal(bareFormulaMarkdown(String.raw`这个 \frac13 + C. 对吗`),
    String.raw`这个 \frac13 + C. 对吗`)
  assert.equal(bareFormulaMarkdown(String.raw`Use \frac{1}{2} here`), String.raw`Use \frac{1}{2} here`)
  assert.equal(bareFormulaMarkdown('### x^2'), '### x^2')
  assert.equal(bareFormulaMarkdown('`\\frac12`'), '`\\frac12`')
  assert.equal(bareFormulaMarkdown('普通文字'), '普通文字')
  assert.equal(bareFormulaMarkdown(''), '')
})
