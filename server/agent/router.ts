import { permission, stamp, visibleExtensions, scan, policy } from './extensions.ts';
import { admin } from './admin.ts';
import { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { skills, tools } from './catalog.ts';
import { run, runTmgWorkflow } from './runtime.ts';
import { agentPlan } from '../tmg.ts';
import type { AgentTask, Subtask, Summary } from '../../src/agent.ts';

export function agentRouter(base: string, port: number) {
  const api = Router();
  const active = new Map<string, AbortController>();
  const root = path.resolve(process.env.AGENT_DATA_DIR || '../.llmv2-tasks');
  const valid = /^[a-f0-9-]{36}$/;
  api.use((req, res, next) => {
    const token = req.get('x-workspace-key') || '';
    if (!/^[a-f0-9]{64}$/.test(token)) return res.sendStatus(401);
    const user = req.get('x-user-name') || '';
    try {
      res.locals.username = decodeURIComponent(user);
    } catch {
      return res.sendStatus(400);
    }
    const digest = createHash('sha256')
      .update(token + ':' + user)
      .digest('hex');
    res.locals.root = path.join(root, digest);
    fs.mkdirSync(res.locals.root, { recursive: true, mode: 0o700 });
    res.set('Cache-Control', 'no-store');
    next();
  });
  function read(dir: string): AgentTask {
    const task: AgentTask = JSON.parse(fs.readFileSync(path.join(dir, 'task.json'), 'utf8'));
    task.subtasks ||= [];
    if (task.status === 'running' && !active.has(dir)) {
      task.status = 'paused';
      task.progress = '服务曾中断，已保留上次工具结果';
      for (const s of task.subtasks) {
        if (s.status === 'running') {
          s.status = 'failed';
          s.error = '服务中断，请重试该子任务';
        }
      }
    }
    return task;
  }
  // Only this process writes task snapshots. Avoid parsing every transcript on each list poll.
  const summaries = new Map<string, Summary>();
  function remember(dir: string, { id, title, updated, status, mode, subtasks }: AgentTask) {
    const list = subtasks || [];
    const summary: Summary = {
      id,
      title,
      updated,
      status,
      mode,
      doneCount: list.filter((s) => s.status === 'done').length,
      totalCount: list.length,
    };
    if (summaries.size >= 2048) summaries.delete(summaries.keys().next().value!);
    summaries.set(dir, summary);
    return summary;
  }
  function persist(dir: string, t: AgentTask) {
    t.revision++;
    t.updated = Date.now();
    const temp = path.join(dir, 'task.tmp');
    fs.writeFileSync(temp, JSON.stringify(t));
    fs.renameSync(temp, path.join(dir, 'task.json'));
    remember(dir, t);
  }
  // Only the display list can be stale. Model and approval checks use fresh snapshots.
  let menu: { name: string; description: string }[] = [];
  let entries: ReturnType<typeof scan> = [];
  let expires = 0;
  api.get('/', (_req, res) => {
    const privileged = admin(_req);

    if (Date.now() >= expires) {
      entries = scan();
      menu = [...skills(entries)].map(([name, s]) => ({ name, description: s.description }));
      expires = Date.now() + 2000;
    }
    const visible = visibleExtensions(privileged, entries);
    const settings = policy();
    const tasks: Summary[] = [];
    for (const name of fs.readdirSync(res.locals.root)) {
      if (!valid.test(name)) continue;
      const dir = path.join(res.locals.root, name);
      if (!fs.existsSync(path.join(dir, 'task.json'))) continue;
      tasks.push(summaries.get(dir) ?? remember(dir, read(dir)));
    }
    res.json({
      tasks: tasks.sort((a, b) => b.updated - a.updated),
      skills: menu,
      extensions: [
        ...visible.scripts.map((g) => ({ name: g.id + '/' + g.file, access: g.access })),
        ...visible.remote.map((t) => ({
          name: t.id,
          access: permission(t.id, t.version, undefined, settings).access,
        })),
      ],
      tools: Object.fromEntries(
        Object.entries(tools)
          .filter(([k]) =>
            k === 'script' ? visible.scripts.length : k === 'mcp' ? visible.remote.length : true,
          )
          .map(([k, v]) => [k, v[0]]),
      ),
    });
  });
  api.use('/:id', (req, res, next) => {
    if (!valid.test(req.params.id)) return res.sendStatus(404);
    const dir = path.join(res.locals.root, req.params.id);
    if (!fs.existsSync(path.join(dir, 'task.json'))) return res.sendStatus(404);
    res.locals.dir = dir;
    res.locals.task = read(dir);
    next();
  });
  api.get('/:id', (req, res) => res.json(res.locals.task));
  api.get('/:id/files/:file', (req, res) => {
    const file = (res.locals.task as AgentTask).files.find((f) => f.id === req.params.file);
    if (!file) return res.sendStatus(404);
    const suffix = file.name.endsWith('.pptx') ? '.pptx' : '.txt';
    res.download(path.join(res.locals.dir, file.id + suffix), file.name);
  });
  api.delete('/:id', (_req, res) => {
    if (active.has(res.locals.dir)) return res.status(409).json({ error: '请先停止运行' });
    fs.rmSync(res.locals.dir, { recursive: true });
    summaries.delete(res.locals.dir);
    res.json({ ok: true });
  });
  api.post(['/', '/:id'], (req, res) => {
    const { username } = res.locals;
    const body = req.body || {};
    const task: AgentTask = res.locals.task || {
      id: randomUUID(),
      title: '',
      revision: 0,
      updated: 0,
      status: 'done',
      events: [],
      steps: 0,
      files: [],
      skills: [],
      plan: [],
      completed: 0,
      progress: '',
      subtasks: [],
    };
    task.subtasks ||= [];
    const dir = path.join(res.locals.root, task.id);
    const refuse = (error: string) => res.status(409).json({ error });
    const controller = active.get(dir);
    if (body.action === 'stop' && controller) {
      controller.abort();
      return res.json(task);
    }
    if (controller) return refuse('任务正在执行');
    if (res.locals.task && body.revision !== task.revision) return refuse('任务已更新，请刷新后再操作');
    const { action } = body;
    let approved;
    let workflowMode = false;
    let targetSubtaskId: string | undefined;

    if (action === 'start_tmg') {
      if (!body.run || !Array.isArray(body.tasks) || !body.tasks.length)
        return refuse('请先上传材料并至少选择一项审核');
      let plan;
      try {
        plan = agentPlan(body.run, username);
      } catch {
        return refuse('材料批次已失效，请重新上传');
      }
      const chosen: { id: string; name: string; partial?: boolean }[] = body.tasks
        .filter((t: any) => t && typeof t.id === 'string' && typeof t.name === 'string')
        .slice(0, 20);
      if (!chosen.length) return refuse('未选择有效的审核项');
      const roles =
        body.roles && typeof body.roles === 'object'
          ? (body.roles as Record<string, string>)
          : Object.fromEntries(plan.nodes.filter((n) => n.readable && n.role).map((n) => [n.id, n.role]));

      const subtasks: Subtask[] = chosen.map((t, idx) => ({
        id: `audit_${t.id}_${idx + 1}`,
        kind: 'tmg_audit',
        taskId: t.id,
        title: t.name,
        partial: Boolean(t.partial),
        status: 'queued',
        progress: '排队等待执行',
        logs: [],
      }));
      if (chosen.length >= 2) {
        subtasks.push({
          id: 'tmg_total_report',
          kind: 'subagent',
          title: '交叉汇总与总审核报告',
          status: 'queued',
          progress: '等待全部审核子任务完成',
          logs: [],
        });
      }

      task.mode = 'tmg_workflow';
      task.run = body.run;
      task.roles = roles;
      task.skills = ['tmg-audit'];
      task.autoApproveAudit = true;
      if (body.emailConfig?.enabled && body.emailConfig?.to) {
        task.emailConfig = {
          enabled: true,
          to: String(body.emailConfig.to).trim(),
          cc: String(body.emailConfig.cc || '').trim(),
        };
      }
      task.title =
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim().slice(0, 48)
          : `TMG 审核 · ${chosen.length} 项（${plan.nodes.length} 个文件）`;
      task.subtasks = subtasks;
      task.plan = subtasks.map((s) => s.title);
      task.completed = 0;
      task.steps = 0;
      task.events.push({
        kind: 'user',
        text:
          (typeof body.note === 'string' && body.note.trim() ? body.note.trim() + '\n\n' : '') +
          `启动 TMG 多轮子任务审核（共 ${chosen.length} 项，${plan.nodes.length} 个材料节点）：` +
          chosen.map((t) => t.name + (t.partial ? '(部分)' : '')).join('、'),
      });
      if (plan.warnings.length) {
        task.events.push({ kind: 'notice', text: '预检提醒：' + plan.warnings.join(' ') });
      }
      workflowMode = true;
    } else if (action === 'retry_subtask') {
      const st = task.subtasks.find((s) => s.id === body.subtaskId && s.kind === 'tmg_audit');
      if (!st) return refuse('未找到对应的审核子任务');
      st.status = 'queued';
      st.error = undefined;
      st.progress = '已加入重试队列';
      task.events.push({ kind: 'notice', text: `重新执行失败子任务：${st.title}` });
      targetSubtaskId = st.id;
      workflowMode = true;
    } else if (task.status === 'approval') {
      if (!['approve', 'approve_all', 'deny'].includes(action) || !task.pending)
        return refuse('请先处理授权请求');
      if (action === 'approve_all' && task.pending.tool === 'audit') {
        task.autoApproveAudit = true;
      }
      if (['approve', 'approve_all'].includes(action) && ['script', 'mcp'].includes(task.pending.tool)) {
        const { args, version, grant } = task.pending;
        const current = permission(args.id || args.name, version || '', args.file);
        if (current.access === 'admin' && !admin(req))
          return res.status(403).json({ error: '仅管理员可使用此工具，请拒绝本次请求' });
        if (!grant || stamp(current) !== grant) return refuse('权限已变更，请拒绝本次请求后重新发起');
      }
      if (action === 'approve' || action === 'approve_all') approved = task.pending;
      task.events.push({
        kind: 'notice',
        text:
          (action === 'approve_all'
            ? '已授权本任务全部审核项自动执行，启动 '
            : approved
              ? '已授权执行 '
              : '用户拒绝执行，请勿重复请求 ') +
          (task.pending.args.taskId ||
            task.pending.args.id ||
            task.pending.args.name + '/' + task.pending.args.file),
      });
      delete task.pending;
    } else if (action === 'message') {
      if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 10000)
        return refuse('请输入 1 至 10000 字的任务');
      if (body.run) {
        try {
          const plan = agentPlan(body.run, username);
          task.run = body.run;
          task.roles = undefined;
          task.events.push({
            kind: 'notice',
            text:
              '已挂载新材料，替换此前的检索范围。共 ' +
              plan.nodes.length +
              ' 个节点。' +
              plan.warnings.join(' '),
          });
        } catch {
          return refuse('材料已失效，请重新上传');
        }
      }
      if (body.skill) {
        if (!skills().has(body.skill)) return refuse('技能已变更，请刷新');
        if (task.status === 'done' || task.skills[0] !== body.skill) task.skills = [body.skill];
      } else if (body.skill === '' && task.status === 'done') task.skills = [];
      task.title ||= body.text.trim().slice(0, 36);
      task.events.push({ kind: 'user', text: body.text.trim() });
      if (task.status === 'done' || body.run) {
        task.plan = [];
        task.completed = 0;
      }
      task.steps = 0;
    } else if (action === 'resume' && ['paused', 'failed'].includes(task.status)) {
      if (
        task.mode === 'tmg_workflow' &&
        task.subtasks.some((s) => s.kind === 'tmg_audit' && ['queued', 'failed'].includes(s.status))
      ) {
        for (const s of task.subtasks) {
          if (s.kind === 'tmg_audit' && s.status === 'failed') {
            s.status = 'queued';
            s.error = undefined;
            s.progress = '等待恢复执行';
          }
        }
        workflowMode = true;
        task.events.push({ kind: 'notice', text: '恢复 TMG 多轮审核，自动补跑未完成子任务' });
      } else {
        task.steps = 0;
        task.events.push({ kind: 'notice', text: '用户要求从已保存的进度继续' });
      }
    } else return refuse('当前状态不允许此操作');

    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const ctrl = new AbortController();
    task.status = 'running';
    task.progress = workflowMode ? '准备启动审核流水线' : '准备执行';
    const save = () => persist(dir, task);
    save();
    active.set(dir, ctrl);
    res.json(task);
    const ctx = { privileged: admin(req), task, dir, username, base, port, signal: ctrl.signal, save };
    const job = workflowMode ? runTmgWorkflow(ctx, targetSubtaskId) : run(ctx, approved);
    void job
      .catch((error) => {
        task.status = ctrl.signal.aborted ? 'paused' : 'failed';
        task.progress = ctrl.signal.aborted
          ? '已停止，保留完成的步骤'
          : error.message === 'fetch failed'
            ? '无法连接模型，请检查 UNSLOTH_URL'
            : String(error.message).slice(0, 250);
      })
      .finally(() => {
        active.delete(dir);
        save();
      })
      .catch((e) => console.error('任务状态保存失败', e.message));
  });
  return api;
}
