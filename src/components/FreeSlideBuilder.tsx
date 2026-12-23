import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileText,
  GitBranch,
  LayoutGrid,
  Loader2,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  Wand2,
  X,
  BarChart3,
  Shapes,
} from 'lucide-react';
import {
  buildDeckGenerationPrompt,
  buildSingleSlidePrompt,
  convertSlideLayout,
  createStarterDeck,
  DeckSpec,
  downloadHtml,
  downloadSlides,
  LAYOUT_META,
  markdownToFlexibleDeck,
  parseDeckFromOutput,
  parseSingleSlideFromOutput,
  renderDeck,
  SlideLayout,
  SlideSpec,
  SlideStyle,
  themes,
} from '../slides';
import { ICON_LIBRARY, ICON_NAMES, IconName } from '../slideIcons';
import SlideCanvas from './SlideCanvas';
import { extract } from './TemplateFill';

interface SkillProfile {
  name: string;
  style: string;
  instructions: string;
}

interface FreeSlideBuilderProps {
  initialTitle?: string;
  initialText?: string;
  initialFiles?: File[];
}

const EDITABLE_LAYOUTS: SlideLayout[] = [
  'cover',
  'agenda',
  'cards',
  'flowchart',
  'table',
  'metrics',
  'comparison',
  'timeline',
  'split',
  'summary',
];

const STYLE_OPTIONS: { id: SlideStyle; label: string }[] = [
  { id: 'modern', label: '商务现代' },
  { id: 'magazine', label: '杂志叙事' },
  { id: 'swiss', label: '瑞士极简' },
];

