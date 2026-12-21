import { routePaths } from './questionRoutes.js';

const signature = route => JSON.stringify([route.question_index, routePaths(route).map(path => [
  path.steps.map(step => [step.scenario_id, step.method_id ?? null, step.action ?? null]),
  Array.isArray(path.audit?.findings) ? path.audit.findings.map(f => [f?.afterStep, f?.action]) : [],
])]);

// Keep the route snapshot beside the answer which actually supplied it. The
// older user-level aggregation remains available for knowledge navigation.
// 任务迟迟没有结论（pending/running 超过这个时间）就算"卡住"：
// 界面据此给出"重新整理"，不再让用户永远看着"整理中"。
export const STALL_MS = 2 * 60 * 1000;
function isStalled(record, now, payload) {
  if (record.status === 'done' || record.status === 'failed') return false;
  const createdAt = Date.parse(payload?.requeuedAt ?? record.created_at ?? '');
  return Number.isFinite(createdAt) ? now - createdAt > STALL_MS : false;
}

export function answerRouteSnapshots(records, users, encounters = [], now = Date.now(), answerForUser = null) {
  const byUser = new Map(users.map(user => [user.id, user]));
  const latest = new Map(), output = [];
  for (const record of [...records].sort((a, b) => a.seq - b.seq)) {
    let payload;
    try { payload = JSON.parse(record.payload); } catch { continue; }
    if (payload?.classificationOnly) continue;
    const immediateId = payload?.source?.userMessageId;
    const immediate = byUser.get(immediateId);
    if (!immediate) continue;
    const groups = new Map();
    for (const route of Array.isArray(payload.questionRoutes) ? payload.questionRoutes : []) {
      if (!byUser.has(route.user_message_id)) continue;
      const group = groups.get(route.user_message_id) ?? [];
      group.push(route); groups.set(route.user_message_id, group);
    }
    // 未分类时仍保留一条记录：任务失败/卡住时界面要用它给出"重新整理"入口。
    // 但界面只在明确是题、已有路径，或任务失败/卡住时才渲染，普通聊天不会显示"整理中"。
    // 失败/卡住时即使分类把它误判成"非题"，也必须留下这条记录——否则整块入口消失，
    // 用户连"重新整理本题路径"都点不到。
    const rescue = record.status === 'failed' || isStalled(record, now, payload);
    const unlinked = record.status === 'done' && payload.routeRecovery === 'unlinked' && !groups.size;
    if (!groups.size && (immediate.is_math_question !== 0 || rescue || payload.routeRecovery)) groups.set(immediateId, []);
    for (const [messageId, routes] of groups) {
      const user = byUser.get(messageId);
      let ordered = routes.length > 0, visibleRoutes = routes;
      if (!ordered && !unlinked && record.status === 'done') {
        const linked = encounters.filter(entry => entry.message_id === record.source_message_id);
        if (linked.length) visibleRoutes = [{ user_message_id: messageId, question_index: 1,
          steps: linked.map(entry => ({ scenario_id: entry.scenario_id, method_id: entry.method_id })) }];
      }
      const key = visibleRoutes.map(signature).join('|');
      const previous = latest.get(messageId);
      const updated = messageId !== immediateId;
      // An explanation of an existing step must not manufacture a new task.
      if (updated && (!ordered || previous?.key === key)) continue;
      // 路径可能挂到别的问题上（追问场景允许沿用原题的 messageId）。
      // 面板必须渲染在路径声称归属的那条用户消息的回答下面，而不是归位任务所属的回答下面，
      // 否则原题下面没有面板、路径反而出现在下一题那里。找不到对应回答时退回任务所属的回答。
      const item = { sourceAnswerId: record.source_message_id, recovery: unlinked || payload.routeRecovery === 'truncated',
        ...(unlinked ? { pendingQuotes: Array.isArray(payload.pendingQuotes)
          ? payload.pendingQuotes.filter(q => typeof q?.evidence === 'string' && q.evidence.length <= 500).slice(0, 32) : [] } : {}),
        answerId: answerForUser?.get(messageId) ?? record.source_message_id, messageId, status: record.status,
        isMathQuestion: user.is_math_question === null ? null : Boolean(user.is_math_question),
        ordered, routes: structuredClone(visibleRoutes), updated, stalled: isStalled(record, now, payload) };
      if (record.status === 'done' && visibleRoutes.length) {
        if (previous && previous.key !== key) previous.item.updatedBy = item.answerId;
        latest.set(messageId, { key, item });
      }
      output.push(item);
    }
  }
  return output;
}
