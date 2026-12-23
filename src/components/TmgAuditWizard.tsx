import React, { useRef, useState } from 'react';
import { UploadCloud, Play, Loader2, X, FileSearch } from 'lucide-react';
import { AuditJob, EmailConfig, Plan, tmgRequest } from '../tmg';
import TmgEvidence from './TmgEvidence';

interface Props {
  isGenerating: boolean;
  onExecute: (jobs: AuditJob[], mail?: EmailConfig) => void;
}
export default function TmgAuditWizard({ isGenerating, onExecute }: Props) {
  const [files, setFiles] = useState<File[]>([]);
  const [plan, setPlan] = useState<Plan>();
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [source, setSource] = useState('');
  const [mail, setMail] = useState(false);
  const [to, setTo] = useState(localStorage.getItem('audit_mail_to') || '');
  const [cc, setCc] = useState(localStorage.getItem('audit_mail_cc') || '');
  const input = useRef<HTMLInputElement>(null);
  const busy = !!progress || isGenerating;
  const label = (id: string) => plan?.materials.find((m) => m.id === id)?.short || id;
  const present = new Set(Object.values(roles));
  const tasks = (plan?.tasks || []).map((t) => ({
    ...t,
    missing: t.requires.filter((r) => !present.has(r)),
  }));
  const ready = tasks.filter((t) => !t.missing.length);
  const chosen = ready.filter((t) => selected.includes(t.id));
  const issues = plan?.attachments.filter((a) => a.state !== '已读') || [];

  async function prepare(next: File[]) {
    if (busy) return;
    setError('');
    setFiles(next);
    setMail(false);
    setPlan(undefined);
    setSelected([]);
    if (!next.length) return;
    if (
      next.length > 50 ||
      next.some((f) => f.size > 128 * 1024 * 1024) ||
      next.reduce((n, f) => n + f.size, 0) > 512 * 1024 * 1024
    ) {
      setError('最多 50 个文件，单个 ≤128 MB，总计 ≤512 MB。请移除超限材料。');
      return;
    }
    const form = new FormData();
    next.forEach((f) => form.append('files', f));
    setProgress('上传并建立证据索引…');
    try {
      const result = await tmgRequest<Plan>('prepare', form, setProgress);
      setRoles(Object.fromEntries(result.nodes.map((n) => [n.id, n.role])));
      setPlan(result);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setProgress('');
    }
  }

  function execute() {
    if (!plan || !chosen.length || busy) return;
    if (mail && !to.trim()) return setError('请填写收件人');
    setMail(false);
    localStorage.setItem('audit_mail_to', to);
    localStorage.setItem('audit_mail_cc', cc);
    const jobs = chosen.map((t) => {
      const scope = [...t.requires, ...t.optional, ...t.extra_evidence_roles];
      return {
        taskId: t.id,
        taskName: t.name,
        run: plan.run,
        roles,
        files: plan.nodes
          .filter((n) => scope.includes(roles[n.id]))
          .map((n) => ({ name: label(roles[n.id]), desc: n.name })),
      };
    });
    onExecute(jobs, mail ? { enabled: true, to: to.trim(), cc: cc.trim() } : undefined);
  }

  return (
    <div className="space-y-3 text-sm text-slate-200">
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) prepare([...files, ...Array.from(e.dataTransfer.files)]);
        }}
        className="w-full rounded-xl border border-dashed border-blue-400/50 hover:bg-blue-400/10 p-4 flex items-center justify-center gap-3 bg-blue-400/5 text-blue-200"
      >
        {progress ? <Loader2 className="animate-spin" /> : <UploadCloud />}
        <span>
          {progress || (files.length ? '补充材料并重新预检' : '点击或拖入送审材料')}
          {!progress && (
            <span className="block text-xs text-slate-400 mt-1">
              支持多选、邮件、压缩包、Office、PDF 和截图 · 每批上传一个项目
            </span>
          )}
        </span>
      </button>
      <input
        type="file"
        multiple
        hidden
        ref={input}
        onChange={(e) => {
          const items = Array.from(e.target.files || []);
          e.target.value = '';
          if (items.length) prepare([...files, ...items]);
        }}
      />
      <div className="max-h-[min(44vh,calc(100dvh-360px))] overflow-y-auto space-y-3 pr-1">
        {!!files.length && (
          <div className="flex flex-wrap gap-2">
            {files.map((f, i) => (
              <button
                type="button"
                disabled={busy}
                title={'移除 ' + f.name}
                key={i}
                className="inline-flex items-center text-xs bg-white/5 rounded px-2 py-1 gap-2 hover:text-red-300"
                onClick={() => prepare(files.filter((_, j) => i !== j))}
              >
                <span className="max-w-44 truncate">{f.name}</span>
                <X size={12} />
              </button>
            ))}
            {error && !plan && (
              <button type="button" onClick={() => prepare(files)}>
                重试
              </button>
            )}
          </div>
        )}
        {plan && (
          <>
            {plan.warnings.map((w) => (
              <p key={w} className="text-amber-300 text-xs">
                {w}
              </p>
            ))}
            <details className="rounded-lg bg-black/15 p-3">
              <summary className="cursor-pointer text-blue-200">
                核对分类 · {plan.nodes.length} 个文件节点 ·{' '}
                {plan.nodes.filter((n) => n.readable && !roles[n.id]).length} 个待分类 · {issues.length}{' '}
                个附件提示
              </summary>
              <div className="mt-3 text-xs text-slate-400">点击文件名查看原文，可手动修改分类。增删文件会重新识别本批材料。</div>
              {plan.nodes.map((n) => (
                <div key={n.id} className="flex items-center gap-3 border-b border-white/5 py-2">
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      disabled={!n.count}
                      title={n.path}
                      className="flex items-center max-w-full gap-1 text-left text-cyan-200 disabled:text-slate-400"
                      onClick={() => setSource(n.id)}
                    >
                      {!!n.count && <FileSearch size={14} className="shrink-0" />}
                      <span className="truncate">
                        {n.id} · {n.name}
                      </span>
                    </button>
                    <p className="text-xs text-slate-400 mt-1 break-all">
                      {n.format} · {n.count} 片 · {roles[n.id] !== n.role ? '人工修正' : n.basis || '未匹配'}{' '}
                      <span className="text-amber-300">{n.error}</span>
                    </p>
                  </div>
                  {n.readable && (
                    <select
                      aria-label={n.name + ' 分类'}
                      className="bg-[#313244] rounded p-1.5 max-w-[45%]"
                      value={roles[n.id]}
                      onChange={(e) => {
                        setRoles({ ...roles, [n.id]: e.target.value });
                        setSelected([]);
                      }}
                    >
                      <option value="">未归类</option>
                      {plan.materials.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.short}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
              {issues.map((a, i) => (
                <p className="mt-2 text-amber-300 break-all text-xs" key={i}>
                  {a.state} · {a.source_chain || a.name} {a.reason}
                </p>
              ))}
            </details>
            <div className="flex justify-between items-center">
              <strong>
                检查清单 · {ready.length} / {tasks.length} 可执行
              </strong>
              <button
                type="button"
                className="text-blue-300 disabled:opacity-40"
                disabled={!ready.length}
                onClick={() => setSelected(chosen.length === ready.length ? [] : ready.map((t) => t.id))}
              >
                {chosen.length && chosen.length === ready.length ? '清空选择' : '全选可执行项'}
              </button>
            </div>
            <div className="grid sm:grid-cols-2 gap-2">
              {tasks.map((t) => (
                <label
                  key={t.id}
                  className={
                    'flex items-start rounded-lg gap-2 p-3 border ' +
                    (t.missing.length
                      ? 'bg-black/10 border-transparent text-slate-400'
                      : selected.includes(t.id)
                        ? 'cursor-pointer bg-blue-500/15 border-blue-400'
                        : 'cursor-pointer bg-white/5 border-transparent hover:border-blue-400/50')
                  }
                >
                  <input
                    className="mt-1 accent-blue-500"
                    type="checkbox"
                    disabled={!!t.missing.length}
                    checked={!t.missing.length && selected.includes(t.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked ? [...selected, t.id] : selected.filter((id) => id !== t.id),
                      )
                    }
                  />
                  <span>
                    {t.name}
                    <span
                      className={
                        'block text-xs mt-1 ' + (t.missing.length ? 'text-amber-300' : 'text-teal-300')
                      }
                    >
                      {t.missing.length
                        ? '缺少 ' + t.missing.map(label).join('、')
                        : '已齐备 · ' + t.requires.map(label).join('、')}
                    </span>
                    {!t.missing.length && t.optional.some((r) => !present.has(r)) && (
                      <span className="block text-xs mt-1 text-slate-400">
                        可补充{' '}
                        {t.optional
                          .filter((r) => !present.has(r))
                          .map(label)
                          .join('、')}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-rose-300">
          {error}
        </p>
      )}
      {plan && (
        <>
          <div className="flex flex-wrap gap-3 justify-between items-center">
            <label className="text-xs">
              <input type="checkbox" checked={mail} onChange={(e) => setMail(e.target.checked)} />{' '}
              邮件推送报告并附直接归类到本项的原文件
            </label>
            <button
              type="button"
              disabled={!chosen.length || busy}
              onClick={execute}
              className="flex items-center gap-2 px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40"
            >
              <Play size={14} />
              执行选中项（{chosen.length}）
            </button>
          </div>
          {mail && (
            <div className="flex gap-2">
              <input
                className="min-w-0 flex-1 p-2 bg-black/20 rounded"
                placeholder="收件人"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
              <input
                className="min-w-0 flex-1 p-2 bg-black/20 rounded"
                placeholder="抄送"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
              />
            </div>
          )}
          {source && <TmgEvidence source={{ run: plan.run, id: source }} close={() => setSource('')} />}
        </>
      )}
    </div>
  );
}
