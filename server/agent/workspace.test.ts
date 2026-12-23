import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { agentRouter } from './router.ts';
import { validate } from './catalog.ts';

test('只接受注册工具及其规定的参数', () => {
  for (const a of [
    { tool: 'shell' },
    { tool: 'constructor' },
    { tool: 'read', args: { path: '../' } },
    { tool: 'audit', args: {} },
  ])
    assert.throws(() => validate(a));
});
test('原生调用、格式纠错、旧工具禁用、追问续办、文件隔离与版本检查', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'llmv2-agent-'));
  const previous = { ...process.env };
  Object.assign(process.env, {
    AGENT_DATA_DIR: root,
    UNSLOTH_MODEL: 'mock',
    AGENT_TOOL_MODE: 'native',
    UNSLOTH_API_KEY: '',
  });
  const app = express();
  app.use(express.json());
  const replies = [
    { tool: 'plan', args: { steps: '整理材料\n输出', completed: '0' } },
    { tool: 'shell', args: {} },
    { tool: 'knowledge', args: { query: 'test' } },
    { tool: 'ask', args: { text: '谁阅读？' } },
    { tool: 'report', args: { title: '简报', content: '仅供测试' } },
    { tool: 'finish', args: { text: '完成' } },
  ];
  const requests: any[] = [];
  app.post('/chat/completions', (req, res) => {
    requests.push(req.body);
    const action = replies.shift();
    if (!action) return res.sendStatus(500);
    const message = req.body.tools
      ? { tool_calls: [{ function: { name: action.tool, arguments: JSON.stringify(action.args) } }] }
      : { content: JSON.stringify(action) };
    res.json({ choices: [{ message }] });
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    process.env = previous;
    rmSync(root, { force: true, recursive: true });
  });
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const base = 'http://127.0.0.1:' + addr.port;
  app.use('/agent', agentRouter(base, addr.port));
  const request = (path: string, body?: object, key = 'a') =>
    fetch(base + '/agent' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'x-workspace-key': key.repeat(64) },
      body: JSON.stringify(body),
    });
  const start = await (
    await request('', { action: 'message', text: '开始', skill: 'research-brief' })
  ).json();
  const id = '/' + start.id;
  async function idle() {
    for (let i = 0; i < 150; i++) {
      const task = await (await request(id)).json();
      if (task.status !== 'running') return task;
      await sleep(20);
    }
    throw Error('等待超时');
  }
  const question = await idle();
  assert.equal(question.status, 'question');
  assert.equal(
    question.events.some((e: any) => e.tool === 'knowledge'),
    false,
  );
  assert.equal(
    requests[0].tools.some((v: any) => v.function.name === 'knowledge'),
    false,
  );
  assert.equal(requests[2].tools, undefined);
  const answer = { action: 'message', text: '经理', skill: '' };
  assert.equal((await request(id, { ...answer, revision: 0 })).status, 409);
  assert.equal((await request(id, { ...answer, revision: question.revision })).status, 200);
  const done = await idle();
  assert.equal(done.status, 'done');
  assert.equal(done.plan.length, 2);
  assert.deepEqual(done.skills, ['research-brief']);
  const file = id + '/files/' + done.files[0].id;
  assert.equal((await request(file, undefined, 'b')).status, 404);
  assert.equal(await (await request(file)).text(), '仅供测试');
  assert.equal(replies.length, 0);
});
