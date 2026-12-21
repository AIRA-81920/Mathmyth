import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createSkeleton } from '../../src/core/skeleton/index.js';
import { locateEdges } from '../../src/core/ai/locate.js';

const config = { apiBase: 'https://qa.invalid/v1', apiKey: 'test', model: 'test' };

function load(subject) {
  const dir = new URL('../../src/assets/' + (subject === 'advanced' ? 'skeleton/' : 'skeleton-hs/'), import.meta.url);
  return Object.assign(createSkeleton(Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.json'))
    .map((f) => [f, JSON.parse(readFileSync(new URL(f, dir), 'utf8'))]))), { subject });
}
const advanced = load('advanced');
const highSchool = load('high_school');

function sourceFor(question, answer) {
  return {
    userMessageId: 'u', userQuestion: question, question, followup: question, answer, answers: [],
    questionMessages: [{ messageId: 'u', question }],
    context: [{ role: 'user', messageId: 'u', content: question },
      { role: 'assistant', messageId: 'a', content: answer }],
  };
}

// 截获请求：断言恰好 1 次，回包按实际格式构造，finally 恢复。
async function locate({ skeleton, source, blockIds, legacy = false, replyFor }) {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (_, request) => {
    const body = JSON.parse(request.body);
    const content = JSON.parse(body.messages.at(-1).content);
    const mode = content.decisions ? 'choices' : Array.isArray(content.catalog) ? 'compact' : content.methodDescriptions ? 'shared' : 'full';
    requests.push({ mode, content });
    const reply = replyFor(mode, content);
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: 'stop' }] });
  };
  try {
    const result = await locateEdges({ config, source, skeleton, blockIds, legacy });
    assert.equal(requests.length, 1, '每次归位请求数必须恰为 1。');
    return { result, request: requests[0] };
  } finally {
    globalThis.fetch = original;
  }
}

const step = (scenario_id, method_id, evidence) => ({ scenario_id, method_id, evidence });
function normalReply(paths, main = 0, anchor = 'u') {
  const encounters = [];
  paths.flat().forEach((s, i) => {
    if (encounters.some((e) => e.scenario_id === s.scenario_id && e.method_id === s.method_id)) return;
    encounters.push({ scenario_id: s.scenario_id, method_id: s.method_id, is_main: i === main });
  });
  return { encounters, routes: [{ user_message_id: anchor, question_index: 1,
    paths: paths.map((steps) => ({ steps })) }] };
}

export { advanced, highSchool, sourceFor, locate, step, normalReply };

export function option(content, prefix) {
  const keys=Object.keys(content.options).filter(k=>content.options[k].startsWith(prefix));
  assert.equal(keys.length,1,prefix);
  return keys[0];
}
