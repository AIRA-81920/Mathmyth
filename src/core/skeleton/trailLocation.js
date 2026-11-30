export const trailIdentity = node => `${node.kind}:${node.id}`;
export const trailBranchPath = (parent, node) => [parent, trailIdentity(node)].filter(Boolean).join('/');
// A knowledge ID owns learning data; a branch path owns only its UI expansion.
export function trailExpansionKey(parent, node) {
  return ['block', 'group'].includes(node.kind) ? trailIdentity(node) : trailBranchPath(parent, node);
}

export function routeTrailLocation(skeleton, scenarioIds, previous = {}) {
  const expanded = { ...previous };
  let targetPath = null;
  for (const id of scenarioIds) {
    const groups = skeleton.groups.filter(group => group.scenario_ids.includes(id));
    // Prefer one entry containing the route's other stages, rather than
    // expanding every alias of the same concept throughout the tree.
    const group = groups.slice().sort((a,b) => b.scenario_ids.filter(s => scenarioIds.includes(s)).length
      - a.scenario_ids.filter(s => scenarioIds.includes(s)).length)[0];
    if (!group) continue;
    const block = `block:${group.block_id}`;
    expanded[block] = true;
    // 任务节点始终存在；旧的情景组才在只有 1 个情景时省略中间层。
    const collapsed = group.scenario_ids.length === 1 && group.kind !== 'task';
    const parent = collapsed ? block : `${block}/group:${group.id}`;
    if (!collapsed) expanded[`group:${group.id}`] = true;
    targetPath = `${parent}/scenario:${id}`;
    expanded[targetPath] = true;
  }
  return { expanded, targetPath };
}
