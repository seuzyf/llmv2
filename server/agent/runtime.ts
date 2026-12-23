import { installed, script, mcp, enabledTools, permission, stamp } from './extensions.ts';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { agentPlan } from '../tmg.ts';
import { buildSlides, makeDeck } from '../../src/slides.ts';
import type { AgentTask, Action } from '../../src/agent.ts';
import { skills, tools } from './catalog.ts';
import { decide } from './model.ts';

export interface Context {
  privileged: boolean;
  task: AgentTask;
  dir: string;
  username: string;
  port: number;
  base: string;
  signal: AbortSignal;
  save: () => void;
}
export const LIMIT = 16;
function offset(value: string) {
  if (!/^\d{1,8}$/.test(value)) throw Error('起始位置必须是非负整数');
  return Number(value);
}
function inventory(c: Context) {
  const plan = agentPlan(c.task.run || '', c.username);
  const roles = Object.fromEntries(plan.nodes.filter((n) => n.readable && n.role).map((n) => [n.id, n.role]));
  const present = new Set(Object.values(roles));
  const tasks = plan.tasks.map((t) => ({
    id: t.id,
    name: t.name,
    missing: t.requires
      .filter((r) => !present.has(r))
      .map((r) => plan.materials.find((m) => m.id === r)?.label || r),
  }));
  return { plan, roles, tasks };
}
export function auditInfo(c: Context, id: string) {
  const { tasks, roles, plan } = inventory(c);
  const item = tasks.find((t) => t.id === id);
  if (!item) throw Error('未知审核项，请先查看 inventory');
  if (item.missing.length) throw Error('缺少 ' + item.missing.join('、'));
  return { name: item.name, roles, warnings: plan.warnings };
}

async function local(c: Context, endpoint: string, data: object) {
  const response = await fetch('http://127.0.0.1:' + c.port + '/api/' + endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-user-name': encodeURIComponent(c.username) },
    body: JSON.stringify(data),
    signal: AbortSignal.any([c.signal, AbortSignal.timeout(1800000)]),
    redirect: 'error',
  });
  if (!response.ok || !response.body) throw Error('本地工具不可用 HTTP ' + response.status);

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) throw Error('材料处理意外中断');
    const lines = (buffer + value).split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      if (!line) continue;
      const e = JSON.parse(line);
      if (e.progress) {
        c.task.progress = e.progress;
        c.save();
      }
      if (e.error) throw Error(e.error);
      if (e.result) return e.result;
    }
  }
}
function artifact(c: Context, title: string, body: string, bytes?: Buffer) {
  c.signal.throwIfAborted();
  const id = randomUUID();
  const name = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 80) + (bytes ? '.pptx' : '.md');
  fs.writeFileSync(path.join(c.dir, id + '.txt'), body);
  if (bytes) fs.writeFileSync(path.join(c.dir, id + '.pptx'), bytes);
  c.task.files.push({ id, name, description: body.slice(0, 180), run: c.task.run });
  return { id, name };
}
async function execute(c: Context, action: Action) {
  const { task } = c;
  const a = action.args;
  switch (action.tool) {
    case 'plan': {
      const list = a.steps
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const completed = offset(a.completed);
      if (list.length > 8 || completed > list.length) throw Error('计划最多八步，已完成数不能超过计划长度');
      task.plan = list;
      task.completed = completed;
      return list.join('\n');
    }
    case 'use_skill': {
      const s = skills().get(a.name);
      if (!s) throw Error('未找到指定技能');
      if (!task.skills.includes(a.name)) {
        if (task.skills.length >= 3) throw Error('最多同时使用三个技能');
        task.skills.push(a.name);
      }
      return '已加载 ' + a.name + ' · ' + s.description;
    }
    case 'skill_read': {
      if (!task.skills.includes(a.name) || !/\.(md|txt|json|ya?ml)$/i.test(a.file))
        throw Error('需先加载技能并指定文档');
      const doc = installed(a.name).files.get(a.file);
      if (!doc) throw Error('参考文件不存在');
      return doc.toString().slice(offset(a.offset), offset(a.offset) + 6000);
    }
    case 'script':
      if (!action.grant || !action.version || !task.skills.includes(a.name)) throw Error('脚本未授权');
      return script(a.name, a.file, action.version, a.input, c.signal);
    case 'mcp':
      if (!action.grant || !action.version) throw Error('工具未授权');
      return (
        await mcp(a.id.split('/')[0], c.signal, {
          id: a.id,
          version: action.version,
          input: a.input,
          grant: action.grant,
        })
      ).output!;
    case 'inventory': {
      const { plan, tasks } = inventory(c);
      return JSON.stringify({
        warnings: plan.warnings,
        tasks,
        documents: plan.nodes.map((n) => [n.id, n.name, n.role, n.count, n.error]),
      });
    }
    case 'search':
    case 'read': {
      if (!task.run) throw Error('当前没有材料');
      const lookup = await local(
        c,
        'tmg/' + task.run + '/lookup',
        action.tool === 'search' ? { query: a.query } : { id: a.id },
      );
      if (action.tool === 'search')
        return JSON.stringify({ total: lookup.total, hits: lookup.hits.slice(0, 12) });
      const start = offset(a.offset);
      return JSON.stringify({
        path: lookup.citation.citation_path,
        total: lookup.parts.length,
        parts: lookup.parts.slice(start, start + 3),
      });
    }
    case 'audit': {
      const { name, roles } = auditInfo(c, a.taskId);
      const report = await local(c, 'tmg/' + task.run + '/audit', { taskId: a.taskId, roles });
      const file = artifact(c, name, report.content);
      return JSON.stringify(file) + '\n' + report.content;
    }
    case 'report':
      return JSON.stringify(artifact(c, a.title, a.content));
    case 'slides': {
      const registry = skills();
      const style = task.skills
        .map((n) => registry.get(n)?.style)
        .filter(Boolean)
        .pop();
      const slides = buildSlides(a.title.slice(0, 64), a.content, undefined, style);
      if (slides.length < 2 || slides.length > 80) throw Error('请提供 1 至 79 页正文');
      const deck = await makeDeck(slides, a.title);
      const bytes = await deck.write({ outputType: 'nodebuffer' });
      return JSON.stringify({
        ...artifact(c, a.title, a.content, Buffer.from(bytes as Uint8Array)),
        pages: slides.length,
      });
    }
    case 'open_artifact': {
      const file = task.files.find((f) => f.id === a.id);
      if (!file) throw Error('本任务中没有该文件');
      const body = fs.readFileSync(path.join(c.dir, file.id + '.txt'), 'utf8');
      const start = offset(a.offset);
      return '总字符数 ' + body.length + '\n' + body.slice(start, start + 6000);
    }
    default:
      throw Error('工具未注册');
  }
}

