import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  RefreshCw,
  Save,
  ScanSearch,
  Sparkles,
  Table2,
  Upload,
  X,
} from 'lucide-react';
import {
  buildContextualFillPrompt,
  buildPageSummaries,
  buildTemplateAnalysisPrompt,
  exportTemplate,
  extractJsonObject,
  readTemplate,
  Slot,
  Template,
} from '../template';

export async function extract(file: File, signal: AbortSignal) {
  const form = new FormData();
  form.append('file', file);
  const response = await fetch('/api/slides/source', { method: 'POST', body: form, signal });
  const result = await response.json();
  if (!response.ok) throw Error(file.name + ' · ' + (result.error || '提取失败'));
  return result.text as string;
}

interface ServerTemplateMeta {
  id: string;
  name: string;
  dir: string;
  size: number;
  updatedAt: number;
  isDemo: boolean;
}

interface TemplateFillProps {
  initialFiles?: File[];
  source?: string;
}

export default function TemplateFill({ initialFiles = [], source = '' }: TemplateFillProps) {
  const [serverTemplates, setServerTemplates] = useState<ServerTemplateMeta[]>([]);
  const [selectedServerId, setSelectedServerId] = useState('');
  const [template, setTemplate] = useState<Template>();
  const [slots, setSlots] = useState<Slot[]>([]);
  const [values, setValues] = useState<Map<string, string>>(new Map());

  const [files, setFiles] = useState<File[]>(initialFiles);
  const [notes, setNotes] = useState(source);
  const [guidance, setGuidance] = useState('');

  const [activePage, setActivePage] = useState(1);
  const [selectedSlotId, setSelectedSlotId] = useState<number | null>(null);
  const [rightTab, setRightTab] = useState<'fill' | 'structure'>('fill');
  const [scopeCurrentPage, setScopeCurrentPage] = useState(false);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [previewFilled, setPreviewFilled] = useState(true);

  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const controlRef = useRef<AbortController | null>(null);
  const initialized = useRef(false);

  useEffect(() => () => controlRef.current?.abort(), []);

  const activeSlots = useMemo(
    () => slots.map((s) => ({ ...s, key: s.key.trim() })).filter((s) => s.key),
    [slots],
  );
  const uniqueKeys = useMemo(() => [...new Set(activeSlots.map((s) => s.key))], [activeSlots]);
  const filledCount = useMemo(
    () => uniqueKeys.filter((k) => Boolean(values.get(k)?.trim())).length,
    [uniqueKeys, values],
  );
  const missingKeys = useMemo(
    () => uniqueKeys.filter((k) => !values.get(k)?.trim()),
    [uniqueKeys, values],
  );

  const pageSummaries = useMemo(
    () => (template ? buildPageSummaries(slots, template.pageCount) : []),
    [template, slots],
  );

  async function refreshTemplateList(autoLoadFirst = false) {
    try {
      const res = await fetch('/api/slides/templates', { cache: 'no-store' });
      if (!res.ok) throw Error();
      const data = await res.json();
      const list: ServerTemplateMeta[] = Array.isArray(data?.templates) ? data.templates : [];
      setServerTemplates(list);
      if (autoLoadFirst && list.length > 0) {
        await loadServerTemplate(list[0].id);
      } else if (autoLoadFirst && list.length === 0) {
        setError('未在 template / templates 目录中找到 .pptx 模板，可直接上传本地模板。');
      }
    } catch {
      if (autoLoadFirst) await loadServerTemplate();
    }
  }

  useEffect(() => {
    if (!initialized.current) {
      initialized.current = true;
      void refreshTemplateList(true);
    }
  }, []);

  async function loadServerTemplate(id?: string) {
    setBusy('正在读取并解析模板…');
    setError('');
    setNotice('');
    try {
      const url = id ? `/api/slides/template?id=${encodeURIComponent(id)}` : '/api/slides/template';
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok || res.headers.get('content-type')?.includes('text/html')) {
        throw new Error('无法从服务器读取模板文件');
      }
      const rawName = res.headers.get('X-Template-Name') || 'default.pptx';
      const rawId = res.headers.get('X-Template-Id') || id || '';
      const decodedName = decodeURIComponent(rawName);
      const decodedId = decodeURIComponent(rawId);
      const blob = await res.blob();
      const file = new File([blob], decodedName, {
        type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      });
      await parseLoadedFile(file, decodedId);
    } catch (e: any) {
      setTemplate(undefined);
      setSlots([]);
      setValues(new Map());
      setError(e?.message || '尚未找到默认模板，请将 .pptx 放入 template 目录或直接上传本地模板。');
    } finally {
      setBusy('');
    }
  }

  async function loadLocalTemplate(file: File) {
    setBusy(`正在解析模板：${file.name}…`);
    setError('');
    setNotice('');
    try {
      await parseLoadedFile(file, '');
    } catch (e: any) {
      setTemplate(undefined);
      setSlots([]);
      setValues(new Map());
      setError(e?.message || '模板解析失败，请确认使用未加密且含可编辑文本框/表格的 .pptx 文件。');
    } finally {
      setBusy('');
    }
  }

  async function parseLoadedFile(file: File, serverId: string) {
    const parsed = await readTemplate(file);
    setTemplate(parsed);
    setSlots(parsed.slots);
    setValues(new Map());
    setSelectedServerId(serverId);
    setActivePage(1);
    setSelectedSlotId(null);

    const detectedActive = parsed.slots.filter((s) => s.key.trim()).length;
    if (parsed.hasExplicitMarkers) {
      setRightTab('fill');
      setNotice(`模板解析完成：共 ${parsed.pageCount} 页，自动识别 ${detectedActive} 处 {{字段}} 填充位置。`);
    } else if (detectedActive > 0) {
      setRightTab('structure');
      setNotice(
        `模板解析完成：共 ${parsed.pageCount} 页、${parsed.slots.length} 处文本/表格区，已预识别 ${detectedActive} 处占位位置。可点「AI 解析位置」进一步精准识别。`,
      );
    } else {
      setRightTab('structure');
      setNotice(
        `模板解析完成：共 ${parsed.pageCount} 页、${parsed.slots.length} 处文本/表格区。此模板未写 {{字段}} 标记，建议点击「AI 自动解析位置」或直接点「解析材料并自动填充」。`,
      );
    }
  }

  async function runAiSlotAnalysis(signal: AbortSignal): Promise<Slot[]> {
    setBusy('AI 正在解析模板结构与可填充位置…');
    const res = await fetch('/api/chat', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stream: false,
        temperature: 0.1,
        max_tokens: 3200,
        messages: buildTemplateAnalysisPrompt(slots, guidance),
      }),
    });
    if (!res.ok) throw new Error(`模型解析模板失败 (${res.status})`);
    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content || '';
    const json = extractJsonObject(raw);
    const items = Array.isArray(json.slots) ? json.slots : [];
    const byId = new Map<number, { key: string; hint?: string; multiline?: boolean }>();
    for (const item of items) {
      if (typeof item?.id === 'number' && typeof item?.key === 'string' && item.key.trim()) {
        byId.set(item.id, {
          key: item.key.replace(/[{}]/g, '').trim(),
          hint: typeof item.hint === 'string' ? item.hint.trim() : undefined,
          multiline: Boolean(item.multiline),
        });
      }
    }
    if (!byId.size) throw new Error('AI 未识别出可填充位置，请手动在「位置解析」中指定字段名。');
    const updated = slots.map((s) => {
      const hit = byId.get(s.id);
      if (!hit) return { ...s, key: '' };
      return {
        ...s,
        key: hit.key,
        hint: hit.hint || s.hint,
        multiline: hit.multiline ?? s.multiline,
      };
    });
    setSlots(updated);
    return updated;
  }

  async function handleAnalyzeSlotsOnly() {
    if (!template) return;
    setError('');
    setNotice('');
    controlRef.current?.abort();
    const controller = new AbortController();
    controlRef.current = controller;
    try {
      const updated = await runAiSlotAnalysis(controller.signal);
      const count = new Set(updated.filter((s) => s.key.trim()).map((s) => s.key.trim())).size;
      setRightTab('structure');
      setNotice(`AI 已精准识别出 ${count} 个待填充字段（固定标题与表头已自动保留）。请核对或直接填充材料。`);
    } catch (e: any) {
      if (e?.name !== 'AbortError') setError(e?.message || 'AI 解析模板位置失败，请手动指定字段名。');
    } finally {
      setBusy('');
    }
  }

  async function handleFillFromMaterials() {
    if (!template) return;
    if (!notes.trim() && !files.length) {
      setError('请先上传材料文件或在下方粘贴填充资料。');
      return;
    }

    setError('');
    setNotice('');
    controlRef.current?.abort();
    const controller = new AbortController();
    controlRef.current = controller;

    try {
      let workingSlots = slots;
      let currentActive = workingSlots.map((s) => ({ ...s, key: s.key.trim() })).filter((s) => s.key);

      // Step 1: If unmarked template has no active slots yet, auto-analyze template positions first!
      if (!currentActive.length) {
        workingSlots = await runAiSlotAnalysis(controller.signal);
        currentActive = workingSlots.map((s) => ({ ...s, key: s.key.trim() })).filter((s) => s.key);
      }

      const keys = [...new Set(currentActive.map((s) => s.key))];
      if (!keys.length) {
        setError('模板暂无指定填充字段，请在右侧「位置解析」中指定需要填充的位置。');
        return;
      }

      // Step 2: Extract uploaded materials
      const sources: string[] = [];
      if (notes.trim()) sources.push(notes.trim());
      for (const f of files) {
        setBusy(`正在解析材料：${f.name}…`);
        const extracted = await extract(f, controller.signal);
        sources.push(`【${f.name}】\n${extracted}`);
      }
      const content = sources.join('\n\n');

      // Step 3: Fast exact key:value matching
      const found = new Map<string, Set<string>>(keys.map((k) => [k, new Set()]));
      const addValue = (k: string, v: string) => {
        const clean = v.trim();
        if (clean && clean !== '待补充') found.get(k)?.add(clean);
      };
      for (const line of content.split(/\r?\n/)) {
        const m = line.match(/^\s*[-*]?\s*([^:：]+)[:：]\s*(.+)$/);
        if (m) addValue(m[1].trim(), m[2].trim());
      }

      // Step 4: Contextual AI extraction for remaining keys (with page, table header & sample context!)
      const pendingKeys = keys.filter((k) => !found.get(k)?.size);
      let aiFailed = false;

      if (pendingKeys.length > 0) {
        const fieldSpecs = pendingKeys.map((k) => {
          const matched = currentActive.filter((s) => s.key === k);
          return {
            key: k,
            pages: [...new Set(matched.map((s) => s.page))],
            samples: [...new Set(matched.map((s) => s.sample.slice(0, 80)))].slice(0, 2),
            hints: [...new Set(matched.map((s) => s.hint).filter(Boolean) as string[])].slice(0, 2),
            multiline: matched.some((s) => s.multiline),
          };
        });

        try {
          const chunkSize = 12000;
          const totalChunks = Math.max(1, Math.ceil(content.length / chunkSize));
          for (let i = 0; i < fieldSpecs.length; i += 20) {
            const batch = fieldSpecs.slice(i, i + 20);
            for (let c = 0; c < totalChunks; c++) {
              setBusy(`AI 正在提取对应内容（第 ${c + 1}/${totalChunks} 段）…`);
              const sliceStart = Math.max(0, c * chunkSize - 300);
              const chunk = content.slice(sliceStart, (c + 1) * chunkSize);
              const res = await fetch('/api/chat', {
                method: 'POST',
                signal: controller.signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  stream: false,
                  temperature: 0.1,
                  max_tokens: 3600,
                  messages: buildContextualFillPrompt(batch, chunk, guidance),
                }),
              });
              if (!res.ok) throw Error();
              const choice = (await res.json())?.choices?.[0];
              const raw = choice?.message?.content || '';
              const extractedObj = extractJsonObject(raw);
              batch.forEach((spec) => {
                const v = extractedObj[spec.key];
                if (typeof v === 'string' || typeof v === 'number') {
                  addValue(spec.key, String(v));
                }
              });
            }
          }
        } catch (err: any) {
          if (err?.name === 'AbortError') throw err;
          aiFailed = true;
        }
      }

      const nextValues = new Map<string, string>();
      const conflicts: string[] = [];
      for (const [k, opts] of found) {
        if (opts.size === 1) nextValues.set(k, [...opts][0]);
        else if (opts.size > 1) {
          // Pick the longest informative value while alerting user to review
          const sorted = [...opts].sort((a, b) => b.length - a.length);
          nextValues.set(k, sorted[0]);
          conflicts.push(k);
        }
      }

      setValues(nextValues);
      setRightTab('fill');
      setPreviewFilled(true);

      const filledTotal = keys.filter((k) => nextValues.get(k)?.trim()).length;
      if (aiFailed) {
        setError('部分字段未能由模型提取完成，已保留已匹配字段，请核对并在右侧手动补齐。');
      } else if (conflicts.length) {
        setError(`以下字段在材料中存在多处不同描述，已自动填入最完整项，请重点核对：${conflicts.join('、')}`);
      } else {
        setNotice(`填充完成！已成功匹配 ${filledTotal} / ${keys.length} 个字段，可在画布与右侧逐页核对后下载。`);
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        setError(e?.message || '材料解析或填充失败，请检查文件格式与模型连接。');
      }
    } finally {
      setBusy('');
    }
  }

  async function handleExport(asMarkerTemplate = false) {
    if (!template) return;
    setBusy(asMarkerTemplate ? '正在导出字段标记模板…' : '正在生成填充后的 PPT…');
    setError('');
    try {
      await exportTemplate(template, activeSlots, asMarkerTemplate ? undefined : values);
      setNotice(
        asMarkerTemplate
          ? '已下载带 {{字段}} 标记的模板，可放回 template 目录供后续免解析复用。'
          : '已开始下载填充后的 .pptx（保留原模板全部母版、图片与样式）。',
      );
    } catch {
      setError('导出失败，请检查模板完整性。');
    } finally {
      setBusy('');
    }
  }

  const currentPageSlots = useMemo(
    () => slots.filter((s) => s.page === activePage),
    [slots, activePage],
  );

  const visibleKeys = useMemo(() => {
    let list = uniqueKeys;
    if (scopeCurrentPage) {
      const pageKeySet = new Set(activeSlots.filter((s) => s.page === activePage).map((s) => s.key));
      list = list.filter((k) => pageKeySet.has(k));
    }
    if (onlyMissing) {
      list = list.filter((k) => !values.get(k)?.trim());
    }
    return list;
  }, [uniqueKeys, scopeCurrentPage, activeSlots, activePage, onlyMissing, values]);

  const visibleStructureSlots = useMemo(
    () => (scopeCurrentPage ? currentPageSlots : slots),
    [scopeCurrentPage, currentPageSlots, slots],
  );

  const currentSummary = pageSummaries.find((p) => p.page === activePage);

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden bg-[#181825] text-slate-100">
      {/* ==================== LEFT PANEL: TEMPLATE + MATERIALS ==================== */}
      <aside className="w-full lg:w-[350px] shrink-0 border-b lg:border-b-0 lg:border-r border-white/10 bg-[#1e1e2e] flex flex-col min-h-0 max-h-[45vh] lg:max-h-none">
        <div className="p-4 overflow-y-auto space-y-4 flex-1">
          {/* Step 1: Template Source */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-cyan-500/20 text-cyan-300 text-[11px] flex items-center justify-center">
                  1
                </span>
                选择或上传 PPT 模板
              </h3>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => refreshTemplateList(false)}
                className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:text-cyan-200 disabled:opacity-40"
                title="重新扫描 template / templates 目录"
              >
                <RefreshCw size={12} />
                刷新目录
              </button>
            </div>

            {/* Directory template selector */}
            {serverTemplates.length > 0 && (
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 flex items-center gap-1">
                  <FolderOpen size={12} className="text-amber-300" />
                  项目目录中的模板（template / templates）
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={selectedServerId}
                    disabled={!!busy}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (nextId) void loadServerTemplate(nextId);
                    }}
                    className="flex-1 min-w-0 rounded-lg bg-[#181825] border border-white/10 px-2.5 py-2 text-xs text-slate-100"
                  >
                    {!selectedServerId && <option value="">（当前使用本地上传的模板）</option>}
                    {serverTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}（{t.dir}/{t.isDemo ? '示例' : '已就绪'}）
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Drag & drop local upload */}
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (busy) return;
                const f = Array.from(e.dataTransfer.files || []).find((file) =>
                  file.name.toLowerCase().endsWith('.pptx'),
                );
                if (f) void loadLocalTemplate(f);
              }}
              className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-600 hover:border-cyan-400/70 bg-[#181825]/70 px-3 py-2.5 cursor-pointer transition-colors text-xs text-slate-300"
            >
              <Upload size={14} className="text-cyan-400 shrink-0" />
              <span>上传本地 .pptx 模板（或拖拽至此）</span>
              <input
                hidden
                type="file"
                accept=".pptx"
                disabled={!!busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void loadLocalTemplate(file);
                  e.target.value = '';
                }}
              />
            </label>

            {/* Loaded template badge */}
            {template && (
              <div className="rounded-xl bg-cyan-500/8 border border-cyan-400/25 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-cyan-200 truncate" title={template.file.name}>
                    {template.file.name}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200 shrink-0">
                    {template.pageCount} 页
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
                  <span>解析区域：{slots.length} 处</span>
                  <span>待填字段：{uniqueKeys.length} 个</span>
                  <span>{template.hasExplicitMarkers ? '含 {{字段}} 标记' : '普通模板（支持AI解析）'}</span>
                </div>
                {!template.hasExplicitMarkers && (
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={handleAnalyzeSlotsOnly}
                    className="mt-1 w-full flex items-center justify-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/15 py-1.5 text-xs text-cyan-200 transition-colors"
                  >
                    <ScanSearch size={13} />
                    AI 自动解析模板填充位置
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Step 2: Materials */}
          <section className="space-y-2.5 pt-1 border-t border-white/10">
            <h3 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5 pt-2">
              <span className="w-5 h-5 rounded-full bg-cyan-500/20 text-cyan-300 text-[11px] flex items-center justify-center">
                2
              </span>
              提供填充材料
            </h3>

            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (busy) return;
                const dropped = Array.from(e.dataTransfer.files || []);
                if (dropped.length) setFiles((prev) => [...prev, ...dropped]);
              }}
              className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-600 hover:border-blue-400/70 bg-[#181825]/70 px-3 py-3 cursor-pointer transition-colors"
            >
              <FileSpreadsheet size={16} className="text-blue-400" />
              <span className="text-xs text-slate-300">上传多份业务材料（支持拖拽）</span>
              <span className="text-[10px] text-slate-500">PDF / Word / Excel / PPT / TXT / MD / CSV</span>
              <input
                hidden
                type="file"
                multiple
                disabled={!!busy}
                accept=".txt,.md,.csv,.json,.pdf,.docx,.pptx,.xlsx"
                onChange={(e) => {
                  const picked = Array.from(e.target.files || []);
                  if (picked.length) setFiles((prev) => [...prev, ...picked]);
                  e.target.value = '';
                }}
              />
            </label>

            {files.length > 0 && (
              <div className="space-y-1">
                {files.map((f, idx) => (
                  <div
                    key={`${f.name}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <FileText size={13} className="text-blue-400 shrink-0" />
                      <span className="truncate text-slate-200">{f.name}</span>
                    </div>
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-rose-400 shrink-0"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <textarea
              value={notes}
              disabled={!!busy}
              onChange={(e) => setNotes(e.target.value)}
              rows={4}
              placeholder="直接粘贴参考材料，或按每行「字段名：内容」填写…"
              className="w-full rounded-xl bg-[#181825] border border-white/10 px-3 py-2 text-xs leading-relaxed text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 resize-y"
            />

            <input
              value={guidance}
              disabled={!!busy}
              onChange={(e) => setGuidance(e.target.value)}
              placeholder="补充填充说明（可选，如：第2页表格按厂商A/B对比填写）"
              className="w-full rounded-lg bg-[#181825] border border-white/10 px-3 py-2 text-xs text-slate-200 placeholder-slate-500"
            />
          </section>

          {error && (
            <div role="alert" className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200 leading-relaxed flex gap-2">
              <AlertCircle size={15} className="shrink-0 mt-0.5 text-amber-300" />
              <span>{error}</span>
            </div>
          )}
          {notice && !error && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-2.5 text-xs text-emerald-200 leading-relaxed flex gap-2">
              <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-emerald-300" />
              <span>{notice}</span>
            </div>
          )}
        </div>

        {/* Sticky Primary Action */}
        <div className="p-4 border-t border-white/10 bg-[#181825]/60 shrink-0">
          {busy ? (
            <div className="flex gap-2">
              <div className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-cyan-600/30 border border-cyan-400/30 py-2.5 px-3 text-xs text-cyan-100">
                <Loader2 size={15} className="animate-spin shrink-0" />
                <span className="truncate">{busy}</span>
              </div>
              <button
                type="button"
                onClick={() => controlRef.current?.abort()}
                className="px-3 rounded-xl bg-white/10 hover:bg-rose-500/30 text-xs text-slate-200"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!template || (!notes.trim() && !files.length)}
              onClick={handleFillFromMaterials}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 disabled:opacity-40 text-white font-medium py-2.5 px-4 text-sm shadow-lg shadow-cyan-950/40 transition-all"
            >
              <Sparkles size={16} />
              解析并智能填充到模板
            </button>
          )}
        </div>
      </aside>

      {/* ==================== CENTER & RIGHT: WIREFRAME PREVIEW + FIELD EDITOR ==================== */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col xl:flex-row overflow-hidden bg-[#141521]">
        {/* Center: Visual Template Page Structure Preview */}
        <section className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden border-b xl:border-b-0 xl:border-r border-white/10">
          {/* Page selector bar */}
          <div className="px-4 py-2.5 border-b border-white/10 bg-[#1b1c2c] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {pageSummaries.map((p) => {
                const pageKeys = [...new Set(activeSlots.filter((s) => s.page === p.page).map((s) => s.key))];
                const pageFilled = pageKeys.filter((k) => values.get(k)?.trim()).length;
                const isDone = pageKeys.length > 0 && pageFilled === pageKeys.length;
                return (
                  <button
                    key={p.page}
                    type="button"
                    onClick={() => {
                      setActivePage(p.page);
                      setSelectedSlotId(null);
                    }}
                    className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition-colors ${
                      activePage === p.page
                        ? 'bg-cyan-500/20 border-cyan-400 text-white font-medium'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <span>第 {p.page} 页</span>
                    {p.hasTable && <Table2 size={11} className="text-blue-300" />}
                    {pageKeys.length > 0 && (
                      <span
                        className={`text-[10px] px-1.5 rounded-full ${
                          isDone ? 'bg-emerald-500/25 text-emerald-300' : 'bg-white/10 text-slate-300'
                        }`}
                      >
                        {pageFilled}/{pageKeys.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setPreviewFilled((v) => !v)}
              className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300"
            >
              <Eye size={13} className="text-cyan-300" />
              {previewFilled ? '预览填充结果' : '查看模板原文'}
            </button>
          </div>

          {/* Spatial Wireframe Stage */}
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-5 overflow-auto">
            {!template ? (
              <div className="text-center max-w-md space-y-2 text-slate-400">
                <Layers size={36} className="mx-auto text-slate-600" />
                <p className="text-sm text-slate-300">请在左侧选择目录模板或上传本地 .pptx 模板</p>
                <p className="text-xs leading-relaxed">
                  解析后将在此逐页展示文本框、占位符与表格区域的空间布局，并在导出时完整保留原模板的母版、背景图、字体与配色。
                </p>
              </div>
            ) : (
              <div className="w-full max-w-[780px] space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>
                    第 {activePage} 页 · {currentSummary?.title || '幻灯片结构'}
                  </span>
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/40 border border-emerald-400" /> 已填充
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-cyan-500/20 border border-dashed border-cyan-400" /> 待填充字段
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-white/5 border border-white/20" /> 保留原文
                    </span>
                  </div>
                </div>

                {/* Aspect-ratio wireframe canvas */}
                <div
                  className="relative w-full rounded-xl bg-[#1e2235] border border-white/15 shadow-2xl overflow-hidden"
                  style={{ aspectRatio: String(template.aspectRatio || 16 / 9) }}
                >
                  {/* Subtle grid backdrop */}
                  <div
                    className="absolute inset-0 opacity-15 pointer-events-none"
                    style={{
                      backgroundImage:
                        'linear-gradient(to right, rgba(255,255,255,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.12) 1px, transparent 1px)',
                      backgroundSize: '40px 40px',
                    }}
                  />

                  {(() => {
                    // Group slots on this page by container bounds so overlapping paragraphs stack nicely inside their box
                    const groups = new Map<string, { bounds: { x: number; y: number; w: number; h: number }; items: Slot[] }>();
                    currentPageSlots.forEach((slot, idx) => {
                      const b = slot.bounds || {
                        x: 0.06,
                        y: Math.min(0.84, 0.08 + (idx % 6) * 0.14),
                        w: 0.88,
                        h: 0.12,
                      };
                      const gk = `${b.x.toFixed(2)}:${b.y.toFixed(2)}:${b.w.toFixed(2)}:${b.h.toFixed(2)}`;
                      const existing = groups.get(gk);
                      if (existing) existing.items.push(slot);
                      else groups.set(gk, { bounds: b, items: [slot] });
                    });

                    return Array.from(groups.entries()).map(([gk, group]) => {
                      const hasActive = group.items.some((s) => s.key.trim());
                      const allFilled =
                        hasActive &&
                        group.items.filter((s) => s.key.trim()).every((s) => Boolean(values.get(s.key.trim())?.trim()));
                      const isSelected = group.items.some((s) => s.id === selectedSlotId);
                      const isTable = group.items.some((s) => s.kind === 'table-cell');

                      const boxStyle = isSelected
                        ? 'border-amber-400 bg-amber-400/15 ring-2 ring-amber-400/35 z-20'
                        : allFilled
                          ? 'border-emerald-400/80 bg-emerald-500/15 hover:bg-emerald-500/22 z-10'
                          : hasActive
                            ? 'border-dashed border-cyan-400/80 bg-cyan-500/12 hover:bg-cyan-500/20 z-10'
                            : 'border-white/15 bg-white/[0.04] hover:bg-white/[0.08]';

                      // Merge multiple slots that belong to the same paragraph onto one inline row
                      const byPara = new Map<number, Slot[]>();
                      for (const s of group.items) {
                        const arr = byPara.get(s.paragraph) || [];
                        arr.push(s);
                        byPara.set(s.paragraph, arr);
                      }
                      const paraRows = Array.from(byPara.values());
                      const isCompactBox = group.bounds.h < 0.08;

                      return (
                        <button
                          key={gk}
                          type="button"
                          onClick={() => {
                            const first = group.items.find((s) => s.key.trim()) || group.items[0];
                            setSelectedSlotId(first.id);
                            if (!first.key.trim()) setRightTab('structure');
                          }}
                          style={{
                            left: `${group.bounds.x * 100}%`,
                            top: `${group.bounds.y * 100}%`,
                            width: `${group.bounds.w * 100}%`,
                            height: `${Math.max(0.055, group.bounds.h) * 100}%`,
                            minHeight: '22px',
                          }}
                          className={`absolute rounded-md border ${isCompactBox ? 'px-1.5 py-0 flex items-center' : 'p-1.5'} text-left overflow-hidden transition-all cursor-pointer ${boxStyle}`}
                        >
                          <div className="text-[10px] leading-tight text-slate-100 space-y-0.5 overflow-hidden w-full">
                            {isTable && (
                              <span className="inline-flex items-center gap-1 text-[9px] px-1.5 py-0.2 rounded bg-blue-500/25 text-blue-200 mb-0.5">
                                <Table2 size={9} /> 表格区域 ({group.items.length} 格)
                              </span>
                            )}
                            {paraRows.slice(0, 5).map((pSlots) => {
                              const anyFilled = pSlots.some((s) => s.key.trim() && values.get(s.key.trim())?.trim());
                              const anyKey = pSlots.some((s) => s.key.trim());
                              const display = pSlots
                                .map((s) => {
                                  const k = s.key.trim();
                                  const filledVal = k ? values.get(k)?.trim() : '';
                                  return previewFilled && filledVal ? filledVal : k ? `{{${k}}}` : s.sample;
                                })
                                .join('  ·  ');
                              return (
                                <div
                                  key={pSlots[0].id}
                                  className={`truncate ${
                                    previewFilled && anyFilled
                                      ? 'text-emerald-200 font-medium'
                                      : anyKey
                                        ? 'text-cyan-200 font-medium'
                                        : 'text-slate-300'
                                  }`}
                                >
                                  {display}
                                </div>
                              );
                            })}
                            {paraRows.length > 5 && (
                              <div className="text-[9px] text-slate-400">+{paraRows.length - 5} 更多项…</div>
                            )}
                          </div>
                        </button>
                      );
                    });
                  })()}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right: Field Review & Structure Mapping Panel */}
        <section className="w-full xl:w-[410px] shrink-0 bg-[#1e1e2e] flex flex-col min-h-0 max-h-[50vh] xl:max-h-none">
          {/* Tabs */}
          <div className="px-4 pt-3 pb-2 border-b border-white/10 space-y-2.5 shrink-0">
            <div className="grid grid-cols-2 gap-1.5 bg-[#181825] p-1 rounded-xl border border-white/10">
              <button
                type="button"
                onClick={() => setRightTab('fill')}
                className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-colors ${
                  rightTab === 'fill' ? 'bg-cyan-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                填充内容核对 ({filledCount}/{uniqueKeys.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('structure')}
                className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-colors ${
                  rightTab === 'structure' ? 'bg-cyan-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                模板位置解析 ({slots.length})
              </button>
            </div>

            {/* Progress bar + filters */}
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={scopeCurrentPage}
                  onChange={(e) => setScopeCurrentPage(e.target.checked)}
                  className="rounded border-slate-600 bg-[#181825] text-cyan-500"
                />
                仅看第 {activePage} 页
              </label>
              {rightTab === 'fill' && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyMissing}
                    onChange={(e) => setOnlyMissing(e.target.checked)}
                    className="rounded border-slate-600 bg-[#181825] text-cyan-500"
                  />
                  仅看未填 ({missingKeys.length})
                </label>
              )}
            </div>
          </div>

          {/* Scrollable List */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {!template ? (
              <p className="text-xs text-slate-500 text-center py-8">加载模板后将在此展示解析出的全部字段与位置。</p>
            ) : rightTab === 'fill' ? (
              visibleKeys.length === 0 ? (
                <div className="text-center py-8 space-y-2">
                  <p className="text-xs text-slate-400">
                    {uniqueKeys.length === 0
                      ? '当前模板尚未标记填充字段。'
                      : '当前筛选条件下没有待核对字段。'}
                  </p>
                  {uniqueKeys.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setRightTab('structure')}
                      className="text-xs text-cyan-300 hover:underline"
                    >
                      切换到「模板位置解析」查看或点击 AI 自动解析 →
                    </button>
                  )}
                </div>
              ) : (
                visibleKeys.map((k) => {
                  const matchedSlots = activeSlots.filter((s) => s.key === k);
                  const pages = [...new Set(matchedSlots.map((s) => s.page))];
                  const val = values.get(k) || '';
                  const isMulti = matchedSlots.some((s) => s.multiline) || val.length > 42 || val.includes('\n');
                  const isFocused = matchedSlots.some((s) => s.id === selectedSlotId);
                  const hint = matchedSlots.find((s) => s.hint)?.hint;

                  return (
                    <div
                      key={k}
                      onClick={() => {
                        if (matchedSlots[0]) {
                          setActivePage(matchedSlots[0].page);
                          setSelectedSlotId(matchedSlots[0].id);
                        }
                      }}
                      className={`rounded-xl p-3 border transition-colors space-y-1.5 ${
                        isFocused
                          ? 'bg-cyan-500/10 border-cyan-400/60'
                          : val.trim()
                            ? 'bg-black/20 border-emerald-500/25'
                            : 'bg-black/20 border-white/10'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-100">{k}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 text-slate-400 shrink-0">
                          第 {pages.join('、')} 页
                        </span>
                      </div>
                      {hint && <p className="text-[11px] text-slate-400">{hint}</p>}
                      {isMulti ? (
                        <textarea
                          rows={3}
                          value={val}
                          placeholder="待补充（可多行输入）"
                          onChange={(e) => setValues(new Map(values).set(k, e.target.value))}
                          className="w-full rounded-lg bg-[#181825] border border-white/10 px-2.5 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 resize-y"
                        />
                      ) : (
                        <input
                          value={val}
                          placeholder="待补充"
                          onChange={(e) => setValues(new Map(values).set(k, e.target.value))}
                          className="w-full rounded-lg bg-[#181825] border border-white/10 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                        />
                      )}
                    </div>
                  );
                })
              )
            ) : (
              visibleStructureSlots.map((slot) => {
                const isFocused = slot.id === selectedSlotId;
                const badgeText =
                  slot.kind === 'marker'
                    ? '{{标记}}'
                    : slot.kind === 'table-cell'
                      ? `表格 R${slot.tableInfo?.row}C${slot.tableInfo?.col}`
                      : slot.kind === 'placeholder'
                        ? `占位符·${slot.placeholderType || '正文'}`
                        : '文本框';

                return (
                  <div
                    key={slot.id}
                    onClick={() => {
                      setActivePage(slot.page);
                      setSelectedSlotId(slot.id);
                    }}
                    className={`rounded-xl p-3 border space-y-1.5 transition-colors ${
                      isFocused
                        ? 'bg-amber-400/10 border-amber-400/60'
                        : slot.key.trim()
                          ? 'bg-cyan-500/8 border-cyan-400/30'
                          : 'bg-black/20 border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-300 font-medium">
                        第 {slot.page} 页 · {badgeText}
                      </span>
                      {slot.key.trim() && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSlots((prev) => prev.map((it) => (it.id === slot.id ? { ...it, key: '' } : it)));
                          }}
                          className="text-[10px] text-slate-400 hover:text-rose-300"
                        >
                          保留原文
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 break-all line-clamp-2" title={slot.sample}>
                      原文：{slot.sample}
                    </p>
                    <input
                      value={slot.key}
                      placeholder="输入字段名以替换此处（留空则保留原模板文字）"
                      onChange={(e) => {
                        const val = e.target.value.replace(/[{}]/g, '');
                        setSlots((prev) => prev.map((it) => (it.id === slot.id ? { ...it, key: val } : it)));
                      }}
                      className="w-full rounded-lg bg-[#181825] border border-white/10 px-2.5 py-1.5 text-xs text-cyan-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                );
              })
            )}
          </div>

          {/* Sticky Export Footer */}
          {template && (
            <div className="p-4 border-t border-white/10 bg-[#181825]/70 space-y-2.5 shrink-0">
              {uniqueKeys.length > 0 && (
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">
                    已填充 <strong className="text-emerald-300">{filledCount}</strong> / {uniqueKeys.length} 个字段
                  </span>
                  {missingKeys.length > 0 && (
                    <span className="text-amber-300">空缺 {missingKeys.length} 项将标为「待补充」</span>
                  )}
                </div>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!!busy || !uniqueKeys.length}
                  onClick={() => handleExport(true)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs bg-white/8 hover:bg-white/15 border border-white/10 text-slate-200 disabled:opacity-40"
                  title="把当前识别的字段写成 {{字段名}} 保存为新模板"
                >
                  <Save size={14} />
                  保存标记模板
                </button>
                <button
                  type="button"
                  disabled={!!busy || !uniqueKeys.length || filledCount === 0}
                  onClick={() => handleExport(false)}
                  className="flex-[1.4] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40 shadow-sm"
                >
                  <Download size={14} />
                  下载填充后的 PPT
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
