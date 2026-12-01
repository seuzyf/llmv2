// src/components/TmgAuditWizard.tsx
import React, { useMemo, useState } from 'react';
import {
  X, CheckCircle2, ArrowRight, ArrowLeft, Play, Loader2,
  ChevronRight, Image as ImageIcon, Upload, XCircle, AlertTriangle,
  Mail, AlertCircle, FilePlus2,
} from 'lucide-react';
import { MATERIALS, MaterialDef } from '../config/materials';
import { AUDIT_TASKS } from '../config/auditTasks';

export interface MaterialFile {
  id: string;
  file: File;
  name: string;
  type: 'text' | 'image';
  content: string;
  base64?: string;
  serverUrl?: string;         // 服务器上的相对路径，用于邮件附件
  status: 'parsing' | 'ready' | 'error';
  error?: string;
}

export interface EmailConfig {
  enabled: boolean;
  to: string;
  cc?: string;
}

interface Props {
  materials: Record<string, MaterialFile[]>;
  parsing: boolean;
  isGenerating: boolean;
  onUploadMaterial: (materialId: string, files: File[]) => void;
  onRemoveMaterial: (materialId: string, fileId: string) => void;
  onExecute: (
    jobs: { taskId: string; taskName: string; materials: Record<string, MaterialFile[]> }[],
    emailConfig?: EmailConfig
  ) => void;
}

interface ConfirmJobInfo {
  taskId: string;
  taskName: string;
  missing: MaterialDef[];
}

