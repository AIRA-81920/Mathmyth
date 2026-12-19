import { DatabaseError } from './errors.js';
import { dataUrlToBytes } from '../images/input.js';
import { getActiveSubject } from '../config/subject.js';

let worker;
let nextRequest = 0;
let generation = 0;
const pending = new Map();
// id → 已经落库的 bytes 的对象指纹。发送后压缩只替换本地 bytes：指纹变化时，
// 下一次普通保存会把新 BLOB 带上（且只允许显式替换）；没有变化的图片不再重复传。
const knownImages = new Map();
const imageTokens = new WeakMap();
let nextImageToken = 0;
const listeners = new Set();

function imageToken(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  let token = imageTokens.get(bytes);
  if (!token) { token = ++nextImageToken; imageTokens.set(bytes, token); }
  return token;
}

// 只有压缩回填会显式要求替换已有 image 行。其它只是“又引用了一次同 id”的
// 图片不携带 replaceImage，数据库会保持已存副本不变，避免版本/重试消息把
// 压缩后的副本覆盖回原图。
function pendingImageBytes(image) {
  if (!image?.id) return null;
  if (!knownImages.has(image.id)) {
    const bytes = image.bytes instanceof Uint8Array ? image.bytes : dataUrlToBytes(image.dataUrl);
    knownImages.set(image.id, imageToken(bytes));
    return bytes;
  }
  if (!(image.bytes instanceof Uint8Array)) return null;
  const token = imageToken(image.bytes);
  if (knownImages.get(image.id) === token || !image.replaceImage) return null;
  knownImages.set(image.id, token);
  return image.bytes;
}

function rejectPending(message) {
  for (const { reject } of pending.values()) reject(new DatabaseError(message, 'worker_failed'));
  pending.clear();
}

function getWorker() {
  if (worker) return worker;
  if (typeof Worker !== 'function') throw new DatabaseError('当前环境无法启动本地数据库，请检查浏览器或 App 版本。', 'worker_unavailable');
  worker = new Worker(new URL('./database.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.type === 'changed') {
      listeners.forEach((listener) => { try { listener(data); } catch { /* Independent subscribers cannot break storage. */ } });
      return;
    }
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if (data.ok) {
      generation = data.generation;
      request.resolve(data.result);
    } else request.reject(new DatabaseError(data.error.userMessage, data.error.code));
  };
  const fail = () => {
    rejectPending('本地数据库暂时无法运行，请重新打开 App 后重试。');
    worker?.terminate();
    worker = undefined;
    generation = 0;
    knownImages.clear();
  };
  worker.onerror = fail;
  worker.onmessageerror = fail;
  return worker;
}

function rpcAt(epoch, method, ...args) {
  return new Promise((resolve, reject) => {
    let id;
    try {
      const target = getWorker();
      id = ++nextRequest;
      pending.set(id, { resolve, reject });
      target.postMessage({ id, method, args, epoch });
    } catch (error) {
      if (id !== undefined) pending.delete(id);
      reject(error instanceof DatabaseError ? error : new DatabaseError('无法提交本地数据操作，请重试。', 'worker_failed'));
    }
  });
}

