// 开发预览：把当前学科骨架里的每个「情境—方法」边写成一条可识别足迹，
// 让足迹页一次展开完整结构；不写 mastery、不建会话，可随时用 clearDevTrail 清除。
import { loadSkeleton } from '../skeleton/load.js';
import { unlockAllTrail } from '../db/database.js';

export async function unlockAllTrailEntries(subject) {
  const skeleton = await loadSkeleton(subject);
  const edges = [];
  for (const scenario of skeleton.scenarioById.values()) {
    if (!scenario.methods.length) edges.push({ scenarioId: scenario.id, methodId: null });
    for (const edge of scenario.methods) edges.push({ scenarioId: scenario.id, methodId: edge.method_id });
  }
  return unlockAllTrail(edges);
}
