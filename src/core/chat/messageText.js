// 用户消息有两段彼此独立的文字：发送后由 AI 自动生成的 OCR 题面，以及用户自己写的内容。
// 展示和复制时分开；喂给模型、搜索和题目归类时再按原来的顺序合起来。
export function composeMessageText(ocrText, content) {
  return [ocrText, content].filter((part) => typeof part === 'string' && part.trim()).join('\n\n');
}

export function messageText(message) {
  return composeMessageText(message?.ocrText, message?.content);
}
