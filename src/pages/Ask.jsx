import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, memo } from 'react'
import { ArrowUp, Camera, Plus, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Copy, Image as ImageIcon, Paperclip, Pencil, RotateCcw, Square, Star, X, FileText } from 'lucide-react'
import { useAppStore } from '../store/appStore.js'
import MathMarkdown from '../components/MathMarkdown.jsx'
import { bareFormulaMarkdown } from '../components/mathContent.js'
import MessageImageStrip from '../components/MessageImageStrip.jsx'
import MessageImageViewer from '../components/MessageImageViewer.jsx'
import UserOcrCard from '../components/UserOcrCard.jsx'
import ThinkingIndicator from '../components/ThinkingIndicator.jsx'
import ChatPracticeCard from '../components/ChatPracticeCard.jsx'
import AnimatedDisclosure from '../components/AnimatedDisclosure.jsx'
import AnswerLearningFooter from '../components/AnswerLearningFooter.jsx'
import ThinkingSwitch from '../components/ThinkingSwitch.jsx'
import useQuestionScroll from '../app/useQuestionScroll.js'
import useMessageWindow from '../app/useMessageWindow.js'
import { thinkingCapability } from '../core/ai/answerThinking.js'
import { loadSkeleton } from '../core/skeleton/load.js'
import { useChatPracticeStore } from '../store/chatPracticeStore.js'
import { visibleMessages, revisionIndex } from '../core/chat/revisions.js'
import { messageText } from '../core/chat/messageText.js'
import { wantsChatPractice } from '../core/chat/practiceIntent.js'
import { getMessageQuestionClassification, getMessageQuestionClassifications, requestMessageQuestionClassification, setQuestionStar, onDatabaseChange, loadAnswerQuestionRoutes, listChatPracticeOrigins } from '../core/db/database.js'
import { copyPlainText } from '../core/ui/clipboard.js'
import { registerFormulaComposer } from '../core/ui/formulaSelection.js'
import '../styles/message-actions.css'
import { readAttachment, FILE_ACCEPT } from '../core/files/input.js'
import { isNative, pickNativePhoto, photoToFile, onRestoredPhoto } from '../core/platform/photos.js'
import { hideInputKeyboard, recentNativePhotos } from '../core/platform/attachments.js'
import { matchesPendingPhoto, submissionAttachment } from '../core/images/crop.js'
import '../styles/image-crop.css'
const CameraCapture = lazy(() => import('../components/CameraCapture.jsx'))
const ImageCrop = lazy(() => import('../components/ImageCrop.jsx'))

