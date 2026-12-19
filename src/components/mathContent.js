function normalizeText(text) {
  // Models often use these standard LaTeX delimiters despite a $-based prompt.
  // Leave Markdown code spans intact, where backslashes are literal text.
  return text.split(/(`+[^`]*`+)/g).map((part) => {
    if (part.startsWith('`')) return part
    return part
      .replace(/\\\[([\s\S]*?)\\\]/g, (_, body) => `\n\n$$\n${body.trim()}\n$$\n\n`)
      .replace(/\\\(([\s\S]*?)\\\)/g, (_, body) => `$${body}$`)
  }).join('')
}

export function normalizeMathContent(content = '') {
  const lines = String(content).split('\n')
  let fence = null
  let buffer = []
  const result = []
  const flush = () => { result.push(normalizeText(buffer.join('\n'))); buffer = [] }
  for (const line of lines) {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (fence) {
      result.push(line)
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null
    } else if (marker) {
      flush()
      fence = marker[1]
      result.push(line)
    } else buffer.push(line)
  }
  flush()
  return result.join('\n')
}

// 归位摘录的解答依据常常丢了数学定界符：原文是 $$ 块，摘出来的片段只剩裸 LaTeX。
// 这里只给「整段就是公式」的情况补定界符——含 LaTeX 命令、不含中文、也没有任何现成定界符。
// 混排文本一律不猜，避免把普通文字塞进公式里渲染出错。
export function evidenceMarkdown(content = '') {
  const value = String(content ?? '')
  if (!value) return ''
  if (/\$|\\\[|\\\(/.test(value)) return value
  if (!/\\[a-zA-Z]/.test(value)) return value
  if (/[\u4e00-\u9fa5]/.test(value)) return value
  return `$$${value.trim()}$$`
}

const BARE_MATH_FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'coth', 'sech', 'csch',
  'log', 'ln', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'mod',
  'exp', 'arg', 'deg', 'dim', 'ker', 'hom', 'Pr', 'Re', 'Im',
])

// 用户从助手那里复制到的是裸 LaTeX。整条用户消息如果就是一条公式，补成
// 块级公式；带中文、代码、Markdown 结构或英文句子的消息一律原样保留。
// 这样「复制 → 粘贴 → 发送」不会因为少了定界符而显示成源码。
export function bareFormulaMarkdown(content = '') {
  const value = String(content ?? '')
  const trimmed = value.trim()
  if (!trimmed) return value
  if (/\$|\\\[|\\\(/.test(trimmed)) return value
  if (/[\u3400-\u9fff]/.test(trimmed)) return value
  if (/```|~~~|`/.test(trimmed)) return value
  if (/^\s{0,3}(?:#{1,6}\s|>\s|[-*+]\s|\d+[.)]\s)/m.test(trimmed)) return value
  if (!/\\[a-zA-Z]/.test(trimmed) && !/[=^_{}]/.test(trimmed)) return value
  const words = trimmed
    .replace(/\\[a-zA-Z@]+\*?/g, ' ')
    .replace(/\{[^{}]*\}/g, ' ')
    .match(/[A-Za-z]{3,}/g) ?? []
  if (!words.every((word) => BARE_MATH_FUNCTIONS.has(word))) return value
  return `$$\n${trimmed}\n$$`
}
