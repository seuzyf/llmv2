import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  FileSearch,
  Loader2,
  Mail,
  Play,
  UploadCloud,
  X,
} from 'lucide-react';
import { EmailConfig, Plan, tmgRequest } from '../tmg';
import TmgEvidence from './TmgEvidence';

export interface TmgLaunchPayload {
  run: string;
  title: string;
  note: string;
  roles: Record<string, string>;
  tasks: { id: string; name: string; partial?: boolean }[];
  emailConfig?: EmailConfig;
}

interface Props {
  onLaunch: (payload: TmgLaunchPayload) => Promise<void> | void;
  disabled?: boolean;
}

export default function TmgWorkflowSetup({ onLaunch, disabled }: Props) {
  const [files, setFiles] = useState<File[]>([]);
  const [plan, setPlan] = useState<Plan>();
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [allowPartial, setAllowPartial] = useState(false);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [source, setSource] = useState('');
  const [mail, setMail] = useState(false);
  const [to, setTo] = useState(localStorage.getItem('audit_mail_to') || '');
  const [cc, setCc] = useState(localStorage.getItem('audit_mail_cc') || '');
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const busy = !!progress || !!disabled || submitting;
  const label = (id: string) => plan?.materials.find((m) => m.id === id)?.short || id;
  const present = new Set(Object.values(roles).filter(Boolean));
  const tasks = (plan?.tasks || []).map((t) => ({
    ...t,
    missing: t.requires.filter((r) => !present.has(r)),
  }));
  const readyTasks = tasks.filter((t) => !t.missing.length || allowPartial);
  const chosenTasks = readyTasks.filter((t) => selected.includes(t.id));
  const issues = plan?.attachments.filter((a) => a.state !== '已读') || [];
  const unclassifiedCount = plan ? plan.nodes.filter((n) => n.readable && !roles[n.id]).length : 0;

  async function prepare(next: File[]) {
    if (busy) return;
    setError('');
    setFiles(next);
    setPlan(undefined);
    setSelected([]);
    if (!next.length) return;
    if (
      next.length > 50 ||
      next.some((f) => f.size > 128 * 1024 * 1024) ||
      next.reduce((n, f) => n + f.size, 0) > 512 * 1024 * 1024
    ) {
      setError('最多支持 50 个文件，单个 ≤128 MB，总计 ≤512 MB。请移除超限材料。');
      return;
    }
    const form = new FormData();
    next.forEach((f) => form.append('files', f));
    abortRef.current = new AbortController();
    setProgress('正在递归解析材料、OCR 识别并建立证据索引…');
    try {
      const result = await tmgRequest<Plan>('prepare', form, setProgress, abortRef.current.signal);
      const initialRoles = Object.fromEntries(result.nodes.map((n) => [n.id, n.role]));
      setRoles(initialRoles);
      setPlan(result);
      // Pre-select all fully ready audit items so user can launch with one click.
      const readySet = new Set(Object.values(initialRoles).filter(Boolean));
      setSelected(result.tasks.filter((t) => t.requires.every((r) => readySet.has(r))).map((t) => t.id));
      if (!title.trim()) {
        const firstDoc = next[0]?.name.replace(/\.[^.]+$/, '') || '项目材料';
        setTitle(`TMG 审核 · ${firstDoc}`.slice(0, 48));
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') setError(e?.message || '材料解析失败');
    } finally {
      abortRef.current = null;
      setProgress('');
    }
  }

  async function handleLaunch() {
    if (!plan || !chosenTasks.length || busy) return;
    if (mail && !to.trim()) {
      setError('已启用邮件推送，请填写收件人邮箱');
      return;
    }
    setError('');
    setSubmitting(true);
    localStorage.setItem('audit_mail_to', to);
    localStorage.setItem('audit_mail_cc', cc);
    try {
      await onLaunch({
        run: plan.run,
        title: title.trim() || `TMG 审核 · ${chosenTasks.length} 项`,
        note: note.trim(),
        roles,
        tasks: chosenTasks.map((t) => ({
          id: t.id,
          name: t.name,
          partial: t.missing.length > 0,
        })),
        emailConfig: mail ? { enabled: true, to: to.trim(), cc: cc.trim() } : undefined,
      });
    } catch (e: any) {
      setError(e?.message || '启动审核流程失败');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto bg-[#161823]">
      {source && plan && <TmgEvidence source={{ run: plan.run, id: source }} close={() => setSource('')} />}

      <div className="mx-auto max-w-6xl px-5 py-6 space-y-6">
        {/* Header Banner */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/10 pb-5">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-teal-300 bg-teal-400/10 border border-teal-400/20 px-2.5 py-1 rounded-full">
              <ClipboardCheck size={13} />
              多轮子任务 · 证据分批核销 · 自动续写防截断
            </div>
            <h1 className="text-xl md:text-2xl font-semibold text-white">TMG 设备选型长流程审核</h1>
            <p className="text-xs md:text-sm text-slate-400 leading-relaxed max-w-2xl">
              上传送审包后系统先在本地完成递归解包、OCR 与证据索引，再按独立子任务逐项执行 14 项审核规则、自动缩批/续写防截断，并汇总生成带 <code className="text-cyan-300">[E编号]</code> 溯源的总报告。
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-400 shrink-0">
            <span className={`px-2.5 py-1 rounded-lg border ${plan ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300' : 'border-cyan-400/40 bg-cyan-500/10 text-cyan-200'}`}>
              ① 上传与预检
            </span>
            <span>→</span>
            <span className={`px-2.5 py-1 rounded-lg border ${plan ? 'border-cyan-400/40 bg-cyan-500/10 text-cyan-200' : 'border-white/10 bg-white/5'}`}>
              ② 确认分类与检查项
            </span>
            <span>→</span>
            <span className="px-2.5 py-1 rounded-lg border border-white/10 bg-white/5">
              ③ 启动流水线
            </span>
          </div>
        </div>

        {/* Step 1: Upload Zone */}
        <section className="rounded-2xl bg-[#1d202e] border border-white/10 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-teal-500/20 text-teal-300 text-xs flex items-center justify-center">1</span>
              上传送审材料
            </h2>
            {progress && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="text-xs text-rose-300 hover:text-rose-200"
              >
                取消解析
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!busy && e.dataTransfer.files.length) {
                void prepare([...files, ...Array.from(e.dataTransfer.files)]);
              }
            }}
            className="w-full rounded-xl border-2 border-dashed border-teal-400/35 hover:border-teal-400/70 bg-teal-400/[0.04] hover:bg-teal-400/[0.08] px-5 py-7 flex flex-col items-center justify-center gap-2 text-center transition-colors disabled:opacity-60"
          >
            {progress ? (
              <Loader2 size={28} className="text-teal-300 animate-spin" />
            ) : (
              <UploadCloud size={28} className="text-teal-300" />
            )}
            <div className="text-sm font-medium text-teal-100">
              {progress || (files.length ? '点击或拖入补充材料（将重新建立证据索引）' : '点击或拖入送审材料包')}
            </div>
            <div className="text-xs text-slate-400">
              支持邮件 (.msg/.eml)、压缩包 (.zip)、Office (.pptx/.docx/.xlsx)、PDF 与截图 · 最多 50 个文件 / 512 MB
            </div>
          </button>

          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const items = Array.from(e.target.files || []);
              e.target.value = '';
              if (items.length) void prepare([...files, ...items]);
            }}
          />

          {files.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {files.map((f, i) => (
                <button
                  key={`${f.name}-${i}`}
                  type="button"
                  disabled={busy}
                  onClick={() => void prepare(files.filter((_, j) => j !== i))}
                  title={`移除 ${f.name}`}
                  className="inline-flex items-center gap-2 rounded-lg bg-white/5 hover:bg-rose-500/15 border border-white/10 px-2.5 py-1.5 text-xs text-slate-200 transition-colors"
                >
                  <span className="max-w-[220px] truncate">{f.name}</span>
                  <X size={12} className="text-slate-400" />
                </button>
              ))}
            </div>
          )}
        </section>

        {error && (
          <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0 text-rose-300" />
            <span>{error}</span>
          </div>
        )}

        {plan && (
          <div className="grid xl:grid-cols-[1.05fr_1.15fr] gap-5 items-start">
            {/* Step 2: Material Classification Table */}
            <section className="rounded-2xl bg-[#1d202e] border border-white/10 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-teal-500/20 text-teal-300 text-xs flex items-center justify-center">2</span>
                  材料分类与证据预检
                </h2>
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <span>{plan.nodes.length} 个文件节点</span>
                  {unclassifiedCount > 0 && <span className="text-amber-300">{unclassifiedCount} 待归类</span>}
                  {issues.length > 0 && <span className="text-amber-300">{issues.length} 附件异常</span>}
                </div>
              </div>

              {plan.warnings.map((w) => (
                <p key={w} className="rounded-lg bg-amber-500/10 border border-amber-400/25 px-3 py-2 text-xs text-amber-200">
                  {w}
                </p>
              ))}

              <div className="max-h-[420px] overflow-y-auto divide-y divide-white/5 pr-1">
                {plan.nodes.map((n) => (
                  <div key={n.id} className="py-2.5 flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        disabled={!n.count}
                        title={n.path}
                        onClick={() => setSource(n.id)}
                        className="flex items-center gap-1.5 text-left text-xs font-medium text-cyan-200 hover:underline disabled:text-slate-400 max-w-full"
                      >
                        {n.count > 0 && <FileSearch size={13} className="shrink-0" />}
                        <span className="truncate">
                          {n.id} · {n.name}
                        </span>
                      </button>
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {n.format} · {n.count} 片 · {roles[n.id] !== n.role ? '人工修正' : n.basis || '未匹配'}
                        {n.error && <span className="text-amber-300 ml-1.5">{n.error}</span>}
                      </p>
                    </div>
                    {n.readable ? (
                      <select
                        aria-label={`${n.name} 分类`}
                        disabled={busy}
                        value={roles[n.id] || ''}
                        onChange={(e) => {
                          const nextRoles = { ...roles, [n.id]: e.target.value };
                          setRoles(nextRoles);
                        }}
                        className="bg-[#12141e] border border-white/10 rounded-lg px-2 py-1.5 text-xs text-slate-100 max-w-[165px] shrink-0"
                      >
                        <option value="">未归类</option>
                        {plan.materials.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.short}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 shrink-0">
                        不可读
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {issues.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-1 max-h-28 overflow-y-auto">
                  {issues.map((a, i) => (
                    <p key={i} className="text-[11px] text-amber-300/90 break-all">
                      {a.state} · {a.source_chain || a.name} {a.reason}
                    </p>
                  ))}
                </div>
              )}
            </section>

            {/* Step 3: Checklist + Launch Settings */}
            <section className="rounded-2xl bg-[#1d202e] border border-white/10 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-teal-500/20 text-teal-300 text-xs flex items-center justify-center">3</span>
                  选择审核子任务（{chosenTasks.length}/{readyTasks.length}）
                </h2>
                <div className="flex items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={allowPartial}
                      onChange={(e) => setAllowPartial(e.target.checked)}
                      className="accent-amber-400"
                    />
                    允许缺件部分审核
                  </label>
                  <button
                    type="button"
                    disabled={!readyTasks.length}
                    onClick={() =>
                      setSelected(chosenTasks.length === readyTasks.length ? [] : readyTasks.map((t) => t.id))
                    }
                    className="text-teal-300 hover:text-teal-200 disabled:opacity-40"
                  >
                    {chosenTasks.length === readyTasks.length && readyTasks.length > 0 ? '清空' : '全选可执行'}
                  </button>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-2 max-h-[300px] overflow-y-auto pr-1">
                {tasks.map((t) => {
                  const hasMissing = t.missing.length > 0;
                  const canCheck = !hasMissing || allowPartial;
                  const isChecked = canCheck && selected.includes(t.id);
                  return (
                    <label
                      key={t.id}
                      className={`flex items-start gap-2.5 rounded-xl p-3 border text-xs transition-colors ${
                        !canCheck
                          ? 'bg-black/15 border-white/5 text-slate-500'
                          : isChecked
                            ? hasMissing
                              ? 'bg-amber-500/10 border-amber-400/50 cursor-pointer'
                              : 'bg-teal-500/12 border-teal-400/60 cursor-pointer'
                            : 'bg-white/[0.03] border-white/10 hover:border-white/25 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!canCheck || busy}
                        checked={isChecked}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked ? [...selected, t.id] : selected.filter((id) => id !== t.id),
                          )
                        }
                        className="mt-0.5 accent-teal-400 shrink-0"
                      />
                      <span className="min-w-0">
                        <span className="block font-medium text-slate-100 leading-snug">{t.name}</span>
                        {hasMissing ? (
                          <span className="block text-[11px] text-amber-300/90 mt-1">
                            {allowPartial ? '部分审核 · ' : ''}缺：{t.missing.map(label).join('、')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300/90 mt-1">
                            <CheckCircle2 size={11} /> 材料齐备
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="space-y-2.5 pt-2 border-t border-white/10">
                <input
                  value={title}
                  disabled={busy}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="审核批次标题（如：高速点胶机 TMG 评审）"
                  className="w-full rounded-xl bg-[#12141e] border border-white/10 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-teal-400"
                />
                <textarea
                  value={note}
                  disabled={busy}
                  rows={2}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="补充审核重点（可选，如：重点核查厂商B连续生产节拍与会签时间顺序）"
                  className="w-full rounded-xl bg-[#12141e] border border-white/10 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-teal-400 resize-none"
                />

                <div className="space-y-2">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mail}
                      onChange={(e) => setMail(e.target.checked)}
                      className="accent-teal-400"
                    />
                    <Mail size={13} className="text-teal-300" />
                    每项完成后自动推送邮件（附直接归类原文件）
                  </label>
                  {mail && (
                    <div className="grid sm:grid-cols-2 gap-2">
                      <input
                        value={to}
                        onChange={(e) => setTo(e.target.value)}
                        placeholder="收件人邮箱"
                        className="rounded-lg bg-[#12141e] border border-white/10 px-3 py-1.5 text-xs text-slate-100"
                      />
                      <input
                        value={cc}
                        onChange={(e) => setCc(e.target.value)}
                        placeholder="抄送（可选）"
                        className="rounded-lg bg-[#12141e] border border-white/10 px-3 py-1.5 text-xs text-slate-100"
                      />
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!chosenTasks.length || busy}
                  onClick={() => void handleLaunch()}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-teal-500 to-cyan-500 hover:from-teal-400 hover:to-cyan-400 text-slate-950 font-semibold py-2.5 px-4 text-sm disabled:opacity-40 transition-all shadow-lg shadow-teal-950/40"
                >
                  {submitting ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
                  启动多轮子任务审核流程（{chosenTasks.length} 项）
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
