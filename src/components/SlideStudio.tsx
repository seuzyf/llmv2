import React, { useState } from 'react';
import { ArrowLeft, FileSpreadsheet, Presentation, Sparkles } from 'lucide-react';
import FreeSlideBuilder from './FreeSlideBuilder';
import TemplateFill from './TemplateFill';

export type SlideStudioMode = 'free' | 'template';

export interface SlideStudioProps {
  close: () => void;
  initialMode?: SlideStudioMode;
  initialTitle?: string;
  initialText?: string;
  initialFiles?: File[];
}

export default function SlideStudio({
  close,
  initialMode = 'free',
  initialTitle = '',
  initialText = '',
  initialFiles = [],
}: SlideStudioProps) {
  const [mode, setMode] = useState<SlideStudioMode>(initialMode);

  return (
    <div className="h-screen flex flex-col bg-[#181825] text-slate-100 overflow-hidden font-sans">
      {/* Top Studio Header */}
      <header className="h-14 border-b border-white/10 bg-[#1e1e2e] px-4 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={close}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 transition-colors shrink-0"
          >
            <ArrowLeft size={14} />
            返回对话
          </button>
          <div className="hidden sm:flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-orange-400/15 border border-orange-400/30 flex items-center justify-center shrink-0">
              <Presentation size={16} className="text-orange-300" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-white truncate">PPT 生成工作台</h1>
            </div>
          </div>
        </div>

        {/* Two-Mode Segmented Switcher */}
        <nav
          aria-label="PPT 生成模式"
          className="flex items-center bg-[#141521] p-1 rounded-xl border border-white/10 shrink-0"
        >
          <button
            type="button"
            onClick={() => setMode('free')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all ${
              mode === 'free'
                ? 'bg-gradient-to-r from-cyan-600 to-blue-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Sparkles size={14} />
            <span>自由排版生成</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('template')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all ${
              mode === 'template'
                ? 'bg-gradient-to-r from-teal-600 to-cyan-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <FileSpreadsheet size={14} />
            <span>模板解析填充</span>
          </button>
        </nav>

        <div className="hidden xl:block text-[11px] text-slate-400 truncate max-w-[260px]">
          {mode === 'free'
            ? '支持图标卡片、流程图、数据表格与指标图表'
            : '自动读取 template 目录或上传模板，精准映射填充'}
        </div>
      </header>

      {/* Keep both modes mounted to preserve work when toggling tabs */}
      <div className={mode === 'free' ? 'flex-1 min-h-0 flex' : 'hidden'}>
        <FreeSlideBuilder
          initialTitle={initialTitle}
          initialText={initialText}
          initialFiles={initialFiles}
        />
      </div>
      <div className={mode === 'template' ? 'flex-1 min-h-0 flex' : 'hidden'}>
        <TemplateFill initialFiles={initialFiles} source={initialText || initialTitle} />
      </div>
    </div>
  );
}
