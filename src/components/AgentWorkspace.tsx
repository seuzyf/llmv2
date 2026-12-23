import { localHeaders, localPage } from '../localAdmin';
import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronRight,
  Circle,
  Download,
  FileText,
  Layers,
  Loader2,
  Paperclip,
  Plus,
  Square,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import { statuses, type AgentTask, type Catalog, type Entry, type Summary, type Artifact } from '../agent';
import { tmgRequest, type Plan } from '../tmg';
import TmgEvidence, { type Source } from './TmgEvidence';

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
function Result({
  event,
  tools,
  view,
}: {
  event: Entry;
  tools: Catalog['tools'];
  view: (s: Source) => void;
}) {
  if (event.kind === 'user')
    return (
      <div className="ml-auto max-w-[87%] rounded-2xl rounded-tr-sm px-4 py-3 whitespace-pre-wrap break-words bg-[#334766]">
        {event.text}
      </div>
    );
  if (event.kind === 'notice') return <p className="text-xs text-slate-400">{event.text}</p>;
  if (event.kind === 'tool')
    return (
      <details className="group bg-white/[.035] rounded-lg">
        <summary className="flex items-center cursor-pointer gap-2 p-3 text-sm">
          {event.error ? (
            <X size={15} className="text-rose-400" />
          ) : (
            <Check size={15} className="text-teal-300" />
          )}
          {tools[event.tool!] || event.tool}
          <span className="text-xs truncate text-slate-400">
            {event.args?.name ||
              event.args?.title ||
              event.args?.query ||
              event.args?.id ||
              event.args?.taskId}
          </span>
          <ChevronRight size={15} className="ml-auto group-open:rotate-90" />
        </summary>
        <div className="px-4 pb-4 text-xs text-slate-300">
          {event.args && (
            <p className="mb-2 break-words text-slate-400">
              {Object.entries(event.args)
                .map(([k, v]) => k + ' = ' + v)
                .join(' · ')}
            </p>
          )}
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all leading-relaxed">
            {event.text}
          </pre>
          {event.run &&
            [...new Set(event.text.match(/\bE\d{4,}\b/g))].map((id) => (
              <button
                className="mr-2 mt-2 text-teal-300"
                key={id}
                onClick={() => view({ run: event.run!, id })}
              >
                {id} ↗
              </button>
            ))}
        </div>
      </details>
    );
  return (
    <div className="prose prose-invert prose-sm max-w-none break-words overflow-x-auto">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          img: () => null,
          a: ({ href, children }) => {
            if (event.run && href?.match(/^#source-E\d+$/))
              return (
                <button
                  className="text-teal-300"
                  onClick={() => view({ run: event.run!, id: href.slice(8) })}
                >
                  {children} ↗
                </button>
              );
            return <span>{children}</span>;
          },
        }}
      >
        {event.text.replace(/\[(E\d{4,})\]/g, '[$1](#source-$1)')}
      </ReactMarkdown>
    </div>
  );
}
const prompts = [
  ['材料预检', '递归查看上传的材料，列出可执行的 TMG 审核和缺件，等我选择后再审核。'],
  ['对比与核实', '对比材料中的关键指标、日期与版本差异，引用证据，生成 Markdown 简报。'],
  ['制作汇报', '先拟定汇报计划，提炼资料中的结论，再生成带演讲备注的可编辑 PPT。'],
];
const actionButton =
  'rounded-lg bg-teal-300 text-slate-950 px-4 py-2 font-medium hover:bg-teal-200 disabled:opacity-40';