const rpc = (method, ...args) => rpcAt(generation, method, ...args);
export function onDatabaseChange(listener) { listeners.add(listener); return () => listeners.delete(listener); }
export const claimNextJob = (options) => rpc('claimNextJob', undefined, options);
export const checkpointJob = (claim, blockIds, classification) => rpcAt(claim.generation, 'checkpointJob', claim, blockIds, classification);
export const completeJob = (claim, entries) => rpcAt(claim.generation, 'completeJob', claim, entries);
export const failJob = (claim, options) => rpcAt(claim.generation, 'failJob', claim, options);
export const loadTrail = () => rpc('loadTrail');
// 仅开发预览使用：把整份骨架写成可识别的足迹，或清除这批预览足迹。
export const unlockAllTrail = (edges) => rpc('unlockAllTrail', edges);
export const clearDevTrail = () => rpc('clearDevTrail');
// 只读诊断统计（诊断页用）。
export const queueStats = () => rpc('queueStats');
export const loadQuestionRoutes = (conversationId) => rpc('loadQuestionRoutes', conversationId);
export const loadAnswerQuestionRoutes = (conversationId) => rpc('loadAnswerQuestionRoutes', conversationId);
export const retryQuestionRoutes = (messageId) => rpc('retryQuestionRoutes', messageId);
// 启动自愈：把历史上失败的本题路径任务一次性放回队列。
export const requeueFailedLocations = () => rpc('requeueFailedLocations');
export const loadPatternProgress = (subject) => rpc('loadPatternProgress', subject);
export const listPersonalNotes = () => rpc('listPersonalNotes');
export const savePersonalNote = (input) => rpc('savePersonalNote', input);
export const deletePersonalNote = (id) => rpc('deletePersonalNote', id);
export const listStarredQuestions = (options) => rpc('listStarredQuestions', options);
export const loadStarredQuestion = (id) => rpc('loadStarredQuestion', id);
export async function setQuestionStar(input) {
  const result = await rpc('setQuestionStar', input);
  if (!result.starred) knownImages.clear();
  return result;
}
export async function removeStarredQuestion(id) {
  const result = await rpc('removeStarredQuestion', id);
  knownImages.clear();
  return result;
}
export const getMessageQuestionClassification = (id) => rpc('getMessageQuestionClassification', id);
export const getMessageQuestionClassifications = (ids) => rpc('getMessageQuestionClassifications', ids);
export const requestMessageQuestionClassification = (id) => rpc('requestMessageQuestionClassification', id);
export const createPracticeRun = (input) => rpc('createPracticeRun', input);
export const appendPracticeItems = (run, items, status) => rpcAt(run.generation, 'appendPracticeItems', run.id, items, status);
export const updateConversation = (id, patch) => rpc('updateConversation', id, patch);
export async function deleteConversation(id, includeLearning, deep) {
  const result = await rpc('deleteConversation', id, includeLearning, deep);
  knownImages.clear();
  return result;
}
export const loadActivePractice = (subject = getActiveSubject()) => rpc('loadActivePractice', subject);
export const loadPracticeItem = (id) => rpc('loadPracticeItem', id);
// 重复点击同一思路时定位已有卡；出题时排除本对话已出过的题。
export const findExistingChatPractice = (options) => rpc('findExistingChatPractice', options);
export const listChatPracticeQuestionKeys = (conversationId) => rpc('listChatPracticeQuestionKeys', conversationId);
// 练习卡 → 来源回答：问答页用它在来源回答下面渲染卡片。
export const listChatPracticeOrigins = (conversationId) => rpc('listChatPracticeOrigins', conversationId);
export const listPracticeHistory = (options = {}) => rpc('listPracticeHistory', { ...options, subject: options.subject ?? getActiveSubject() });
export const loadPracticeUsage = (subject = getActiveSubject()) => rpc('loadPracticeUsage', subject);
export const searchConversations = (query, subject = getActiveSubject()) => rpc('searchConversations', query, subject);
export const listConversations = (subject = getActiveSubject()) => rpc('listConversations', subject);
export const gradePracticeItem = (run, itemId, attempt) => rpcAt(run.generation, 'gradePracticeItem', run.id, itemId, attempt);
export const revealPracticeItem = (run, itemId, options) => rpcAt(run.generation, 'revealPracticeItem', run.id, itemId, options);
export const advancePracticeItem = (run, itemId) => rpcAt(run.generation, 'advancePracticeItem', run.id, itemId);
export const recordPracticeHint = (run, itemId, level) => rpcAt(run.generation, 'recordPracticeHint', run.id, itemId, level);
export const savePracticeDraft = (run, itemId, text) => rpcAt(run.generation, 'savePracticeDraft', run.id, itemId, text);
export const finishChatPractice = (run, itemId) => rpcAt(run.generation, 'finishChatPractice', run.id, itemId);
export const setPracticeReview = (run, itemId, enabled) => rpcAt(run.generation, 'setPracticeReview', run.id, itemId, enabled);
export const listPracticeReviews = (subject = getActiveSubject()) => rpc('listPracticeReviews', subject);
export const disputePracticeItem = (run, itemId) => rpcAt(run.generation, 'disputePracticeItem', run.id, itemId);

