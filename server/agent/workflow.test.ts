import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

test('decide() recovers from finish_reason=length and subagent runs isolated child workflow', async (t) => {
  const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llmv2-wf-agent-'));
  const reportsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llmv2-wf-reports-'));
  const tmgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llmv2-wf-tmg-'));
  const previous = { ...process.env };
  Object.assign(process.env, {
    AGENT_DATA_DIR: agentDir,
    AGENT_REPORTS_DIR: reportsDir,
    TMG_DATA_DIR: tmgDir,
    UNSLOTH_MODEL: 'mock',
    UNSLOTH_API_KEY: '',
    AGENT_TOOL_MODE: 'json',
  });

  // Dynamic import after TMG_DATA_DIR is set so server/tmg.ts picks up temp root.
  const { agentRouter } = await import('./router.ts');
  const { decide } = await import('./model.ts');

  const app = express();
  app.use(express.json());

  let llmCalls = 0;
  const llmReplies = [
    // 1. decide() length recovery test (first call returns finish_reason=length, second succeeds)
    { finish_reason: 'length', message: { content: '<think>长思考未结束' } },
    { finish_reason: 'stop', message: { content: JSON.stringify({ tool: 'finish', args: { text: '已恢复' } }) } },
    // 2. Parent agent dispatches isolated subagent
    {
      finish_reason: 'stop',
      message: {
        content: JSON.stringify({
          tool: 'subagent',
          args: { title: '报价核查子任务', goal: '核查报价并汇总风险', skill: 'none' },
        }),
      },
    },
    // 3. Child subagent saves report
    {
      finish_reason: 'stop',
      message: {
        content: JSON.stringify({
          tool: 'report',
          args: { title: '报价核查结果', content: '厂商A 116万，厂商B 108万但缺连续实测数据 [E0001]' },
        }),
      },
    },
    // 4. Child subagent finishes
    {
      finish_reason: 'stop',
      message: { content: JSON.stringify({ tool: 'finish', args: { text: '已完成报价核查' } }) },
    },
    // 5. Parent agent finishes with summary
    {
      finish_reason: 'stop',
      message: { content: JSON.stringify({ tool: 'finish', args: { text: '主控已完成全部子任务' } }) },
    },
    // 6. Executive summary call for TMG total report
    {
      finish_reason: 'stop',
      message: { content: '综合意见：项1已通过，项2发现异常待整改。' },
    },
  ];

  app.post('/chat/completions', (_req, res) => {
    llmCalls++;
    const next = llmReplies.shift();
    if (!next) return res.json({ choices: [{ finish_reason: 'stop', message: { content: '兜底汇总意见。' } }] });
    res.json({ choices: [next] });
  });

  // Mock /api/tmg/:run/audit NDJSON endpoint for multi-subtask workflow & retry test
  let failOnce = true;
  app.post('/api/tmg/:run/audit', (req, res) => {
    const { taskId } = req.body;
    res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8' });
    res.write(JSON.stringify({ step: { phase: 'batch', label: '分批取证 1', detail: '模拟 1 片证据' } }) + '\n');
    if (taskId === 'timeline_check' && failOnce) {
      failOnce = false;
      res.end(JSON.stringify({ error: '模拟单批超时' }) + '\n');
      return;
    }
    res.end(
      JSON.stringify({
        result: {
          content: `## ${taskId}\n最终结论：${taskId === 'timeline_check' ? '异常' : '通过'} [E0001]`,
          units: 4,
          batches: 2,
          verdict: taskId === 'timeline_check' ? '异常' : '通过',
          summary: `${taskId} 核查摘要`,
        },
      }) + '\n',
    );
  });

  // Create a mock TMG prepared run owned by user "tester"
  const runId = 'a'.repeat(48);
  const runDir = path.join(tmgDir, runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(
    path.join(runDir, 'owner'),
    createHash('sha256').update(encodeURIComponent('tester')).digest('hex'),
  );
  fs.writeFileSync(
    path.join(runDir, 'plan.json'),
    JSON.stringify({
      nodes: [{ id: 'F0001', name: '技术标准.txt', format: 'txt', role: 'technical_standard', readable: true, count: 4, error: '', basis: '规则', path: '技术标准.txt' }],
      tasks: [
        { id: 'standard_completeness', name: '技术标准完整性检查', requires: ['technical_standard'], optional: [], extra_evidence_roles: [] },
        { id: 'timeline_check', name: '时间逻辑检查', requires: ['technical_standard'], optional: [], extra_evidence_roles: [] },
      ],
      materials: [{ id: 'technical_standard', label: '生产设备技术标准', short: '技术标准' }],
      warnings: [],
      attachments: [],
    }),
  );

  const server = app.listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    process.env = previous;
    fs.rmSync(agentDir, { recursive: true, force: true });
    fs.rmSync(reportsDir, { recursive: true, force: true });
    fs.rmSync(tmgDir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const base = 'http://127.0.0.1:' + addr.port;
  app.use('/agent', agentRouter(base, addr.port));

  // 1. Verify decide() retries cleanly on finish_reason === 'length'
  const recovered = await decide(
    {
      id: 't1',
      title: 'test',
      updated: 0,
      revision: 0,
      status: 'running',
      events: [{ kind: 'user', text: '测试截断恢复' }],
      steps: 0,
      progress: '',
      files: [],
      skills: [],
      plan: [],
      completed: 0,
    },
    base,
    new AbortController().signal,
  );
  assert.equal(recovered.tool, 'finish');
  assert.equal(recovered.args.text, '已恢复');
  assert.equal(llmCalls, 2);

  const reqApi = (urlPath: string, body?: object) =>
    fetch(base + '/agent' + urlPath, {
      method: body ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-workspace-key': 'b'.repeat(64),
        'x-user-name': encodeURIComponent('tester'),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

  async function waitIdle(taskId: string) {
    for (let i = 0; i < 150; i++) {
      const task = await (await reqApi('/' + taskId)).json();
      if (task.status !== 'running') return task;
      await sleep(25);
    }
    throw Error('等待任务超时');
  }

  // 2. Verify isolated subagent dispatch
  const subTaskStart = await (await reqApi('', { action: 'message', text: '派发子任务' })).json();
  const subTaskDone = await waitIdle(subTaskStart.id);
  assert.equal(subTaskDone.status, 'done');
  assert.equal(subTaskDone.subtasks.length, 1);
  assert.equal(subTaskDone.subtasks[0].kind, 'subagent');
  assert.equal(subTaskDone.subtasks[0].status, 'done');
  assert.ok(subTaskDone.subtasks[0].artifactId);

  // 3. Verify start_tmg isolates single subtask failure, completes others, and retry_subtask recovers & synthesizes total report
  const tmgStart = await (
    await reqApi('', {
      action: 'start_tmg',
      run: runId,
      title: '多轮TMG验证',
      roles: { F0001: 'technical_standard' },
      tasks: [
        { id: 'standard_completeness', name: '技术标准完整性检查' },
        { id: 'timeline_check', name: '时间逻辑检查' },
      ],
    })
  ).json();
  const tmgPaused = await waitIdle(tmgStart.id);
  assert.equal(tmgPaused.status, 'paused');
  const st1 = tmgPaused.subtasks.find((s: any) => s.taskId === 'standard_completeness');
  const st2 = tmgPaused.subtasks.find((s: any) => s.taskId === 'timeline_check');
  assert.equal(st1.status, 'done');
  assert.equal(st1.verdict, '通过');
  assert.equal(st2.status, 'failed');

  // Retry only the failed subtask
  await reqApi('/' + tmgStart.id, {
    action: 'retry_subtask',
    revision: tmgPaused.revision,
    subtaskId: st2.id,
  });
  const tmgDone = await waitIdle(tmgStart.id);
  assert.equal(tmgDone.status, 'done');
  const st2Retry = tmgDone.subtasks.find((s: any) => s.taskId === 'timeline_check');
  const total = tmgDone.subtasks.find((s: any) => s.id === 'tmg_total_report');
  assert.equal(st2Retry.status, 'done');
  assert.equal(st2Retry.verdict, '异常');
  assert.equal(total.status, 'done');
  assert.ok(total.artifactId);
});
