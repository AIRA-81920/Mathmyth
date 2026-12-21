import { routeContext, singleAnswerSegments } from '../chat/answerSegments.js';
import { checkRouteResult } from '../chat/routeConsistency.js';
import { compactLocation, expandLocation } from './compactLocation.js';
import { canChoose, routeChoices, decodeChoices } from './routeChoices.js';
import { questionSections } from '../chat/routeEvidence.js';
import { integralLocationHint } from '../chat/integralDecisions.js';
import { streamAnswer } from './client.js';
import { auxiliaryRequest } from './auxiliary.js';
import { answerRequest } from './answerThinking.js';
import { locationScenarios } from '../knowledge/index.js';
import { validateQuestionRoutes } from '../chat/questionRoutes.js';
import { recordLocationFailure } from '../queue/diagnostics.js';

function json(text) {
  const source = String(text ?? '').trim().replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i, '$1');
  try {
    const value = JSON.parse(source);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new Error('归位结果格式不完整。'); }
}

export function parseBlocks(text, skeleton) {
  const ids = json(text).block_ids;
  if (!Array.isArray(ids) || ids.length > 2 || ids.some((id) => !skeleton.blockById.has(id)) || new Set(ids).size !== ids.length) {
    throw new Error('归位板块无效。');
  }
  return ids;
}

export function parseBlockLocation(text, skeleton) {
  const value = json(text);
  if (typeof value.is_math_question !== 'boolean' || (value.recognized_question != null && typeof value.recognized_question !== 'string')) throw new Error('数学题标记格式不完整。');
  return { blockIds: parseBlocks(text, skeleton), isMathQuestion: value.is_math_question,
    recognizedQuestion: value.recognized_question?.trim() || null };
}

export function parseEncounters(text, skeleton, blockIds, allowedScenarioIds) {
  return validatedEncounters(json(text).encounters, skeleton, blockIds, allowedScenarioIds);
}

function validatedEncounters(entries, skeleton, blockIds, allowedScenarioIds) {
  if (!Array.isArray(entries)) throw new Error('归位连线无效。');
  const seen = new Map();
  const safeId = id => typeof id === 'string' && /^[SM]\.[\w.-]{1,100}$/.test(id) ? id : null;
  entries.forEach((entry, entryIndex) => {
    if (!entry || typeof entry !== 'object' || typeof entry.is_main !== 'boolean') throw new Error('归位连线无效。');
    const scenario = skeleton.scenarioById.get(entry.scenario_id);
    const methodId = entry.method_id === null ? null : skeleton.aliases.get(entry.method_id);
    if (!scenario || !(allowedScenarioIds ? allowedScenarioIds.has(scenario.id) : blockIds.includes(scenario.block_id))
      || (methodId !== null && !scenario.methods.some((edge) => edge.method_id === methodId))
      || (methodId === null && entry.is_main)) throw Object.assign(new Error('归位连线超出骨架。'), {
        location: { entryIndex, scenarioId: safeId(entry.scenario_id), methodId: safeId(entry.method_id),
          scenarioExists: Boolean(scenario), scenarioAllowed: Boolean(scenario && (allowedScenarioIds ? allowedScenarioIds.has(scenario.id) : blockIds.includes(scenario.block_id))),
          methodPaired: Boolean(scenario?.methods.some(edge => edge.method_id === methodId)) },
      });
    const key = `${scenario.id}:${methodId}`;
    const previous = seen.get(key);
    if (previous) previous.is_main ||= entry.is_main;
    else seen.set(key, { scenario_id: scenario.id, method_id: methodId, is_main: entry.is_main });
  });
  const result = [...seen.values()];
  const hasMethods = result.some((entry) => entry.method_id !== null);
  if (result.filter((entry) => entry.is_main).length !== (hasMethods ? 1 : 0)) throw new Error('归位主线不明确。');
  return result;
}

