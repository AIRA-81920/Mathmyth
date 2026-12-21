import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkMath from 'remark-math';
import remarkGfm from 'remark-gfm';
import rehypeKatex from 'rehype-katex';
import { normalizeMathContent } from '../src/components/mathContent.js';

// 实机事故：模型写出 `$$\begin{aligned}` 或 `\end{aligned}$$ 于是` 这种
// 定界符与内容同行的形式时，remark-math 的公式块会一路吞到文末；KaTeX
// 解析失败后把整段原文按正文颜色吐出来，看起来像"整条回答没渲染"。
const render = (markdown) => renderToStaticMarkup(React.createElement(Markdown, {
  remarkPlugins: [remarkMath, remarkGfm],
  rehypePlugins: [[rehypeKatex, { throwOnError: false, strict: 'ignore', errorColor: 'currentColor', trust: false }]],
  children: normalizeMathContent(markdown),
}));

function assertTailSurvives(markdown) {
  const html = render(markdown);
  assert.ok(html.includes('<h3>'), '公式块后面的标题必须仍然被解析');
  assert.ok(!html.includes('###'), '标题不能被吞进公式原文');
  assert.ok(!html.includes('katex-error'), '修好定界符后不应再有解析错误');
  assert.ok(!html.includes('$$'), '不应再出现裸露的 $$');
}

test('display math delimiters written on content lines do not swallow the rest', () => {
  assertTailSurvives(String.raw`前文

$$\begin{aligned}
a&=b\\
c&=d
\end{aligned}$$ 于是

### 3. 后文`);
  assertTailSurvives(String.raw`前文

$$ \begin{aligned}
a&=b\\
c&=d
\end{aligned} $$

### 3. 后文`);
  assertTailSurvives(String.raw`前文 $$a=1$$ 中段 $$b=2$$ 后文

### 标题`);
});

test('aligned rows that only wrap lines are repaired instead of failing KaTeX', () => {
  assertTailSurvives(String.raw`前文

$$\begin{aligned}
a&=b
c&=d
\end{aligned}$$

### 3. 后文`);
  const html = render(String.raw`$$\begin{aligned}
\int_0^a x\,\mathrm dx
&=a^2\int_0^1 t\,\mathrm dt
&=\frac{a^2}{2}
\end{aligned}$$`);
  assert.ok(!html.includes('katex-error'));
  assert.ok(html.includes('katex'));
});

test('normal text, inline math and code spans are not rewritten', () => {
  assert.equal(normalizeMathContent('普通文字 $x^2$ 与 `$$literal$$`'),
    '普通文字 $x^2$ 与 `$$literal$$`');
  assert.ok(normalizeMathContent('~~~\n$$x$$\n~~~').includes('~~~\n$$x$$\n~~~'));
});
