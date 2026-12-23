import { localHeaders, localPage } from '../localAdmin';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  ClipboardCheck,
  Clock,
  Download,
  FileText,
  GitBranch,
  Layers,
  Loader2,
  Mail,
  MessageSquarePlus,
  Paperclip,
  Play,
  Plus,
  Presentation,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Workflow,
  X,
  XCircle,
} from 'lucide-react';
import {
  statuses,
  subtaskStatuses,
  type AgentTask,
  type Artifact,
  type Catalog,
  type Entry,
  type Subtask,
  type Summary,
} from '../agent';
import { tmgRequest, type Plan } from '../tmg';
import TmgEvidence, { type Source } from './TmgEvidence';
import TmgWorkflowSetup, { type TmgLaunchPayload } from './TmgWorkflowSetup';
import EmailDialog, { type EmailTarget } from './EmailDialog';

function workspaceHeaders(username: string) {
  const key = 'llmv2:agent:' + username;
  let token = localStorage.getItem(key);
  if (!token) {
    token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
    localStorage.setItem(key, token);
  }
  return {
    'x-workspace-key': token,
    'x-user-name': encodeURIComponent(username),
    'Content-Type': 'application/json',
  };
}

function verdictStyle(verdict?: string) {
  if (!verdict) return 'bg-white/10 text-slate-300';
  if (verdict === '通过' || verdict === '完成') return 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30';
  if (verdict === '异常') return 'bg-rose-500/20 text-rose-300 border border-rose-400/30';
  if (verdict === '证据不足' || verdict === '存疑' || verdict === '待复核')
    return 'bg-amber-500/20 text-amber-300 border border-amber-400/30';
  return 'bg-white/10 text-slate-200';
}

function StatusIcon({ status }: { status: Subtask['status'] }) {
  if (status === 'done') return <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />;
  if (status === 'running') return <Loader2 size={15} className="text-cyan-300 animate-spin shrink-0" />;
  if (status === 'failed') return <XCircle size={15} className="text-rose-400 shrink-0" />;
  if (status === 'approval') return <AlertTriangle size={15} className="text-amber-300 shrink-0" />;
  if (status === 'skipped') return <Circle size={14} className="text-slate-500 shrink-0" />;
  return <Clock size={14} className="text-slate-400 shrink-0" />;
}

function formatClock(ts?: number) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function CitationMarkdown({
  text,
  run,
  onCite,
}: {
  text: string;
  run?: string;
  onCite: (s: Source) => void;
}) {
  const transformed = run
    ? text
        .replace(/`(\[[EF]\d{4,}\])`/g, '$1')
        .replace(/\[([EF]\d{4,})\](?!\()/g, '[$1](#source-$1)')
    : text;
  return (
    <div className="prose prose-invert prose-sm max-w-none break-words overflow-x-auto leading-relaxed">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          img: () => null,
          a: ({ href, children }) => {
            if (run && href?.match(/^#source-[EF]\d{4,}$/)) {
              const id = href.slice(8);
              return (
                <button
                  type="button"
                  onClick={() => onCite({ run, id })}
                  className="inline-flex items-center gap-0.5 mx-0.5 px-1.5 py-0.5 rounded bg-cyan-400/15 hover:bg-cyan-400/25 text-cyan-200 text-xs font-mono align-baseline"
                  title="查看原文证据"
                >
                  {children} ↗
                </button>
              );
            }
            return <span className="text-slate-200">{children}</span>;
          },
        }}
      >
        {transformed}
      </ReactMarkdown>
    </div>
  );
}

function TraceEntry({
  event,
  tools,
  onCite,
}: {
  event: Entry;
  tools: Catalog['tools'];
  onCite: (s: Source) => void;
}) {
  if (event.kind === 'user') {
    return (
      <div className="rounded-xl bg-[#2a3a54] border border-blue-400/20 px-4 py-3 text-sm text-slate-100 whitespace-pre-wrap break-words">
        <span className="block text-[10px] uppercase tracking-wider text-blue-200/80 mb-1">任务目标 / 用户指令</span>
        {event.text}
      </div>
    );
  }
  if (event.kind === 'notice') {
    return (
      <div className="rounded-lg bg-white/[0.03] border border-white/5 px-3 py-2 text-xs text-slate-400">
        {event.text}
      </div>
    );
  }
  if (event.kind === 'tool') {
    return (
      <details className="group rounded-xl bg-white/[0.035] border border-white/10 overflow-hidden">
        <summary className="flex items-center cursor-pointer gap-2.5 px-3.5 py-2.5 text-xs hover:bg-white/[0.04]">
          {event.error ? (
            <XCircle size={14} className="text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 size={14} className="text-teal-300 shrink-0" />
          )}
          <span className="font-medium text-slate-200">{tools[event.tool!] || event.tool}</span>
          <span className="text-slate-400 truncate">
            {event.args?.name ||
              event.args?.title ||
              event.args?.query ||
              event.args?.id ||
              event.args?.taskId ||
              ''}
          </span>
          <ChevronRight size={14} className="ml-auto text-slate-500 group-open:rotate-90 transition-transform shrink-0" />
        </summary>
        <div className="px-3.5 pb-3.5 pt-2 border-t border-white/5 text-xs text-slate-300 space-y-2">
          {event.args && Object.keys(event.args).length > 0 && (
            <p className="break-words text-slate-400 font-mono text-[11px]">
              {Object.entries(event.args)
                .map(([k, v]) => `${k} = ${v}`)
                .join(' · ')}
            </p>
          )}
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all leading-relaxed bg-black/25 p-2.5 rounded-lg text-[11px]">
            {event.text}
          </pre>
          {event.run && (
            <div className="flex flex-wrap gap-1.5">
              {[...new Set(event.text.match(/\bE\d{4,}\b/g))].slice(0, 20).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onCite({ run: event.run!, id })}
                  className="text-[11px] px-1.5 py-0.5 rounded bg-cyan-400/10 text-cyan-300 hover:underline font-mono"
                >
                  {id} ↗
                </button>
              ))}
            </div>
          )}
        </div>
      </details>
    );
  }
  return (
    <div className="rounded-xl bg-white/[0.04] border border-white/10 px-4 py-3">
      <span className="block text-[10px] uppercase tracking-wider text-teal-300 mb-1.5">
        {event.kind === 'question' ? '待用户补充' : '主控 Agent 结论'}
      </span>
      <CitationMarkdown text={event.text} run={event.run} onCite={onCite} />
    </div>
  );
}

