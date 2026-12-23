// src/components/ChatInput.tsx
import React, { useState, useRef, useEffect } from 'react';
import {
  Send, Paperclip, X, FileUp, Link as LinkIcon, Image as ImageIcon,
  ClipboardCheck, Presentation,
} from 'lucide-react';
import { MessageImage } from '../types';
import TmgAuditWizard from './TmgAuditWizard';
import { AuditJob, EmailConfig } from '../tmg';

interface ChatInputProps {
  isGenerating: boolean;
  onSubmit: (
    input: string, files: File[], urls: string[],
    images: MessageImage[]
  ) => void;
  onExecuteAudit: (jobs: AuditJob[], emailConfig?: EmailConfig) => void;
  onOpenPpt?: (draft?: { title?: string; text?: string; files?: File[] }) => void;
  onOpenTmg?: () => void;
}

interface SelectedImageData {
  file: File;
  preview: string;
}

export default function ChatInput({
  isGenerating, onSubmit,
  onExecuteAudit, onOpenPpt, onOpenTmg,
}: ChatInputProps) {
  // 普通输入状态
  const [input, setInput] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<string[]>([]);
  const [selectedImages, setSelectedImages] = useState<SelectedImageData[]>([]);

  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showUrlModal, setShowUrlModal] = useState(false);
  const [tempUrl, setTempUrl] = useState('');

  const [isCompressionEnabled, setIsCompressionEnabled] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);


  // TMG 模式
  const [auditMode, setAuditMode] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isSubmitting = isGenerating || isProcessing;

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 200) + 'px';
    }
  }, [input]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowAttachMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const readFileAsBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const compressImage = (file: File, maxWidth = 1024, maxHeight = 1024, quality = 0.8): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event) => {
        const originalBase64 = event.target?.result as string;
        const img = new Image();
        img.src = originalBase64;
        img.onload = () => {
          const width = img.width;
          const height = img.height;
          const ratio = Math.min(maxWidth / width, maxHeight / height, 1);
          const newWidth = Math.round(width * ratio);
          const newHeight = Math.round(height * ratio);

          const canvas = document.createElement('canvas');
          canvas.width = newWidth;
          canvas.height = newHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) { resolve(originalBase64); return; }

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, newWidth, newHeight);

          const newBase64 = canvas.toDataURL('image/jpeg', quality);
          if (newBase64.length >= originalBase64.length) resolve(originalBase64);
          else resolve(newBase64);
        };
        img.onerror = reject;
      };
      reader.onerror = reject;
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const files = Array.from(e.target.files);
      const images = files.filter(f => f.type.startsWith('image/'));
      const docs = files.filter(f => !f.type.startsWith('image/'));
      if (docs.length > 0) setSelectedFiles((prev) => [...prev, ...docs].slice(0, 10));
      if (images.length > 0) {
        const newImages = images.map(file => ({ file, preview: URL.createObjectURL(file) }));
        setSelectedImages((prev) => [...prev, ...newImages]);
      }
    }
    if (e.target) e.target.value = '';
    setShowAttachMenu(false);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    let hasImage = false;
    let hasFile = false;
    const newImages: SelectedImageData[] = [];
    const newFiles: File[] = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          if (file.type.startsWith('image/')) {
            hasImage = true;
            const namedFile = new File([file], file.name || `pasted_image_${Date.now()}.png`, { type: file.type });
            newImages.push({ file: namedFile, preview: URL.createObjectURL(namedFile) });
          } else {
            hasFile = true;
            const namedFile = new File([file], file.name || `pasted_file_${Date.now()}`, { type: file.type });
            newFiles.push(namedFile);
          }
        }
      }
    }
    if (hasImage && newImages.length > 0) setSelectedImages((prev) => [...prev, ...newImages]);
    if (hasFile && newFiles.length > 0) setSelectedFiles((prev) => [...prev, ...newFiles].slice(0, 10));
  };

  const handleAddUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (tempUrl.trim()) {
      setSelectedUrls((prev) => [...prev, tempUrl.trim()]);
      setTempUrl('');
      setShowUrlModal(false);
      textareaRef.current?.focus();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (auditMode) return;   // TMG 模式下不提交普通表单
    if ((!input.trim() && selectedFiles.length === 0 && selectedUrls.length === 0 && selectedImages.length === 0) || isSubmitting) return;

    setIsProcessing(true);
    try {
      const finalImages: MessageImage[] = [];
      for (const imgData of selectedImages) {
        let base64 = '';
        if (isCompressionEnabled) base64 = await compressImage(imgData.file);
        else base64 = await readFileAsBase64(imgData.file);
        finalImages.push({ name: imgData.file.name, base64 });
      }
      onSubmit(input, selectedFiles, selectedUrls, finalImages);
      setInput('');
      setSelectedFiles([]);
      setSelectedUrls([]);
      selectedImages.forEach(img => URL.revokeObjectURL(img.preview));
      setSelectedImages([]);
      setIsCompressionEnabled(true);
    } finally {
      setIsProcessing(false);
    }
  };

  // 附件预览是否显示
  const showAttachmentBar = !auditMode && (selectedFiles.length > 0 || selectedUrls.length > 0 || selectedImages.length > 0);

  return (
    <div className="p-4 bg-[#1e1e2e] border-t border-gray-800 shrink-0">
      <div className="max-w-4xl mx-auto relative">
        {/* ============ 顶部按钮行：始终显示 ============ */}
        <div className="flex flex-wrap gap-2 mb-2">
          <button
            type="button"
            onClick={() => (onOpenTmg ? onOpenTmg() : setAuditMode(!auditMode))}
            disabled={isSubmitting}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              auditMode
                ? 'bg-[#2a2b3d] text-blue-400 border border-b-0 border-gray-700'
                : 'bg-cyan-400/10 text-cyan-200 hover:bg-cyan-400/20 border border-transparent'
            } disabled:opacity-50 disabled:cursor-not-allowed`}
            title={onOpenTmg ? '打开多轮子任务 TMG 审核工作台' : auditMode ? '关闭 TMG 面板，返回普通聊天' : '打开 TMG 材料评审面板'}
          >
            <ClipboardCheck size={15} />
            TMG材料评审
          </button>
          {!auditMode && onOpenPpt && (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() =>
                onOpenPpt({
                  files: selectedFiles,
                  ...(input.length <= 64 && !input.includes('\n') ? { title: input } : { text: input }),
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-orange-200 hover:bg-orange-400/20 bg-orange-400/10 px-3 py-1.5 disabled:opacity-40 transition-colors"
              title="打开独立 PPT 生成工作台"
            >
              <Presentation size={15} />
              生成 PPT
            </button>
          )}
        </div>

        {/* ============ 附件预览条（仅普通模式） ============ */}
        {showAttachmentBar && (
          <div className="absolute -top-[72px] left-0 right-0 z-10 flex gap-3 overflow-x-auto pb-2 items-end" style={{ scrollbarWidth: 'none' }}>
            {selectedImages.map((img, index) => (
              <div key={`img-${index}`} className="relative group shrink-0 shadow-lg">
                <div className="w-16 h-16 rounded-xl border border-gray-600 overflow-hidden bg-black/40">
                  <img src={img.preview} alt="preview" className="w-full h-full object-cover" />
                </div>
                <button
                  onClick={() => {
                    URL.revokeObjectURL(selectedImages[index].preview);
                    setSelectedImages(prev => prev.filter((_, i) => i !== index));
                  }}
                  disabled={isSubmitting}
                  className="absolute -top-1.5 -right-1.5 bg-gray-700 text-gray-300 hover:text-white hover:bg-red-500 rounded-full p-0.5 shadow-md transition-colors disabled:opacity-50"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            {selectedFiles.map((file, index) => (
              <div key={`file-${index}`} className="bg-[#313244] shrink-0 inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-600 text-sm shadow-lg mb-2">
                <Paperclip size={14} className="text-blue-400" />
                <span className="truncate max-w-[120px] text-gray-300">{file.name}</span>
                <button onClick={() => setSelectedFiles(prev => prev.filter((_, i) => i !== index))} disabled={isSubmitting} className="text-gray-400 hover:text-red-400 ml-1 disabled:opacity-50">
                  <X size={14} />
                </button>
              </div>
            ))}
            {selectedUrls.map((url, index) => (
              <div key={`url-${index}`} className="bg-[#313244] shrink-0 inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-600 text-sm shadow-lg mb-2">
                <LinkIcon size={14} className="text-blue-400" />
                <span className="truncate max-w-[120px] text-gray-300" title={url}>{url}</span>
                <button onClick={() => setSelectedUrls(prev => prev.filter((_, i) => i !== index))} disabled={isSubmitting} className="text-gray-400 hover:text-red-400 ml-1 disabled:opacity-50">
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* ============ 主框：普通模式 vs TMG 模式 ============ */}
        <form
          onSubmit={auditMode ? (e) => e.preventDefault() : handleSubmit}
          className={`relative transition-all shadow-sm ${
            auditMode
              ? 'bg-[#2a2b3d] border border-gray-700 rounded-xl p-5 shadow-lg'
              : `flex items-end gap-2 bg-[#313244] border-gray-700 p-2 ${
                  selectedFiles.length > 0 || selectedUrls.length > 0 || selectedImages.length > 0
                    ? 'rounded-b-xl rounded-tr-xl border'
                    : 'rounded-xl border'
                } focus-within:ring-1 ${
                    'focus-within:ring-blue-500 focus-within:border-blue-500'
                }`
          }`}
        >
          <div hidden={!auditMode}>
            <TmgAuditWizard
              isGenerating={isGenerating}
              onExecute={(jobs, emailConfig) => {
                onExecuteAudit(jobs, emailConfig);
                setAuditMode(false);
              }}
            />
          </div>
          {!auditMode && (
            <>
              <input
                type="file"
                multiple
                ref={fileInputRef}
                onChange={handleFileChange}
                disabled={isSubmitting}
                accept="image/*, .xls, .xlsx, .csv, .txt, .pdf, .doc, .docx"
                className="hidden"
              />

              <div className="relative shrink-0 mb-1 ml-1" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setShowAttachMenu(!showAttachMenu)}
                  disabled={isSubmitting}
                  className={`p-2 transition-colors rounded-lg disabled:opacity-50 disabled:cursor-not-allowed ${
                    showAttachMenu ? 'bg-gray-700 text-blue-400' : 'text-gray-400 hover:text-blue-400 hover:bg-gray-800'
                  }`}
                  title="添加附件"
                >
                  <Paperclip size={20} />
                </button>

                {showAttachMenu && !isSubmitting && (
                  <div className="absolute bottom-[calc(100%+8px)] left-0 w-36 bg-[#181825] border border-gray-700 rounded-lg shadow-xl overflow-hidden z-50">
                    <button
                      type="button"
                      onClick={() => { fileInputRef.current?.setAttribute('accept', 'image/*'); fileInputRef.current?.click(); }}
                      className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-300 hover:bg-[#313244] hover:text-white transition-colors"
                    >
                      <ImageIcon size={16} /><span>上传图片</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { fileInputRef.current?.setAttribute('accept', '*/*'); fileInputRef.current?.click(); }}
                      className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-300 hover:bg-[#313244] hover:text-white transition-colors border-t border-gray-700/50"
                    >
                      <FileUp size={16} /><span>上传文档</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setShowUrlModal(true); setShowAttachMenu(false); }}
                      className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-300 hover:bg-[#313244] hover:text-white transition-colors border-t border-gray-700/50"
                    >
                      <LinkIcon size={16} /><span>添加网址</span>
                    </button>
                  </div>
                )}
              </div>

              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit(e);
                  }
                }}
                disabled={isSubmitting}
                placeholder={isProcessing ? "转换图片中，请稍候..." : isGenerating ? "模型正在处理任务中..." : ("输入消息或直接 Ctrl+V 粘贴文件/图片，内容由模型自动生成，可能存在幻觉或事实偏差，仅供参考。")}
                className={`w-full max-h-48 min-h-[44px] bg-transparent border-none focus:ring-0 resize-none py-2.5 px-3 outline-none text-gray-200 placeholder-gray-500 ${isSubmitting ? 'opacity-50 cursor-not-allowed' : ''}`}
                rows={1}
              />

              <div className="flex shrink-0 mb-1 mr-1">
                <button
                  type="submit"
                  disabled={isSubmitting || (!input.trim() && selectedFiles.length === 0 && selectedUrls.length === 0 && selectedImages.length === 0)}
                  className={`p-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors`}
                >
                  <Send size={20} />
                </button>
              </div>
            </>
          )}
        </form>

        {/* ============ 底部提示行（仅普通模式） ============ */}
        {!auditMode && (
          <div className="flex justify-between items-center mt-2 px-1">
            <div className="flex items-center gap-3">
              <span className="text-xs text-gray-500">按 Enter 发送，或直接截屏/复制文件粘贴。单次对话的上下文限制为200k token</span>
            </div>

            {selectedImages.length > 0 && (
              <div className="flex items-center gap-1.5 text-xs animate-in fade-in duration-300">
                <input
                  type="checkbox"
                  id="compressToggle"
                  checked={isCompressionEnabled}
                  disabled={isSubmitting}
                  onChange={(e) => {
                    const isChecked = e.target.checked;
                    if (!isChecked) {
                      const confirm = window.confirm('⚠️ 性能警告\n\n取消压缩将直接发送原图，这会极大增加解析耗时。\n\n确定要发送原图吗？');
                      if (!confirm) return;
                    }
                    setIsCompressionEnabled(isChecked);
                  }}
                  className="rounded border-gray-600 bg-[#313244] text-blue-500 focus:ring-blue-500 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <label htmlFor="compressToggle" className={`cursor-pointer transition-colors ${!isCompressionEnabled ? 'text-yellow-500 font-medium' : 'text-gray-400 hover:text-gray-300'}`}>
                  {isCompressionEnabled ? '已开启图片压缩' : '发送原图 (将导致缓慢)'}
                </label>
              </div>
            )}
          </div>
        )}
      </div>

      {showUrlModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-[#181825] border border-gray-700 rounded-xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="flex justify-between items-center p-4 border-b border-gray-800">
              <h3 className="font-medium text-gray-200 flex items-center gap-2"><LinkIcon size={18} className="text-blue-400" />添加网页附件</h3>
              <button onClick={() => setShowUrlModal(false)} className="text-gray-400 hover:text-red-400 transition-colors"><X size={20} /></button>
            </div>
            <form onSubmit={handleAddUrl} className="p-5 space-y-5">
              <div className="space-y-2">
                <label className="text-sm text-gray-400 block">请输入需要大模型阅读的外部链接：</label>
                <input type="url" autoFocus value={tempUrl} onChange={(e) => setTempUrl(e.target.value)} placeholder="https://..." className="w-full px-4 py-3 bg-[#313244] border border-gray-700 rounded-lg text-gray-200 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-shadow" required />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setShowUrlModal(false)} className="px-5 py-2 rounded-lg text-sm text-gray-300 hover:bg-gray-800 transition-colors">取消</button>
                <button type="submit" disabled={!tempUrl.trim()} className="px-5 py-2 rounded-lg text-sm bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors">确定添加</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}