function locationRoutes(routes, encounters, source, skeleton) {
  if (!Array.isArray(routes)) return { routes: validateQuestionRoutes(routes, encounters, source), dropped: [] };
  // Only independently complete solutions may be recovered. Never remove an
  // invalid middle step from a chain or join steps from different solutions.
  const canonicalSteps = steps => Array.isArray(steps) ? steps.map(step => step && ({ ...step,
    method_id: skeleton.aliases.get(step.method_id) ?? step.method_id })) : steps;
  const canonical = routes.map(route => route && ({ ...route,
    ...(Array.isArray(route.paths) ? { paths: route.paths.map(path => path && ({ steps: canonicalSteps(path.steps) })) }
      : { steps: canonicalSteps(route.steps) }),
  }));
  // 被整条丢弃的解法必须留下原因：界面据此告诉用户「这条解法第几步没能归位」。
  // 否则缺口只表现为「尚未匹配本题路径」，用户无从判断是骨架缺方法节点还是摘录对不上。
  // 这里只记录定位标记，不保存摘录原文，避免把解答内容写进诊断数据。
  const dropped = [];
  // Only recover separate questions if the answer explicitly marks those groups.
  const numbered = questionSections(source.answer);
  const independent = canonical.length > 1 && canonical.length <= 12 && new Set(canonical.map(r => r?.question_index)).size === canonical.length && canonical.every(route => route?.user_message_id === source.userMessageId
    && numbered?.has(route.question_index));
  let lastFailure;
  const recovered = canonical.map((route, routeIndex) => {
    if (!Array.isArray(route?.paths) || route.paths.length > 6) return route;
    let failure;
    const paths = route.paths.filter((path, pathIndex) => {
      try { validateQuestionRoutes([{ ...route, paths: [path] }], encounters, source); return true; }
      catch (error) {
        if (error.location) error.location = { ...error.location, routeIndex, pathIndex };
        failure = error;
        const stepIndex = Number.isInteger(error.location?.stepIndex) ? error.location.stepIndex : null;
        const step = stepIndex === null ? null : path?.steps?.[stepIndex];
        dropped.push({ questionIndex: route.question_index ?? null, pathIndex, stepIndex,
          scenarioId: step?.scenario_id ?? null, methodId: step?.method_id ?? null,
          edgePresent: error.location?.edgePresent ?? null, evidenceMatched: error.location?.evidenceMatched ?? null });
        return false;
      }
    });
    if (!paths.length && failure) {
      if (!independent) throw failure;
      lastFailure = failure;
      return null;
    }
    return { ...route, paths };
  }).filter(route => !independent || route);
  if (!recovered.length && lastFailure) throw lastFailure;
  // 不同题目之间互相隔离：一次回答里第 2 题的证据摘录不达标，不该把第 1 题也一起作废。
  // 全部题目都无效时才整体失败，交给重试。
  try { return { routes: validateQuestionRoutes(recovered, encounters, source), dropped }; }
  catch (error) {
    const kept = [];
    let lastError = error;
    for (const route of recovered) {
      try { kept.push(...validateQuestionRoutes([route], encounters, source)); }
      catch (failure) { lastError = failure; }
    }
    if (!kept.length) throw lastError;
    return { routes: validateQuestionRoutes(kept, encounters, source), dropped };
  }
}

const instruction = `你是 Mathmyth 的后台归位助手。只依据已完成题面和公开解答，记录这轮明确使用或解释过的知识；不要把所有理论可用的方法都当成用户见过的。不要修改解答，不评价学生掌握度，不编造骨架 ID。仅返回要求的合法 JSON，换模型也使用相同格式。`;
// D7：后台归位只吃文本。source 里若还残留旧备份写入的 imageId，必须剥掉——
// 它既不该出现在给模型的 JSON 里，也不再有对应的图片输入。
// 整理本题路径一律不思考：这一步只是"把题归位"，不需要推理链，而开着思考会把它拖到
// 几分钟（任务 45 秒就超时，然后被当成失败重试），用户看到的就是"一直整理中"。
// 关思考用的字段与前台"思考模式关闭"完全相同——同一张已验证的协议表，不另造一套。
function quietRequest(config) {
  const base = auxiliaryRequest(config);
  const off = answerRequest(base.config, 'disabled');
  return { ...base, config: off.config, parameters: { ...base.parameters, ...off.parameters } };
}

function request(config, content, systemPrompt, signal) {
  const { imageId, ...source } = content.source;
  const text = JSON.stringify({ ...content, source });
  return streamAnswer({ ...quietRequest(config), messages: [{ role: 'user', content: text }], systemPrompt, signal });
}

