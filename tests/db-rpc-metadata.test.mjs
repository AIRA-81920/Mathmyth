import test from 'node:test';
import assert from 'node:assert/strict';

test('database Worker transport preserves preferences, method identity, title ownership and private context', async () => {
  const previous=globalThis.Worker, calls=[];
  globalThis.Worker=class {
    postMessage(value) {
      calls.push(structuredClone(value));
      queueMicrotask(()=>this.onmessage({data:{id:value.id,ok:true,result:{saved:true},generation:0}}));
    }
  };
  try {
    const database=await import('../src/core/db/database.js');
    const preferences={theme:'dark',trailExpanded:{'block:B.limit':true},trailScroll:240};
    await database.saveChanges({preferences,conversations:[{id:'method',title:'短标题',methodId:'M.example',titleStatus:'manual',messages:[
      {id:'answer',role:'assistant',content:'公开回答',reasoningContent:'私有上下文',status:'complete'}]}]});
    const changes=calls[0].args[0];
    assert.deepEqual(changes.preferences,preferences);
    assert.equal(changes.conversations[0].methodId,'M.example');assert.equal(changes.conversations[0].titleStatus,'manual');
    assert.equal(changes.conversations[0].messages[0].reasoningContent,'私有上下文');assert.equal(changes.conversations[0].messages[0].content,'公开回答');
    await database.claimNextJob({ conversationId: 'current-question' });
    assert.deepEqual(calls.at(-1).args, [undefined, { conversationId: 'current-question' }]);
    await database.exportDatabase();
    assert.equal(calls.at(-1).method, 'exportBackup');
  } finally { globalThis.Worker=previous; }
});

test('image bytes are only resent when the stored copy actually changes', async () => {
  const previous = globalThis.Worker, calls = [];
  globalThis.Worker = class {
    postMessage(value) {
      calls.push(structuredClone(value));
      queueMicrotask(() => this.onmessage({ data: { id: value.id, ok: true, result: { saved: true }, generation: 0 } }));
    }
  };
  const original = Uint8Array.from([1, 2, 3]);
  const replacement = Uint8Array.from([4, 5, 6, 7]);
  const dataUrl = 'data:image/png;base64,AQID';
  const conversation = (attachment, replace = false) => ({
    id: 'image-sync-conversation',
    messages: [{ id: 'image-sync-message', role: 'user', content: '', createdAt: new Date().toISOString(),
      attachments: [{ id: 'image-sync-one', kind: 'image', name: '题目.png', mime: 'image/png', bytes: attachment, dataUrl,
        ...(replace ? { replaceImage: true } : {}) }] }],
  });
  try {
    // 每个用例用自己的模块实例，隔离 module 级的已知图片指纹缓存。
    const database = await import(`../src/core/db/database.js?image-sync=${Date.now()}`);
    await database.saveChanges({ conversations: [conversation(original)] });
    const first = calls.at(-1).args[0].conversations[0].messages[0].attachments[0];
    assert.deepEqual([...first.bytes], [1, 2, 3]);

    // 重试/版本又引用同一张图：即使传来另一份 bytes，没有替换标记也不回写数据库。
    await database.saveChanges({ conversations: [conversation(replacement)] });
    const second = calls.at(-1).args[0].conversations[0].messages[0].attachments[0];
    assert.equal(second.bytes, undefined, '普通重复引用不再把 BLOB 发一遍');

    // 发送后压缩的回填带 replaceImage，才允许用它替换库里已存的副本。
    await database.saveChanges({ conversations: [conversation(replacement, true)] });
    const third = calls.at(-1).args[0].conversations[0].messages[0].attachments[0];
    assert.deepEqual([...third.bytes], [4, 5, 6, 7]);
    assert.equal(third.replaceImage, true);
  } finally { globalThis.Worker = previous; }
});