export async function run(c: Context, approved?: Action) {
  const { task, signal } = c;
  let last = '',
    repeat = 0;
  while (approved || task.steps < LIMIT) {
    signal.throwIfAborted();
    task.progress = '正在选择下一步';
    c.save();
    const action = approved || (await decide(task, c.base, signal, c.privileged));
    signal.throwIfAborted();
    const { tool, args } = action;
    if (!approved) task.steps++;
    const key = JSON.stringify(action);
    repeat = last === key ? repeat + 1 : 1;
    last = key;
    if (repeat > 2) throw Error('检测到连续重复操作，请补充要求后继续');
    if (tool === 'finish' || tool === 'ask') {
      task.events.push({
        kind: tool === 'finish' ? 'assistant' : 'question',
        text: args.text,
        run: task.run,
      });
      task.status = tool === 'finish' ? 'done' : 'question';
      task.progress = '';
      return;
    }
    try {
      if (['script', 'mcp'].includes(tool)) {
        const label = args.id || args.name + '/' + args.file;
        const since = task.events.map((e) => e.kind).lastIndexOf('user');
        if (
          task.events
            .slice(since)
            .some((e) => e.kind === 'notice' && e.text === '用户拒绝执行，请勿重复请求 ' + label)
        )
          throw Error('本轮已拒绝');
        let version;
        if (tool === 'script') {
          const skill = installed(args.name);
          if (!task.skills.includes(args.name) || !skill.scripts.includes(args.file))
            throw Error('请先加载对应技能，检查脚本路径');
          version = skill.version;
        } else version = enabledTools().find((t) => t.id === args.id)?.version;
        if (!version) throw Error('工具未启用');
        const params = JSON.parse(args.input);
        if (!params || typeof params !== 'object' || Array.isArray(params)) throw Error('请提供 JSON 对象');
        const grant = permission(args.id || args.name, version, args.file);
        if (grant.access === 'admin' && !c.privileged) throw Error('此工具仅管理员可用');
        const fingerprint = stamp(grant);
        if (approved && action.grant !== fingerprint) throw Error('工具权限或版本已变化，请重新发起调用');
        action.grant = fingerprint;
        action.version = version;
        if (!approved && grant.access !== 'direct') {
          task.pending = action;
          task.status = 'approval';
          task.progress =
            (tool === 'mcp'
              ? '将向外部服务发送参数并执行，可能影响外部数据'
              : grant.runner === 'local'
                ? '将在服务器本机执行，拥有服务账号的文件和网络权限'
                : '将在隔离容器内运行脚本') +
            ' · ' +
            label +
            '。结果会保存并发送给模型。';
          return;
        }
      }
      if (tool === 'audit' && !approved) {
        const since = task.events.map((e) => e.kind).lastIndexOf('user');
        if (
          task.events
            .slice(since)
            .some((e) => e.kind === 'notice' && e.text === '用户拒绝执行，请勿重复请求 ' + args.taskId)
        )
          throw Error('本轮用户已拒绝该审核，请跳过');
        const { name, warnings } = auditInfo(c, args.taskId);
        task.pending = action;
        task.status = 'approval';
        task.progress = '执行「' + name + '」？将向当前模型发送本项材料并生成报告。' + warnings.join(' ');
        return;
      }
      task.progress = tools[tool as keyof typeof tools][0];
      c.save();
      const output = await execute(c, action);
      signal.throwIfAborted();
      const visible = { ...args };
      if (visible.input) visible.input = '参数 ' + visible.input.length + ' 字';
      if (visible.content) visible.content = '正文 ' + visible.content.length + ' 字';
      task.events.push({
        kind: 'tool',
        tool,
        args: visible,
        text: output.length > 6500 ? output.slice(0, 6500) + '…（结果节选）' : output,
        run: task.run,
      });
    } catch (e) {
      signal.throwIfAborted();
      task.events.push({
        kind: 'tool',
        tool,
        error: true,
        text: e instanceof Error ? e.message : '工具出错',
      });
    }
    approved = undefined;
    c.save();
  }
  task.status = 'paused';
  task.progress = '已达到本轮执行上限，可以继续或调整目标';
}
