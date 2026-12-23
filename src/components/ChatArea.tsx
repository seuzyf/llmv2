// src/components/ChatArea.tsx
import React, { useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Message, ChatSession, MessageFile, MessageImage } from '../types';
import { browserFetchUrl } from '../utils/browserFetch';
import MessageList from './MessageList';
import ChatInput from './ChatInput';
import { AuditJob, EmailConfig, Report, tmgRequest } from '../tmg';

interface ChatAreaProps {
  session: ChatSession;
  onUpdateMessages: (messages: Message[]) => void;
  isGenerating: boolean;
  setIsGenerating: (val: boolean) => void;
  onOpenPpt?: (draft?: { title?: string; text?: string; files?: File[] }) => void;
  onOpenTmg?: () => void;
}

export default function ChatArea({ session, onUpdateMessages, isGenerating, setIsGenerating, onOpenPpt, onOpenTmg }: ChatAreaProps) {
  const MAX_UPLOAD_LENGTH = 128000;
  const MAX_CONTEXT_CHARS = 120000;
  const abortControllerRef = useRef<AbortController | null>(null);

  const getUsername = () => localStorage.getItem('chat_username') || 'anonymous';

  // ============================================================
  // 流式核心
  // ============================================================
  const processChatStream = async (
    currentMessages: Message[],
    assistantId: string,
  ): Promise<Message[]> => {
    abortControllerRef.current = new AbortController();
    let assistantMsg = currentMessages.find(m => m.id === assistantId)!;

    let firstTokenTime = 0;
    let finalMessages: Message[] = [...currentMessages.slice(0, -1), { ...assistantMsg }];

    try {
      let currentChars = 0;
      const apiMessages: any[] = [];

      const assistantIdx = currentMessages.findIndex(m => m.id === assistantId);
      const isIsolated = assistantIdx >= 0 && currentMessages[assistantIdx].isolated === true;

      let historyWindow: Message[];
      if (isIsolated) {
        const userMsg = assistantIdx > 0 ? currentMessages[assistantIdx - 1] : null;
        historyWindow = userMsg && userMsg.role === 'user' ? [userMsg] : [];
      } else {
        historyWindow = currentMessages
          .filter((m) => m.id !== assistantId)
          .slice(-15)
          .reverse();
      }

      for (const m of historyWindow) {
        let text = m.auditPrompt || m.content;

        if (m.files && m.files.length > 0 && !m.isTemplateCall) {
          const hasTextFiles = m.files.some((f) => f.content);
          if (hasTextFiles) {
            text += `\n\n[附件数据]:\n`;
            m.files.forEach((f) => {
              if (f.content) text += `--- ${f.name} ---\n\`\`\`\n${f.content}\n\`\`\`\n`;
            });
          }
        }

        if (currentChars + text.length > MAX_CONTEXT_CHARS) {
          const remainingSpace = MAX_CONTEXT_CHARS - currentChars;
          if (apiMessages.length === 0) {
            text = text.substring(0, remainingSpace) + '\n\n...[系统介入：本次请求已被动态裁剪尾部内容]...';
          } else if (remainingSpace > 2000) {
            text = text.substring(0, remainingSpace) + '\n\n...[系统介入：更早的历史记忆已被清理]...';
          }
        }

        currentChars += text.length;

        if (m.images && m.images.length > 0) {
          const contentArray: any[] = [{ type: 'text', text }];
          m.images.forEach(img => {
            contentArray.push({ type: 'image_url', image_url: { url: img.base64 } });
          });
          apiMessages.unshift({ role: m.role, content: contentArray });
        } else {
          apiMessages.unshift({ role: m.role, content: text });
        }

        if (currentChars > MAX_CONTEXT_CHARS) break;
      }

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: apiMessages, stream: true }),
        signal: abortControllerRef.current.signal,
      });

      if (!response.ok) {
        let errText = '';
        try {
          const errJson = await response.json();
          errText = errJson.error?.message || errJson.error || JSON.stringify(errJson);
        } catch { errText = await response.text(); }
        throw new Error(errText || `请求失败，状态码: ${response.status}`);
      }
      if (!response.body) throw new Error('没有返回内容');

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let done = false;
      let lastRenderTime = Date.now();

      while (!done) {
        const { value, done: readerDone } = await reader.read();
        done = readerDone;
        if (value) {
          const chunk = decoder.decode(value, { stream: true });
          const lines = chunk.split('\n').filter((line) => line.trim() !== '');
          let hasUpdates = false;

          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const dataStr = line.replace('data: ', '');
              if (dataStr === '[DONE]') continue;
              try {
                const data = JSON.parse(dataStr);
                const content = data.choices[0]?.delta?.content || '';
                const reasoning = data.choices[0]?.delta?.reasoning_content || '';
                if (content || reasoning) {
                  if (!firstTokenTime) firstTokenTime = Date.now();
                  if (reasoning) assistantMsg.reasoningContent = (assistantMsg.reasoningContent || '') + reasoning;
                  if (content) assistantMsg.content += content;
                  hasUpdates = true;
                }
              } catch (e) {}
            }
          }

          if (hasUpdates) {
            const now = Date.now();
            if (now - lastRenderTime > 60) {
              finalMessages = [...currentMessages.slice(0, -1), { ...assistantMsg }];
              onUpdateMessages(finalMessages);
              lastRenderTime = now;
            }
          }
        }
      }

      const endTime = Date.now();
      if (firstTokenTime > 0 && endTime > firstTokenTime) {
        const durationSec = (endTime - firstTokenTime) / 1000;
        const totalChars = assistantMsg.content.length + (assistantMsg.reasoningContent?.length || 0);
        if (durationSec > 0.1) assistantMsg.speed = `${(totalChars / durationSec).toFixed(1)} 字/秒`;
      }

      finalMessages = [...currentMessages.slice(0, -1), { ...assistantMsg }];
      onUpdateMessages(finalMessages);

    } catch (error: any) {
      if (error.name !== 'AbortError') {
        let friendlyError = error.message;
        if (friendlyError.includes('context length') || friendlyError.includes('n_ctx') || friendlyError.includes('too large')) {
          friendlyError = `模型负载过重（Context Overflow）。底层报错: ${friendlyError}\n\n**建议**：当前超长内容已被自动拦截隔离，您可以直接在下方输入框**继续提问**。`;
        }
        assistantMsg.content += `\n\n> ⚠️ **系统中断:** ${friendlyError}`;
        finalMessages = [...currentMessages.slice(0, -1), { ...assistantMsg }];
        onUpdateMessages(finalMessages);
      }
    } finally {
      assistantMsg.timestamp = Date.now();
      finalMessages = [...currentMessages.slice(0, -1), { ...assistantMsg }];
      onUpdateMessages(finalMessages);
      setIsGenerating(false);
      abortControllerRef.current = null;

    }

    return finalMessages;
  };

  // ============================================================
  // 普通对话
  // ============================================================
  const handleNormalSubmit = async (
    input: string,
    selectedFiles: File[],
    selectedUrls: string[],
    selectedImages: MessageImage[],
  ) => {
    const userMsgId = uuidv4();
    const currentAttachedUrls = [...selectedUrls];
    const urlRegex = /(https?:\/\/[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;=%]+)/g;
    const inlineUrls = input.match(urlRegex) || [];
    const allUrlsToParse = Array.from(new Set([...currentAttachedUrls, ...inlineUrls]));
    const hasUrls = allUrlsToParse.length > 0;
    const isUploadingFlag = selectedFiles.length > 0 || hasUrls;

    const userMessage: Message = {
      id: userMsgId,
      role: 'user',
      content: input,
      timestamp: Date.now(),
      images: selectedImages,
      files: [
        ...selectedFiles.map((f) => ({ name: f.name, url: '', content: '' })),
        ...currentAttachedUrls.map((url) => ({ name: url, url, content: '' })),
      ],
      isUploading: isUploadingFlag,
      progress: selectedFiles.length > 0 ? 0 : 100,
    };

    let currentMessages = [...session.messages, userMessage];
    onUpdateMessages(currentMessages);
    setIsGenerating(true);

    let uploadedMessageFiles: MessageFile[] = [];
    let parsedUrlFiles: MessageFile[] = [];

    if (selectedFiles.length > 0) {
      try {
        const uploadResult = await new Promise<any>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          const formData = new FormData();
          selectedFiles.forEach((file) => formData.append('files', file));
          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) {
              const percent = Math.round((event.loaded / event.total) * 100);
              currentMessages = currentMessages.map((m) => m.id === userMsgId ? { ...m, progress: percent } : m);
              onUpdateMessages(currentMessages);
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText));
            else reject(new Error('上传失败'));
          };
          xhr.onerror = () => reject(new Error('网络错误'));
          xhr.open('POST', '/api/upload');
          xhr.setRequestHeader('X-User-Name', encodeURIComponent(getUsername()));
          xhr.send(formData);
        });

        uploadedMessageFiles = uploadResult.files.map((resItem: any) => {
          let text = resItem.text || '';
          let isTruncated = false;
          if (text.length > MAX_UPLOAD_LENGTH) {
            text = text.substring(0, MAX_UPLOAD_LENGTH) + '\n\n...[⚠️ 前端提示：文件过大，后半部分已被舍弃]...';
            isTruncated = true;
          }
          return { name: resItem.name, url: resItem.url, content: text, isTruncated };
        });
      } catch (error) {
        currentMessages = currentMessages.map((m) =>
          m.id === userMsgId ? { ...m, isUploading: false, content: m.content + '\n\n> ⚠️ **系统提示:** 文件上传或解析失败' } : m
        );
        onUpdateMessages(currentMessages);
        setIsGenerating(false);
        return;
      }
    }

    if (hasUrls) {
      for (const url of allUrlsToParse) {
        let result: any = null;
        const browserResult = await browserFetchUrl(url);
        if (!browserResult.hasError) {
          result = browserResult;
        } else if (browserResult.errorMsg === 'CORS_BLOCKED') {
          try {
            const res = await fetch('/api/parse-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
            const data = await res.json();
            result = { ...data, source: 'server' };
          } catch (apiErr: any) {
            result = { title: '接口请求失败', text: `[⚠️ 系统日志：服务端调用失败，详情：${apiErr.message}]`, url, hasError: true, source: 'server' };
          }
        } else {
          try {
            const res = await fetch('/api/parse-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
            const data = await res.json();
            result = data.hasError ? browserResult : { ...data, source: 'server' };
          } catch { result = browserResult; }
        }
        let text: string = result.text || '';
        let isTruncated = false;
        if (!result.hasError && text.length > MAX_UPLOAD_LENGTH) {
          text = text.substring(0, MAX_UPLOAD_LENGTH) + '\n\n...[⚠️ 前端提示：网页内容过大，后半部分已被舍弃]...';
          isTruncated = true;
        }
        parsedUrlFiles.push({ name: result.title ? (result.hasError ? result.title : `网页: ${result.title}`) : url, url, content: text, isTruncated, hasError: result.hasError ?? false } as any);
      }
    }

    const allAttachments = [...uploadedMessageFiles, ...parsedUrlFiles];
    currentMessages = currentMessages.map((m) =>
      m.id === userMsgId ? { ...m, isUploading: false, progress: 100, files: allAttachments } : m
    );
    onUpdateMessages(currentMessages);

    const assistantId = uuidv4();
    const assistantMsg: Message = { id: assistantId, role: 'assistant', content: '', reasoningContent: '', timestamp: Date.now() };
    currentMessages = [...currentMessages, assistantMsg];
    onUpdateMessages(currentMessages);

    await processChatStream(currentMessages, assistantId);
  };

  // ============================================================
  // TMG 审核独立于普通对话，不把历史消息拼入证据。
  const executeAuditTaskOnce = async (
    currentMessages: Message[], job: AuditJob, emailConfig?: EmailConfig
  ): Promise<Message[]> => {
    const materialDisplayNames = job.files.map(f=>f.desc);
    const userMessage: Message = {
      id: uuidv4(), role: 'user', content: job.taskName, timestamp: Date.now(),
      files: job.files.map(file=>({...file,url:'',content:''})),
      isTemplateCall: true, taskName: job.taskName,
    };
    const assistant: Message = {
      id: uuidv4(), role: 'assistant', content: '', timestamp: Date.now(), isolated: true,
    };
    const next = [...currentMessages, userMessage];
    const update = (content:string) => onUpdateMessages([...next, {...assistant,content}]);
    update('正在准备证据…');
    const result = await tmgRequest<Report>(job.run+'/audit', {
      taskId: job.taskId, roles: job.roles,
    }, update);
    const fullContent = result.content;
    let finalMessages: Message[] = [...next, {
      ...assistant, content: fullContent, auditRun: job.run,
      speed: `${result.batches} 批 · ${result.units} 个证据片段`,
    }];
    onUpdateMessages(finalMessages);

    if (fullContent.trim()) {
      try {
        const saveRes = await fetch('/api/reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: getUsername(),
            sessionId: session.id,
            taskId: job.taskId,
            taskName: job.taskName,
            content: fullContent,
            materialNames: materialDisplayNames,
          }),
        });

        if (!saveRes.ok) throw new Error("报告保存失败");
        const data = await saveRes.json();
        finalMessages = finalMessages.map((m, i) =>
          i === finalMessages.length - 1 ? { ...m, reportId: data.id } : m
        );
        onUpdateMessages(finalMessages);

        // ==== 自动发送邮件（HTML 正文 + 材料附件）====
        if (emailConfig?.enabled && emailConfig.to) {
          try {
            const mailRes = await fetch('/api/mail/send-reports', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                username: getUsername(),
                reports: [{ reportId: data.id, taskName: job.taskName }],
                to: emailConfig.to,
                cc: emailConfig.cc || '',
                subject: `[TMG审核报告] ${job.taskName}`,
                message: `任务「${job.taskName}」已完成，报告见下方正文，附件仅包含直接归类到本项的原始文件。`,
                auditRun: job.run, taskId: job.taskId,
              }),
            });
            const mailData = await mailRes.json();

            const tip = mailRes.ok
              ? `\n\n---\n\n> 📧 **报告已通过 Outlook 发送至：**${emailConfig.to}${
                  emailConfig.cc ? `（抄送：${emailConfig.cc}）` : ''
                }${mailData.materials ? ` · 附材料 ${mailData.materials} 个` : ''}`
              : `\n\n---\n\n> ⚠️ **邮件发送失败：**${mailData.error || '未知错误'}`;

            finalMessages = finalMessages.map((m, i) =>
              i === finalMessages.length - 1 ? { ...m, content: m.content + tip } : m
            );
            onUpdateMessages(finalMessages);
            console.log(`[Mail] ${mailRes.ok ? '✅' : '❌'} ${job.taskName} → ${emailConfig.to}`);
          } catch (mailErr: any) {
            const tip = `\n\n---\n\n> ⚠️ **邮件发送失败：**${mailErr.message}`;
            finalMessages = finalMessages.map((m, i) =>
              i === finalMessages.length - 1 ? { ...m, content: m.content + tip } : m
            );
            onUpdateMessages(finalMessages);
          }
        }
      } catch (e) {
        finalMessages = [...next, {...finalMessages[finalMessages.length-1], content:fullContent+'\n\n> 报告未能保存，邮件未发送。'}];
        onUpdateMessages(finalMessages);
      }
    }

    return finalMessages;
  };

  // ============================================================
  // 队列执行
  // ============================================================
  const executeAuditQueue = async (
    jobs: AuditJob[],
    emailConfig?: EmailConfig
  ) => {
    if (isGenerating || jobs.length === 0) return;
    setIsGenerating(true);

    let currentMessages = [...session.messages];

    try {
      for (const job of jobs) {
        try {
          currentMessages = await executeAuditTaskOnce(currentMessages, job, emailConfig);
        } catch (err: any) {
          const errMsg: Message = {
            id: uuidv4(),
            role: 'assistant',
            content: `> ⚠️ 任务「${job.taskName}」执行失败：${err.message}`,
            timestamp: Date.now(),
          };
          currentMessages = [...currentMessages, errMsg];
          onUpdateMessages(currentMessages);
        }
      }
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-hidden bg-[#1e1e2e]">
      <MessageList session={session} isGenerating={isGenerating} />
      <ChatInput
        isGenerating={isGenerating}
        onSubmit={handleNormalSubmit}
        onExecuteAudit={executeAuditQueue}
        onOpenPpt={onOpenPpt}
        onOpenTmg={onOpenTmg}
      />
    </div>
  );
}