export default function AgentWorkspace({ username, close }: { username: string; close: () => void }) {
  const [headers] = useState(() => workspaceHeaders(username));
  const [catalog, setCatalog] = useState<Catalog & { tasks: Summary[] }>({
    skills: [],
    tools: {},
    tasks: [],
  });
  const [task, setTask] = useState<AgentTask>();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [skill, setSkill] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [source, setSource] = useState<Source>();
  const [mobile, setMobile] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const upload = useRef<AbortController | null>(null);
  const selected = useRef('');
  const running = task?.status === 'running';
  const approval = task?.status === 'approval';
  const blocked = !!pending || running || approval;
  const storage = 'llmv2:lastTask:' + username;
  async function api(path = '', data?: object, method = data ? 'POST' : 'GET') {
    const res = await fetch('/api/agent' + path, {
      method,
      headers: { ...headers, ...localHeaders() },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (!res.ok) throw Error((await res.json().catch(() => null))?.error || '请求失败，请刷新重试');
    return res.json();
  }
  function accept(next: AgentTask) {
    if (next.id !== selected.current) return;
    setTask((old) => (old?.id === next.id && old.revision > next.revision ? old : next));
  }
  async function refresh() {
    const data = await api();
    setCatalog(data);
    return data;
  }
  async function select(id: string) {
    selected.current = id;
    localStorage.setItem(storage, id);
    setMobile(false);
    setError('');
    setFiles([]);
    setText('');
    setTask(undefined);
    setSkill('');
    if (id) {
      setPending('加载中');
      try {
        const next = await api('/' + id);
        if (selected.current === id) {
          accept(next);
          setSkill(next.skills[0] || '');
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
        const last = localStorage.getItem(storage);
        if (alive && last && data.tasks.some((t: Summary) => t.id === last)) select(last);
      })
      .catch((e) => setError(e.message));
    return () => {
      alive = false;
      upload.current?.abort();
    };
  }, []);
  useEffect(() => {
    let active = true;
    let timer: number;
    const poll = async () => {
      try {
        const id = selected.current;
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
    timer = window.setTimeout(poll, running ? 450 : 4500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [task?.id, running]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [task?.id, task?.events.length, task?.status]);
  async function send(action: string) {
    if (pending) return;
    setError('');
    setPending('提交中');
    try {
      let run;
      if (action === 'message' && files.length) {
        const form = new FormData();
        files.forEach((f) => form.append('files', f));
        upload.current = new AbortController();
        setPending('提取材料…');
        const result = await tmgRequest<Plan>('prepare', form, setPending, upload.current.signal);
        run = result.run;
      }
      const next = await api(task ? '/' + task.id : '', {
        action,
        revision: task?.revision,
        text,
        run,
        skill,
      });
      selected.current = next.id;
      localStorage.setItem(storage, next.id);
      accept(next);
      if (action === 'message') {
        setText('');
        setFiles([]);
      }
      await refresh();
    } catch (e: any) {
      setError(e.name === 'AbortError' ? '已取消上传' : e.message);
    } finally {
      upload.current = null;
      setPending('');
    }
  }
  async function download(f: Artifact) {
    try {
      const res = await fetch('/api/agent/' + task!.id + '/files/' + f.id, {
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
  async function remove() {
    if (!task || !confirm('删除此任务及生成的文件？此操作无法撤销。')) return;
    try {
      await api('/' + task.id, undefined, 'DELETE');
      await select('');
      await refresh();
    } catch (e: any) {
      setError(e.message);
    }
  }
  return (
    <div className="h-dvh bg-[#191b26] text-slate-200 flex overflow-hidden text-sm">
      {source && <TmgEvidence source={source} close={() => setSource(undefined)} />}
      {mobile && (
        <button
          aria-label="关闭侧栏"
          onClick={() => setMobile(false)}
          className="fixed inset-0 bg-black/60 z-20 lg:hidden"
        />
      )}
      <aside
        className={
          (mobile ? 'fixed z-30 inset-y-0 ' : 'hidden ') +
          'lg:static lg:flex flex-col bg-[#12141e] w-64 shrink-0 p-4 border-r border-white/5 overflow-auto'
        }
      >
        <button
          disabled={!!pending}
          onClick={close}
          className="flex items-center gap-2 py-3 mb-3 text-slate-400 hover:text-white"
        >
          <ArrowLeft size={16} />
          {localPage ? '返回本机管理台' : '返回聊天'}
        </button>
        <button
          disabled={!!pending}
          onClick={() => select('')}
          className={actionButton + ' flex items-center justify-center gap-2'}
        >
          <Plus size={17} />
          新任务
        </button>
        <div className="mt-6 mb-3 text-xs tracking-widest text-slate-500">最近任务</div>
        {catalog.tasks.map((t) => (
          <button
            key={t.id}
            disabled={!!pending}
            className={
              'p-3 rounded-lg text-left block w-full mb-1 ' +
              (task?.id === t.id ? 'bg-white/10' : 'hover:bg-white/5')
            }
            onClick={() => select(t.id)}
          >
            <span className="block truncate">{t.title}</span>
            <span className="text-xs text-slate-400">{statuses[t.status]}</span>
          </button>
        ))}
        <p className="mt-auto pt-5 text-xs text-slate-500">
          任务保存在服务器，仅此浏览器的当前用户可通过本地访问密钥恢复。
        </p>
      </aside>
      <main className="flex-1 flex flex-col min-w-0">
        <header className="p-4 border-b border-white/5 flex items-center gap-3">
          <button className="lg:hidden" aria-label="任务列表" onClick={() => setMobile(true)}>
            <Layers size={18} />
          </button>
          <Workflow size={19} className="text-teal-300 shrink-0" />
          <strong className="truncate">{task?.title || '智能任务'}</strong>
          {task && (
            <span className="rounded-full text-xs text-teal-200 bg-teal-400/10 px-3 py-1 shrink-0">
              {statuses[task.status]}
            </span>
          )}
          {task && (
            <button
              className="ml-auto text-slate-400 hover:text-rose-300 disabled:opacity-30"
              disabled={running || !!pending}
              onClick={remove}
              title="删除任务"
            >
              <Trash2 size={16} />
            </button>
          )}
        </header>
        <div className="flex-1 overflow-auto">
          <div className="mx-auto max-w-3xl p-5 space-y-4">
            {!task && (
              <div className="py-8">
                <h1 className="text-2xl font-semibold text-white mb-3">想完成什么任务？</h1>
                <p className="text-slate-400 leading-6">
                  描述目标并添加材料。助手可以分步执行、选择技能、调用工具，再根据结果继续工作。
                </p>
                <div className="grid sm:grid-cols-3 gap-3 mt-6">
                  {prompts.map(([name, prompt]) => (
                    <button
                      key={name}
                      onClick={() => setText(prompt)}
                      className="rounded-xl p-4 text-left border border-white/10 hover:border-teal-300/60"
                    >
                      <span className="text-teal-200">{name}</span>
                      <span className="block mt-2 text-xs text-slate-400 leading-5">{prompt}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {task?.events.map((e, i) => (
              <Result key={task.id + i} event={e} tools={catalog.tools} view={setSource} />
            ))}
            {running && (
              <div className="flex gap-2 items-center text-teal-200">
                <Loader2 size={16} className="animate-spin" />
                {task.progress} · 第 {task.steps} 步
              </div>
            )}
            {task?.files.map((f) => (
              <button
                key={f.id}
                onClick={() => download(f)}
                className="w-full p-4 rounded-xl border border-white/10 flex items-center gap-3 text-left hover:border-teal-300/60"
              >
                <FileText size={20} className="text-teal-200" />
                <span className="truncate flex-1">{f.name}</span>
                <Download size={16} />
              </button>
            ))}
            <div ref={bottom} />
          </div>
        </div>
        <div className="mx-auto max-w-3xl w-full px-4 pb-4 space-y-2">
          {task?.plan.length > 0 && (
            <details className="text-xs p-3 rounded-xl bg-white/5">
              <summary className="cursor-pointer text-teal-200">
                {task.status === 'done' ? (
                  '回顾执行计划'
                ) : (
                  <>
                    执行计划 · {task.completed}/{task.plan.length} {task.plan[task.completed]}
                  </>
                )}
              </summary>
              {task.plan.map((step, i) => (
                <div className="mt-2 flex gap-2 items-center" key={i}>
                  {task.status === 'done' ? (
                    i + 1
                  ) : i < task.completed ? (
                    <Check size={14} />
                  ) : (
                    <Circle size={12} />
                  )}
                  {step}
                </div>
              ))}
            </details>
          )}
          {error && (
            <p role="alert" className="text-rose-300">
              {error}
            </p>
          )}
          {approval && (
            <div className="bg-amber-200/10 p-4 rounded-xl">
              <p className="mb-3 text-amber-100">{task.progress}</p>
              {task.pending?.args.input && (
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs mb-3">
                  {task.pending.args.input}
                </pre>
              )}
              <button disabled={!!pending} className={actionButton} onClick={() => send('approve')}>
                允许本次执行
              </button>
              <button disabled={!!pending} className="ml-4" onClick={() => send('deny')}>
                拒绝
              </button>
            </div>
          )}
          {task && ['failed', 'paused'].includes(task.status) && (
            <p className="text-amber-200">
              {task.progress}
              <button disabled={!!pending} className="ml-3 underline" onClick={() => send('resume')}>
                继续执行
              </button>
            </p>
          )}
          <details className="text-xs text-slate-400">
            <summary className="cursor-pointer py-1">
              技能与工具 · {task?.skills.join('、') || catalog.skills.length + ' 个技能'} ·{' '}
              {task?.run ? '已挂载材料' : '未挂载材料'}
            </summary>
            <div className="py-2 space-y-2 max-h-36 overflow-auto">
              {catalog.skills.map((s) => (
                <div key={s.name}>
                  <b>{s.name}</b>　{s.description}
                </div>
              ))}
              {catalog.extensions?.map((t, i) => (
                <div key={i} className="text-teal-200 break-all">
                  {t.name} ·{' '}
                  {t.access === 'direct' ? '直接调用' : t.access === 'confirm' ? '调用者确认' : '仅管理员'}
                </div>
              ))}
              <p>{Object.values(catalog.tools).join(' · ')}</p>
            </div>
          </details>
          <div className="p-3 rounded-2xl border border-white/10 bg-[#262937] focus-within:border-teal-300/50">
            {!!files.length && (
              <div className="flex flex-wrap gap-2 max-h-20 overflow-auto">
                {files.map((f, i) => (
                  <button
                    disabled={blocked}
                    key={i}
                    onClick={() => setFiles(files.filter((_, j) => i !== j))}
                    className="text-xs bg-white/10 rounded-lg p-2"
                  >
                    {f.name} ×
                  </button>
                ))}
              </div>
            )}
            {task?.run && !!files.length && (
              <p className="text-xs text-amber-200">上传后改用新一批材料，如需合并请一起选择。</p>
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
                  if (!blocked && text.trim()) send('message');
                }
              }}
              placeholder={task ? '补充信息或提出下一步要求…' : '输入目标，Enter 发送，Shift + Enter 换行'}
              className="w-full resize-none outline-none p-1"
            />
            <div className="flex gap-3 items-center flex-wrap">
              <label className="cursor-pointer" title="上传材料">
                <Paperclip size={18} />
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
                className="max-w-40 bg-[#1b1e29] rounded-lg p-2 text-xs"
                value={skill}
                onChange={(e) => setSkill(e.target.value)}
              >
                <option value="">自动选择技能</option>
                {catalog.skills.map((s) => (
                  <option key={s.name}>{s.name}</option>
                ))}
              </select>
              {upload.current && pending ? (
                <button className="ml-auto text-xs" onClick={() => upload.current?.abort()}>
                  {pending} · 取消
                </button>
              ) : running ? (
                <button
                  disabled={!!pending}
                  onClick={() => send('stop')}
                  className="ml-auto flex gap-1 items-center bg-white/10 rounded-lg p-2"
                >
                  <Square size={14} />
                  停止
                </button>
              ) : (
                <button
                  className={actionButton + ' ml-auto'}
                  aria-label="发送任务"
                  disabled={blocked || !text.trim()}
                  onClick={() => send('message')}
                >
                  <ArrowUp size={17} />
                </button>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
