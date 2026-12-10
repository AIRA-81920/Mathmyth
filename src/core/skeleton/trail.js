// 足迹按「实际接触过哪些情景-方法边」长出来。
// 掌握度系统已废除：所有碰过的情景和方法都显示，不再按熟练程度过滤。
export function buildTrail(skeleton, data) {
  const touched = new Map();
  for (const encounter of data.encounters) {
    const scenario = skeleton.scenarioById.get(encounter.scenarioId);
    if (!scenario) continue;
    if (!touched.has(scenario.id)) touched.set(scenario.id, new Map());
    if (encounter.methodId && scenario.methods.some((edge) => edge.method_id === encounter.methodId)) {
      const methods = touched.get(scenario.id);
      if (!methods.has(encounter.methodId)) methods.set(encounter.methodId, []);
      methods.get(encounter.methodId).push(encounter);
    }
  }
  const scenarioNodes = new Map();
  for (const [id, methods] of touched) {
    const scenario = skeleton.scenarioById.get(id);
    const children = scenario.methods.filter((edge) => methods.has(edge.method_id)).map((edge) => ({
      ...skeleton.methodById.get(edge.method_id), kind: 'method',
      whenToPrefer: edge.when_to_prefer, encounters: methods.get(edge.method_id) }));
    scenarioNodes.set(id, { id, name: scenario.name, kind: 'scenario', children });
  }
  return skeleton.blocks.flatMap((block) => {
    const children = skeleton.groups.filter((group) => group.block_id === block.id).flatMap((group) => {
      const nodes = group.scenario_ids.map((id) => scenarioNodes.get(id)).filter(Boolean);
      if (!nodes.length) return [];
      // 任务层始终显示；旧的情景组仍沿用「单情景自动跳过」的导航规则。
      return group.scenario_ids.length === 1 && group.kind !== 'task'
        ? nodes
        : [{ id: group.id, name: group.name, kind: 'group', layer: group.kind === 'task' ? 'task' : 'group', children: nodes }];
    });
    return children.length ? [{ id: block.id, name: block.name, kind: 'block', children }] : [];
  });
}