function rememberImages(conversation) {
  // 先到先得：如果同一张图已经在当前会话里带着 bytes 等待保存，保留它的对象指纹，
  // 不要被“从库里读出来、只有 dataUrl”的视图冲掉。
  for (const message of conversation.messages ?? []) {
    if (message.image?.id && !knownImages.has(message.image.id)) knownImages.set(message.image.id, null);
  }
  for (const message of conversation.messages ?? []) {
    for (const attachment of message.attachments ?? []) if (!knownImages.has(attachment.id)) knownImages.set(attachment.id, null);
  }
  return conversation;
}

function prepareChanges(changes) {
  const prepared = {};
  if (changes.modelConfig !== undefined) prepared.modelConfig = { ...changes.modelConfig };
  if (changes.onboarded !== undefined) prepared.onboarded = changes.onboarded;
  if (changes.preferences !== undefined) prepared.preferences = { ...changes.preferences, trailExpanded: { ...changes.preferences.trailExpanded } };
  if (changes.conversations !== undefined) prepared.conversations = changes.conversations.map((conversation) => ({
    id: conversation.id, title: conversation.title, createdAt: conversation.createdAt, updatedAt: conversation.updatedAt, pinned: conversation.pinned,
    methodId: conversation.methodId, titleStatus: conversation.titleStatus,
    // 学科必须跟着会话走：历史列表与搜索都按它过滤，缺字段会退回高数。
    subject: conversation.subject,
    revisionPaths: conversation.revisionPaths, revisionViewOnly: conversation.revisionViewOnly,
    // D9：增量保存协议。persistence 只在 messages 里带脏消息，每条消息用 seq 标明
    // 它在会话消息数组里的下标，RPC 负载因此不再随会话总长度增长。
    ...(conversation.incremental ? { incremental: true } : {}),
    messages: (conversation.messages ?? []).map((message) => {
      const result = {
        id: message.id, role: message.role, content: message.content, createdAt: message.createdAt,
        status: message.status, error: message.error, recheckOf: message.recheckOf, imageCorrected: message.imageCorrected,
        reasoningContent: message.reasoningContent, ocrText: message.ocrText,
        superseded: message.superseded, revisionOf: message.revisionOf, revisionAction: message.revisionAction,
        ...(Number.isInteger(message.seq) ? { seq: message.seq } : {}),
      };
      if (message.image) {
        const image = message.image;
        result.image = { id: image.id, name: image.name, mime: image.mime };
        const bytes = pendingImageBytes(image);
        if (bytes) {
          result.image.bytes = bytes;
          if (image.replaceImage) result.image.replaceImage = true;
        }
      }
      if (message.attachments) result.attachments = message.attachments.map((attachment) => {
        const item = { id: attachment.id, kind: attachment.kind, name: attachment.name, mime: attachment.mime, text: attachment.text };
        const bytes = pendingImageBytes(attachment);
        if (bytes) {
          item.bytes = bytes;
          if (attachment.replaceImage) item.replaceImage = true;
        }
        return item;
      });
      return result;
    }),
  }));
  return prepared;
}

export const initializeDatabase = () => rpc('initializeDatabase');
export async function loadConversation(id) { return rememberImages(await rpc('loadConversation', id)); }
export async function loadImage(id) {
  const image = await rpc('loadImage', id);
  knownImages.set(image.id, imageToken(image.bytes));
  return image;
}
export async function saveChanges(changes = {}) {
  try { return await rpc('saveChanges', prepareChanges(changes)); }
  catch (error) { knownImages.clear(); throw error; }
}
// Preserve callers' API name while allowing only a credential-free file export.
export const exportDatabase = () => rpc('exportBackup');
export const prepareImport = (bytes) => rpc('prepareImport', bytes);
export const cancelImport = (token) => rpc('cancelImport', token);
export async function commitImport(token, options = {}) {
  const result = await rpc('commitImport', token, options);
  knownImages.clear();
  return result;
}
export async function clearDatabase() {
  const result = await rpc('clearDatabase');
  knownImages.clear();
  return result;
}