export async function locateBlocks({ config, source, skeleton, signal }) {
  const blocks = skeleton.blocks.map(({ id, name, summary }) => ({ id, name, summary }));
  const text = await request(config, { source, blocks }, `${instruction}\n选出相关的 1–2 个板块；无法归位时返回空数组。额外判断 source.userQuestion 这一条用户消息本身是否提出一道数学题（计算、证明、具体数学条件下的求解）。图片或文件题目也算；闲聊、只问概念定义、对先前解答某一步的追问不算。不可因为 source.question 或 context 中曾经有数学题就把当前追问也标成数学题。is_math_question 必须为 JSON 布尔值，不用字符串。recognized_question 一律为 null：本任务不再接收原图，题面已写在 source 文本里，不得凭猜测补写。格式：{"block_ids":["B.xxx"],"is_math_question":true,"recognized_question":null}。`, signal);
  try { return parseBlockLocation(text, skeleton); }
  catch (error) { recordLocationFailure({ phase: 'blocks', text, error, apiKey: config.apiKey }); throw error; }
}

// 长度上限把 JSON 截断时，encounters 往往已经写完整了。整份作废要再花两次模型调用，
// 所以这里只救回"已经出现过的情景→方法配对"存进足迹，路径留空，面板会给用户重试入口。
function closedArray(text, key) {
  const at = text.indexOf('"' + key + '"');
  if (at < 0) return null;
  const start = text.indexOf('[', at);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;
      if (!depth) return text.slice(start, index + 1);
    }
  }
  return null;
}

function salvageEncounters(error, skeleton, blockIds, candidates) {
  if (error?.code !== 'truncated' || typeof error?.partialText !== 'string') return null;
  const raw = closedArray(error.partialText, 'encounters');
  if (!raw) return null;
  try {
    const encounters = parseEncounters(JSON.stringify({ encounters: JSON.parse(raw) }), skeleton, blockIds,
      new Set(candidates.map((scenario) => scenario.id)));
    return { encounters, routes: [], routeRecovery: 'truncated' };
  } catch { return null; }
}

// Keep every candidate and preference. Shared method descriptions need only
// travel once, even when the same method occurs in several scenarios.
function locationCatalog(source, skeleton, candidates, legacy, parts) {
  const scenarios = candidates.map(scenario => ({
    id: scenario.id, name: scenario.name, definition: scenario.definition, signals: scenario.signals,
    methods: scenario.methods.map(edge => {
      const { name, one_liner } = skeleton.methodById.get(edge.method_id);
      return { ...edge, name, one_liner };
    }),
  }));
  // Keep small catalogs and complex conversations on the established format.
  // Below 16k characters the local trial showed little gain and one extra failure.
  if (legacy || !parts || JSON.stringify(scenarios).length < 16000) return { source, scenarios };
  const descriptions = new Map();
  for (const scenario of scenarios) {
    scenario.methods = scenario.methods.map(({ name, one_liner, ...edge }) => {
      descriptions.set(edge.method_id, { name, one_liner });
      return edge;
    });
  }
  const { userMessageId, userQuestion, answer } = source;
  return { source: { userMessageId, userQuestion, answer },
    methodDescriptions: Object.fromEntries(descriptions), scenarios };
}

