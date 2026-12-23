import { installed, script, mcp, enabledTools, permission, stamp } from './extensions.ts';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { agentPlan } from '../tmg.ts';
import { buildSlides, makeDeck } from '../../src/slides.ts';
import type { AgentTask, Action, Subtask, SubtaskStep } from '../../src/agent.ts';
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

export const LIMIT = Number(process.env.AGENT_STEP_LIMIT) || 48;
const SUBAGENT_STEP_LIMIT = 12;
const SUBAGENT_TOOLS = ['inventory', 'search', 'read', 'open_artifact', 'skill_read', 'report', 'finish'];

function offset(value: string) {
  if (!/^\d{1,8}$/.test(value)) throw Error('起始位置必须是非负整数');
  return Number(value);
}

function summarizeText(text: string, maxLen = 220) {
  const clean = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#+\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > maxLen ? clean.slice(0, maxLen) + '…' : clean;
}

function inferVerdict(text: string, partial = false) {
  if (partial) {
    if (/异常|不通过|不满足|违背|倒挂/.test(text.slice(0, 1200))) return '异常';
    return '证据不足';
  }
  const head = text.slice(0, 1800);
  const m = head.match(
    /(?:最终结论|总体结论|审核结论|评审结论|结论等级|结论)\s*[*_`#:：| ]{0,8}(通过|异常|存疑|证据不足|不通过|不适用|待复核)/,
  );
  if (m) return m[1] === '不通过' ? '异常' : m[1];
  if (/不通过|严重异常|实质性不足|已证实倒挂/.test(head)) return '异常';
  if (/证据不足|缺少必需材料|缺件/.test(head)) return '证据不足';
  if (/存疑|待核实|需人工复核|待复核/.test(head)) return '存疑';
  if (/符合要求|满足要求|审核通过/.test(head)) return '通过';
  return '待复核';
}

function pushStep(subtask: Subtask, step: Omit<SubtaskStep, 'time'>) {
  subtask.logs.push({ time: Date.now(), ...step });
  if (subtask.logs.length > 80) subtask.logs = subtask.logs.slice(-80);
  subtask.progress = step.detail ? `${step.label} · ${step.detail}` : step.label;
}

function saveReportCopy(c: Context, taskId: string, taskName: string, content: string): string | undefined {
  const user = c.username;
  if (!user || !/^[\p{L}\p{N} _@.-]{1,100}$/u.test(user) || /[. ]$/.test(user)) return undefined;
  try {
    const reportsRoot = process.env.AGENT_REPORTS_DIR || path.join(process.cwd(), 'logs', 'reports');
    const userDir = path.join(reportsRoot, user);
    fs.mkdirSync(userDir, { recursive: true });
    const reportId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(
      path.join(userDir, `${reportId}.json`),
      JSON.stringify(
        {
          id: reportId,
          username: user,
          sessionId: `agent:${c.task.id}`,
          taskId,
          taskName,
          materialNames: [],
          content,
          createdAt: Date.now(),
        },
        null,
        2,
      ),
    );
    return reportId;
  } catch {
    return undefined;
  }
}

function inventory(c: Context) {
  const plan = agentPlan(c.task.run || '', c.username);
  const roles =
    c.task.roles && Object.keys(c.task.roles).length
      ? c.task.roles
      : Object.fromEntries(plan.nodes.filter((n) => n.readable && n.role).map((n) => [n.id, n.role]));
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

async function local(
  c: Context,
  endpoint: string,
  data: object,
  onStep?: (step: { phase: string; label: string; detail?: string }) => void,
) {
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
      if (e.step && onStep) {
        onStep(e.step);
        c.save();
      } else if (e.progress && onStep) {
        onStep({ phase: 'progress', label: String(e.progress) });
        c.save();
      }
      if (e.error) throw Error(e.error);
      if (e.result) return e.result;
    }
  }
}

function artifact(
  c: Context,
  title: string,
  body: string,
  opts?: {
    bytes?: Buffer;
    taskId?: string;
    verdict?: string;
    reportId?: string;
    kind?: 'report' | 'summary' | 'slides' | 'file';
  },
) {
  c.signal.throwIfAborted();
  const id = randomUUID();
  const bytes = opts?.bytes;
  const name = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 80) + (bytes ? '.pptx' : '.md');
  fs.writeFileSync(path.join(c.dir, id + '.txt'), body);
  if (bytes) fs.writeFileSync(path.join(c.dir, id + '.pptx'), bytes);
  c.task.files.push({
    id,
    name,
    description: summarizeText(body, 180),
    run: c.task.run,
    taskId: opts?.taskId,
    verdict: opts?.verdict,
    reportId: opts?.reportId,
    kind: opts?.kind || (bytes ? 'slides' : 'report'),
  });
  return { id, name };
}

async function runIsolatedSubagent(c: Context, subtask: Subtask, skillName?: string) {
  const { task } = c;
  subtask.status = 'running';
  subtask.startedAt = Date.now();
  pushStep(subtask, { phase: 'start', label: '启动独立子 Agent', detail: subtask.title });
  c.save();

  const childSkills =
    skillName && skillName !== 'none' && skills().has(skillName) ? [skillName] : task.skills.slice(0, 1);

  const child: AgentTask = {
    id: subtask.id,
    title: subtask.title,
    updated: Date.now(),
    revision: 0,
    status: 'running',
    events: [{ kind: 'user', text: subtask.goal || subtask.title }],
    steps: 0,
    progress: '',
    files: [...task.files],
    run: task.run,
    skills: childSkills,
    plan: [],
    completed: 0,
  };

  let lastArtifactId: string | undefined;
  let finalText = '';

  try {
    let last = '';
    let repeat = 0;
    while (child.steps < SUBAGENT_STEP_LIMIT) {
      c.signal.throwIfAborted();
      const action = await decide(child, c.base, c.signal, c.privileged, {
        allowedTools: SUBAGENT_TOOLS,
        isSubagent: true,
      });
      c.signal.throwIfAborted();
      child.steps++;
      const key = JSON.stringify(action);
      repeat = last === key ? repeat + 1 : 1;
      last = key;
      if (repeat > 2) throw Error('子 Agent 检测到连续重复操作');

      if (action.tool === 'finish') {
        finalText = action.args.text;
        break;
      }

      pushStep(subtask, {
        phase: 'tool',
        label: `子 Agent 调用 · ${tools[action.tool as keyof typeof tools]?.[0] || action.tool}`,
        detail:
          action.args.query || action.args.title || action.args.id || action.args.file || undefined,
      });
      c.save();

      try {
        let out = '';
        if (action.tool === 'inventory') {
          const { plan, tasks } = inventory(c);
          out = JSON.stringify({
            warnings: plan.warnings,
            tasks,
            documents: plan.nodes.map((n) => [n.id, n.name, n.role, n.count, n.error]),
          });
        } else if (action.tool === 'search' || action.tool === 'read') {
          if (!task.run) throw Error('当前没有材料');
          const lookup = await local(
            c,
            'tmg/' + task.run + '/lookup',
            action.tool === 'search' ? { query: action.args.query } : { id: action.args.id },
          );
          if (action.tool === 'search') {
            out = JSON.stringify({ total: lookup.total, hits: lookup.hits.slice(0, 12) });
          } else {
            const start = offset(action.args.offset);
            out = JSON.stringify({
              path: lookup.citation.citation_path,
              total: lookup.parts.length,
              parts: lookup.parts.slice(start, start + 3),
            });
          }
        } else if (action.tool === 'skill_read') {
          if (!/\.(md|txt|json|ya?ml)$/i.test(action.args.file)) throw Error('仅支持读取文本文档');
          const doc = installed(action.args.name).files.get(action.args.file);
          if (!doc) throw Error('参考文件不存在');
          out = doc.toString().slice(offset(action.args.offset), offset(action.args.offset) + 6000);
        } else if (action.tool === 'open_artifact') {
          const file = task.files.find((f) => f.id === action.args.id);
          if (!file) throw Error('本任务中没有该文件');
          const body = fs.readFileSync(path.join(c.dir, file.id + '.txt'), 'utf8');
          const start = offset(action.args.offset);
          out = '总字符数 ' + body.length + '\n' + body.slice(start, start + 6000);
        } else if (action.tool === 'report') {
          const saved = artifact(c, action.args.title, action.args.content, { kind: 'report' });
          lastArtifactId = saved.id;
          child.files.push({ id: saved.id, name: saved.name, description: summarizeText(action.args.content, 180) });
          out = JSON.stringify(saved);
        } else {
          throw Error('子 Agent 无权调用工具 ' + action.tool);
        }
        child.events.push({
          kind: 'tool',
          tool: action.tool,
          args: action.args,
          text: out.length > 6500 ? out.slice(0, 6500) + '…（节选）' : out,
        });
      } catch (err: any) {
        c.signal.throwIfAborted();
        const msg = err instanceof Error ? err.message : '子任务工具出错';
        child.events.push({ kind: 'tool', tool: action.tool, error: true, text: msg });
        pushStep(subtask, { phase: 'error', label: '子工具异常', detail: msg });
        c.save();
      }
    }

    if (!finalText) {
      finalText =
        child.events
          .filter((e) => e.kind === 'tool' && !e.error)
          .slice(-3)
          .map((e) => e.text)
          .join('\n\n') || '子 Agent 达到步数上限，未生成最终汇总。';
    }

    const saved = lastArtifactId
      ? { id: lastArtifactId, name: subtask.title }
      : artifact(c, subtask.title, finalText, { kind: 'report' });
    subtask.artifactId = saved.id;
    subtask.verdict = '完成';
    subtask.summary = summarizeText(finalText, 220);
    subtask.status = 'done';
    subtask.finishedAt = Date.now();
    pushStep(subtask, { phase: 'done', label: '子 Agent 已完成', detail: `产物：${saved.name}` });
    c.save();
    return { subtaskId: subtask.id, title: subtask.title, artifactId: saved.id, summary: subtask.summary };
  } catch (err: any) {
    c.signal.throwIfAborted();
    subtask.status = 'failed';
    subtask.error = err instanceof Error ? err.message : '子 Agent 执行失败';
    subtask.finishedAt = Date.now();
    pushStep(subtask, { phase: 'failed', label: '子 Agent 失败', detail: subtask.error });
    c.save();
    throw err;
  }
}

async function synthesizeExecutiveSummary(c: Context, items: Subtask[]): Promise<string> {
  const digest = items.map((s) => ({
    审核项: s.title,
    状态: s.status === 'done' ? '已完成' : '失败',
    结论: s.verdict || (s.status === 'failed' ? '执行失败' : '待复核'),
    证据片数: s.units || 0,
    批次数: s.batches || 0,
    摘要: s.summary || s.error || '',
  }));

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (process.env.UNSLOTH_API_KEY) headers.Authorization = 'Bearer ' + process.env.UNSLOTH_API_KEY;
  const timeout = AbortSignal.any([c.signal, AbortSignal.timeout(90000)]);
  let model = process.env.UNSLOTH_MODEL;
  if (!model) {
    const mr = await fetch(c.base + '/models', { headers, signal: timeout });
    if (mr.ok) {
      model = (await mr.json()).data?.find((v: { id: string }) => !v.id.toLowerCase().includes('embed'))?.id;
    }
  }
  if (!model) throw Error('无可用模型');

  const response = await fetch(c.base + '/chat/completions', {
    method: 'POST',
    headers,
    signal: timeout,
    body: JSON.stringify({
      model,
      stream: false,
      temperature: 0.15,
      max_tokens: 3000,
      messages: [
        {
          role: 'system',
          content:
            '你是 TMG 设备选型评审主任。请仅依据各单项审核的结论与摘要，输出一段简洁严谨的中文「综合评审意见与优先整改建议」（不超过 800 字），禁止虚构证据编号或未经验证的事实。',
        },
        { role: 'user', content: JSON.stringify(digest) },
      ],
    }),
  });
  if (!response.ok) throw Error('汇总模型返回 HTTP ' + response.status);
  const choice = (await response.json()).choices?.[0];
  const raw = String(choice?.message?.content || '').split('</think>').pop()?.trim() || '';
  if (!raw) throw Error('汇总结果为空');
  return raw;
}

async function runAuditSubtask(c: Context, subtask: Subtask, roles: Record<string, string>) {
  const { task } = c;
  subtask.status = 'running';
  subtask.startedAt = Date.now();
  subtask.error = undefined;
  pushStep(subtask, {
    phase: 'start',
    label: '启动单项审核',
    detail: subtask.partial ? '部分审核模式（含缺件提示）' : '全量证据核销模式',
  });
  c.save();

  const report = await local(
    c,
    'tmg/' + task.run + '/audit',
    { taskId: subtask.taskId, roles, partial: Boolean(subtask.partial) },
    (step) => pushStep(subtask, step),
  );

  const verdict = report.verdict || inferVerdict(report.content, Boolean(subtask.partial));
  const summary = report.summary || summarizeText(report.content, 220);
  const reportId = saveReportCopy(c, subtask.taskId || subtask.id, subtask.title, report.content);
  const file = artifact(c, subtask.title, report.content, {
    taskId: subtask.taskId,
    verdict,
    reportId,
    kind: 'report',
  });

  subtask.status = 'done';
  subtask.finishedAt = Date.now();
  subtask.verdict = verdict;
  subtask.summary = summary;
  subtask.units = report.units;
  subtask.batches = report.batches;
  subtask.artifactId = file.id;
  subtask.reportId = reportId;
  pushStep(subtask, {
    phase: 'done',
    label: `审核完成 · ${verdict}`,
    detail: `覆盖 ${report.units} 片证据 / ${report.batches} 批`,
  });

  if (task.emailConfig?.enabled && task.emailConfig.to && reportId) {
    try {
      const mailRes = await fetch(`http://127.0.0.1:${c.port}/api/mail/send-reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: c.username,
          reports: [{ reportId, taskName: subtask.title }],
          to: task.emailConfig.to,
          cc: task.emailConfig.cc || '',
          subject: `[TMG审核报告] ${subtask.title}`,
          message: `任务「${subtask.title}」已完成（结论：${verdict}），报告见正文。`,
          auditRun: task.run,
          taskId: subtask.taskId,
        }),
        signal: AbortSignal.timeout(30000),
      });
      pushStep(subtask, {
        phase: 'mail',
        label: mailRes.ok ? '邮件推送成功' : '邮件推送失败',
        detail: task.emailConfig.to,
      });
    } catch {
      pushStep(subtask, { phase: 'mail', label: '邮件推送失败', detail: '邮件服务暂不可用' });
    }
  }

  c.save();
  return { report, file, verdict, summary, reportId };
}

