// src/components/EmailDialog.tsx
import React, { useEffect, useState } from 'react';
import {
  X, Send, Mail, Loader2, AlertCircle, CheckCircle2,
  Settings, Info,
} from 'lucide-react';

export interface EmailTarget {
  username: string;
  reports: { reportId: string; taskName: string }[];
}

interface Props {
  target: EmailTarget | null;
  onClose: () => void;
}

interface MailStatus {
  configured: boolean;
  mode?: string;
  scriptExists?: boolean;
  pythonOk?: boolean;
  detail?: string;
}

export default function EmailDialog({ target, onClose }: Props) {
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [sending, setSending] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const [to, setTo] = useState(localStorage.getItem('mail_to') || '');
  const [cc, setCc] = useState(localStorage.getItem('mail_cc') || '');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('附件为 TMG 材料评审报告，请查收。');
  const [inline, setInline] = useState(false);

  const refreshStatus = async () => {
    try {
      const st = await fetch('/api/mail/status').then((r) => r.json());
      setStatus(st);
    } catch {
      setStatus({ configured: false, detail: '无法访问 /api/mail/status' });
    }
  };

  useEffect(() => {
    if (!target) return;
    setResult(null);
    setShowHelp(false);
    refreshStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  if (!target) return null;

  const handleSend = async () => {
    if (!to.trim()) {
      setResult({ ok: false, msg: '请填写收件人' });
      return;
    }
    setSending(true);
    setResult(null);
    try {
      const res = await fetch('/api/mail/send-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: target.username,
          reports: target.reports,
          to,
          cc,
          subject,
          message,
          inline,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '发送失败');
      localStorage.setItem('mail_to', to);
      localStorage.setItem('mail_cc', cc);
      setResult({ ok: true, msg: `已提交 Outlook 发送 ${data.sent} 份报告` });
      setTimeout(() => onClose(), 1800);
    } catch (e: any) {
      setResult({ ok: false, msg: e.message });
    } finally {
      setSending(false);
    }
  };

  const handleTestSend = async () => {
    if (!to.trim()) {
      setResult({ ok: false, msg: '请先填写收件人再测试' });
      return;
    }
    setTesting(true);
    setResult(null);
    try {
      const res = await fetch('/api/mail/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '测试失败');
      setResult({ ok: true, msg: '测试邮件已提交 Outlook，请查收' });
    } catch (e: any) {
      setResult({ ok: false, msg: e.message });
    } finally {
      setTesting(false);
    }
  };

  const titleText =
    target.reports.length === 1
      ? `发送报告：${target.reports[0].taskName}`
      : `发送 ${target.reports.length} 份报告`;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-[#181825] border border-gray-700 rounded-xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between p-4 border-b border-gray-800 bg-[#1e1e2e]">
          <div className="flex items-center gap-2">
            <Mail size={18} className="text-blue-400" />
            <h3 className="font-medium text-gray-200">{titleText}</h3>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setShowHelp(!showHelp)}
              className="p-1.5 text-gray-400 hover:text-blue-400"
              title="使用说明"
            >
              <Settings size={16} />
            </button>
            <button onClick={onClose} className="text-gray-400 hover:text-red-400">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          {/* 环境状态 */}
          {!status ? (
            <div className="text-gray-400 text-sm flex items-center gap-2">
              <Loader2 size={14} className="animate-spin" /> 检查环境...
            </div>
          ) : !status.configured ? (
            <div className="bg-red-950/30 border border-red-700/50 rounded-lg p-3 text-sm text-red-200 space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                <div className="flex-1">
                  <div className="font-medium mb-1">邮件功能不可用</div>
                  <div className="text-xs opacity-90">
                    {!status.scriptExists && <div>• 未找到 server/send_mail.py</div>}
                    {!status.pythonOk && <div>• Python 环境未就绪：{status.detail}</div>}
                  </div>
                </div>
              </div>
              <div className="text-xs bg-black/30 rounded p-2 font-mono text-[11px] leading-relaxed">
                <div># 如果没装 pywin32：</div>
                <div>pip install pywin32</div>
              </div>
            </div>
          ) : (
            <div className="bg-green-950/20 border border-green-800/40 rounded-lg p-2.5 text-xs text-green-200 flex items-center gap-2">
              <CheckCircle2 size={14} className="shrink-0" />
              <span>将通过本机 Outlook 发送（无需 SMTP 配置）</span>
            </div>
          )}

          {/* 使用说明 */}
          {showHelp && (
            <div className="bg-[#252538] border border-gray-700 rounded-lg p-3 text-xs text-gray-300 space-y-2 leading-relaxed">
              <div className="font-medium text-gray-200">使用说明</div>
              <div>
                邮件由本机 <b>已登录的 Outlook</b> 客户端发送，发送后会出现在你的"已发送邮件"中。
              </div>
              <div className="pt-1 border-t border-gray-700/50">
                <div className="text-gray-400 mb-1">前提条件：</div>
                <div>1. 本机已安装 Outlook 并完成账户登录</div>
                <div>2. 已安装 Python 及 pywin32（<code>pip install pywin32</code>）</div>
              </div>
              <div className="pt-1 border-t border-gray-700/50">
                <div className="text-gray-400 mb-1">注意：</div>
                <div>• 发送时如果弹出于安全提示，请在 Outlook 中放行</div>
                <div>• 邮件会立即发出，不会停留在"草稿箱"</div>
              </div>
            </div>
          )}

          {status?.configured && !showHelp && (
            <>
              <div>
                <label className="text-xs text-gray-400 block mb-1">收件人 *</label>
                <input
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="多个收件人用英文分号 ; 分隔（Outlook 标准）"
                  className="w-full bg-[#252538] border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-200 outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-xs text-gray-400 block mb-1">抄送</label>
                <input
                  value={cc}
                  onChange={(e) => setCc(e.target.value)}
                  placeholder="可选，多个用分号分隔"
                  className="w-full bg-[#252538] border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-200 outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-xs text-gray-400 block mb-1">主题</label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="留空则使用默认主题"
                  className="w-full bg-[#252538] border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-200 outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-xs text-gray-400 block mb-1">正文</label>
                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={3}
                  className="w-full bg-[#252538] border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-200 outline-none focus:border-blue-500 resize-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-gray-400">
                <input
                  type="checkbox"
                  checked={inline}
                  onChange={(e) => setInline(e.target.checked)}
                  className="rounded border-gray-600 bg-[#313244] text-blue-500"
                />
                将报告内容排版为 HTML 表格嵌入正文（不勾选则以 .md 附件发送）
              </label>

              {inline && (
                <div className="flex items-start gap-2 text-[11px] text-blue-300/80 bg-blue-950/20 border border-blue-800/40 rounded-lg p-2">
                  <Info size={12} className="shrink-0 mt-0.5" />
                  <span>Markdown 表格会自动转换为 HTML 表格，Outlook 正文可直接看到；标题、加粗也会保留。</span>
                </div>
              )}

              {result && (
                <div
                  className={`text-xs rounded-lg p-2 flex items-start gap-2 whitespace-pre-wrap ${
                    result.ok
                      ? 'bg-green-950/30 border border-green-700/50 text-green-200'
                      : 'bg-red-950/30 border border-red-700/50 text-red-200'
                  }`}
                >
                  {result.ok ? (
                    <CheckCircle2 size={12} className="mt-0.5 shrink-0" />
                  ) : (
                    <AlertCircle size={12} className="mt-0.5 shrink-0" />
                  )}
                  <div className="flex-1">{result.msg}</div>
                </div>
              )}
            </>
          )}
        </div>

        {status?.configured && !showHelp && (
          <div className="flex justify-end gap-2 p-4 border-t border-gray-800">
            <button
              onClick={handleTestSend}
              disabled={testing || sending || !to.trim()}
              className="px-4 py-2 text-sm text-gray-300 hover:bg-gray-800 rounded-md disabled:opacity-50 flex items-center gap-2"
            >
              {testing ? <Loader2 size={14} className="animate-spin" /> : null}
              测试发送
            </button>
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm text-gray-300 hover:bg-gray-800 rounded-md"
            >
              取消
            </button>
            <button
              onClick={handleSend}
              disabled={sending || !to.trim()}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md disabled:opacity-50 flex items-center gap-2"
            >
              {sending ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  发送中...
                </>
              ) : (
                <>
                  <Send size={14} />
                  发送
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}