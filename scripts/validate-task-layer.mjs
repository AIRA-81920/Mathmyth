// 任务层校验脚本：只读取并校验高等数学骨架（src/assets/skeleton/），不涉及高中数学。
// 校验流程：用 fs 读取全部骨架 JSON → 交给 createSkeleton 编译 → 在编译结果与原始分组数据上逐条检查约束。
import { readFile, readdir } from 'node:fs/promises';
import { createSkeleton } from '../src/core/skeleton/index.js';

// 高数骨架目录（高中数学在 skeleton-hs，本脚本刻意不读取）
const skeletonDirectory = new URL('../src/assets/skeleton/', import.meta.url);

// 只有「求函数极限」需要超过 7 个 state 分支；precheck/terminal 不占用户的选择分支。
const BRANCH_LIMIT_EXEMPTIONS = new Set(['G.limit.indeterminate']);
// 情境角色的合法取值
const VALID_SCENARIO_KINDS = new Set(['precheck', 'state', 'terminal', 'goal']);

async function main() {
  // 读取高数骨架的全部 JSON 文件，文件名作为 createSkeleton 的键
  const names = (await readdir(skeletonDirectory)).filter((name) => name.endsWith('.json'));
  const files = Object.fromEntries(await Promise.all(names.map(async (name) => [
    name,
    JSON.parse(await readFile(new URL(name, skeletonDirectory), 'utf8')),
  ])));

  // 编译骨架；编译失败时直接报错退出，避免在残缺数据上继续校验
  let skeleton;
  try {
    skeleton = createSkeleton(files);
  } catch (error) {
    console.error(`骨架编译失败：${error.message}`);
    console.log('errors: 1');
    process.exitCode = 1;
    return;
  }

  const errors = [];

  // 原始分组数据：createSkeleton 会过滤掉不存在的情境 ID，因此分组相关检查必须基于原始 JSON
  const grouping = Object.values(files).find((file) => file?.adjustments && file?.blocks);
  const rawGroups = grouping.blocks.flatMap((block) => block.groups.map((group) => ({
    ...group,
    block_id: block.block_id,
  })));

  // 检查一：每个任务组必须是 task、必须有非空 goal、情境数量合法、引用的情境必须存在
  for (const group of rawGroups) {
    if (group.kind !== 'task') errors.push(`${group.id} 的 kind 不是 task（当前为 ${group.kind ?? '未设置'}）`);
    if (typeof group.goal !== 'string' || !group.goal.trim()) errors.push(`${group.id} 缺少 goal`);

    const scenarioIds = Array.isArray(group.scenario_ids) ? group.scenario_ids : [];
    if (scenarioIds.length < 1) errors.push(`${group.id} 没有任何情境`);
    // 用户真正要选的是 state/goal 情境；precheck 是前置提示，terminal 是终点，不占分支。
    const choiceCount = scenarioIds.filter((id) => ['state', 'goal'].includes(skeleton.scenarioById.get(id)?.kind)).length;
    if (choiceCount > 7 && !BRANCH_LIMIT_EXEMPTIONS.has(group.id)) {
      errors.push(`${group.id} 的可选情境数 ${choiceCount} 超过 7`);
    }
    for (const scenarioId of scenarioIds) {
      if (!skeleton.scenarioById.has(scenarioId)) errors.push(`${group.id} 引用了不存在的情境 ${scenarioId}`);
    }
  }

  // 检查二：每个情境必须恰好属于一个任务（不能重复，也不能是孤儿）
  const membership = new Map();
  for (const group of rawGroups) {
    for (const scenarioId of group.scenario_ids ?? []) {
      if (!membership.has(scenarioId)) membership.set(scenarioId, []);
      membership.get(scenarioId).push(group.id);
    }
  }
  for (const [scenarioId, groupIds] of membership) {
    if (groupIds.length > 1) errors.push(`${scenarioId} 重复出现在多个任务：${groupIds.join('、')}`);
  }
  for (const scenarioId of skeleton.scenarioById.keys()) {
    if (!membership.has(scenarioId)) errors.push(`${scenarioId} 不属于任何任务`);
  }

  // 检查三：每个情境的 kind、方法边、所属板块都必须合法
  for (const scenario of skeleton.scenarioById.values()) {
    if (!VALID_SCENARIO_KINDS.has(scenario.kind)) {
      errors.push(scenario.kind == null ? `${scenario.id} 缺少 kind` : `${scenario.id} 的 kind 非法：${scenario.kind}`);
    }
    for (const edge of scenario.methods) {
      if (!skeleton.methodById.has(edge.method_id)) errors.push(`${scenario.id} 的方法 ${edge.method_id} 不存在`);
    }
    if (!skeleton.blockById.has(scenario.block_id)) {
      errors.push(`${scenario.id} 的 block_id 不存在：${scenario.block_id}`);
    }
  }

  // 检查四：每个板块至少有一个任务组
  for (const block of skeleton.blocks) {
    const taskCount = rawGroups.filter((group) => group.block_id === block.id).length;
    if (!taskCount) errors.push(`${block.id} 没有任何任务`);
  }

  // 输出每个板块的任务数、情境数、方法数（方法按该板块情境实际挂载的方法去重统计）
  for (const block of skeleton.blocks) {
    const taskCount = rawGroups.filter((group) => group.block_id === block.id).length;
    const scenarios = skeleton.scenariosForBlock(block.id);
    const methods = new Set(scenarios.flatMap((scenario) => scenario.methods.map((edge) => edge.method_id)));
    console.log(`${block.id} ${block.name}：任务 ${taskCount}，情境 ${scenarios.length}，方法 ${methods.size}`);
  }

  // 输出全部错误明细，最后给出 errors 数量；有错误时以非零状态码退出
  if (errors.length) {
    console.log('\n校验错误：');
    for (const error of errors) console.log(`- ${error}`);
  }
  console.log(`\nerrors: ${errors.length}`);
  if (errors.length) process.exitCode = 1;
}

await main();