export async function locateEdges({ config, source, skeleton, blockIds, signal, legacy = false }) {
  if (!blockIds.length) return [];
  const candidates = locationScenarios(skeleton, blockIds);
  const parts = singleAnswerSegments(source);
  const context = routeContext(source, blockIds, parts);
  const compact = !legacy && compactLocation(source, skeleton, blockIds, candidates, context);
  const choices = !legacy && !compact && canChoose(context) && routeChoices(source, skeleton, candidates, context);
  const protocol = compact || choices;
  const catalog = !protocol && locationCatalog(source, skeleton, candidates, legacy, parts);
  let text;
  try {
    text = protocol ? await request(config, protocol.content, instruction + protocol.system, signal)
      : await request(config, catalog, `${instruction}${!catalog.methodDescriptions ? '' : 'methodDescriptions 按 method_id 提供名称和说明，合法配对只看 scenarios 各自的方法表。'}\n返回实际接触的所有情景→方法连线。候选可跨章节；依据实际操作、结构和条件归位，不依据方法首次出现的章节。method_id只能用该情景列出的方法；实际操作无对应节点时只记录情景、method_id为null且is_main=false，不硬套相近名字。保留变形后出现的新情景。\n先分出本题每种解法实际执行的关键判断，再按依据映射情景和方法。使下一种方法成立的转折必须单列，不折叠进前后步骤，提系数与常规回代不用单列。${skeleton.subject !== 'high_school' && blockIds.includes('B.indefint') ? integralLocationHint : ''}同一方法的连续计算、条件检查和验算合为一步。整份回答只选一个最关键的方法标为is_main=true，其余全部填false，分多种解法也只能选一个。没有方法时全填false。\n按题目返回routes。必须区分“连续步骤”和“并列解法”：paths数组里的每一项是一种独立完整解法；只有同一种解法内部，前一步的结果成为后一步的输入，才按先后顺序写入该path.steps。不能把回答中先介绍方法甲、再介绍方法乙的文字顺序当成步骤依赖。若因式分解和洛必达各自都能直接解决同一个0/0情景，它们是并列方法，不存在0/0→0/0的路径；可分别放入独立paths，不能串接。若先由含参极限得到分段函数，再检查连续性，才构成跨情景的链。只引用encounters中已有配对，不创建步骤名。question_index仅是独立题目的序号，不能给同一题的不同解法另编题号。user_message_id使用source.userMessageId；追问沿用source.questionMessages里原题的messageId和题号，context里的其他用户消息属于别的题，不得使用。追问确实补充或修正路线时，返回该题更新后的完整paths；不要只返回一个片段让程序拼接。每步evidence必须逐字摘录该题自己的解答原文：user_message_id为source.userMessageId时摘录source.answer，追问时摘录source.answers里该题对应的解答或本轮补充该题的source.answer；严禁摘录context里其他回答的内容，那是别的题，摘了会被判为无依据并整条作废。evidence必须能支持对应步骤，不输出阐释。摘录必须原样复制：数学定界符（$、$$、\[、\(）一个字符都不许改写，也不要补写原文没有的符号或条件。格式：{"encounters":[{"scenario_id":"S.xxx","method_id":"M.xxx","is_main":true}],"routes":[{"user_message_id":"用户消息ID","question_index":1,"paths":[{"steps":[{"scenario_id":"S.xxx","method_id":"M.xxx","evidence":"公开解答原文"}]}]}]}。一次多图通常按独立题分组，明确同题续图才合并。无匹配时两个数组为空。\n篇幅要求：encounters 最多 8 条；每题 paths 最多 3 条；每个 path 的 steps 最多 8 步；每步 evidence 只摘最短可用片段（不超过 30 字，且必须是解答原文里的连续片段），不要整段复制解答——输出过长会被长度上限截断，整份归位结果就作废。`, signal);
  } catch (error) {
    const salvaged = !protocol && salvageEncounters(error, skeleton, blockIds, candidates);
    if (salvaged) return checkRouteResult(salvaged, context);
    recordLocationFailure({ phase: 'edges', text: error?.partialText ?? '', error, apiKey: config.apiKey });
    throw error;
  }
  try {
    const parsed = json(text);
    const value = compact ? expandLocation(parsed, compact, source.userMessageId)
      : choices ? decodeChoices(parsed, choices, context, source.userMessageId) : parsed;
    if (protocol && value.pendingLines) return value;
    const allowed = new Set(candidates.map(s => s.id));
    // A cross-block code is decoded against the one projected edge, never
    // against every method of its parent scene or a model-supplied ID.
    if (compact?.cross) allowed.add(compact.cross.scene);
    const encounters = validatedEncounters(value.encounters, skeleton, blockIds, allowed);
    const located = locationRoutes(value.routes, encounters, source, skeleton);
    const result = { encounters, routes: located.routes, dropped: located.dropped };
    return compact ? result : checkRouteResult(result, context);
  } catch (error) { recordLocationFailure({ phase: 'edges', text, error, apiKey: config.apiKey }); throw error; }
}