export async function runTmgWorkflow(c: Context, targetSubtaskId?: string) {
  const { task, signal } = c;
  task.subtasks ||= [];
  const roles = task.roles || {};
  const auditQueue = task.subtasks.filter((s) =>
    targetSubtaskId ? s.id === targetSubtaskId && s.kind === 'tmg_audit' : s.kind === 'tmg_audit' && s.status === 'queued',
  );

  for (const subtask of auditQueue) {
    signal.throwIfAborted();
    task.progress = `正在执行：${subtask.title}`;
    c.save();
    try {
      await runAuditSubtask(c, subtask, roles);
      const doneAuditCount = task.subtasks.filter((s) => s.kind === 'tmg_audit' && s.status === 'done').length;
      task.completed = doneAuditCount;
      task.events.push({
        kind: 'tool',
        tool: 'audit',
        args: { taskId: subtask.taskId || subtask.id },
        text: `「${subtask.title}」已完成 · 结论：${subtask.verdict || '待复核'} · ${subtask.units || 0} 片 / ${subtask.batches || 0} 批\n${subtask.summary || ''}`,
        run: task.run,
      });
    } catch (err: any) {
      signal.throwIfAborted();
      const message = err instanceof Error ? err.message : '单项审核执行失败';
      subtask.status = 'failed';
      subtask.error = message;
      subtask.finishedAt = Date.now();
      pushStep(subtask, { phase: 'failed', label: '执行失败', detail: message });
      task.events.push({
        kind: 'notice',
        text: `子任务「${subtask.title}」失败：${message}（已继续执行其余子任务，可在任务栏单独重试）`,
      });
    }
    c.save();
  }

  // Synthesize total report if all queued audit items are finished and at least one succeeded.
  const auditItems = task.subtasks.filter((s) => s.kind === 'tmg_audit');
  const remainingQueued = auditItems.some((s) => s.status === 'queued');
  const anySucceeded = auditItems.some((s) => s.status === 'done');
  const synthesis = task.subtasks.find((s) => s.id === 'tmg_total_report');
  const shouldSynthesize = Boolean(synthesis) && !remainingQueued && anySucceeded;

  if (shouldSynthesize && synthesis) {
    signal.throwIfAborted();
    synthesis.status = 'running';
    synthesis.startedAt = Date.now();
    synthesis.error = undefined;
    pushStep(synthesis, { phase: 'synthesize', label: '交叉汇总所有审核项结论' });
    task.progress = '正在交叉汇总总审核报告…';
    c.save();

    let execSummary = '';
    try {
      execSummary = await synthesizeExecutiveSummary(c, auditItems);
      pushStep(synthesis, { phase: 'done', label: '已生成综合评审意见' });
    } catch {
      const counts = auditItems.reduce<Record<string, number>>((acc, s) => {
        const k = s.verdict || (s.status === 'failed' ? '执行失败' : '待复核');
        acc[k] = (acc[k] || 0) + 1;
        return acc;
      }, {});
      execSummary =
        '以下为各单项审核结果的结构化汇总：' +
        Object.entries(counts)
          .map(([k, v]) => `${k} ${v} 项`)
          .join('、') +
        '。';
      pushStep(synthesis, { phase: 'notice', label: '采用确定性汇总模板', detail: '汇总模型暂不可用' });
    }

    const rows = auditItems.map((s, idx) => {
      const statusLabel = s.status === 'done' ? (s.partial ? '部分审核' : '已完成') : '失败';
      const note = s.status === 'done' ? (s.summary || '—').replace(/\|/g, '/') : (s.error || '执行失败').replace(/\|/g, '/');
      return `| ${idx + 1} | ${s.title} | ${statusLabel} | ${s.verdict || '—'} | ${s.units || 0} 片 / ${s.batches || 0} 批 | ${note} |`;
    });

    const sections: string[] = [
      `# ${task.title || 'TMG 设备选型流程审核总报告'}`,
      '',
      '## 一、综合评审意见',
      '',
      execSummary,
      '',
      '## 二、单项审核结论总览',
      '',
      '| 序号 | 审核项 | 执行状态 | 结论等级 | 证据规模 | 核心摘要 |',
      '|:---:|:---|:---:|:---:|:---:|:---|',
      ...rows,
      '',
      '## 三、各审核项完整报告',
      '',
    ];

    for (const s of auditItems) {
      if (s.status === 'done' && s.artifactId) {
        const filePath = path.join(c.dir, s.artifactId + '.txt');
        const body = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
        sections.push(`### ${s.title} · ${s.verdict || '待复核'}`, '', body, '', '---', '');
      }
    }

    const totalMarkdown = sections.join('\n');
    const reportId = saveReportCopy(c, 'tmg_total_report', 'TMG审核总报告', totalMarkdown);
    const saved = artifact(c, '设备选型流程遵从性审核总报告', totalMarkdown, {
      taskId: 'tmg_total_report',
      verdict: auditItems.some((s) => s.verdict === '异常')
        ? '异常'
        : auditItems.some((s) => s.verdict === '证据不足')
          ? '证据不足'
          : '完成',
      reportId,
      kind: 'summary',
    });

    synthesis.artifactId = saved.id;
    synthesis.reportId = reportId;
    synthesis.verdict = auditItems.some((s) => s.verdict === '异常') ? '异常' : '完成';
    synthesis.summary = summarizeText(execSummary, 220);
    synthesis.status = 'done';
    synthesis.finishedAt = Date.now();
    task.completed = task.subtasks.filter((s) => s.status === 'done').length;
    pushStep(synthesis, { phase: 'done', label: '总报告已生成', detail: saved.name });
  }

  const failedItems = auditItems.filter((s) => s.status === 'failed');
  const doneItems = auditItems.filter((s) => s.status === 'done');
  task.status = failedItems.length ? 'paused' : 'done';
  task.progress = failedItems.length
    ? `已完成 ${doneItems.length}/${auditItems.length} 项，${failedItems.length} 项失败可单独重试`
    : `全部 ${doneItems.length} 项审核已完成`;
  task.events.push({
    kind: 'assistant',
    run: task.run,
    text: failedItems.length
      ? `多轮审核已执行完毕：完成 **${doneItems.length}** 项，失败 **${failedItems.length}** 项（${failedItems.map((f) => f.title).join('、')}）。请在左侧任务树点击失败项的「重试」补跑。`
      : `全部 **${doneItems.length}** 项 TMG 审核及汇总报告已生成，点击左侧任一审核项即可查看带证据溯源的完整报告。`,
  });
  c.save();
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
      if (list.length > 24 || completed > list.length)
        throw Error('计划最多 24 步，已完成数不能超过计划长度');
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
      task.subtasks ||= [];
      let subtask = task.subtasks.find((s) => s.kind === 'tmg_audit' && s.taskId === a.taskId);
      if (!subtask) {
        subtask = {
          id: `audit_${a.taskId}_${Date.now()}`,
          kind: 'tmg_audit',
          taskId: a.taskId,
          title: name,
          status: 'queued',
          progress: '等待启动',
          logs: [],
        };
        task.subtasks.push(subtask);
      }
      const { report, file } = await runAuditSubtask(c, subtask, roles);
      return JSON.stringify(file) + '\n' + report.content;
    }
    case 'subagent': {
      task.subtasks ||= [];
      const subtask: Subtask = {
        id: `sub_${randomUUID().slice(0, 8)}`,
        kind: 'subagent',
        title: a.title.slice(0, 60),
        goal: a.goal,
        status: 'queued',
        progress: '准备派发子 Agent',
        logs: [],
      };
      task.subtasks.push(subtask);
      c.save();
      const summary = await runIsolatedSubagent(c, subtask, a.skill);
      return JSON.stringify(summary);
    }
    case 'report':
      return JSON.stringify(artifact(c, a.title, a.content, { kind: 'report' }));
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
        ...artifact(c, a.title, a.content, { bytes: Buffer.from(bytes as Uint8Array), kind: 'slides' }),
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
  let last = '';
  let repeat = 0;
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
      if (tool === 'audit' && !approved && !task.autoApproveAudit) {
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