const STARTER_PROMPTS = [
  ['多轮 TMG 预检与派发', '先调用 inventory 预检材料清单与缺件，制定分步计划，再根据已齐备材料派发子任务核查关键差异并汇总总报告。'],
  ['跨文件对比与专项核实', '对比材料中的关键指标、日期与版本差异，对复杂表格派发独立 subagent 专项核查，引用 [E编号] 生成简报。'],
  ['研报提炼与 PPT 制作', '先拟定汇报计划，提取资料中的核心结论与风险，保存分析报告后再生成带演讲备注的可编辑 PPT。'],
];

const primaryBtn =
  'rounded-xl bg-teal-400 text-slate-950 px-3.5 py-2 text-xs font-semibold hover:bg-teal-300 disabled:opacity-40 transition-colors';

interface AgentWorkspaceProps {
  username: string;
  close: () => void;
  initialView?: 'tmg' | 'general';
  onOpenPpt?: (draft: { title?: string; text?: string }) => void;
}

export default function AgentWorkspace({
  username,
  close,
  initialView = 'general',
  onOpenPpt,
}: AgentWorkspaceProps) {
  const [headers] = useState(() => workspaceHeaders(username));
  const [catalog, setCatalog] = useState<Catalog & { tasks: Summary[] }>({
    skills: [],
    tools: {},
    tasks: [],
  });
  const [createView, setCreateView] = useState<'tmg' | 'general'>(initialView);
  const [task, setTask] = useState<AgentTask>();
  const [selectedSubtaskId, setSelectedSubtaskId] = useState<string>('__overview__');
  const [detailTab, setDetailTab] = useState<'report' | 'trace' | 'evidence' | 'followup'>('report');
  const [reportCache, setReportCache] = useState<Record<string, string>>({});
  const [loadingArtifact, setLoadingArtifact] = useState('');

  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupResult, setLookupResult] = useState<{ total: number; hits: any[] }>();
  const [lookupBusy, setLookupBusy] = useState(false);

  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [skill, setSkill] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [source, setSource] = useState<Source>();
  const [emailTarget, setEmailTarget] = useState<EmailTarget | null>(null);
  const [mobileRail, setMobileRail] = useState(false);

  const uploadRef = useRef<AbortController | null>(null);
  const selectedRef = useRef('');
  const running = task?.status === 'running';
  const approval = task?.status === 'approval';
  const blocked = !!pending || running || approval;
  const storageKey = 'llmv2:lastTask:' + username;

  useEffect(() => {
    setCreateView(initialView);
    if (initialView === 'tmg') {
      // Entering directly from #tmg opens the spacious TMG launcher
      selectedRef.current = '';
      setTask(undefined);
    }
  }, [initialView]);

  async function api(urlPath = '', data?: object, method = data ? 'POST' : 'GET') {
    const res = await fetch('/api/agent' + urlPath, {
      method,
      headers: { ...headers, ...localHeaders() },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (!res.ok) throw Error((await res.json().catch(() => null))?.error || '请求失败，请刷新重试');
    return res.json();
  }

  function accept(next: AgentTask) {
    if (next.id !== selectedRef.current) return;
    setTask((old) => (old?.id === next.id && old.revision > next.revision ? old : next));
  }

  async function refresh() {
    const data = await api();
    setCatalog(data);
    return data;
  }

  async function selectTask(id: string, nextCreateView?: 'tmg' | 'general') {
    selectedRef.current = id;
    if (id) localStorage.setItem(storageKey, id);
    else localStorage.removeItem(storageKey);
    if (nextCreateView) {
      setCreateView(nextCreateView);
      if (!id && !localPage) {
        location.hash = nextCreateView === 'tmg' ? 'tmg' : 'tasks';
      }
    }
    setMobileRail(false);
    setError('');
    setFiles([]);
    setText('');
    setTask(undefined);
    setSelectedSubtaskId('__overview__');
    setLookupResult(undefined);
    setLookupQuery('');
    setSkill('');
    if (id) {
      setPending('加载中');
      try {
        const next: AgentTask = await api('/' + id);
        if (selectedRef.current === id) {
          accept(next);
          setSkill(next.skills[0] || '');
          const hasReport = Boolean(next.subtasks?.some((s) => s.artifactId) || next.files.length);
          setDetailTab(next.mode === 'tmg_workflow' || hasReport ? 'report' : 'trace');
        }
      } catch (e: any) {
        setError(e.message);
      } finally {
        setPending('');
      }
    }
  }

  useEffect(() => {
    let alive = true;
    refresh()
      .then((data) => {
        if (initialView === 'tmg') return;
        const last = localStorage.getItem(storageKey);
        if (alive && last && data.tasks.some((t: Summary) => t.id === last)) {
          void selectTask(last);
        }
      })
      .catch((e) => setError(e.message));
    return () => {
      alive = false;
      uploadRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    let active = true;
    let timer: number;
    const poll = async () => {
      try {
        const id = selectedRef.current;
        if (id) {
          const next = await api('/' + id);
          if (active) accept(next);
        }
        if (active) await refresh();
      } catch {
        if (active) setError('同步失败，正在重连…');
      } finally {
        if (active) timer = window.setTimeout(poll, running ? 900 : 4500);
      }
    };
    timer = window.setTimeout(poll, running ? 500 : 4500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [task?.id, running]);

  const subtasks = task?.subtasks || [];
  const selectedSubtask = useMemo(
    () => (selectedSubtaskId === '__overview__' ? undefined : subtasks.find((s) => s.id === selectedSubtaskId)),
    [subtasks, selectedSubtaskId],
  );
  const totalReportArtifact = useMemo(
    () =>
      task?.files.find((f) => f.kind === 'summary') ||
      (subtasks.find((s) => s.id === 'tmg_total_report')?.artifactId
        ? task?.files.find((f) => f.id === subtasks.find((s) => s.id === 'tmg_total_report')!.artifactId)
        : undefined),
    [task?.files, subtasks],
  );

  const activeArtifactId =
    selectedSubtask?.artifactId ||
    (selectedSubtaskId === '__overview__' ? totalReportArtifact?.id || task?.files[task.files.length - 1]?.id : undefined);

  const activeArtifact = useMemo(
    () => task?.files.find((f) => f.id === activeArtifactId),
    [task?.files, activeArtifactId],
  );

  // Lazy-fetch artifact markdown text for preview inside the right workspace
  useEffect(() => {
    if (!task || !activeArtifactId || !activeArtifact) return;
    if (activeArtifact.name.endsWith('.pptx')) return;
    const key = `${task.id}:${activeArtifactId}`;
    if (reportCache[key] !== undefined) return;
    let alive = true;
    setLoadingArtifact(key);
    fetch(`/api/agent/${task.id}/files/${activeArtifactId}`, {
      headers: { ...headers, ...localHeaders() },
    })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('读取产物失败'))))
      .then((body) => {
        if (alive) setReportCache((prev) => ({ ...prev, [key]: body }));
      })
      .catch(() => {
        if (alive) setReportCache((prev) => ({ ...prev, [key]: '⚠️ 暂时无法读取该报告内容，请直接点击右上角下载。' }));
      })
      .finally(() => {
        if (alive) setLoadingArtifact('');
      });
    return () => {
      alive = false;
    };
  }, [task?.id, activeArtifactId, activeArtifact?.name]);

  async function send(action: string, extra?: Record<string, any>) {
    if (pending) return;
    setError('');
    setPending('提交中');
    try {
      let run: string | undefined;
      if (action === 'message' && files.length) {
        const form = new FormData();
        files.forEach((f) => form.append('files', f));
        uploadRef.current = new AbortController();
        setPending('提取材料…');
        const result = await tmgRequest<Plan>('prepare', form, setPending, uploadRef.current.signal);
        run = result.run;
      }
      const url = action === 'start_tmg' || !task ? '' : '/' + task.id;
      const next: AgentTask = await api(url, {
        action,
        revision: action === 'start_tmg' ? undefined : task?.revision,
        text,
        run: extra?.run ?? run,
        skill,
        ...extra,
      });
      selectedRef.current = next.id;
      localStorage.setItem(storageKey, next.id);
      accept(next);
      if (action === 'message') {
        setText('');
        setFiles([]);
      }
      if (action === 'start_tmg') {
        setSelectedSubtaskId('__overview__');
        setDetailTab('report');
      }
      await refresh();
    } catch (e: any) {
      setError(e.name === 'AbortError' ? '已取消上传' : e.message);
    } finally {
      uploadRef.current = null;
      setPending('');
    }
  }

  async function handleLaunchTmg(payload: TmgLaunchPayload) {
    await send('start_tmg', payload);
  }

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!task?.run || !lookupQuery.trim()) return;
    setLookupBusy(true);
    setError('');
    try {
      const res = await tmgRequest<{ total: number; hits: any[] }>(task.run + '/lookup', {
        query: lookupQuery.trim(),
      });
      setLookupResult(res);
    } catch (err: any) {
      setError(err?.message || '证据反查失败');
    } finally {
      setLookupBusy(false);
    }
  }

  async function downloadArtifact(f: Artifact) {
    if (!task) return;
    try {
      const res = await fetch(`/api/agent/${task.id}/files/${f.id}`, {
        headers: { ...headers, ...localHeaders() },
      });
      if (!res.ok) throw Error('文件已不可用');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob());
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function removeTask() {
    if (!task || !confirm('确定删除此任务及其全部子任务报告？此操作无法撤销。')) return;
    try {
      await api('/' + task.id, undefined, 'DELETE');
      await selectTask('', 'general');
      await refresh();
    } catch (e: any) {
      setError(e.message);
    }
  }

  const doneCount = subtasks.filter((s) => s.status === 'done').length;
  const failedCount = subtasks.filter((s) => s.status === 'failed').length;
  const totalCount = subtasks.length;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : task?.status === 'done' ? 100 : 0;

  const activeBody = activeArtifactId && task ? reportCache[`${task.id}:${activeArtifactId}`] : undefined;

  return (
    <div className="h-dvh bg-[#141621] text-slate-200 flex overflow-hidden text-sm font-sans">
      {source && <TmgEvidence source={source} close={() => setSource(undefined)} />}
      <EmailDialog target={emailTarget} onClose={() => setEmailTarget(null)} />

      {mobileRail && (
        <button
          aria-label="关闭侧栏"
          onClick={() => setMobileRail(false)}
          className="fixed inset-0 bg-black/60 z-20 lg:hidden"
        />
      )}

      {/* ==================== LEFT TASK RAIL ==================== */}
      <aside
        className={`${
          mobileRail ? 'fixed z-30 inset-y-0 left-0 flex' : 'hidden'
        } lg:static lg:flex flex-col bg-[#10121b] w-64 shrink-0 border-r border-white/10 p-3.5 overflow-y-auto`}
      >
        <button
          type="button"
          disabled={!!pending}
          onClick={close}
          className="flex items-center gap-2 px-2 py-2 mb-3 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
        >
          <ArrowLeft size={15} />
          {localPage ? '返回本机管理台' : '返回对话'}
        </button>

        <div className="space-y-2">
          <button
            type="button"
            disabled={!!pending}
            onClick={() => void selectTask('', 'tmg')}
            className={`w-full flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold transition-all ${
              !task && createView === 'tmg'
                ? 'bg-gradient-to-r from-teal-500 to-cyan-500 text-slate-950 shadow-sm'
                : 'bg-teal-400/15 hover:bg-teal-400/25 text-teal-200 border border-teal-400/25'
            }`}
          >
            <ClipboardCheck size={15} />
            新建 TMG 审核
          </button>
          <button
            type="button"
            disabled={!!pending}
            onClick={() => void selectTask('', 'general')}
            className={`w-full flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-medium transition-all ${
              !task && createView === 'general'
                ? 'bg-white/15 text-white border border-white/20'
                : 'bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10'
            }`}
          >
            <Plus size={15} />
            新建智能任务
          </button>
        </div>

        <div className="mt-5 mb-2 px-1 flex items-center justify-between text-[11px] text-slate-500">
          <span>任务记录</span>
          <span>{catalog.tasks.length}</span>
        </div>

        <div className="space-y-1 flex-1 overflow-y-auto">
          {catalog.tasks.map((t) => {
            const isTmg = t.mode === 'tmg_workflow';
            const isActive = task?.id === t.id;
            return (
              <button
                key={t.id}
                type="button"
                disabled={!!pending}
                onClick={() => void selectTask(t.id)}
                className={`w-full text-left rounded-xl p-2.5 border transition-colors ${
                  isActive
                    ? 'bg-white/10 border-teal-400/40'
                    : 'bg-transparent border-transparent hover:bg-white/5'
                }`}
              >
                <div className="flex items-center gap-1.5 mb-1">
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                      isTmg ? 'bg-teal-400/15 text-teal-300' : 'bg-blue-400/15 text-blue-300'
                    }`}
                  >
                    {isTmg ? 'TMG' : 'Agent'}
                  </span>
                  <span className="text-xs text-slate-100 truncate font-medium">{t.title}</span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>{statuses[t.status]}</span>
                  {Boolean(t.totalCount) && (
                    <span className="font-mono text-[10px] text-slate-300">
                      {t.doneCount || 0}/{t.totalCount}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <p className="mt-4 pt-3 border-t border-white/5 text-[11px] text-slate-500 leading-relaxed">
          任务与子任务产物持久化在服务端，刷新或离开页面后可随时恢复。
        </p>
      </aside>

      {/* ==================== MAIN AREA ==================== */}
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Global Workspace Top Bar */}
        <header className="h-14 px-4 border-b border-white/10 bg-[#1a1d2a] flex items-center gap-3 shrink-0">
          <button
            type="button"
            aria-label="任务列表"
            onClick={() => setMobileRail(true)}
            className="lg:hidden p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
          >
            <Layers size={18} />
          </button>

          {task ? (
            <>
              {task.mode === 'tmg_workflow' ? (
                <ClipboardCheck size={18} className="text-teal-300 shrink-0" />
              ) : (
                <Workflow size={18} className="text-blue-300 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 min-w-0">
                  <strong className="text-sm text-white truncate">{task.title}</strong>
                  <span
                    className={`rounded-full text-[11px] px-2.5 py-0.5 shrink-0 ${
                      task.status === 'running'
                        ? 'bg-cyan-400/15 text-cyan-200'
                        : task.status === 'done'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : task.status === 'approval'
                            ? 'bg-amber-500/20 text-amber-200'
                            : task.status === 'failed'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {statuses[task.status]}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-400 truncate">
                  {totalCount > 0 && (
                    <span className="font-mono text-teal-300 shrink-0">
                      {doneCount}/{totalCount} ({pct}%)
                    </span>
                  )}
                  <span className="truncate">{task.progress || (running ? '执行中…' : '')}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {running ? (
                  <button
                    type="button"
                    disabled={!!pending}
                    onClick={() => void send('stop')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs text-rose-200"
                  >
                    <Square size={12} /> 停止
                  </button>
                ) : (
                  ['paused', 'failed'].includes(task.status) && (
                    <button
                      type="button"
                      disabled={!!pending}
                      onClick={() => void send('resume')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-400/15 hover:bg-teal-400/25 border border-teal-400/30 text-xs text-teal-200"
                    >
                      <Play size={12} /> 恢复执行
                    </button>
                  )
                )}
                <button
                  type="button"
                  disabled={running || !!pending}
                  onClick={() => void removeTask()}
                  className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-white/5 disabled:opacity-30"
                  title="删除任务"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2">
              {createView === 'tmg' ? (
                <ClipboardCheck size={18} className="text-teal-300" />
              ) : (
                <Bot size={18} className="text-blue-300" />
              )}
              <strong className="text-sm text-white">
                {createView === 'tmg' ? 'TMG 长流程审核工作台' : '多轮智能任务工作台'}
              </strong>
            </div>
          )}
        </header>

        {/* Overall Progress Strip */}
        {task && (running || totalCount > 0) && (
          <div className="h-1 bg-white/5 shrink-0 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                failedCount > 0 && !running
                  ? 'bg-amber-400'
                  : task.status === 'done'
                    ? 'bg-emerald-400'
                    : 'bg-gradient-to-r from-teal-400 to-cyan-400'
              }`}
              style={{ width: `${Math.max(running ? 6 : 0, pct)}%` }}
            />
          </div>
        )}

        {/* Approval Banner */}
        {task && approval && (
          <div className="px-4 py-3 bg-amber-500/10 border-b border-amber-400/30 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-xs font-medium text-amber-100">{task.progress}</p>
              {task.pending?.args.input && (
                <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-all text-[11px] bg-black/30 rounded p-2 text-amber-200/90">
                  {task.pending.args.input}
                </pre>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button type="button" disabled={!!pending} className={primaryBtn} onClick={() => void send('approve')}>
                允许本次执行
              </button>
              {task.pending?.tool === 'audit' && (
                <button
                  type="button"
                  disabled={!!pending}
                  onClick={() => void send('approve_all')}
                  className="rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/40 text-amber-100 px-3 py-2 text-xs font-medium"
                >
                  允许全部审核项
                </button>
              )}
              <button
                type="button"
                disabled={!!pending}
                onClick={() => void send('deny')}
                className="rounded-xl bg-white/10 hover:bg-white/15 px-3 py-2 text-xs text-slate-200"
              >
                拒绝
              </button>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-2 shrink-0">
            <span>{error}</span>
            <button type="button" onClick={() => setError('')} className="text-rose-300 hover:text-white">
              <X size={14} />
            </button>
          </div>
        )}

        {/* ==================== BODY ==================== */}
        {!task ? (
          createView === 'tmg' ? (
            <TmgWorkflowSetup onLaunch={handleLaunchTmg} disabled={!!pending} />
          ) : (
            /* General Multi-Round Agent Creation View */
            <div className="flex-1 overflow-y-auto bg-[#161823]">
              <div className="mx-auto max-w-3xl px-5 py-10 space-y-6">
                <div className="space-y-2">
                  <h1 className="text-2xl font-semibold text-white">想让智能体完成什么长流程任务？</h1>
                  <p className="text-sm text-slate-400 leading-relaxed">
                    支持多轮规划、调用本地技能与 MCP 工具、派发独立上下文的 <code className="text-cyan-300">subagent</code> 子任务防截断，并持久化全部中间产物与执行轨迹。
                  </p>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  {STARTER_PROMPTS.map(([name, prompt]) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setText(prompt)}
                      className="rounded-2xl p-4 text-left bg-[#1d202e] border border-white/10 hover:border-teal-400/50 transition-colors"
                    >
                      <span className="text-xs font-semibold text-teal-200 block">{name}</span>
                      <span className="block mt-2 text-xs text-slate-400 leading-relaxed">{prompt}</span>
                    </button>
                  ))}
                </div>

                <div className="rounded-2xl border border-white/10 bg-[#1d202e] p-4 space-y-3 focus-within:border-teal-400/60">
                  {files.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {files.map((f, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setFiles(files.filter((_, j) => i !== j))}
                          className="inline-flex items-center gap-1.5 text-xs bg-white/5 border border-white/10 rounded-lg px-2.5 py-1 text-slate-200"
                        >
                          <span className="max-w-[200px] truncate">{f.name}</span>
                          <X size={12} />
                        </button>
                      ))}
                    </div>
                  )}
                  <textarea
                    value={text}
                    rows={4}
                    maxLength={10000}
                    disabled={!!pending}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        if (text.trim()) void send('message');
                      }
                    }}
                    placeholder="描述任务目标、材料要求与期望产出（Enter 发送，Shift+Enter 换行）"
                    className="w-full bg-transparent resize-none outline-none text-sm text-slate-100 placeholder-slate-500"
                  />
                  <div className="flex items-center gap-3 flex-wrap pt-2 border-t border-white/10">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white cursor-pointer px-2.5 py-1.5 rounded-lg bg-white/5">
                      <Paperclip size={14} />
                      上传材料
                      <input
                        type="file"
                        multiple
                        hidden
                        onChange={(e) => {
                          setFiles([...files, ...Array.from(e.target.files || [])]);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <select
                      aria-label="选择技能"
                      value={skill}
                      onChange={(e) => setSkill(e.target.value)}
                      className="bg-[#12141e] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 max-w-[200px]"
                    >
                      <option value="">自动选择技能</option>
                      {catalog.skills.map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    {uploadRef.current && pending ? (
                      <button
                        type="button"
                        onClick={() => uploadRef.current?.abort()}
                        className="ml-auto text-xs text-rose-300"
                      >
                        {pending} · 取消
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!text.trim() || !!pending}
                        onClick={() => void send('message')}
                        className={`${primaryBtn} ml-auto inline-flex items-center gap-1.5`}
                      >
                        <ArrowUp size={14} /> 启动任务
                      </button>
                    )}
                  </div>
                </div>

                <details className="rounded-xl bg-white/[0.03] border border-white/10 px-4 py-2.5 text-xs text-slate-400">
                  <summary className="cursor-pointer">查看可用技能与工具（{catalog.skills.length} 个技能）</summary>
                  <div className="pt-3 space-y-1.5 max-h-48 overflow-y-auto">
                    {catalog.skills.map((s) => (
                      <div key={s.name}>
                        <b className="text-slate-200">{s.name}</b>　{s.description}
                      </div>
                    ))}
                    {catalog.extensions?.map((t, i) => (
                      <div key={i} className="text-teal-300 break-all">
                        {t.name} · {t.access === 'direct' ? '直接调用' : t.access === 'confirm' ? '调用者确认' : '仅管理员'}
                      </div>
                    ))}
                  </div>
                </details>
              </div>
            </div>
          )
        ) : (
          /* ==================== 3-PANE MISSION CONTROL VIEW ==================== */
          <div className="flex-1 min-h-0 flex flex-col xl:flex-row overflow-hidden">
            {/* Center-Left: Pipeline & Subtask Tree */}
            <section className="w-full xl:w-[330px] shrink-0 border-b xl:border-b-0 xl:border-r border-white/10 bg-[#171926] flex flex-col min-h-0 max-h-[38vh] xl:max-h-none">
              {/* Stage indicators */}
              <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between text-[11px] text-slate-400 shrink-0">
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <Check size={12} /> 预检
                </span>
                <span>→</span>
                <span className={running ? 'text-cyan-300 font-medium' : doneCount > 0 ? 'text-emerald-300' : ''}>
                  子任务 {doneCount}/{totalCount || task.steps}
                </span>
                <span>→</span>
                <span className={totalReportArtifact ? 'text-emerald-300 font-medium' : ''}>汇总</span>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {/* Overview Card */}
                <button
                  type="button"
                  onClick={() => setSelectedSubtaskId('__overview__')}
                  className={`w-full text-left rounded-xl p-3 border transition-colors ${
                    selectedSubtaskId === '__overview__'
                      ? 'bg-teal-500/12 border-teal-400/50'
                      : 'bg-white/[0.03] border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <GitBranch size={15} className="text-teal-300 shrink-0" />
                    <span className="text-xs font-semibold text-white">总览与主控轨迹</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {subtasks.length
                      ? `共 ${subtasks.length} 个子任务 · ${task.files.length} 个产物`
                      : `主控已执行 ${task.steps} 步 · ${task.files.length} 个产物`}
                  </p>
                </button>

                {/* Subtask Cards */}
                {subtasks.map((st) => {
                  const isSel = selectedSubtaskId === st.id;
                  const lastLog = st.logs[st.logs.length - 1];
                  return (
                    <div
                      key={st.id}
                      onClick={() => {
                        setSelectedSubtaskId(st.id);
                        if (st.artifactId) setDetailTab('report');
                        else setDetailTab('trace');
                      }}
                      className={`rounded-xl p-3 border cursor-pointer transition-colors space-y-1.5 ${
                        isSel
                          ? 'bg-cyan-500/12 border-cyan-400/55'
                          : 'bg-white/[0.025] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <div className="mt-0.5">
                          <StatusIcon status={st.status} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-100 truncate" title={st.title}>
                              {st.title}
                            </span>
                            {st.verdict ? (
                              <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${verdictStyle(st.verdict)}`}>
                                {st.verdict}
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400 shrink-0">
                                {subtaskStatuses[st.status]}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-1 text-[10px] text-slate-400">
                            <span>
                              {st.kind === 'subagent' ? '子 Agent' : st.partial ? '部分审核' : 'TMG 子任务'}
                              {st.units ? ` · ${st.units}片/${st.batches || 1}批` : ''}
                            </span>
                            {st.status === 'failed' && st.kind === 'tmg_audit' && !running && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void send('retry_subtask', { subtaskId: st.id });
                                }}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-200"
                              >
                                <RotateCcw size={10} /> 重试
                              </button>
                            )}
                          </div>
                          {(st.error || lastLog?.label) && (
                            <p
                              className={`text-[11px] truncate mt-1 ${
                                st.error ? 'text-rose-300' : 'text-slate-400'
                              }`}
                            >
                              {st.error || lastLog.label}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Collapsible Plan */}
                {task.plan.length > 0 && (
                  <details className="rounded-xl bg-black/20 border border-white/10 p-2.5 text-xs">
                    <summary className="cursor-pointer text-teal-200 font-medium">
                      执行计划（{task.completed}/{task.plan.length}）
                    </summary>
                    <div className="mt-2 space-y-1.5">
                      {task.plan.map((step, i) => (
                        <div key={i} className="flex items-center gap-2 text-[11px] text-slate-300">
                          {task.status === 'done' || i < task.completed ? (
                            <Check size={12} className="text-emerald-400 shrink-0" />
                          ) : (
                            <Circle size={10} className="text-slate-500 shrink-0" />
                          )}
                          <span className="truncate">{step}</span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {/* Artifacts Download List */}
                {task.files.length > 0 && (
                  <details open className="rounded-xl bg-black/20 border border-white/10 p-2.5 text-xs">
                    <summary className="cursor-pointer text-slate-300 font-medium">
                      产物文件（{task.files.length}）
                    </summary>
                    <div className="mt-2 space-y-1.5">
                      {task.files.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => void downloadArtifact(f)}
                          className="w-full flex items-center gap-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] px-2.5 py-1.5 text-left text-[11px] text-slate-200"
                        >
                          <FileText size={12} className="text-teal-300 shrink-0" />
                          <span className="truncate flex-1">{f.name}</span>
                          <Download size={12} className="text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            </section>

            {/* Right: 4-Tab Detail Workspace */}
            <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#141621]">
              {/* Detail Tab Bar */}
              <div className="px-4 py-2 border-b border-white/10 bg-[#1a1d2a]/70 flex items-center justify-between gap-3 flex-wrap shrink-0">
                <div className="flex items-center gap-1 bg-[#10121b] p-1 rounded-xl border border-white/10">
                  {[
                    { id: 'report' as const, label: '审核报告' },
                    { id: 'trace' as const, label: '执行轨迹' },
                    { id: 'evidence' as const, label: '材料与反查' },
                    { id: 'followup' as const, label: '追问与派发' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setDetailTab(tab.id)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                        detailTab === tab.id
                          ? 'bg-teal-500/20 text-teal-200 border border-teal-400/30'
                          : 'text-slate-400 hover:text-slate-100 border border-transparent'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Contextual actions for current report */}
                {detailTab === 'report' && activeArtifact && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => void downloadArtifact(activeArtifact)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200"
                    >
                      <Download size={12} /> 下载
                    </button>
                    {activeArtifact.reportId && (
                      <button
                        type="button"
                        onClick={() =>
                          setEmailTarget({
                            username,
                            reports: [{ reportId: activeArtifact.reportId!, taskName: activeArtifact.name }],
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600/80 hover:bg-blue-500 text-xs text-white"
                      >
                        <Mail size={12} /> 发邮件
                      </button>
                    )}
                    {onOpenPpt && activeBody && (
                      <button
                        type="button"
                        onClick={() => onOpenPpt({ title: activeArtifact.name.replace(/\.md$/, ''), text: activeBody })}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-orange-400/15 hover:bg-orange-400/25 border border-orange-400/30 text-xs text-orange-200"
                      >
                        <Presentation size={12} /> 生成 PPT
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Detail Content */}
              <div className="flex-1 overflow-y-auto p-5">
                {detailTab === 'report' && (
                  <div className="max-w-4xl mx-auto space-y-5">
                    {selectedSubtaskId === '__overview__' && subtasks.length > 0 && (
                      <div className="rounded-2xl bg-[#1a1d2a] border border-white/10 overflow-hidden">
                        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
                          <h2 className="text-sm font-semibold text-white">子任务执行总览</h2>
                          <span className="text-xs text-slate-400">
                            已完成 {doneCount}/{totalCount}
                            {failedCount > 0 ? ` · 失败 ${failedCount}` : ''}
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-black/25 text-slate-400">
                              <tr>
                                <th className="px-4 py-2.5 font-medium">子任务</th>
                                <th className="px-3 py-2.5 font-medium">状态</th>
                                <th className="px-3 py-2.5 font-medium">结论</th>
                                <th className="px-3 py-2.5 font-medium">规模</th>
                                <th className="px-4 py-2.5 font-medium text-right">操作</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/5">
                              {subtasks.map((st) => (
                                <tr key={st.id} className="hover:bg-white/[0.03]">
                                  <td className="px-4 py-2.5 text-slate-100 font-medium">{st.title}</td>
                                  <td className="px-3 py-2.5">
                                    <span className="inline-flex items-center gap-1.5 text-slate-300">
                                      <StatusIcon status={st.status} />
                                      {subtaskStatuses[st.status]}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2.5">
                                    {st.verdict ? (
                                      <span className={`px-2 py-0.5 rounded text-[11px] ${verdictStyle(st.verdict)}`}>
                                        {st.verdict}
                                      </span>
                                    ) : (
                                      <span className="text-slate-500">—</span>
                                    )}
                                  </td>
                                  <td className="px-3 py-2.5 text-slate-400 font-mono text-[11px]">
                                    {st.units ? `${st.units}片 / ${st.batches || 1}批` : '—'}
                                  </td>
                                  <td className="px-4 py-2.5 text-right space-x-2">
                                    {st.artifactId && (
                                      <button
                                        type="button"
                                        onClick={() => setSelectedSubtaskId(st.id)}
                                        className="text-cyan-300 hover:underline"
                                      >
                                        查看报告
                                      </button>
                                    )}
                                    {st.status === 'failed' && st.kind === 'tmg_audit' && !running && (
                                      <button
                                        type="button"
                                        onClick={() => void send('retry_subtask', { subtaskId: st.id })}
                                        className="text-rose-300 hover:underline"
                                      >
                                        重试
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {activeArtifact ? (
                      <div className="rounded-2xl bg-[#1a1d2a] border border-white/10 p-5 space-y-3">
                        <div className="flex items-center justify-between border-b border-white/10 pb-3">
                          <h2 className="text-base font-semibold text-white">{activeArtifact.name}</h2>
                          {activeArtifact.verdict && (
                            <span className={`text-xs px-2.5 py-0.5 rounded-full ${verdictStyle(activeArtifact.verdict)}`}>
                              {activeArtifact.verdict}
                            </span>
                          )}
                        </div>
                        {activeArtifact.name.endsWith('.pptx') ? (
                          <p className="text-xs text-slate-300">
                            这是一个演示文稿文件，请点击上方「下载」保存后打开编辑。
                          </p>
                        ) : loadingArtifact === `${task.id}:${activeArtifact.id}` ? (
                          <div className="flex items-center gap-2 text-xs text-slate-400 py-6">
                            <Loader2 size={14} className="animate-spin" /> 正在加载报告正文…
                          </div>
                        ) : activeBody ? (
                          <CitationMarkdown text={activeBody} run={task.run} onCite={setSource} />
                        ) : (
                          <p className="text-xs text-slate-400">暂无正文预览。</p>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-2xl bg-[#1a1d2a]/60 border border-dashed border-white/10 p-10 text-center space-y-2 text-slate-400">
                        {selectedSubtask?.status === 'running' || running ? (
                          <>
                            <Loader2 size={24} className="mx-auto text-teal-300 animate-spin" />
                            <p className="text-sm text-slate-200">
                              {selectedSubtask?.progress || task.progress || '子任务正在分批取证与分析中…'}
                            </p>
                            <p className="text-xs">可切换到「执行轨迹」查看实时步骤进度。</p>
                          </>
                        ) : selectedSubtask?.error ? (
                          <>
                            <XCircle size={24} className="mx-auto text-rose-400" />
                            <p className="text-sm text-rose-200">{selectedSubtask.error}</p>
                            {selectedSubtask.kind === 'tmg_audit' && (
                              <button
                                type="button"
                                onClick={() => void send('retry_subtask', { subtaskId: selectedSubtask.id })}
                                className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs text-rose-200"
                              >
                                <RotateCcw size={13} /> 重试此子任务
                              </button>
                            )}
                          </>
                        ) : (
                          <p className="text-sm">当前尚无报告产物，可在「执行轨迹」查看进度或在「追问与派发」继续指令。</p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {detailTab === 'trace' && (
                  <div className="max-w-4xl mx-auto space-y-3">
                    {selectedSubtask ? (
                      <div className="rounded-2xl bg-[#1a1d2a] border border-white/10 p-5 space-y-4">
                        <div className="flex items-center justify-between border-b border-white/10 pb-3">
                          <div className="flex items-center gap-2">
                            <StatusIcon status={selectedSubtask.status} />
                            <h2 className="text-sm font-semibold text-white">{selectedSubtask.title} · 执行轨迹</h2>
                          </div>
                          <span className="text-xs text-slate-400">
                            {selectedSubtask.logs.length} 条步骤记录
                          </span>
                        </div>
                        {selectedSubtask.logs.length === 0 ? (
                          <p className="text-xs text-slate-400">尚未产生步骤日志。</p>
                        ) : (
                          <ol className="relative border-l border-white/15 ml-2 space-y-4">
                            {selectedSubtask.logs.map((log, i) => (
                              <li key={i} className="ml-4 space-y-0.5">
                                <span
                                  className={`absolute -left-1.5 w-3 h-3 rounded-full border-2 border-[#1a1d2a] ${
                                    log.phase === 'failed' || log.phase === 'error'
                                      ? 'bg-rose-400'
                                      : log.phase === 'done'
                                        ? 'bg-emerald-400'
                                        : log.phase === 'retry' || log.phase === 'continue'
                                          ? 'bg-amber-400'
                                          : 'bg-cyan-400'
                                  }`}
                                />
                                <div className="flex items-center gap-2 text-xs">
                                  <span className="font-medium text-slate-100">{log.label}</span>
                                  <span className="text-[10px] font-mono text-slate-500">{formatClock(log.time)}</span>
                                </div>
                                {log.detail && <p className="text-xs text-slate-400 leading-relaxed">{log.detail}</p>}
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    ) : (
                      <>
                        {task.events.map((e, i) => (
                          <TraceEntry key={task.id + '-' + i} event={e} tools={catalog.tools} onCite={setSource} />
                        ))}
                        {running && (
                          <div className="flex items-center gap-2 text-xs text-teal-200 px-2">
                            <Loader2 size={14} className="animate-spin" />
                            <span>{task.progress} · 主控第 {task.steps} 步</span>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {detailTab === 'evidence' && (
                  <div className="max-w-4xl mx-auto space-y-4">
                    {!task.run ? (
                      <div className="rounded-2xl bg-[#1a1d2a] border border-white/10 p-8 text-center text-xs text-slate-400">
                        当前任务未挂载材料包。可在「追问与派发」中上传新材料建立证据库。
                      </div>
                    ) : (
                      <>
                        <form onSubmit={(e) => void handleLookup(e)} className="flex gap-2">
                          <div className="relative flex-1">
                            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input
                              value={lookupQuery}
                              onChange={(e) => setLookupQuery(e.target.value)}
                              placeholder="跨文件检索参数、条款或关键词（如：节拍、±0.02、会签）"
                              className="w-full rounded-xl bg-[#1a1d2a] border border-white/10 pl-9 pr-3 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-teal-400"
                            />
                          </div>
                          <button type="submit" disabled={lookupBusy || !lookupQuery.trim()} className={primaryBtn}>
                            {lookupBusy ? '检索中…' : '跨文件反查'}
                          </button>
                        </form>

                        {lookupResult && (
                          <div className="space-y-2">
                            <p className="text-xs text-slate-400">共命中 {lookupResult.total} 处原文片段：</p>
                            {lookupResult.hits.map((h, i) => (
                              <button
                                key={`${h.unit_id}-${i}`}
                                type="button"
                                onClick={() => setSource({ run: task.run!, id: h.unit_id })}
                                className="w-full text-left rounded-xl bg-[#1a1d2a] hover:bg-[#222638] border border-white/10 p-3.5 space-y-1 transition-colors"
                              >
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="font-mono text-cyan-300 font-medium">{h.unit_id}</span>
                                  <span className="text-slate-400 truncate">{h.file_name || h.node_id} · {h.location}</span>
                                </div>
                                <p className="text-xs text-slate-200 line-clamp-3 leading-relaxed">{h.snippet || h.body}</p>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {detailTab === 'followup' && (
                  <div className="max-w-3xl mx-auto space-y-4">
                    <div className="space-y-3">
                      {task.events
                        .filter((e) => e.kind === 'user' || e.kind === 'assistant' || e.kind === 'question')
                        .map((e, i) => (
                          <TraceEntry key={i} event={e} tools={catalog.tools} onCite={setSource} />
                        ))}
                    </div>

                    <div className="rounded-2xl border border-white/10 bg-[#1d202e] p-4 space-y-3 focus-within:border-teal-400/60">
                      <div className="flex items-center gap-1.5 text-xs text-slate-400">
                        <MessageSquarePlus size={14} className="text-teal-300" />
                        <span>继续追问、补充说明，或指令主控派发新的子 Agent / 生成报告与 PPT</span>
                      </div>
                      {files.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {files.map((f, i) => (
                            <button
                              key={i}
                              type="button"
                              disabled={blocked}
                              onClick={() => setFiles(files.filter((_, j) => i !== j))}
                              className="text-xs bg-white/10 rounded-lg px-2 py-1"
                            >
                              {f.name} ×
                            </button>
                          ))}
                        </div>
                      )}
                      <textarea
                        disabled={!!pending || approval}
                        value={text}
                        rows={3}
                        maxLength={10000}
                        onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            if (!blocked && text.trim()) void send('message');
                          }
                        }}
                        placeholder="例如：请派发一个子 Agent 专门核查厂商 B 报价明细与技术要求差异，完成后整理成 6 页汇报 PPT。"
                        className="w-full bg-transparent resize-none outline-none text-sm text-slate-100 placeholder-slate-500"
                      />
                      <div className="flex items-center gap-3 flex-wrap pt-2 border-t border-white/10">
                        <label className="cursor-pointer text-slate-300 hover:text-white inline-flex items-center gap-1.5 text-xs">
                          <Paperclip size={14} /> 替换/挂载新材料
                          <input
                            type="file"
                            multiple
                            hidden
                            disabled={blocked}
                            onChange={(e) => {
                              setFiles([...files, ...Array.from(e.target.files || [])]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        <select
                          disabled={blocked}
                          aria-label="选择技能"
                          value={skill}
                          onChange={(e) => setSkill(e.target.value)}
                          className="bg-[#12141e] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                        >
                          <option value="">沿用/自动选择技能</option>
                          {catalog.skills.map((s) => (
                            <option key={s.name} value={s.name}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={blocked || !text.trim()}
                          onClick={() => void send('message')}
                          className={`${primaryBtn} ml-auto inline-flex items-center gap-1.5`}
                        >
                          <ArrowUp size={14} /> 发送指令
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