function Ask({ active = true }) {
  const currentId = useAppStore((state) => state.currentConversationId)
  const questionFocus = useAppStore((state) => state.questionFocus)
  const conversation = useAppStore((state) => state.conversations.find((item) => item.id === state.currentConversationId))
  const supportsImage = useAppStore((state) => state.modelConfig.supportsImage)
  const modelConfig = useAppStore((state) => state.modelConfig)
  const thinkingMode = useAppStore((state) => state.preferences.answerThinking)
  const setAnswerThinking = useAppStore((state) => state.setAnswerThinking)
  const sendMessage = useAppStore((state) => state.sendMessage)
  const stopGenerating = useAppStore((state) => state.stopGenerating)
  const selectMessageRevision = useAppStore((state) => state.selectMessageRevision)
  const repairAnswer = useAppStore((state) => state.repairAnswer)
  const regenerateAnswer = useAppStore((state) => state.regenerateAnswer)
  const reviseUserMessage = useAppStore((state) => state.reviseUserMessage)
  const conversationLoading = useAppStore((state) => state.conversationLoading)
  const dataOperation = useAppStore((state) => state.dataOperation)
  const storageInitialized = useAppStore((state) => state.storageInitialized)
  const storageError = useAppStore((state) => state.storageError)
  // 学科切换后，用于知识点对照的骨架索引需要整体重读。
  const subjectEpoch = useAppStore((state) => state.subjectEpoch)
  const [draft, setDraft] = useState('')
  // 首次引导：输入框里的题是我们预置的，用户只能点发送、改不了。
  // 锁只对"那一场会话"生效，切到别的会话不会连带锁住。
  const guidedComposer = useAppStore((state) => state.guidedComposer)
  const lockedComposer = Boolean(guidedComposer && guidedComposer.conversationId === currentId)
  const updateDraft = (text) => { setDraft(text); useAppStore.getState().setChatDraft(currentId, text) }
  const [openActionsId, setOpenActionsId] = useState(null)
  const [viewer, setViewer] = useState(null)
  const [toast, setToast] = useState('')
  const [editing, setEditing] = useState(null)
  const [answering, setAnswering] = useState(null)
  const practiceBusy = useChatPracticeStore((state) => Boolean(state.busy[answering?.id]))
  const answeringFinished = useChatPracticeStore((state) => Boolean(state.items[answering?.id]?.finishedAt))
  const [classifications, setClassifications] = useState({})
  const [questionRoutes, setQuestionRoutes] = useState({})
  const [skeleton, setSkeleton] = useState(null)
  const [starring, setStarring] = useState(false)
  const [attachments, setAttachments] = useState([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [crop, setCrop] = useState(null)
  const [recentPhotos, setRecentPhotos] = useState([])
  const [recentDenied, setRecentDenied] = useState(false)
  const [readProgress, setReadProgress] = useState('')
  const [readingImage, setReadingImage] = useState(false)
  const [inputError, setInputError] = useState('')
  const toastTimer = useRef(0)
  const notify = useCallback((text) => {
    setToast(text)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2200)
  }, [])
  const openImage = useCallback((images, index) => {
    setOpenActionsId(null)
    setViewer({ images, index })
  }, [])
  useEffect(() => () => clearTimeout(toastTimer.current), [])
  const inputRef = useRef(null)
  const classificationEpoch = useRef(0)
  const flowRef = useRef(null)
  const contentRef = useRef(null)
  const galleryRef = useRef(null)
  const cameraRef = useRef(null)
  const fileRef = useRef(null)
  const imageTaskRef = useRef({ version: 0, controller: null })
  const restoredHandler = useRef(null)
  const allMessages = conversation?.messages ?? []
  // P5：会话内容没变时消息列表保持同一引用，下面的 userIds / 定位签名才不会每次都重建。
  const messages = useMemo(() => visibleMessages(allMessages), [allMessages])
  const userIds = useMemo(() => messages.filter((item) => item.role === 'user').map((item) => item.id), [messages])
  // E3：整会话一次建索引，渲染期只查表。原来对每条 user 消息各调用一次
  // revisionVersions（合计 O(n·u)），流式期间每次重渲染都要重算一遍。
  const revisionLookup = useMemo(() => revisionIndex(allMessages), [allMessages])
  const editingMessage = editing && messages.find((message) => message.id === editing.id)
  const writing = editing || answering
  const composerText = writing ? writing.text : draft
  const canSubmit = editing ? Boolean(editingMessage && (editing.text.trim() || editingMessage.image || editingMessage.attachments?.length || editingMessage.ocrText)) : answering ? Boolean(answering.text.trim()) : Boolean(draft.trim() || attachments.length)
  const busy = messages.some((message) => message.status === 'streaming') || practiceBusy
  // 一题一槽：同一对话里只有最新一张练习卡默认展开。
  const latestPracticeMessageId = [...messages].reverse().find((message) => message.practiceItemId)?.id
  // 卡片挂在"发起它的那条回答"下面，而不是一律追加到对话末尾。
  // 来源回答 id 存在练习题的 provenance 里，这里只读一份 messageId → answerId 的映射。
  const practiceMessageKey = messages.filter((message) => message.practiceItemId).map((message) => message.id).join('|')
  const [practiceOrigins, setPracticeOrigins] = useState({})
  useEffect(() => {
    if (!currentId) { setPracticeOrigins({}); return }
    let live = true
    const load = async () => {
      try {
        const list = await listChatPracticeOrigins(currentId)
        if (live) setPracticeOrigins(Object.fromEntries(list.map((item) => [item.messageId, item.answerId])))
      } catch { /* 查询失败就退回末尾显示，不阻塞问答 */ }
    }
    load()
    const unsubscribe = onDatabaseChange(({ method }) => {
      if (['createPracticeRun', 'appendPracticeItems', 'deleteConversation', 'commitImport', 'clearDatabase'].includes(method)) load()
    })
    return () => { live = false; unsubscribe() }
  }, [currentId, practiceMessageKey])
  const practiceByAnswer = useMemo(() => {
    const known = new Set(messages.map((message) => message.id))
    const map = new Map()
    for (const message of messages) {
      if (!message.practiceItemId) continue
      const answerId = practiceOrigins[message.id]
      if (!answerId || !known.has(answerId)) continue
      const list = map.get(answerId) ?? []
      list.push(message)
      map.set(answerId, list)
    }
    return map
  }, [messages, practiceOrigins])
  const [highlightId, setHighlightId] = useState('')
  useEffect(() => {
    if (!questionFocus?.messageId) return
    setHighlightId(questionFocus.messageId)
    const timer = setTimeout(() => setHighlightId(''), 1600)
    return () => clearTimeout(timer)
  }, [questionFocus?.messageId, questionFocus?.nonce])
  const blocked = Boolean(conversationLoading || conversation?.loaded === false || dataOperation)
  // 公式浮窗的「有问题…」把公式作为 Markdown 数学块带入当前输入框，不清空已有草稿。
  // 只登记真正可编辑的正常输入框；编辑旧消息、写关键步骤或引导锁定时不提供该动作。
  useEffect(() => {
    if (!active || writing || blocked || lockedComposer) return undefined;
    return registerFormulaComposer((text) => {
      const input = inputRef.current;
      const addition = String(text ?? '');
      if (!input || input.disabled || input.readOnly || !addition.trim()) return false;
      if (input.getAttribute('aria-label') !== '输入题目') return false;
      if (useAppStore.getState().currentConversationId !== currentId) return false;
      input.focus();
      const existing = input.value;
      const next = existing.trim() ? existing.replace(/\s+$/, '') + '\n\n' + addition : addition;
      setDraft(next);
      useAppStore.getState().setChatDraft(currentId, next);
      setInputError('');
      requestAnimationFrame(() => {
        const target = inputRef.current;
        if (!target) return;
        target.focus();
        const end = target.value.length;
        target.setSelectionRange(end, end);
        target.scrollTop = target.scrollHeight;
      });
      return true;
    });
  }, [active, blocked, currentId, lockedComposer, writing]);
  // 出题分流：措辞像出题时，在输入框上方给一个「用题库」的显式入口；
  // 直接发送则交给模型随手出题（不再由关键词劫持）。
  const bankOffer = !writing && !blocked && !readingImage && attachments.length === 0 && Boolean(draft.trim()) && wantsChatPractice(draft)
  useEffect(() => { if (answeringFinished) setAnswering(null) }, [answeringFinished])
  const questionScroll = useQuestionScroll({ flowRef, contentRef, currentId, userIds, active, ready: !blocked, focus: questionFocus,
    onFocused: focus => { if (useAppStore.getState().questionFocus === focus) useAppStore.setState({ questionFocus: null }) } })
  // P1：长会话先只渲染最近 4 轮，向上滚到窗口上沿再分批补出更早的消息。
  const messageWindow = useMessageWindow({ flowRef, messages, currentId, focus: questionFocus })
  const renderedMessages = useMemo(() => messages.slice(messageWindow.start), [messages, messageWindow.start])
  const renderedIds = useMemo(() => new Set(renderedMessages.map((message) => message.id)), [renderedMessages])
  // 题签只认 AI 的分类结果。这里一次取回当前消息窗口的标记和收藏状态，
  // 替代过去“每条消息打开菜单才查一次”的往返；分类任务完成时只补一次。
  const classificationIds = useMemo(() => renderedMessages
    .filter((message) => message.role === 'user' && !message.superseded && message.isMathQuestion !== false)
    .map((message) => message.id).join('|'), [renderedMessages])
  useEffect(() => {
    if (!storageInitialized || blocked || !classificationIds) return
    const ids = classificationIds.split('|');
    const owner = classificationEpoch.current;
    let live = true, sequence = 0;
    async function load() {
      const current = ++sequence;
      try {
        const list = await getMessageQuestionClassifications(ids);
        if (!live || current !== sequence || classificationEpoch.current !== owner) return;
        setClassifications(Object.fromEntries(list.map((item) => [item.messageId, item])));
      } catch { /* 分类读取失败不阻塞对话；后台任务会继续尝试。 */ }
    }
    load();
    const unsubscribe = onDatabaseChange(({ method }) => {
      if (!['checkpointJob', 'completeJob', 'setQuestionStar', 'removeStarredQuestion', 'commitImport', 'clearDatabase'].includes(method)) return;
      load();
    });
    return () => { live = false; unsubscribe(); };
  }, [classificationIds, currentId, storageInitialized, blocked])
  useEffect(() => {
    if (!openActionsId) return;
    const close = (event) => {
      if (event.target.closest?.('.message-user')?.dataset.messageId === openActionsId) return;
      setOpenActionsId(null);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [openActionsId])
  useEffect(() => {
    if (!openActionsId) return;
    const timer = setTimeout(() => {
      const tray = document.querySelector(`.message-user[data-message-id="${openActionsId}"] .message-action-tray`);
      const bounds = flowRef.current?.getBoundingClientRect();
      if (!tray || !bounds) return;
      if (tray.getBoundingClientRect().bottom > bounds.bottom - 8) tray.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 240);
    return () => clearTimeout(timer);
  }, [openActionsId])
  const [pendingNav, setPendingNav] = useState(0)
  // 补全窗口的那一帧渲染完成后才定位，避免在只有后几轮的 DOM 上算出"没有上一个输入"。
  useLayoutEffect(() => {
    if (!pendingNav) return
    setPendingNav(0)
    questionScroll.navigate(pendingNav)
  }, [pendingNav])
  const thinking = thinkingCapability(modelConfig)
  const thinkingOn = thinking.switchable ? (thinkingMode === 'auto' ? thinking.defaultOn : thinkingMode === 'enabled') : thinking.defaultOn
  const imageReason = supportsImage ? '拍照或选择题目图片。' : '尚未开启图片支持，请在设置中确认模型能力后勾选。'
  restoredHandler.current = async (result) => {
    if (!active || !result || !supportsImage || blocked || busy) return
    const owner = useAppStore.getState().currentConversationId
    try { const file = await photoToFile(result); if (useAppStore.getState().currentConversationId === owner) chooseFile(file) }
    catch (error) { setInputError(error.userMessage || '拍摄的图片暂时没能恢复，请重新选择。') }
  }
  useEffect(() => onRestoredPhoto((result) => restoredHandler.current?.(result)), [])

  useLayoutEffect(() => {
    const store = useAppStore.getState()
    setDraft(store.guidedComposer?.conversationId === currentId ? store.guidedComposer.text : (store.chatDrafts[currentId] ?? ''))
    setOpenActionsId(null)
    setViewer(null)
    setToast('')
    setEditing(null)
    setAnswering(null)
    setClassifications({})
    setQuestionRoutes({})
    setStarring(false)
    classificationEpoch.current++
    setAttachments([])
    setPickerOpen(false)
    setCameraOpen(false)
    setCrop(null)
    setReadingImage(false)
    setInputError('')
    // 切换会话不再自动聚焦输入框：手机上一聚焦就弹键盘，而用户切会话的第一件事
    // 往往是看内容或传图片，不是打字。想输入时点一下输入框即可（桌面同理）。
  }, [currentId])

  useLayoutEffect(() => () => {
    imageTaskRef.current.version += 1
    imageTaskRef.current.controller?.abort()
  }, [currentId])

  useEffect(() => {
    let live = true;
    loadSkeleton().then(value => { if (live) setSkeleton(value) }).catch(() => {});
    return () => { live = false };
  }, [subjectEpoch])
  useEffect(() => {
    if (!currentId) return;
    // 路径整理是后台任务：完成时只会广播一次变更。那一次通知一旦没接住
    // （正好在数据操作里、或正赶上页面重挂载），以前就永远停在"整理中"，
    // 只能切会话才好。这里补两层：被挡住就稍后重试，没定下来就自己轮询。
    const POLL_MS = 2500, RETRY_MS = 800, MAX_POLLS = 48; // 最多盯约 2 分钟
    let live = true, request = 0, timer = 0, polls = 0;
    const stopTimer = () => { if (timer) { clearTimeout(timer); timer = 0 } };
    const later = (delay, run) => { stopTimer(); if (live && polls < MAX_POLLS) { polls += 1; timer = setTimeout(run, delay) } };
    async function refresh() {
      stopTimer();
      const state = useAppStore.getState();
      if (!state.storageInitialized || state.dataOperation) { later(RETRY_MS, refresh); return }
      const sequence = ++request;
      try {
        const results = await loadAnswerQuestionRoutes(currentId);
        if (!live || sequence !== request) return;
        const grouped = {};
        for (const item of results) (grouped[item.answerId] ??= []).push(item);
        setQuestionRoutes(grouped);
        if (results.some(item => item.status !== 'done' && item.status !== 'failed')) later(POLL_MS, refresh);
      } catch { /* Background routes never interrupt reading or answering. */ }
    }
    refresh();
    const unsubscribe = onDatabaseChange(({ method }) => {
      if (!['saveChanges','checkpointJob','completeJob','failJob','retryQuestionRoutes','commitImport','clearDatabase'].includes(method)) return;
      polls = 0;   // 有真事件进来就重置预算，说明确实有进展
      refresh();
    });
    return () => { live = false; stopTimer(); unsubscribe() };
  }, [currentId])

  useEffect(() => {
    if (active) return
    setOpenActionsId(null); setViewer(null); setPickerOpen(false); setCameraOpen(false); setCrop(null)
  }, [active])
  useEffect(() => {
    if (!writing || !active) return
    const frame = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [writing?.id, active])
  // 这里原本还有一条「blocked/currentId 变化就把焦点塞进输入框」的 layout effect，
  // 已删除：它会让每次切换会话或解除阻塞时都弹出键盘。

  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`
  }, [composerText, writing?.id])

  async function submit(event) {
    event.preventDefault()
    if (!active || !canSubmit || readingImage || busy || blocked) return
    if (editing) {
      if (editingMessage) retryOrEdit(editingMessage, editing.text, 'edit')
      return
    }
    if (answering) {
      const current = answering
      await useChatPracticeStore.getState().flushDraft(current.id)
      const saved = await useChatPracticeStore.getState().submit(current.id, { mode: 'steps', steps: current.text })
      if (saved && useAppStore.getState().currentConversationId === currentId) setAnswering(value => value?.id === current.id ? null : value)
      return
    }
    setInputError('')
    // 压缩在“发送”这一拍由 sendMessage 启动，并放到后台与模型请求并行。这里不再等它：
    // 选图仍只出预览，裁切过的图仍只在裁切时压一次，上传用的始终是原图 dataUrl。
    // 显式的 /练习 仍然直达题库；其余一律交给模型。
    const explicitBank = /^(?:\/练习|\/practice)(?:\s|$)/i.test(draft.trim())
    sendMessage(draft, {
      ...(explicitBank ? { useBank: true } : {}),
      ...(attachments.length ? { attachments: attachments.map(submissionAttachment) } : {}),
    })
    // 题已经发出去了，预置的那道题就该解锁：否则下次回到这个会话，
    // 输入框里还挂着同一道题，看起来像"它又要我问一遍"。
    if (lockedComposer) useAppStore.getState().setGuidedComposer(null)
    updateDraft('')
    setAttachments([])
    setPickerOpen(false)
    inputRef.current.focus({ preventScroll: true })
  }

  function ensureClassification(message) {
    if (!storageInitialized || blocked) return;
    const known = classifications[message.id];
    if (known?.status === 'complete' || (message.isMathQuestion !== null && message.isMathQuestion !== undefined)) return;
    const owner = classificationEpoch.current, id = currentId;
    Promise.resolve(requestMessageQuestionClassification(message.id)).then((result) => {
      if (!result || classificationEpoch.current !== owner || useAppStore.getState().currentConversationId !== id) return;
      setClassifications((items) => ({ ...items, [message.id]: result }));
    }).catch(() => { /* 分类失败不打断消息操作。 */ });
  }

  async function refreshClassification(message, request = false) {
    if (!useAppStore.getState().storageInitialized || dataOperation) return
    const owner = classificationEpoch.current, id = currentId
    try {
      let result = await getMessageQuestionClassification(message.id)
      if (request && result.isMathQuestion == null) {
        await requestMessageQuestionClassification(message.id)
        result = await getMessageQuestionClassification(message.id)
      }
      if (classificationEpoch.current === owner && useAppStore.getState().currentConversationId === id) {
        setClassifications((items) => ({ ...items, [message.id]: result }))
      }
    } catch { /* A failed background tag leaves the ordinary message actions available. */ }
  }

  async function starMessage(message) {
    if (starring || blocked) return
    const owner = classificationEpoch.current
    const current = classifications[message.id]
    setStarring(true); setInputError('')
    try {
      await setQuestionStar({ messageId: message.id, starred: !current?.starred })
      await refreshClassification(message)
    } catch (failure) {
      if (owner === classificationEpoch.current) setInputError(failure.userMessage || '收藏尚未保存，请重试。')
    } finally { if (owner === classificationEpoch.current) setStarring(false) }
  }

  function retryOrEdit(message, content, action) {
    if (busy || blocked) return
    if (message.image && !supportsImage) { setInputError('请先在设置中开启当前模型的图片支持，再重新发送这道图片题。'); return }
    const pending = reviseUserMessage(message.id, content, { action, conversationId: currentId })
    if (pending) { setEditing(null); Promise.resolve(pending).catch(() => setInputError('暂时无法重新发送，请重试。')) }
  }

  function toggleActions(message, viaKeyboard = false) {
    const next = openActionsId === message.id ? null : message.id;
    setOpenActionsId(next);
    if (!next) return;
    ensureClassification(message);
    if (viaKeyboard) requestAnimationFrame(() => {
      document.querySelector(`.message-user[data-message-id="${message.id}"] .message-action-button:not(:disabled)`)?.focus({ preventScroll: true });
    });
  }

  async function copyMessage(message) {
    const value = messageText(message);
    setOpenActionsId(null);
    if (!value) { notify('这条消息没有可复制的文字'); return; }
    const copied = await copyPlainText(value);
    notify(copied ? '消息已复制（LaTeX 源码）' : '复制失败，请手动选择文字');
  }

  function editMessage(message) {
    setOpenActionsId(null); setPickerOpen(false); setAnswering(null);
    setEditing({ id: message.id, text: message.content || '' });
  }

  function retryMessage(message) {
    setOpenActionsId(null);
    retryOrEdit(message, undefined, 'retry');
  }

  function removeAttachment(id) {
    imageTaskRef.current.version += 1
    imageTaskRef.current.controller?.abort()
    setAttachments((items) => items.filter((item) => item.id !== id))
    setReadingImage(false)
    // 移除附件同样不抢焦点：手机上会立刻弹出键盘，打断「换一张图」的操作。
  }

  async function openCrop(attachment) {
    if (attachment.kind !== 'image' || attachment.documentImage || readingImage || busy || blocked) return
    const ownerId = useAppStore.getState().currentConversationId
    await hideInputKeyboard(inputRef.current).catch(() => {})
    if (useAppStore.getState().currentConversationId !== ownerId) return
    setPickerOpen(false)
    setCrop({ attachment, ownerId })
  }

  function applyCrop(attachment) {
    if (!crop || crop.ownerId !== useAppStore.getState().currentConversationId) return
    setAttachments((items) => items.map((item) => item.id === crop.attachment.id ? attachment : item))
    setCrop(null)
  }

  async function chooseFile(file, sourceUri) {
    if (!file) return
    if (busy || blocked) return
    const ownerId = useAppStore.getState().currentConversationId
    const version = ++imageTaskRef.current.version
    const controller = new AbortController()
    imageTaskRef.current.controller?.abort()
    imageTaskRef.current.controller = controller
    setInputError('')
    setOpenActionsId(null)
    setReadingImage(true)
    setReadProgress('正在读取附件…')
    try {
      // 选图/拍照只做解码与预览；压缩仍由“发送”触发，但由 sendMessage 放到后台执行，
      // 不再挡住发送。用户若再裁切也不会白压一次大图，且全程只压最终要用的那一块。
      const result = await readAttachment(file, { signal: controller.signal, supportsImage, compress: null, onProgress: (progress) => {
        if (imageTaskRef.current.version === version) setReadProgress(progress)
      } })
      if (imageTaskRef.current.version !== version) return
      const current = useAppStore.getState()
      if (current.currentConversationId !== ownerId || current.route !== 'main' || current.activeArea !== 'ask') return
      const documentImages = result.some((item) => item.kind === 'document')
      const prepared = result.map((item) => ({ ...item, ...(sourceUri ? { sourceUri } : {}), ...(documentImages && item.kind === 'image' ? { documentImage: true } : {}), ...(item.kind === 'image' ? { pendingCompress: true } : {}) }))
      setAttachments((items) => [...items, ...prepared])
      if (!isNative()) setRecentPhotos((items) => [...prepared.filter((item) => item.kind === 'image' && !item.documentImage), ...items].slice(0,12))
    } catch (error) {
      if (imageTaskRef.current.version !== version || controller.signal.aborted) return
      setInputError(error.userMessage || (/^[\u4e00-\u9fff]/.test(error.message ?? '') ? error.message : '附件读取失败，请检查文件是否损坏，或换一个格式后重试。'))
    } finally {
      if (imageTaskRef.current.version === version) setReadingImage(false)
    }
  }

  async function pickPhoto(source) {
    if (!isNative()) { if(source==='camera')setCameraOpen(true);else galleryRef.current?.click();return }
    if (!supportsImage || busy || blocked) return
    const owner = useAppStore.getState().currentConversationId
    try {
      const file = await pickNativePhoto(source)
      const current = useAppStore.getState()
      if (file && current.currentConversationId === owner && current.route === 'main' && current.activeArea === 'ask') chooseFile(file)
    } catch (error) { setInputError(error.userMessage || '暂时无法打开相机或相册。') }
  }

  async function openPicker() {
    if (pickerOpen) { setPickerOpen(false); return }
    setInputError('')
    // 收键盘只是顺手一步：原生调用若卡住，不能连带把本地面板也一起卡死（＋ 点了没反应）。
    await Promise.race([hideInputKeyboard(inputRef.current).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 400))])
    setPickerOpen(true)
    if (isNative() && supportsImage) {
      const owner = useAppStore.getState().currentConversationId
      const access = await recentNativePhotos().catch(() => ({ photos: [], denied: false }))
      if (useAppStore.getState().currentConversationId === owner) { setRecentPhotos(access.photos); setRecentDenied(access.denied) }
    }
  }

  useEffect(() => {
    if (!pickerOpen) return
    const close = (event) => { if (event.key === 'Escape') { event.preventDefault(); setPickerOpen(false) } }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [pickerOpen])

  // P1：窗口外的更早输入还不在 DOM 里，先把窗口补全，再在下一帧定位。
  function goToQuestion(direction) {
    if (direction < 0 && messageWindow.start > 0) { messageWindow.revealAll(); setPendingNav(-1); return }
    questionScroll.navigate(direction)
  }

  // 练习卡的统一样子：末尾兜底和"挂到来源回答下面"共用同一份，避免两处行为分叉。
  const writePractice = (id) => { const practice = useChatPracticeStore.getState(); setEditing(null); setPickerOpen(false)
    setAnswering({ id, text: practice.drafts[id] ?? practice.items[id]?.answer?.draft ?? practice.items[id]?.answer?.steps ?? '' }) }
  const anotherPractice = (id, ai) => useAppStore.getState().startRelatedFromItem(id, { ai })
  const renderPracticeCard = (message) => <ChatPracticeCard key={message.id} messageId={message.id} itemId={message.practiceItemId}
    isLatest={message.id === latestPracticeMessageId} highlighted={highlightId === message.id}
    onAnother={anotherPractice} onWrite={writePractice} />
  return (
    <div className="ask-page flex min-h-0 flex-1 flex-col">
      <div ref={flowRef} className="conversation-flow"
        onScroll={questionScroll.onScroll}>
        <div ref={contentRef} className="conversation-content">
        {/* P1 哨兵：贴住内容区顶部，-22 抵消 .conversation-content 的 gap，渲染窗口外消息时不留空白 */}
        <div ref={messageWindow.sentinelRef} aria-hidden="true" style={{ height: 1, marginBottom: -22 }} />
        {conversationLoading && <p className="muted message-status">正在读取会话…</p>}
        {renderedMessages.map((message) => {
          // 这张练习卡已经有来源回答，并且来源回答就在当前渲染窗口里：
          // 它会在来源回答下面渲染，这里跳过，避免同一张卡出现两次。
          const sourceAnswerId = message.practiceItemId ? practiceOrigins[message.id] : null
          if (sourceAnswerId && renderedIds.has(sourceAnswerId)) return null
          const anchoredCards = message.role === 'assistant' ? practiceByAnswer.get(message.id) : null
          const versions = message.role === 'user' ? revisionLookup.versionsOf(message.id) : []
          const versionIndex = versions.findIndex(item => item.id === message.id)
          const switchVersion = (offset) => { if (selectMessageRevision(versions[versionIndex + offset]?.id)) { setOpenActionsId(null); setEditing(null); setAnswering(null) } }
          const classification = classifications[message.id]
          const isQuestion = message.role === 'user' && (classification ? classification.isMathQuestion === true : message.isMathQuestion === true)
          const actionsOpen = message.role === 'user' && openActionsId === message.id
          const actionsId = `message-actions-${message.id}`
          const documents = (message.attachments ?? []).filter((attachment) => attachment.kind === 'document')
          const documentMarkup = documents.map((attachment) => <div key={attachment.id} className="message-document"><FileText size={20} /><span>{attachment.name}</span></div>)
          const copyMessageLabel = '复制消息（含 LaTeX 源码）'
          return <Fragment key={message.id}><article className={`message message-${message.role}${actionsOpen ? ' is-open' : ''}`} aria-label={message.role === 'user' ? '你的消息' : '助手的消息'}
            data-message-id={message.id}
            data-user-message-id={message.role === 'user' ? message.id : undefined}
            tabIndex={message.role === 'user' && active ? 0 : undefined}
            aria-expanded={message.role === 'user' ? actionsOpen : undefined} aria-controls={message.role === 'user' ? actionsId : undefined}
            onContextMenu={message.role === 'user' ? (event) => {
              if (event.target.closest('button,a,input,textarea,select')) return
              event.preventDefault(); setOpenActionsId(message.id); ensureClassification(message)
            } : undefined}
            onKeyDown={(event) => {
              if (message.role !== 'user') return
              if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); setOpenActionsId(message.id); ensureClassification(message); return }
              if (event.key === 'Escape' && actionsOpen) { event.preventDefault(); setOpenActionsId(null); event.currentTarget.focus(); return }
              if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); toggleActions(message, true) }
            }}>
            <MessageImageStrip message={message} onOpen={openImage} />
            {message.role === 'user' ? <>
              <div className="message-user-bubble" onClick={(event) => {
                if (event.target.closest('button,a,input,textarea,select')) return
                if ((window.getSelection?.()?.toString() ?? '').trim()) return
                toggleActions(message)
              }}>
                {isQuestion && <button className="message-star-tab" type="button" aria-label={classification?.starred ? '取消收藏这道题' : '收藏这道题'} aria-pressed={Boolean(classification?.starred)} title={classification?.starred ? '取消收藏' : '收藏这道题'} disabled={starring || blocked}
                  onClick={(event) => { event.stopPropagation(); starMessage(message); }}>
                  <span className="message-star-shape"><Star size={15} strokeWidth={1.7} aria-hidden="true" /></span>
                </button>}
                {documentMarkup}
                {message.ocrText && <UserOcrCard text={message.ocrText} onNotify={notify} />}
                {message.content && (message.partial
                  ? <p className="message-partial">{message.content}{message.pendingDetail && <span className="muted field-hint"> · {message.pendingDetail}</span>}</p>
                  : <MathMarkdown streaming={message.status === 'streaming'}>{bareFormulaMarkdown(message.content)}</MathMarkdown>)}
              </div>
              <div className="message-action-drawer" id={actionsId}>
                <div className="message-action-drawer-inner">
                  <div className="message-action-tray" role="group" aria-label="消息操作">
                    <button className="message-action-button" type="button" data-action="copy" tabIndex={actionsOpen ? undefined : -1} aria-label={copyMessageLabel} title={copyMessageLabel} disabled={!messageText(message)} onClick={() => copyMessage(message)}><Copy size={18} strokeWidth={1.7} aria-hidden="true" /></button>
                    <button className="message-action-button" type="button" data-action="edit" tabIndex={actionsOpen ? undefined : -1} aria-label="编辑" title="编辑" disabled={busy || blocked} onClick={() => editMessage(message)}><Pencil size={18} strokeWidth={1.7} aria-hidden="true" /></button>
                    <button className="message-action-button" type="button" data-action="retry" tabIndex={actionsOpen ? undefined : -1} aria-label="重试" title="重试" disabled={busy || blocked} onClick={() => retryMessage(message)}><RotateCcw size={18} strokeWidth={1.7} aria-hidden="true" /></button>
                  </div>
                </div>
              </div>
            </> : <>
              {documentMarkup}
              {message.practiceItemId ? renderPracticeCard(message)
                : message.partial
                  // 题面还在流里（JSON 未收尾）：纯文本显示，半截 $…$ 不进 KaTeX
                  ? <p className="message-partial">{message.content}{message.pendingDetail && <span className="muted field-hint"> · {message.pendingDetail}</span>}</p>
                  : message.content && <MathMarkdown streaming={message.status === 'streaming'}>{message.content}</MathMarkdown>}
              {!message.content && message.status === 'streaming' && <ThinkingIndicator />}
            </>}
            {message.error && <p className="muted message-status">{message.error}</p>}
            {message.repaired && !message.error && <p className="muted message-status">已从上次中断处继续</p>}
            {message.canRepair && !busy && <div className="message-repair-actions">
              <button type="button" className="practice-text-button" disabled={blocked} onClick={() => repairAnswer(currentId, message.id, { manual: true })}>继续</button>
              <button type="button" className="practice-text-button" disabled={blocked} onClick={() => regenerateAnswer(currentId, message.id)}>重新生成</button>
            </div>}
            {message.role === 'assistant' && message.status === 'complete' && !message.practiceItemId && questionRoutes[message.id]?.map(result =>
              <AnswerLearningFooter key={`${message.id}:${result.messageId}:${result.sourceAnswerId}`} result={result} skeleton={skeleton} disabled={busy || blocked} />)}
            {/* 从这条回答点出来的练习卡，挂在它下面；多条按创建顺序排，最新一张展开。 */}
            {!!anchoredCards?.length && <div className="message-anchored-practices">
              {anchoredCards.map((practice) => <div className="message-anchored-practice" key={practice.id}>{renderPracticeCard(practice)}</div>)}
            </div>}
          </article>
          {versions.length > 1 && <nav className="message-version-controls" aria-label="消息版本" data-no-area-swipe>
            <button type="button" className="icon-button" aria-label="上一版问答" disabled={busy || blocked || versionIndex <= 0} onClick={() => switchVersion(-1)}><ChevronLeft size={17} /></button>
            <span>{versionIndex + 1} / {versions.length}</span>
            <button type="button" className="icon-button" aria-label="下一版问答" disabled={busy || blocked || versionIndex >= versions.length - 1} onClick={() => switchVersion(1)}><ChevronRight size={17} /></button>
          </nav>}</Fragment>
        })}
        </div>
        <div className="conversation-tail" aria-hidden="true" style={{ height: questionScroll.space }} />
      </div>
      <div className="message-toast-slot">
        <span className={`message-toast${toast ? ' is-visible' : ''}`}>{toast}</span>
      </div>
      <form className="composer" onSubmit={submit} aria-label={editing ? '编辑消息' : answering ? '聊天练习作答' : '题目输入'}>
        {busy && thinkingOn && <div className="composer-hint">切后台可能会中断，稍等它说完</div>}
        {bankOffer && <div className="composer-bank-offer">
          <span className="muted">题库题更难，做完会记入练习记录</span>
          <button type="button" className="button button-secondary" disabled={busy || blocked} onClick={() => {
            const text = draft
            updateDraft(''); setPickerOpen(false)
            sendMessage(text, { useBank: true })
          }}>用题库，拔高练</button>
        </div>}
        {editing && <div className="composer-edit-heading"><span className="muted">正在编辑消息</span><button type="button" className="icon-button" aria-label="取消编辑" onClick={() => setEditing(null)}><X size={16} /></button></div>}
        {answering && <div className="composer-edit-heading"><span className="muted">正在写这道题的关键步骤</span><button type="button" className="icon-button" disabled={practiceBusy} aria-label="返回聊天，保留作答" onClick={() => { useChatPracticeStore.getState().flushDraft(answering.id); setAnswering(null) }}><X size={16} /></button></div>}
        {!writing && (attachments.length > 0 || readingImage) && <div className="composer-attachments">
          {attachments.map((attachment) => <div className="composer-attachment" key={attachment.id}>
            {attachment.kind === 'image' ? (attachment.documentImage ? <img src={attachment.dataUrl} alt="待发送的文档图片" />
              : <button type="button" className="composer-crop-preview" aria-label={`裁切图片 ${attachment.name}`} disabled={readingImage || busy || blocked} onClick={() => openCrop(attachment)}><img src={attachment.dataUrl} alt="待发送的图片" /><span>{attachment.cropSource ? '已裁切 · 编辑' : '裁切'}</span></button>) : <span className="attachment-filename"><FileText size={18} />{attachment.name}</span>}
            <button type="button" className="icon-button attachment-remove" aria-label={`移除${attachment.kind === 'image' ? '图片' : '文件'}`} onClick={() => removeAttachment(attachment.id)}><X size={16} /></button>
          </div>)}
          {readingImage && <span className="muted">{readProgress}</span>}
        </div>}
        <div className="composer-row">
        <span className="attachment-action">
          <button className="icon-button" type="button" disabled={blocked || Boolean(writing)} aria-label="添加附件" aria-expanded={pickerOpen} aria-controls="attachment-panel"
            onPointerDown={(event) => event.preventDefault()} onClick={openPicker}>
            <Plus className={`attachment-plus${pickerOpen ? ' is-open' : ''}`} size={20} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </span>
        <textarea ref={inputRef} value={composerText} onChange={(event) => {
          const text = event.target.value
          if (editing) setEditing({ ...editing, text })
          else if (answering) { useChatPracticeStore.getState().setDraft(answering.id, text); setAnswering({ ...answering, text }) }
          else updateDraft(text)
        }}
          onPointerDown={() => setPickerOpen(false)}
          rows={1} aria-label={editing ? '修改题目' : answering ? '你的关键步骤' : '输入题目'} placeholder={editing ? '修改内容后发送…' : answering ? '写下关键变形和使用条件…' : '输入题目…'} disabled={blocked || practiceBusy} readOnly={lockedComposer}
          onPaste={(event) => {
            const file = [...(event.clipboardData?.files ?? [])][0]
            if (file) { event.preventDefault(); if (!writing) chooseFile(file) }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && editing) { event.preventDefault(); setEditing(null); return }
            if (event.key === 'Escape' && answering && !practiceBusy) { event.preventDefault(); useChatPracticeStore.getState().flushDraft(answering.id); setAnswering(null); return }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) submit(event)
          }} />
        {busy ? <button key="stop" className="send-button" type="button" aria-label={practiceBusy ? '停止检查' : '停止回答'} onClick={(event) => { event.preventDefault(); practiceBusy ? useChatPracticeStore.getState().cancel(answering.id) : stopGenerating() }}><Square size={14} strokeWidth={1.8} aria-hidden="true" /></button>
          : <button key="send" className="send-button" type="submit" aria-label={editing ? '保存并重发' : answering ? '提交关键步骤' : '发送消息'} disabled={!canSubmit || readingImage || blocked}><ArrowUp size={20} strokeWidth={1.8} aria-hidden="true" /></button>}
        </div>
        <div className="composer-footer">
          {!answering && <div className="composer-tools"><ThinkingSwitch checked={thinkingOn}
            disabled={!thinking.switchable || blocked}
            description={thinking.switchable ? '控制下一次问答的思考模式；可点击或左右拨动' : thinking.reason}
            status={thinking.switchable ? '' : thinking.defaultOn ? '固定开启' : '不可切换'}
            onChange={enabled => setAnswerThinking(enabled ? 'enabled' : 'disabled')} /></div>}
          {userIds.length > 1 && <nav className="question-navigation" aria-label="定位用户输入" data-no-area-swipe>
        <button type="button" className="icon-button" aria-label="上一个输入" disabled={!questionScroll.navigation.previous} onClick={() => goToQuestion(-1)}><ChevronUp size={17} /></button>
        <button type="button" className="icon-button" aria-label="下一个输入" disabled={!questionScroll.navigation.next} onClick={() => goToQuestion(1)}><ChevronDown size={17} /></button>
      </nav>}
        </div>
        {(inputError || (conversation?.loaded === false && !conversationLoading && storageError)) && <p className="composer-feedback muted">{inputError || storageError}</p>}
        <input ref={galleryRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = '' }} />
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = '' }} />
        <input ref={fileRef} type="file" accept={FILE_ACCEPT} hidden onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = '' }} />
      </form>
      <AnimatedDisclosure open={pickerOpen} id="attachment-panel" className="attachment-disclosure"><section className="attachment-panel" aria-label="添加附件面板">
        <div className="attachment-panel-heading"><span className="muted">最近图片</span><button type="button" className="icon-button" aria-label="关闭附件面板" onClick={() => setPickerOpen(false)}><X size={18} /></button></div>
        {recentDenied && <p className="muted field-hint attachment-access">没有相册访问权限，最近图片暂不显示。<button type="button" className="link-button" onClick={async () => {
          const access = await recentNativePhotos().catch(() => ({ photos: [], denied: false }))
          setRecentPhotos(access.photos); setRecentDenied(access.denied)
        }}>去允许</button></p>}
        {recentPhotos.length > 0 && <div className="recent-photo-row">{recentPhotos.map((photo) => {
          const selected = attachments.some((item) => matchesPendingPhoto(item, photo))
          return <button type="button" key={photo.uri || photo.id} className={`recent-photo${selected ? ' is-selected' : ''}`} disabled={readingImage} aria-label={`选择图片 ${photo.name || ''}`} aria-pressed={selected}
            onClick={async () => {
              if (selected) { setAttachments((items) => items.filter((item) => !matchesPendingPhoto(item, photo))); return }
              if (photo.uri) { const owner=useAppStore.getState().currentConversationId;try { const file = await photoToFile({ uri: photo.uri });if(useAppStore.getState().currentConversationId===owner)await chooseFile(file, photo.uri) } catch { if(useAppStore.getState().currentConversationId===owner)setInputError('图片无法读取，请从相册重新选择。') } }
              else setAttachments((items) => [...items, photo])
            }}><img src={photo.thumbnail || photo.dataUrl} alt="" /><span className="recent-photo-check" aria-hidden="true">{selected ? '✓' : ''}</span></button>
        })}</div>}
        <div className="attachment-panel-actions">
          <button type="button" disabled={!supportsImage || readingImage} title={imageReason} onClick={() => pickPhoto('camera')}><Camera size={24} />拍照</button>
          <button type="button" disabled={!supportsImage || readingImage} title={imageReason} onClick={() => pickPhoto('gallery')}><ImageIcon size={24} />相册</button>
          <button type="button" disabled={readingImage} onClick={() => fileRef.current?.click()}><Paperclip size={24} />文件</button>
        </div>
      </section></AnimatedDisclosure>
      {viewer && <MessageImageViewer images={viewer.images} index={viewer.index} onClose={() => setViewer(null)} />}
      {cameraOpen && <Suspense fallback={null}><CameraCapture onClose={() => setCameraOpen(false)} onPhoto={(file) => { setCameraOpen(false);chooseFile(file) }} /></Suspense>}
      {crop && <Suspense fallback={null}><ImageCrop attachment={crop.attachment} onClose={() => setCrop(null)} onApply={applyCrop} onRestore={applyCrop} /></Suspense>}
    </div>
  )
}

// 抽屉开关会让 MainShell 重渲染；页面不 memo 的话，整棵会话树每次都要重新 diff。
export default memo(Ask)
