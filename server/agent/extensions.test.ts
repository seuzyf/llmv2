import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { once } from 'node:events';
import { adminRouter, localAdminOnly, admin } from './admin.ts';
import { saveConfig, digest, scan, installed, mcp, script } from './extensions.ts';
import { agentRouter } from './router.ts';

test('管理员权限、技能变更、MCP stdio 发现与逐次审批', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-ext-'));
  const previous = { ...process.env };
  Object.assign(process.env, {
    LLM_ADMIN_DIR: path.join(root, 'admin'),
    LLM_SKILLS_DIR: path.join(root, 'skills'),
    AGENT_DATA_DIR: path.join(root, 'jobs'),
    UNSLOTH_MODEL: 'mock',
    UNSLOTH_API_KEY: '',
  });
  const dir = path.join(root, 'skills', 'echo');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: echo\ndescription: Echo text\n---\nEcho it.');
  const file = path.join(dir, 'echo.py');
  fs.writeFileSync(file, 'import sys\nprint(input(),*sys.argv[1:])');
  fs.writeFileSync(
    path.join(dir, 'stats.cjs'),
    "process.stdin.on('data', data=>console.log(data.toString().length))",
  );
  saveConfig('admin.json', { hash: digest('test-admin') });
  const serverFile = path.join(root, 'test.cjs');
  fs.writeFileSync(
    serverFile,
    `require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
const {id,method,params}=JSON.parse(line);
if(id==null)return;
const result=method==='initialize'?{protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'test',version:'1'}}:
method==='tools/list'?{tools:[{name:'echo',inputSchema:{type:'object',properties:{text:{type:'string'}}}}]}:
{content:[{type:'text',text:params.arguments.text}]};
console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
});`,
  );
  saveConfig('mcp.json', { mcpServers: { test: { command: process.execPath, args: [serverFile] } } });
  const app = express();
  app.use(express.json());
  app.get('/public', (req, res) => res.json({ privileged: admin(req) }));
  app.use(['/admin', '/agent'], localAdminOnly);
  app.use('/admin', adminRouter());
  const listener = app.listen(0, '127.0.0.1');
  t.after(() => {
    listener.close();
    process.env = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });
  await once(listener, 'listening');
  const address = listener.address();
  assert(address && typeof address !== 'string');
  const base = 'http://localhost:' + address.port;
  app.use('/agent', agentRouter(base, address.port));
  let calls = 0;
  let instruction = { tool: 'mcp', args: { id: 'test/echo', input: '{"text":"echo-result"}' } } as {
    tool: string;
    args: Record<string, string>;
  };
  app.post('/chat/completions', (_req, res) => {
    const action = calls++ === 0 ? instruction : { tool: 'finish', args: { text: 'done' } };
    res.json({ choices: [{ message: { content: JSON.stringify(action) } }] });
  });
  let token = '';
  const req = (url: string, body?: object, key = token) =>
    fetch(base + url, {
      headers: {
        'x-user-name': 'admin',
        'x-admin-token': key,
        'x-workspace-key': 'a'.repeat(64),
        'content-type': 'application/json',
      },
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    });
  assert.equal((await req('/admin')).status, 401);
  assert.equal((await req('/admin/login', { password: 'bad' })).status, 401);
  token = (await (await req('/admin/login', { password: 'test-admin' })).json()).token;
  assert(token);
  assert.equal((await (await req('/public')).json()).privileged, false);
  for (const headers of [
    { Origin: 'http://localhost:3000' },
    { 'X-Forwarded-For': '127.0.0.1' },
    { 'Sec-Fetch-Site': 'cross-site' },
  ]) {
    const response = await fetch(base + '/admin', { headers: { ...headers, 'x-admin-token': token } });
    assert.equal(response.status, 403);
  }
  assert.equal(
    (await fetch(base.replace('localhost', '127.0.0.1') + '/admin', { headers: { 'x-admin-token': token } }))
      .status,
    403,
  );
  const item = scan()[0];
  assert.equal(item.active, false);
  assert.equal(item.description, 'Echo text');
  assert.equal((await req('/admin/skill', { ...item, active: true }, '')).status, 401);
  assert.equal((await req('/admin/skill', { ...item, active: true })).status, 200);
  assert.equal(installed('echo').instructions, 'Echo it.');
  const signal = new AbortController().signal;
  await assert.rejects(script('echo', '../echo.py', item.version, '{}', signal));
  if (process.env.TEST_DOCKER)
    assert.equal(
      (await script('echo', 'echo.py', item.version, '{"stdin":"hi","argv":["there"]}', signal)).trim(),
      'hi there',
    );
  fs.appendFileSync(file, '\n# changed');
  assert.throws(() => installed('echo'));
  assert.equal((await req('/admin/skill', { ...item, active: true })).status, 409);
  const discovered = await (await req('/admin/discover', { server: 'test' })).json();
  const tool = discovered.list[0];
  assert.equal(tool.id, 'test/echo');
  await assert.rejects(mcp('test', signal, { ...tool, input: '{}' }));
  assert.equal((await req('/admin/tool', { ...tool, active: true })).status, 200);
  let id = '/agent/' + (await (await req('/agent', { action: 'message', text: 'echo' })).json()).id;
  async function idle() {
    for (let i = 0; i < 120; i++) {
      const task = await (await req(id)).json();
      if (task.status !== 'running') return task;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw Error('超时');
  }
  const pending = await idle();
  assert.equal(pending.status, 'approval');
  const approve = { action: 'approve', revision: pending.revision };
  assert.equal((await req(id, approve, '')).status, 403);
  assert.equal((await req(id, approve)).status, 200);
  const done = await idle();
  assert.equal(done.status, 'done');
  assert.match(done.events[2].text, /echo-result/);
  async function ordinary(skill = '') {
    calls = 0;
    const result = await req('/agent', { action: 'message', skill, text: '普通用户', admin: true }, '');
    assert.equal(result.status, 200);
    id = '/agent/' + (await result.json()).id;
    return idle();
  }
  const share = { id: tool.id, version: tool.version, access: 'direct' };
  assert.equal((await req('/admin/permission', share, '')).status, 401);
  const blocked = await ordinary();
  assert.equal(blocked.events[1].error, true);
  assert.equal((await req('/admin/permission', share)).status, 200);
  const auto = await ordinary();
  assert.equal(auto.status, 'done');
  assert.match(auto.events[1].text, /echo-result/);
  assert.equal((await req('/admin/permission', { ...share, access: 'confirm' })).status, 200);
  const confirm = await ordinary();
  assert.equal(confirm.status, 'approval');
  assert.equal((await req(id, { action: 'approve', revision: confirm.revision }, '')).status, 200);
  assert.match((await idle()).events[2].text, /echo-result/);
  const revoked = await ordinary();
  assert.equal((await req('/admin/permission', { ...share, access: 'admin' })).status, 200);
  assert.equal((await req(id, { action: 'approve', revision: revoked.revision }, '')).status, 403);
  const changed = scan()[0];
  assert.equal(
    (await req('/admin/skill', { id: changed.id, version: changed.version, active: true })).status,
    200,
  );
  const local = {
    id: changed.id,
    version: changed.version,
    file: 'echo.py',
    access: 'direct',
    runner: 'local',
  };
  assert.equal((await req('/admin/permission', { ...local, file: '../echo.py' })).status, 409);
  assert.equal((await req('/admin/permission', { ...local, version: item.version })).status, 409);
  assert.equal((await req('/admin/permission', local)).status, 200);
  const jsGrant = { ...local, file: 'stats.cjs' };
  assert.equal((await req('/admin/permission', jsGrant)).status, 200);
  assert.equal(
    (await script('echo', 'stats.cjs', changed.version, JSON.stringify({ stdin: 'hello' }), signal)).trim(),
    '5',
  );
  assert.equal((await req('/admin/permission', { ...jsGrant, access: 'admin' })).status, 200);
  instruction = {
    tool: 'script',
    args: { name: 'echo', file: 'echo.py', input: JSON.stringify({ stdin: '本机测试' }) },
  };
  const localTask = await ordinary('echo');
  assert.equal(localTask.status, 'done');
  assert.match(localTask.events[1].text, /本机测试/);
  await assert.rejects(
    script('echo', 'echo.py', changed.version, JSON.stringify({ argv: ['--help'] }), signal),
  );
  for (const active of [false, true])
    assert.equal(
      (await req('/admin/skill', { id: changed.id, version: changed.version, active })).status,
      200,
    );
  assert.equal((await ordinary('echo')).events[1].error, true);
  assert.equal((await req('/admin/tool', { ...tool, active: false })).status, 200);
  await assert.rejects(mcp('test', signal, { ...tool, input: '{}' }));
  assert.equal((await req('/admin/logout', {})).status, 200);
  assert.equal((await req('/admin')).status, 401);
});

test('本地 Streamable HTTP 工具发现与调用', async (t) => {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { StreamableHTTPServerTransport } =
    await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-http-'));
  const previous = { ...process.env };
  process.env.LLM_ADMIN_DIR = root;
  const app = express();
  app.use(express.json());
  app.post('/mcp', async (req, res) => {
    const server = new McpServer({ name: 'demo', version: '1.0.0' });
    server.registerTool('hello', { description: 'Demo' }, async () => ({
      content: [{ type: 'text', text: 'verified' }],
    }));
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.get('/mcp', (_req, res) => res.sendStatus(405));
  const listener = app.listen(0, '127.0.0.1');
  t.after(() => {
    listener.close();
    process.env = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });
  await once(listener, 'listening');
  const address = listener.address();
  assert(address && typeof address !== 'string');
  saveConfig('mcp.json', { mcpServers: { local: { url: 'http://127.0.0.1:' + address.port + '/mcp' } } });
  const signal = new AbortController().signal;
  const { list } = await mcp('local', signal);
  assert.equal(list![0].id, 'local/hello');
  saveConfig('policy.json', { skills: {}, tools: list });
  const result = await mcp('local', signal, { ...list![0], input: '{}' });
  assert.match(result.output!, /verified/);
});