export default function TmgAuditWizard({
  materials, parsing, isGenerating, onUploadMaterial, onRemoveMaterial, onExecute,
}: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmJobs, setConfirmJobs] = useState<ConfirmJobInfo[] | null>(null);

  const [emailEnabled, setEmailEnabled] = useState<boolean>(
    localStorage.getItem('audit_mail_enabled') === 'true'
  );
  const [emailTo, setEmailTo] = useState<string>(localStorage.getItem('audit_mail_to') || '');
  const [emailCc, setEmailCc] = useState<string>(localStorage.getItem('audit_mail_cc') || '');
  const [emailError, setEmailError] = useState<string>('');

  const taskStatus = useMemo(() => {
    const map: Record<string, { missing: MaterialDef[]; ready: boolean }> = {};
    for (const t of AUDIT_TASKS) {
      const missing = t.requires
        .map((id) => MATERIALS.find((m) => m.id === id)!)
        .filter((m) => {
          const files = materials[m.id];
          return !files || files.length === 0 || !files.some((f) => f.status === 'ready');
        });
      map[t.id] = { missing, ready: missing.length === 0 };
    }
    return map;
  }, [materials]);

  const readyCountForMaterial = (id: string) =>
    (materials[id] || []).filter((f) => f.status === 'ready').length;

  const uploadedCount = MATERIALS.filter((m) => readyCountForMaterial(m.id) > 0).length;

  const toggleTask = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectAll = () => setSelectedIds(AUDIT_TASKS.map((t) => t.id));
  const clearSelection = () => setSelectedIds([]);

  const buildJobs = (ids: string[]) => {
    return ids
      .map((id) => AUDIT_TASKS.find((t) => t.id === id)!)
      .filter(Boolean)
      .map((t) => {
        const matMap: Record<string, MaterialFile[]> = {};
        for (const mid of t.requires) {
          const files = materials[mid];
          if (files && files.length > 0) matMap[mid] = files;
        }
        for (const mid of t.optional || []) {
          const files = materials[mid];
          if (files && files.some((f) => f.status === 'ready')) matMap[mid] = files;
        }
        return { taskId: t.id, taskName: t.name, materials: matMap };
      });
  };

  const buildEmailConfig = (): EmailConfig | undefined => {
    if (!emailEnabled) return undefined;
    if (!emailTo.trim()) return undefined;
    return { enabled: true, to: emailTo.trim(), cc: emailCc.trim() || undefined };
  };

  const handleExecute = () => {
    if (isGenerating || selectedIds.length === 0) return;

    if (emailEnabled && !emailTo.trim()) {
      setEmailError('已勾选邮件推送，请填写收件人邮箱');
      return;
    }
    setEmailError('');

    localStorage.setItem('audit_mail_enabled', String(emailEnabled));
    if (emailTo) localStorage.setItem('audit_mail_to', emailTo);
    if (emailCc) localStorage.setItem('audit_mail_cc', emailCc);

    const withMissing: ConfirmJobInfo[] = [];
    for (const id of selectedIds) {
      const st = taskStatus[id];
      if (!st) continue;
      if (st.missing.length > 0) {
        const task = AUDIT_TASKS.find((t) => t.id === id);
        if (task) withMissing.push({ taskId: task.id, taskName: task.name, missing: st.missing });
      }
    }

    if (withMissing.length > 0) {
      setConfirmJobs(withMissing);
      return;
    }

    onExecute(buildJobs(selectedIds), buildEmailConfig());
  };

  const proceedAfterConfirm = () => {
    if (!confirmJobs) return;
    onExecute(buildJobs(selectedIds), buildEmailConfig());
    setConfirmJobs(null);
  };

  const selectedCount = selectedIds.length;
  const readyCount = selectedIds.filter((id) => taskStatus[id]?.ready).length;
  const partialCount = selectedCount - readyCount;

  return (
    <div className="w-full">
      <div className="flex items-center gap-3 mb-3">
        <StepBadge n={1} label="上传材料" active={step === 1} done={step === 2} />
        <ChevronRight size={14} className="text-gray-600" />
        <StepBadge n={2} label="选择检查项目" active={step === 2} done={false} />
        <div className="ml-auto text-xs text-gray-500">
          {step === 1
            ? `${uploadedCount} / ${MATERIALS.length} 项`
            : `已选 ${selectedCount} · 完整 ${readyCount}${partialCount > 0 ? ` · 缺料 ${partialCount}` : ''}`}
        </div>
      </div>

      {step === 1 && (
        <>
          <div className="flex flex-wrap gap-1.5 mb-3">
            {MATERIALS.map((mat) => (
              <MaterialChip
                key={mat.id}
                mat={mat}
                files={materials[mat.id] || []}
                disabled={isGenerating || parsing}
                onUpload={onUploadMaterial}
                onRemove={onRemoveMaterial}
              />
            ))}
          </div>
          <div className="text-[11px] text-gray-500 mb-1">
            提示：同一个材料槽支持一次上传多个文件（比如多家供应商的应答邮件），点图标可继续追加。
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <div className="flex items-center gap-2 mb-2 text-xs">
            <button
              type="button"
              onClick={selectAll}
              className="px-2.5 py-1 bg-[#252538] hover:bg-[#30304a] text-gray-300 rounded border border-gray-700"
            >
              全选
            </button>
            <button
              type="button"
              onClick={clearSelection}
              className="px-2.5 py-1 bg-[#252538] hover:bg-[#30304a] text-gray-300 rounded border border-gray-700"
            >
              清空
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5 mb-3">
            {AUDIT_TASKS.map((t) => {
              const Icon = t.icon;
              const st = taskStatus[t.id];
              const selected = selectedIds.includes(t.id);
              const hasMissing = !st.ready;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => !isGenerating && toggleTask(t.id)}
                  disabled={isGenerating}
                  title={
                    hasMissing
                      ? `缺失材料：${st.missing.map((m) => m.short).join('、')}（仍可执行，缺失项将在报告中说明）`
                      : t.hint
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs transition-colors disabled:opacity-50 ${
                    selected
                      ? hasMissing
                        ? 'bg-yellow-600/25 border-yellow-500 text-yellow-100'
                        : 'bg-blue-600/30 border-blue-500 text-white'
                      : hasMissing
                      ? 'bg-[#252538] border-gray-700 text-gray-400 hover:border-yellow-600/60 hover:text-yellow-200'
                      : 'bg-[#252538] border-gray-700 text-gray-300 hover:border-gray-500 hover:text-gray-100'
                  }`}
                >
                  <Icon size={12} className={selected ? (hasMissing ? 'text-yellow-300' : 'text-blue-300') : 'text-gray-500'} />
                  <span>{t.name}</span>
                  {selected && !hasMissing && <CheckCircle2 size={11} className="text-green-400" />}
                  {hasMissing && (
                    <span className="text-yellow-400/90 text-[10px] flex items-center gap-0.5">
                      <AlertTriangle size={10} />缺{st.missing.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mb-3 pt-3 border-t border-gray-700/50">
            <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer select-none mb-2">
              <input
                type="checkbox"
                checked={emailEnabled}
                onChange={(e) => {
                  setEmailEnabled(e.target.checked);
                  if (!e.target.checked) setEmailError('');
                }}
                disabled={isGenerating}
                className="rounded border-gray-600 bg-[#313244] text-blue-500 cursor-pointer disabled:opacity-50"
              />
              <Mail size={12} className={emailEnabled ? 'text-blue-400' : 'text-gray-500'} />
              <span className={emailEnabled ? 'text-gray-200' : 'text-gray-400'}>
                完成后自动发送邮件
              </span>
              {selectedCount > 0 && emailEnabled && (
                <span className="text-[11px] text-gray-500">
                  （将发送 {selectedCount} 封，每个任务一封）
                </span>
              )}
            </label>

            {emailEnabled && (
              <div className="flex flex-col gap-2 pl-5">
                <input
                  type="text"
                  value={emailTo}
                  onChange={(e) => {
                    setEmailTo(e.target.value);
                    if (emailError) setEmailError('');
                  }}
                  disabled={isGenerating}
                  placeholder="收件人邮箱，多个用分号 ; 分隔"
                  className={`w-full bg-[#252538] border rounded-md px-2.5 py-1.5 text-xs text-gray-200 outline-none transition-colors disabled:opacity-50 ${
                    emailError
                      ? 'border-red-500/70 focus:border-red-500'
                      : 'border-gray-700 focus:border-blue-500'
                  }`}
                />
                <input
                  type="text"
                  value={emailCc}
                  onChange={(e) => setEmailCc(e.target.value)}
                  disabled={isGenerating}
                  placeholder="抄送（可选）"
                  className="w-full bg-[#252538] border border-gray-700 rounded-md px-2.5 py-1.5 text-xs text-gray-200 outline-none focus:border-blue-500 disabled:opacity-50"
                />
                {emailError && (
                  <div className="flex items-center gap-1.5 text-[11px] text-red-400">
                    <AlertCircle size={11} />
                    {emailError}
                  </div>
                )}
                <div className="text-[11px] text-gray-500 leading-relaxed">
                  报告将以 HTML 正文 + .md 附件形式发送，同时附上审核所用的材料文件。
                </div>
              </div>
            )}
          </div>
        </>
      )}

      <div className="flex justify-between items-center pt-3 border-t border-gray-700/50">
        {step === 1 ? (
          <>
            <div className="text-xs text-gray-500">点击按钮上传材料，可只传部分</div>
            <button
              type="button"
              onClick={() => setStep(2)}
              disabled={uploadedCount === 0 || parsing}
              className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md disabled:opacity-50 flex items-center gap-1.5"
            >
              下一步 <ArrowRight size={13} />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setStep(1)}
              disabled={isGenerating}
              className="px-3 py-1.5 text-sm text-gray-300 hover:bg-gray-800 rounded-md disabled:opacity-50 flex items-center gap-1.5"
            >
              <ArrowLeft size={13} /> 返回上传
            </button>
            <button
              type="button"
              onClick={handleExecute}
              disabled={isGenerating || selectedCount === 0}
              className="px-4 py-1.5 bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 text-white text-sm font-medium rounded-md disabled:opacity-50 flex items-center gap-1.5"
            >
              {isGenerating ? (
                <><Loader2 size={13} className="animate-spin" />执行中...</>
              ) : (
                <>
                  <Play size={13} />
                  执行（{selectedCount}）
                  {emailEnabled && emailTo.trim() ? ' + 邮件' : ''}
                </>
              )}
            </button>
          </>
        )}
      </div>

      {confirmJobs && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-[#181825] border border-yellow-700/50 rounded-xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2 p-4 border-b border-gray-800 bg-yellow-950/20">
              <AlertTriangle size={18} className="text-yellow-400" />
              <h3 className="font-medium text-yellow-200">部分任务缺少材料</h3>
            </div>
            <div className="p-4 max-h-[50vh] overflow-y-auto space-y-3">
              <div className="text-sm text-gray-300">
                以下任务缺少部分材料。**仍可执行**，缺失项将在报告中标注为「未提供」。
              </div>
              {confirmJobs.map((cj) => (
                <div key={cj.taskId} className="bg-[#252538] border border-gray-700 rounded-lg p-3">
                  <div className="text-sm font-medium text-white mb-1.5">{cj.taskName}</div>
                  <div className="flex flex-wrap gap-1">
                    {cj.missing.map((m) => (
                      <span
                        key={m.id}
                        className="text-[11px] px-2 py-0.5 rounded bg-yellow-900/30 border border-yellow-700/50 text-yellow-200"
                      >
                        缺 {m.short}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
              {emailEnabled && emailTo.trim() && (
                <div className="text-xs text-blue-300 bg-blue-950/30 border border-blue-800/40 rounded-lg p-2">
                  📧 执行完成后将向 <b>{emailTo}</b> 发送 {confirmJobs.length} 封邮件
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 p-4 border-t border-gray-800">
              <button
                type="button"
                onClick={() => setConfirmJobs(null)}
                className="px-4 py-2 text-sm text-gray-300 hover:bg-gray-800 rounded-md"
              >
                返回补充材料
              </button>
              <button
                type="button"
                onClick={proceedAfterConfirm}
                className="px-4 py-2 bg-yellow-600 hover:bg-yellow-700 text-white text-sm font-medium rounded-md"
              >
                仍然执行
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StepBadge({ n, label, active, done }: { n: number; label: string; active: boolean; done: boolean }) {
  return (
    <div className={`flex items-center gap-1.5 text-xs ${active ? 'text-white' : done ? 'text-green-400' : 'text-gray-500'}`}>
      <div className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-medium ${
        active ? 'bg-blue-600 text-white' : done ? 'bg-green-600 text-white' : 'bg-gray-700 text-gray-400'
      }`}>
        {done ? '✓' : n}
      </div>
      <span>{label}</span>
    </div>
  );
}

function MaterialChip({
  mat, files, disabled, onUpload, onRemove,
}: {
  mat: MaterialDef;
  files: MaterialFile[];
  disabled: boolean;
  onUpload: (id: string, fs: File[]) => void;
  onRemove: (id: string, fileId: string) => void;
}) {
  const readyCount = files.filter((f) => f.status === 'ready').length;
  const hasError = files.some((f) => f.status === 'error');
  const isParsing = files.some((f) => f.status === 'parsing');
  const isEmpty = files.length === 0;

  const state: 'ready' | 'error' | 'parsing' | 'empty' =
    hasError ? 'error' : isParsing ? 'parsing' : readyCount > 0 ? 'ready' : 'empty';

  const cls =
    state === 'ready'
      ? 'bg-green-950/40 border-green-700/60 text-green-200'
      : state === 'error'
      ? 'bg-red-950/40 border-red-700/60 text-red-200'
      : state === 'parsing'
      ? 'bg-[#252538] border-blue-700/60 text-blue-200'
      : 'bg-[#252538] border-gray-700 text-gray-300 hover:border-gray-500 hover:text-gray-100';

  const tooltipLines = [
    mat.label,
    ...(mat.desc ? [mat.desc] : []),
    ...(files.length > 0 ? ['', `已上传 ${files.length} 个文件：`] : []),
    ...files.map((f) => `• ${f.name}${f.status === 'error' ? '（解析失败）' : f.status === 'parsing' ? '（解析中）' : ''}`),
    '',
    '点击可继续追加文件',
  ];

  return (
    <label
      className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs transition-colors cursor-pointer select-none ${cls} ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
      title={tooltipLines.join('\n')}
    >
      <input
        type="file"
        accept={mat.accept}
        multiple
        disabled={disabled}
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onUpload(mat.id, Array.from(e.target.files));
          }
          if (e.target) e.target.value = '';
        }}
      />

      {state === 'ready' ? (
        mat.isImage ? <ImageIcon size={12} /> : <CheckCircle2 size={12} />
      ) : state === 'error' ? (
        <XCircle size={12} />
      ) : state === 'parsing' ? (
        <Loader2 size={12} className="animate-spin" />
      ) : (
        <Upload size={12} />
      )}

      <span>{mat.short}</span>

      {files.length > 0 && (
        <span className={`ml-0.5 px-1.5 rounded text-[10px] font-medium ${
          state === 'error'
            ? 'bg-red-900/40 text-red-200'
            : state === 'parsing'
            ? 'bg-blue-900/40 text-blue-200'
            : 'bg-green-900/40 text-green-200'
        }`}>
          {readyCount}{files.length !== readyCount ? `/${files.length}` : ''}
        </span>
      )}

      {!isEmpty && !disabled && (
        <FilePlus2 size={11} className="opacity-60 hover:opacity-100" />
      )}

      {!isEmpty && !disabled && (
        <span
          role="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            files.forEach((f) => onRemove(mat.id, f.id));
          }}
          className="ml-0.5 -mr-1 p-0.5 text-gray-400 hover:text-red-400 cursor-pointer"
          title="移除全部文件"
        >
          <X size={10} />
        </span>
      )}
    </label>
  );
}