export default function FreeSlideBuilder({
  initialTitle = '',
  initialText = '',
  initialFiles = [],
}: FreeSlideBuilderProps) {
  const [topic, setTopic] = useState(initialTitle);
  const [description, setDescription] = useState('');
  const [sourceText, setSourceText] = useState(initialText);
  const [materials, setMaterials] = useState<File[]>(initialFiles);
  const [audience, setAudience] = useState('');
  const [pageCount, setPageCount] = useState(8);
  const [theme, setTheme] = useState(themes[0]);
  const [style, setStyle] = useState<SlideStyle>('modern');
  const [profiles, setProfiles] = useState<SkillProfile[]>([]);
  const [selectedSkillName, setSelectedSkillName] = useState('');
  const [preferElements, setPreferElements] = useState({
    icons: true,
    flowchart: true,
    table: true,
    metrics: true,
  });

  const [deck, setDeck] = useState<DeckSpec>(() =>
    initialText.trim() ? markdownToFlexibleDeck(initialText, initialTitle || '演示文稿') : createStarterDeck(),
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [showInspector, setShowInspector] = useState(true);
  const [showSourcePaste, setShowSourcePaste] = useState(Boolean(initialText.trim()));
  const [slideAiPrompt, setSlideAiPrompt] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch('/api/slides/skills')
      .then((r) => r.json())
      .then((items) => {
        if (Array.isArray(items)) setProfiles(items);
      })
      .catch(() => {});
    return () => abortRef.current?.abort();
  }, []);

  const selectedSkill = profiles.find((p) => p.name === selectedSkillName);
  const effectiveStyle: SlideStyle =
    selectedSkill?.style === 'magazine' || selectedSkill?.style === 'swiss'
      ? selectedSkill.style
      : style;

  const renderedSlides = useMemo(
    () => renderDeck(deck, theme, effectiveStyle),
    [deck, theme, effectiveStyle],
  );

  const safeIndex = Math.min(activeIndex, Math.max(0, deck.slides.length - 1));
  const currentSpec = deck.slides[safeIndex];
  const currentRendered = renderedSlides[safeIndex];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') setActiveIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setActiveIndex((i) => Math.min(deck.slides.length - 1, i + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deck.slides.length]);

  const updateCurrentSlide = (updater: (slide: SlideSpec) => SlideSpec) => {
    setDeck((prev) => ({
      ...prev,
      slides: prev.slides.map((s, idx) => (idx === safeIndex ? updater(s) : s)),
    }));
  };

  const addNewSlide = (layout: SlideLayout = 'cards') => {
    const blank = convertSlideLayout(
      {
        id: `slide_${Date.now()}`,
        layout: 'cards',
        title: `新页面 · ${LAYOUT_META[layout].label}`,
        subtitle: '点击右侧属性面板编辑内容',
        cards: [
          { icon: 'target', title: '核心要点 1', body: '在此输入该模块的精炼说明。' },
          { icon: 'layers', title: '核心要点 2', body: '支持切换流程图、表格、指标图等多种版式。' },
          { icon: 'lightbulb', title: '核心要点 3', body: '也可使用右侧 AI 重绘当前页快速生成。' },
        ],
      },
      layout,
    );
    setDeck((prev) => {
      const next = [...prev.slides];
      next.splice(safeIndex + 1, 0, blank);
      return { ...prev, slides: next };
    });
    setActiveIndex(safeIndex + 1);
  };

  const duplicateCurrentSlide = () => {
    if (!currentSpec) return;
    const copy: SlideSpec = JSON.parse(JSON.stringify(currentSpec));
    copy.id = `slide_${Date.now()}`;
    setDeck((prev) => {
      const next = [...prev.slides];
      next.splice(safeIndex + 1, 0, copy);
      return { ...prev, slides: next };
    });
    setActiveIndex(safeIndex + 1);
  };

  const deleteCurrentSlide = () => {
    if (deck.slides.length <= 1) return;
    setDeck((prev) => ({
      ...prev,
      slides: prev.slides.filter((_, idx) => idx !== safeIndex),
    }));
    setActiveIndex(Math.max(0, safeIndex - 1));
  };

  const moveCurrentSlide = (delta: -1 | 1) => {
    const target = safeIndex + delta;
    if (target < 0 || target >= deck.slides.length) return;
    setDeck((prev) => {
      const next = [...prev.slides];
      const [item] = next.splice(safeIndex, 1);
      next.splice(target, 0, item);
      return { ...prev, slides: next };
    });
    setActiveIndex(target);
  };

  async function handleGenerateDeck() {
    if (!topic.trim() && !description.trim() && !sourceText.trim() && !materials.length) {
      setError('请至少填写主题/描述，或上传参考材料。');
      return;
    }
    setError('');
    setNotice('');
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const parts: string[] = [];
      if (sourceText.trim()) parts.push(sourceText.trim());
      for (const file of materials) {
        setBusy(`正在提取材料：${file.name}…`);
        const extracted = await extract(file, controller.signal);
        parts.push(`【文件：${file.name}】\n${extracted}`);
      }
      const combinedSources = parts.join('\n\n---\n\n');
      if (combinedSources.length > 48000) {
        setError('参考材料总字数超过 48,000 字，请精简材料后重试。');
        return;
      }

      setBusy('AI 正在规划灵活版式（图标 / 流程图 / 表格 / 图表）…');
      const messages = buildDeckGenerationPrompt({
        topic: topic.trim() || materials[0]?.name.replace(/\.[^.]+$/, '') || '综合业务汇报',
        description:
          description.trim() || '根据材料内容自动规划清晰的汇报结构，灵活运用图标、流程图、表格与指标图表。',
        audience: audience.trim(),
        pageCount,
        skillInstructions: selectedSkill?.instructions,
        preferElements,
        sourcesText: combinedSources || '（无额外文档，请围绕主题与描述进行结构化提炼）',
      });

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          stream: false,
          temperature: 0.35,
          max_tokens: 4800,
          messages,
        }),
      });
      if (!response.ok) throw new Error(`模型服务返回异常 (${response.status})`);
      const data = await response.json();
      const rawContent = data?.choices?.[0]?.message?.content || '';
      if (!rawContent.trim()) throw new Error('模型未返回内容');

      const parsed = parseDeckFromOutput(rawContent, topic.trim() || '演示文稿');
      setDeck(parsed);
      if (!topic.trim() && parsed.title) setTopic(parsed.title);
      setActiveIndex(0);
      setNotice(`已生成 ${parsed.slides.length} 页灵活排版演示文稿，可在中间预览或右侧微调每一页。`);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || 'AI 生成失败，请检查模型连接状态。你也可以直接点击下方「按文本快速排版」本地生成。');
      }
    } finally {
      setBusy('');
    }
  }

  async function handleAiRefineSlide() {
    if (!currentSpec || !slideAiPrompt.trim()) return;
    setError('');
    setNotice('');
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy('AI 正在重绘当前页…');
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          stream: false,
          temperature: 0.3,
          max_tokens: 2000,
          messages: buildSingleSlidePrompt(currentSpec, slideAiPrompt.trim(), deck.title),
        }),
      });
      if (!response.ok) throw new Error(`请求失败 (${response.status})`);
      const data = await response.json();
      const raw = data?.choices?.[0]?.message?.content || '';
      const updated = parseSingleSlideFromOutput(raw, currentSpec);
      updateCurrentSlide(() => updated);
      setSlideAiPrompt('');
      setNotice(`已按指令更新第 ${safeIndex + 1} 页（版式：${LAYOUT_META[updated.layout].label}）。`);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || '单页重绘失败，请检查模型连接。');
      }
    } finally {
      setBusy('');
    }
  }

  function handleQuickLocalBuild() {
    const raw = [topic ? `# ${topic}` : '', description, sourceText].filter(Boolean).join('\n\n');
    if (!raw.trim()) {
      setDeck(createStarterDeck());
      setActiveIndex(0);
      setNotice('已载入多元素示例文稿。');
      return;
    }
    const parsed = markdownToFlexibleDeck(raw, topic.trim() || '演示文稿');
    setDeck(parsed);
    setActiveIndex(0);
    setNotice(`已在本地快速解析并生成 ${parsed.slides.length} 页演示文稿（无需等待模型）。`);
  }

  async function handleExportPptx() {
    setBusy('正在导出原生可编辑 .pptx…');
    setError('');
    try {
      await downloadSlides(renderedSlides, deck.title || topic || '演示文稿');
      setNotice('已开始下载 .pptx 文件（含原生表格、流程图形状与高清图标）。');
    } catch {
      setError('导出 .pptx 失败，请检查浏览器下载设置后重试。');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden bg-[#181825] text-slate-100">
      {/* ==================== LEFT PANEL: INPUTS & GENERATION ==================== */}
      <aside className="w-full lg:w-[340px] shrink-0 border-b lg:border-b-0 lg:border-r border-white/10 bg-[#1e1e2e] flex flex-col min-h-0 max-h-[42vh] lg:max-h-none">
        <div className="p-4 overflow-y-auto space-y-4 flex-1">
          <div>
            <label className="text-xs font-medium text-slate-300 block mb-1.5">演示主题</label>
            <input
              value={topic}
              disabled={!!busy}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="例如：2026 设备选型评审与风险复盘"
              className="w-full rounded-xl bg-[#181825] border border-white/10 px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-slate-300 block mb-1.5">
              内容与排版描述
              <span className="text-slate-500 font-normal ml-1">（可指定需要哪些元素）</span>
            </label>
            <textarea
              value={description}
              disabled={!!busy}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="例如：面向管理层汇报，先展示核心预算与指标，再用表格对比各厂商参数、用流程图画出验证与导入步骤，最后给出行动建议。"
              className="w-full rounded-xl bg-[#181825] border border-white/10 px-3 py-2 text-xs leading-relaxed text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 resize-none"
            />
          </div>

          {/* Materials upload */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">参考材料</span>
              <button
                type="button"
                onClick={() => setShowSourcePaste((v) => !v)}
                className="text-[11px] text-cyan-300 hover:text-cyan-200"
              >
                {showSourcePaste ? '收起文本粘贴' : '+ 粘贴文本材料'}
              </button>
            </div>
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (busy) return;
                const dropped = Array.from(e.dataTransfer.files || []);
                if (dropped.length) setMaterials((prev) => [...prev, ...dropped]);
              }}
              className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-600 hover:border-cyan-400/70 bg-[#181825]/70 px-3 py-3 cursor-pointer transition-colors"
            >
              <Upload size={16} className="text-cyan-400" />
              <span className="text-xs text-slate-300">点击或拖拽上传材料文件</span>
              <span className="text-[10px] text-slate-500">支持 PDF / Word / Excel / PPT / Markdown / TXT</span>
              <input
                hidden
                type="file"
                multiple
                disabled={!!busy}
                accept=".txt,.md,.csv,.json,.pdf,.docx,.pptx,.xlsx"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  if (files.length) setMaterials((prev) => [...prev, ...files]);
                  e.target.value = '';
                }}
              />
            </label>

            {materials.length > 0 && (
              <div className="space-y-1">
                {materials.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <FileText size={13} className="text-cyan-400 shrink-0" />
                      <span className="truncate text-slate-200" title={file.name}>
                        {file.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => setMaterials((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-rose-400 shrink-0"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {showSourcePaste && (
              <textarea
                value={sourceText}
                disabled={!!busy}
                onChange={(e) => setSourceText(e.target.value)}
                rows={4}
                placeholder="粘贴原始文档正文、数据表格或 Markdown 大纲…"
                className="w-full rounded-xl bg-[#181825] border border-white/10 px-3 py-2 text-xs leading-relaxed text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-500 resize-y"
              />
            )}
          </div>

          {/* Visual Element Preferences */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-slate-300 block">优先穿插的视觉元素</span>
            <div className="grid grid-cols-2 gap-1.5">
              {[
                { key: 'icons' as const, label: '语义图标卡片', Icon: Shapes },
                { key: 'flowchart' as const, label: '流程图/步骤', Icon: GitBranch },
                { key: 'table' as const, label: '对比数据表', Icon: Table2 },
                { key: 'metrics' as const, label: 'KPI与条形图', Icon: BarChart3 },
              ].map(({ key, label, Icon }) => {
                const active = preferElements[key];
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!!busy}
                    onClick={() => setPreferElements((p) => ({ ...p, [key]: !p[key] }))}
                    className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs border transition-colors ${
                      active
                        ? 'bg-cyan-500/15 border-cyan-400/50 text-cyan-200'
                        : 'bg-[#181825] border-white/10 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon size={13} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Style / Page count / Audience */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">预计页数</label>
              <select
                value={pageCount}
                disabled={!!busy}
                onChange={(e) => setPageCount(Number(e.target.value))}
                className="w-full rounded-lg bg-[#181825] border border-white/10 px-2.5 py-2 text-xs text-slate-200"
              >
                {[5, 6, 8, 10, 12, 15].map((n) => (
                  <option key={n} value={n}>
                    约 {n} 页
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">排版风格</label>
              <select
                value={selectedSkillName ? `skill:${selectedSkillName}` : `style:${style}`}
                disabled={!!busy}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.startsWith('skill:')) {
                    setSelectedSkillName(val.slice(6));
                  } else {
                    setSelectedSkillName('');
                    setStyle(val.slice(6) as SlideStyle);
                  }
                }}
                className="w-full rounded-lg bg-[#181825] border border-white/10 px-2.5 py-2 text-xs text-slate-200"
              >
                {STYLE_OPTIONS.map((s) => (
                  <option key={s.id} value={`style:${s.id}`}>
                    {s.label}
                  </option>
                ))}
                {profiles.map((p) => (
                  <option key={p.name} value={`skill:${p.name}`}>
                    Skill · {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <input
            value={audience}
            disabled={!!busy}
            onChange={(e) => setAudience(e.target.value)}
            placeholder="目标听众（可选，如：技术评审委员会 / 客户高管）"
            className="w-full rounded-lg bg-[#181825] border border-white/10 px-3 py-2 text-xs text-slate-200 placeholder-slate-500"
          />

          {error && (
            <div role="alert" className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200 leading-relaxed">
              {error}
            </div>
          )}
          {notice && !error && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-2.5 text-xs text-emerald-200 leading-relaxed">
              {notice}
            </div>
          )}
        </div>

        {/* Sticky action buttons */}
        <div className="p-4 border-t border-white/10 bg-[#181825]/60 space-y-2 shrink-0">
          {busy ? (
            <div className="flex gap-2">
              <div className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-cyan-600/30 border border-cyan-400/30 py-2.5 px-3 text-xs text-cyan-100">
                <Loader2 size={15} className="animate-spin shrink-0" />
                <span className="truncate">{busy}</span>
              </div>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="px-3 rounded-xl bg-white/10 hover:bg-rose-500/30 text-xs text-slate-200"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleGenerateDeck}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-medium py-2.5 px-4 text-sm shadow-lg shadow-cyan-950/40 transition-all"
            >
              <Sparkles size={16} />
              AI 智能生成灵活排版 PPT
            </button>
          )}
          <div className="flex items-center justify-between text-[11px] text-slate-400 pt-0.5">
            <button
              type="button"
              disabled={!!busy}
              onClick={handleQuickLocalBuild}
              className="hover:text-cyan-300 transition-colors"
            >
              按当前文本本地快排
            </button>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => {
                setDeck(createStarterDeck());
                setActiveIndex(0);
                setNotice('已重置为多元素排版示例。');
              }}
              className="hover:text-slate-200 transition-colors"
            >
              查看排版示例
            </button>
          </div>
        </div>
      </aside>

      {/* ==================== CENTER STAGE: PREVIEW + FILMSTRIP ==================== */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-[#141521]">
        {/* Stage Toolbar */}
        <div className="px-4 py-2.5 border-b border-white/10 bg-[#1b1c2c] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1 flex-wrap">
            <span className="text-[11px] text-slate-400 mr-0.5">配色：</span>
            {themes.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTheme(t)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] border transition-all ${
                  theme.id === t.id
                    ? 'border-white bg-white/15 text-white font-medium'
                    : 'border-white/10 bg-black/20 text-slate-300 hover:border-white/30'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full border border-white/40"
                  style={{ background: '#' + t.accent }}
                />
                {t.name}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowInspector((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition-colors ${
                showInspector
                  ? 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200'
                  : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
              }`}
            >
              <SlidersHorizontal size={13} />
              编辑面板
            </button>
            <button
              type="button"
              disabled={!!busy || !renderedSlides.length}
              onClick={() => downloadHtml(renderedSlides, deck.title || topic || '演示文稿')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 disabled:opacity-40"
            >
              <FileCode2 size={13} />
              导出 .html
            </button>
            <button
              type="button"
              disabled={!!busy || !renderedSlides.length}
              onClick={handleExportPptx}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40 shadow-sm"
            >
              <Download size={13} />
              导出 .pptx
            </button>
          </div>
        </div>

        {/* Main 16:9 Slide Canvas */}
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-4 md:p-6 overflow-auto">
          {currentRendered && (
            <div className="w-full max-w-[920px] space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-400 px-1">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 font-medium">
                    第 {safeIndex + 1} / {deck.slides.length} 页
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-white/5 text-slate-300">
                    {LAYOUT_META[currentSpec.layout].label}
                  </span>
                  <span className="truncate max-w-[260px] text-slate-400">{currentSpec.title}</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safeIndex === 0}
                    onClick={() => moveCurrentSlide(-1)}
                    className="px-2 py-1 rounded hover:bg-white/10 disabled:opacity-30"
                    title="左移此页"
                  >
                    前移
                  </button>
                  <button
                    type="button"
                    disabled={safeIndex >= deck.slides.length - 1}
                    onClick={() => moveCurrentSlide(1)}
                    className="px-2 py-1 rounded hover:bg-white/10 disabled:opacity-30"
                    title="右移此页"
                  >
                    后移
                  </button>
                  <button
                    type="button"
                    onClick={duplicateCurrentSlide}
                    className="p-1.5 rounded hover:bg-white/10 text-slate-300"
                    title="复制当前页"
                  >
                    <Copy size={13} />
                  </button>
                  <button
                    type="button"
                    disabled={deck.slides.length <= 1}
                    onClick={deleteCurrentSlide}
                    className="p-1.5 rounded hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 disabled:opacity-30"
                    title="删除当前页"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div className="relative group">
                <div className="rounded-xl overflow-hidden shadow-2xl shadow-black/60 ring-1 ring-white/15">
                  <SlideCanvas slide={currentRendered} />
                </div>
                <button
                  type="button"
                  aria-label="上一页"
                  disabled={safeIndex === 0}
                  onClick={() => setActiveIndex(Math.max(0, safeIndex - 1))}
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/55 hover:bg-black/80 text-white opacity-0 group-hover:opacity-100 disabled:opacity-0 transition-opacity"
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  type="button"
                  aria-label="下一页"
                  disabled={safeIndex >= deck.slides.length - 1}
                  onClick={() => setActiveIndex(Math.min(deck.slides.length - 1, safeIndex + 1))}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/55 hover:bg-black/80 text-white opacity-0 group-hover:opacity-100 disabled:opacity-0 transition-opacity"
                >
                  <ChevronRight size={18} />
                </button>
              </div>

              {currentSpec.notes && (
                <div className="rounded-lg bg-white/[0.04] border border-white/10 px-3.5 py-2 text-xs text-slate-300 leading-relaxed">
                  <span className="text-cyan-300 font-medium mr-2">演讲备注</span>
                  {currentSpec.notes}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Thumbnail Filmstrip */}
        <div className="border-t border-white/10 bg-[#181825] px-4 py-2.5 shrink-0">
          <div className="flex items-center gap-3 overflow-x-auto pb-1">
            {renderedSlides.map((slide, idx) => (
              <button
                key={slide.id}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={`shrink-0 w-36 text-left rounded-lg overflow-hidden border transition-all ${
                  idx === safeIndex
                    ? 'border-cyan-400 ring-2 ring-cyan-400/30 bg-cyan-500/10'
                    : 'border-white/10 hover:border-white/30 bg-black/20 opacity-80 hover:opacity-100'
                }`}
              >
                <div className="pointer-events-none">
                  <SlideCanvas slide={slide} />
                </div>
                <div className="px-2 py-1 flex items-center justify-between text-[10px] text-slate-300 bg-[#1e1e2e]">
                  <span className="truncate font-medium">
                    {idx + 1}. {LAYOUT_META[slide.layout].label}
                  </span>
                </div>
              </button>
            ))}

            <button
              type="button"
              onClick={() => addNewSlide('cards')}
              className="shrink-0 w-24 h-[98px] rounded-lg border border-dashed border-slate-600 hover:border-cyan-400 text-slate-400 hover:text-cyan-300 flex flex-col items-center justify-center gap-1.5 text-xs transition-colors"
            >
              <Plus size={18} />
              <span>新增页面</span>
            </button>
          </div>
        </div>
      </main>

      {/* ==================== RIGHT PANEL: SLIDE INSPECTOR & EDITOR ==================== */}
      {showInspector && currentSpec && (
        <aside className="w-full lg:w-[330px] shrink-0 border-t lg:border-t-0 lg:border-l border-white/10 bg-[#1e1e2e] flex flex-col min-h-0 max-h-[45vh] lg:max-h-none">
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <LayoutGrid size={14} className="text-cyan-400" />
              第 {safeIndex + 1} 页版式与内容
            </div>
            <button
              type="button"
              onClick={() => setShowInspector(false)}
              className="text-slate-400 hover:text-white"
            >
              <X size={15} />
            </button>
          </div>

          <div className="p-4 overflow-y-auto space-y-4 flex-1 text-xs">
            {/* AI refine single slide */}
            <div className="rounded-xl bg-cyan-500/5 border border-cyan-400/20 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-cyan-300 font-medium">
                <Wand2 size={13} />
                AI 单页重排 / 改写
              </div>
              <div className="flex gap-1.5">
                <input
                  value={slideAiPrompt}
                  disabled={!!busy}
                  onChange={(e) => setSlideAiPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAiRefineSlide();
                  }}
                  placeholder="如：改成4步流程图 / 转为表格"
                  className="flex-1 min-w-0 rounded-lg bg-[#181825] border border-white/10 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500"
                />
                <button
                  type="button"
                  disabled={!!busy || !slideAiPrompt.trim()}
                  onClick={handleAiRefineSlide}
                  className="px-2.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-40 shrink-0"
                >
                  <RefreshCw size={13} className={busy ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>

            {/* Layout Switcher */}
            <div>
              <span className="text-[11px] font-medium text-slate-400 block mb-1.5">一键切换版式</span>
              <div className="grid grid-cols-2 gap-1.5">
                {EDITABLE_LAYOUTS.map((layout) => (
                  <button
                    key={layout}
                    type="button"
                    onClick={() => updateCurrentSlide((s) => convertSlideLayout(s, layout))}
                    className={`px-2.5 py-1.5 rounded-lg text-left border transition-colors ${
                      currentSpec.layout === layout
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100 font-medium'
                        : 'bg-[#181825] border-white/10 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    {LAYOUT_META[layout].label}
                  </button>
                ))}
              </div>
            </div>

            {/* Base text fields */}
            <div className="space-y-2.5">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">页面标题</label>
                <input
                  value={currentSpec.title}
                  onChange={(e) => updateCurrentSlide((s) => ({ ...s, title: e.target.value }))}
                  className="w-full rounded-lg bg-[#181825] border border-white/10 px-2.5 py-1.5 text-slate-100"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">副标题 / 眉标</label>
                <input
                  value={currentSpec.subtitle || ''}
                  onChange={(e) => updateCurrentSlide((s) => ({ ...s, subtitle: e.target.value }))}
                  placeholder="可选副标题说明"
                  className="w-full rounded-lg bg-[#181825] border border-white/10 px-2.5 py-1.5 text-slate-100"
                />
              </div>
              {currentSpec.layout !== 'cover' && (
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">底部结论横条（可选）</label>
                  <input
                    value={currentSpec.takeaway || ''}
                    onChange={(e) => updateCurrentSlide((s) => ({ ...s, takeaway: e.target.value }))}
                    placeholder="一句话提炼本页核心结论"
                    className="w-full rounded-lg bg-[#181825] border border-white/10 px-2.5 py-1.5 text-slate-100"
                  />
                </div>
              )}
            </div>

            {/* Layout-specific editors */}
            {(currentSpec.layout === 'cards' ||
              currentSpec.layout === 'agenda' ||
              currentSpec.layout === 'split' ||
              currentSpec.layout === 'summary') && (
              <div className="space-y-2.5">
                {(currentSpec.layout === 'split' || currentSpec.layout === 'summary') && (
                  <div className="rounded-lg bg-black/20 border border-white/10 p-2.5 space-y-2">
                    <span className="text-[11px] font-medium text-cyan-300">核心结论 / 洞察卡</span>
                    <input
                      value={currentSpec.callout?.label || ''}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          callout: { text: s.callout?.text || '', ...s.callout, label: e.target.value },
                        }))
                      }
                      placeholder="标签（如：核心结论）"
                      className="w-full rounded bg-[#181825] border border-white/10 px-2 py-1"
                    />
                    <textarea
                      rows={2}
                      value={currentSpec.callout?.text || ''}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          callout: { ...s.callout, text: e.target.value },
                        }))
                      }
                      placeholder="核心洞察或总结结论"
                      className="w-full rounded bg-[#181825] border border-white/10 px-2 py-1 resize-none"
                    />
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300">
                    卡片项（{currentSpec.cards?.length || 0}）
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateCurrentSlide((s) => ({
                        ...s,
                        cards: [
                          ...(s.cards || []),
                          { icon: 'lightbulb' as IconName, title: '新要点', body: '请输入要点说明' },
                        ].slice(0, 6),
                      }))
                    }
                    className="text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1"
                  >
                    <Plus size={12} /> 添加
                  </button>
                </div>

                {(currentSpec.cards || []).map((card, ci) => (
                  <div key={ci} className="rounded-lg bg-black/20 border border-white/10 p-2.5 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <select
                        value={card.icon || 'target'}
                        onChange={(e) =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            cards: (s.cards || []).map((c, idx) =>
                              idx === ci ? { ...c, icon: e.target.value as IconName } : c,
                            ),
                          }))
                        }
                        className="rounded bg-[#181825] border border-white/10 px-1.5 py-1 text-[11px]"
                      >
                        {ICON_NAMES.map((n) => (
                          <option key={n} value={n}>
                            {ICON_LIBRARY[n].label}
                          </option>
                        ))}
                      </select>
                      <input
                        value={card.title}
                        onChange={(e) =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            cards: (s.cards || []).map((c, idx) =>
                              idx === ci ? { ...c, title: e.target.value } : c,
                            ),
                          }))
                        }
                        className="flex-1 min-w-0 rounded bg-[#181825] border border-white/10 px-2 py-1"
                        placeholder="标题"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            cards: (s.cards || []).filter((_, idx) => idx !== ci),
                          }))
                        }
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={card.body}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          cards: (s.cards || []).map((c, idx) =>
                            idx === ci ? { ...c, body: e.target.value } : c,
                          ),
                        }))
                      }
                      className="w-full rounded bg-[#181825] border border-white/10 px-2 py-1 resize-none"
                      placeholder="正文说明"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Flowchart Steps Editor */}
            {currentSpec.layout === 'flowchart' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300">
                    流程节点（{currentSpec.steps?.length || 0}）
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateCurrentSlide((s) => ({
                        ...s,
                        steps: [
                          ...(s.steps || []),
                          { icon: 'arrow' as IconName, title: '新步骤', desc: '说明此环节关键动作', kind: 'step' as const },
                        ].slice(0, 8),
                      }))
                    }
                    className="text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1"
                  >
                    <Plus size={12} /> 添加步骤
                  </button>
                </div>
                {(currentSpec.steps || []).map((step, si) => (
                  <div key={si} className="rounded-lg bg-black/20 border border-white/10 p-2.5 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <select
                        value={step.kind || 'step'}
                        onChange={(e) =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            steps: (s.steps || []).map((st, idx) =>
                              idx === si ? { ...st, kind: e.target.value as any } : st,
                            ),
                          }))
                        }
                        className="rounded bg-[#181825] border border-white/10 px-1.5 py-1 text-[11px]"
                      >
                        <option value="step">步骤</option>
                        <option value="decision">判定</option>
                        <option value="highlight">终点</option>
                      </select>
                      <input
                        value={step.title}
                        onChange={(e) =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            steps: (s.steps || []).map((st, idx) =>
                              idx === si ? { ...st, title: e.target.value } : st,
                            ),
                          }))
                        }
                        className="flex-1 min-w-0 rounded bg-[#181825] border border-white/10 px-2 py-1"
                        placeholder="节点标题"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            steps: (s.steps || []).filter((_, idx) => idx !== si),
                          }))
                        }
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <input
                      value={step.desc || ''}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          steps: (s.steps || []).map((st, idx) =>
                            idx === si ? { ...st, desc: e.target.value } : st,
                          ),
                        }))
                      }
                      className="w-full rounded bg-[#181825] border border-white/10 px-2 py-1"
                      placeholder="步骤描述"
                    />
                    <input
                      value={step.tag || ''}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          steps: (s.steps || []).map((st, idx) =>
                            idx === si ? { ...st, tag: e.target.value } : st,
                          ),
                        }))
                      }
                      className="w-full rounded bg-[#181825] border border-white/10 px-2 py-1 text-[11px]"
                      placeholder="底部标签（可选，如：第 1 周 / 关键门禁）"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Table Editor */}
            {currentSpec.layout === 'table' && currentSpec.table && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300">表格数据</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentSlide((s) => {
                          if (!s.table) return s;
                          return {
                            ...s,
                            table: {
                              ...s.table,
                              headers: [...s.table.headers, `列${s.table.headers.length + 1}`],
                              rows: s.table.rows.map((r) => [...r, '']),
                            },
                          };
                        })
                      }
                      className="text-cyan-300 hover:text-cyan-200"
                    >
                      + 列
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentSlide((s) => {
                          if (!s.table) return s;
                          return {
                            ...s,
                            table: {
                              ...s.table,
                              rows: [...s.table.rows, s.table.headers.map(() => '')],
                            },
                          };
                        })
                      }
                      className="text-cyan-300 hover:text-cyan-200"
                    >
                      + 行
                    </button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${currentSpec.table.headers.length}, minmax(0, 1fr))` }}>
                    {currentSpec.table.headers.map((h, ci) => (
                      <input
                        key={ci}
                        value={h}
                        onChange={(e) =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            table: s.table
                              ? { ...s.table, headers: s.table.headers.map((v, i) => (i === ci ? e.target.value : v)) }
                              : undefined,
                          }))
                        }
                        className="rounded bg-cyan-950/50 border border-cyan-500/30 px-1.5 py-1 text-[11px] font-semibold"
                      />
                    ))}
                  </div>
                  {currentSpec.table.rows.map((row, ri) => (
                    <div key={ri} className="flex items-center gap-1">
                      <div
                        className="grid gap-1 flex-1"
                        style={{ gridTemplateColumns: `repeat(${currentSpec.table!.headers.length}, minmax(0, 1fr))` }}
                      >
                        {currentSpec.table!.headers.map((_, ci) => (
                          <input
                            key={ci}
                            value={row[ci] || ''}
                            onChange={(e) =>
                              updateCurrentSlide((s) => ({
                                ...s,
                                table: s.table
                                  ? {
                                      ...s.table,
                                      rows: s.table.rows.map((r, rIdx) =>
                                        rIdx === ri ? r.map((c, cIdx) => (cIdx === ci ? e.target.value : c)) : r,
                                      ),
                                    }
                                  : undefined,
                              }))
                            }
                            className="rounded bg-[#181825] border border-white/10 px-1.5 py-1 text-[11px]"
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            table: s.table
                              ? { ...s.table, rows: s.table.rows.filter((_, rIdx) => rIdx !== ri) }
                              : undefined,
                          }))
                        }
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Metrics Editor */}
            {currentSpec.layout === 'metrics' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300">KPI 指标卡</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateCurrentSlide((s) => ({
                        ...s,
                        metrics: [
                          ...(s.metrics || []),
                          { icon: 'chart' as IconName, label: '新指标', value: '95', unit: '%' },
                        ].slice(0, 4),
                      }))
                    }
                    className="text-cyan-300"
                  >
                    + 指标
                  </button>
                </div>
                {(currentSpec.metrics || []).map((m, mi) => (
                  <div key={mi} className="rounded-lg bg-black/20 border border-white/10 p-2 grid grid-cols-2 gap-1.5">
                    <input
                      value={m.label}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          metrics: (s.metrics || []).map((it, i) => (i === mi ? { ...it, label: e.target.value } : it)),
                        }))
                      }
                      placeholder="指标名"
                      className="rounded bg-[#181825] border border-white/10 px-2 py-1"
                    />
                    <input
                      value={m.value}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          metrics: (s.metrics || []).map((it, i) => (i === mi ? { ...it, value: e.target.value } : it)),
                        }))
                      }
                      placeholder="数值"
                      className="rounded bg-[#181825] border border-white/10 px-2 py-1"
                    />
                    <input
                      value={m.unit || ''}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          metrics: (s.metrics || []).map((it, i) => (i === mi ? { ...it, unit: e.target.value } : it)),
                        }))
                      }
                      placeholder="单位"
                      className="rounded bg-[#181825] border border-white/10 px-2 py-1"
                    />
                    <input
                      value={m.delta || ''}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          metrics: (s.metrics || []).map((it, i) => (i === mi ? { ...it, delta: e.target.value } : it)),
                        }))
                      }
                      placeholder="徽章说明"
                      className="rounded bg-[#181825] border border-white/10 px-2 py-1"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Comparison Columns Editor */}
            {currentSpec.layout === 'comparison' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300">对比列</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateCurrentSlide((s) => ({
                        ...s,
                        columns: [
                          ...(s.columns || []),
                          { icon: 'layers' as IconName, title: `方案 ${(s.columns?.length || 0) + 1}`, points: ['核心特点'] },
                        ].slice(0, 3),
                      }))
                    }
                    className="text-cyan-300"
                  >
                    + 列
                  </button>
                </div>
                {(currentSpec.columns || []).map((col, ci) => (
                  <div key={ci} className="rounded-lg bg-black/20 border border-white/10 p-2.5 space-y-1.5">
                    <input
                      value={col.title}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          columns: (s.columns || []).map((c, i) => (i === ci ? { ...c, title: e.target.value } : c)),
                        }))
                      }
                      className="w-full rounded bg-[#181825] border border-white/10 px-2 py-1 font-medium"
                      placeholder="列标题"
                    />
                    <textarea
                      rows={3}
                      value={col.points.join('\n')}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          columns: (s.columns || []).map((c, i) =>
                            i === ci ? { ...c, points: e.target.value.split('\n').filter(Boolean) } : c,
                          ),
                        }))
                      }
                      className="w-full rounded bg-[#181825] border border-white/10 px-2 py-1 resize-none"
                      placeholder="每行一条要点"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Timeline Editor */}
            {currentSpec.layout === 'timeline' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300">里程碑节点</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateCurrentSlide((s) => ({
                        ...s,
                        milestones: [
                          ...(s.milestones || []),
                          {
                            phase: `阶段 ${(s.milestones?.length || 0) + 1}`,
                            title: '新里程碑',
                            desc: '交付物说明',
                            status: 'next' as const,
                          },
                        ].slice(0, 5),
                      }))
                    }
                    className="text-cyan-300"
                  >
                    + 节点
                  </button>
                </div>
                {(currentSpec.milestones || []).map((m, mi) => (
                  <div key={mi} className="rounded-lg bg-black/20 border border-white/10 p-2 space-y-1.5">
                    <div className="flex gap-1.5">
                      <input
                        value={m.phase}
                        onChange={(e) =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            milestones: (s.milestones || []).map((it, i) =>
                              i === mi ? { ...it, phase: e.target.value } : it,
                            ),
                          }))
                        }
                        className="w-24 rounded bg-[#181825] border border-white/10 px-2 py-1"
                        placeholder="阶段"
                      />
                      <input
                        value={m.title}
                        onChange={(e) =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            milestones: (s.milestones || []).map((it, i) =>
                              i === mi ? { ...it, title: e.target.value } : it,
                            ),
                          }))
                        }
                        className="flex-1 min-w-0 rounded bg-[#181825] border border-white/10 px-2 py-1"
                        placeholder="标题"
                      />
                    </div>
                    <input
                      value={m.desc}
                      onChange={(e) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          milestones: (s.milestones || []).map((it, i) =>
                            i === mi ? { ...it, desc: e.target.value } : it,
                          ),
                        }))
                      }
                      className="w-full rounded bg-[#181825] border border-white/10 px-2 py-1"
                      placeholder="说明"
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Notes */}
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">演讲备注</label>
              <textarea
                rows={3}
                value={currentSpec.notes || ''}
                onChange={(e) => updateCurrentSlide((s) => ({ ...s, notes: e.target.value }))}
                placeholder="导出到 PowerPoint 演讲者备注中…"
                className="w-full rounded-lg bg-[#181825] border border-white/10 px-2.5 py-1.5 text-slate-200 resize-none"
              />
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
