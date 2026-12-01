// src/components/ChatArea.tsx
import React, { useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Message, ChatSession, MessageFile, MessageImage, Citation } from '../types';
import { browserFetchUrl } from '../utils/browserFetch';
import MessageList from './MessageList';
import ChatInput from './ChatInput';
import { MaterialFile, EmailConfig } from './TmgAuditWizard';
import { MATERIALS } from '../config/materials';

interface ChatAreaProps {
  session: ChatSession;
  onUpdateMessages: (messages: Message[]) => void;
  isGenerating: boolean;
  setIsGenerating: (val: boolean) => void;
}

export default function ChatArea({ session, onUpdateMessages, isGenerating, setIsGenerating }: ChatAreaProps) {
  const MAX_UPLOAD_LENGTH = 128000;
  const MAX_CONTEXT_CHARS = 120000;
  const abortControllerRef = useRef<AbortController | null>(null);

  const [materials, setMaterials] = React.useState<Record<string, MaterialFile[]>>({});
  const [parsing, setParsing] = React.useState(false);

  const getUsername = () => localStorage.getItem('chat_username') || 'anonymous';

  // ============================================================
  // 流式核心
  // ============================================================
  const processChatStream = async (
    currentMessages: Message[],
    assistantId: string,
    injectedCitations?: Citation[],
    keepGenerating: boolean = false,
  ): Promise<Message[]> => {
    abortControllerRef.current = new AbortController();
    let assistantMsg = currentMessages.find(m => m.id === assistantId)!;

    if (injectedCitations && injectedCitations.length > 0) {
      assistantMsg.citations = injectedCitations;
    }

    let finalBotContent = '';
    let finalUserContent = '';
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

      if (injectedCitations && injectedCitations.length > 0) {
        const lastUserMsg = apiMessages[apiMessages.length - 1];
        if (lastUserMsg && lastUserMsg.role === 'user') {
          const contextStr = injectedCitations.map((c: any) => `[来源: ${c.name}]\n${c.content}`).join('\n\n');
          const augmentedInput = `参考以下检索到的历史资料来回答我的问题：\n\n<检索资料>\n${contextStr}\n</检索资料>\n\n我的问题：${lastUserMsg.content}`;
          if (typeof lastUserMsg.content === 'string') {
            lastUserMsg.content = augmentedInput;
          } else if (Array.isArray(lastUserMsg.content)) {
            const textObj = lastUserMsg.content.find((c: any) => c.type === 'text');
            if (textObj) textObj.text = augmentedInput;
          }
        }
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

      finalBotContent = assistantMsg.content;
      finalUserContent = currentMessages.slice().reverse().find(m => m.role === 'user')?.content || '';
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
      if (!keepGenerating) setIsGenerating(false);
      abortControllerRef.current = null;

      if (finalBotContent && finalBotContent.trim() !== '') {
        const embedUsername = getUsername();
        const executeEmbedding = () => {
          fetch('/api/rag/embed', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: embedUsername,
              prompt: finalUserContent,
              response: finalBotContent,
              timestamp: Date.now(),
            }),
          }).catch(err => console.error('[Embedding API] 后台同步失败:', err));
        };
        if ('requestIdleCallback' in window) {
          (window as any).requestIdleCallback(executeEmbedding, { timeout: 10000 });
        } else {
          setTimeout(executeEmbedding, 2000);
        }
      }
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
    isRAGEnabled: boolean = false,
    isPublic: boolean = false
  ) => {
    const userMsgId = uuidv4();
    let fetchedCitations: Citation[] = [];

    if (isRAGEnabled && input.trim()) {
      try {
        const ragRes = await fetch('/api/rag/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: input, username: getUsername() }),
        });
        if (ragRes.ok) {
          const ragData = await ragRes.json();
          if (ragData.citations && ragData.citations.length > 0) fetchedCitations = ragData.citations;
        }
      } catch (err) { console.error('[RAG Frontend] RAG 检索网络请求失败', err); }
    }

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
          xhr.setRequestHeader('X-Is-Public', isPublic ? 'true' : 'false');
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

    await processChatStream(currentMessages, assistantId, fetchedCitations, false);
  };

  // ============================================================
  // 材料上传（支持一个槽多文件 + 保存 serverUrl）
  // ============================================================
  const handleUploadMaterial = async (materialId: string, files: File[]) => {
    if (files.length === 0) return;

    const pendingList: MaterialFile[] = files.map((file) => ({
      id: uuidv4(),
      file,
      name: file.name,
      type: file.type.startsWith('image/') ? 'image' : 'text',
      content: '',
      status: 'parsing',
    }));

    setMaterials((prev) => ({
      ...prev,
      [materialId]: [...(prev[materialId] || []), ...pendingList],
    }));

    setParsing(true);

    await Promise.all(
      files.map(async (file, i) => {
        const item = pendingList[i];
        const isImage = file.type.startsWith('image/');

        if (isImage) {
          try {
            const base64 = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result as string);
              reader.onerror = reject;
              reader.readAsDataURL(file);
            });
            setMaterials((prev) => ({
              ...prev,
              [materialId]: (prev[materialId] || []).map((m) =>
                m.id === item.id ? { ...m, type: 'image', base64, status: 'ready' } : m
              ),
            }));
          } catch (e: any) {
            setMaterials((prev) => ({
              ...prev,
              [materialId]: (prev[materialId] || []).map((m) =>
                m.id === item.id ? { ...m, status: 'error', error: e.message } : m
              ),
            }));
          }
          return;
        }

        try {
          const formData = new FormData();
          formData.append('files', file);
          const result = await new Promise<any>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.onload = () => {
              if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText));
              else reject(new Error('上传失败'));
            };
            xhr.onerror = () => reject(new Error('网络错误'));
            xhr.open('POST', '/api/upload');
            xhr.setRequestHeader('X-User-Name', encodeURIComponent(getUsername()));
            xhr.setRequestHeader('X-Is-Public', 'false');
            xhr.send(formData);
          });

          const r = result.files?.[0];
          if (!r || !r.text || r.text.startsWith('[⚠️')) {
            setMaterials((prev) => ({
              ...prev,
              [materialId]: (prev[materialId] || []).map((m) =>
                m.id === item.id ? {
                  ...m,
                  // 保留 serverUrl，即便解析失败，只要文件已上传到服务器就可作为附件
                  serverUrl: r?.url,
                  status: 'error',
                  error: r?.warning || '解析失败',
                } : m
              ),
            }));
          } else {
            setMaterials((prev) => ({
              ...prev,
              [materialId]: (prev[materialId] || []).map((m) =>
                m.id === item.id ? { ...m, content: r.text, serverUrl: r.url, status: 'ready' } : m
              ),
            }));
          }
        } catch (e: any) {
          setMaterials((prev) => ({
            ...prev,
            [materialId]: (prev[materialId] || []).map((m) =>
              m.id === item.id ? { ...m, status: 'error', error: e.message } : m
            ),
          }));
        }
      })
    );

    setParsing(false);
  };

  const handleRemoveMaterial = (materialId: string, fileId: string) => {
    setMaterials((prev) => {
      const next = { ...prev };
      const arr = (next[materialId] || []).filter((m) => m.id !== fileId);
      if (arr.length === 0) delete next[materialId];
      else next[materialId] = arr;
      return next;
    });
  };

  // ============================================================
  // 单个审核任务
  // ============================================================
  const executeAuditTaskOnce = async (
    currentMessages: Message[],
    job: { taskId: string; taskName: string; materials: Record<string, MaterialFile[]> },
    emailConfig?: EmailConfig
  ): Promise<Message[]> => {
    const textMaterials: Record<string, string> = {};
    const imageMaterials: MessageImage[] = [];
    const materialDisplayNames: string[] = [];
    const materialAttachmentUrls: string[] = [];   // 邮件附件用

    for (const [id, files] of Object.entries(job.materials)) {
      for (const m of files) {
        if (m.status !== 'ready') continue;
        materialDisplayNames.push(m.name);

        if (m.serverUrl) materialAttachmentUrls.push(m.serverUrl);

        if (m.type === 'image' && m.base64) {
          imageMaterials.push({ name: m.name, base64: m.base64 });
        } else if (m.type === 'text' && m.content) {
          const header = `--- 文件：${m.name} ---`;
          const block = `${header}\n${m.content}`;
          textMaterials[id] = textMaterials[id] ? `${textMaterials[id]}\n\n${block}` : block;
        }
      }
    }

    const prepRes = await fetch('/api/audit/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: job.taskId, materials: textMaterials }),
    });
    if (!prepRes.ok) {
      const t = await prepRes.text();
      throw new Error(`准备失败: ${t}`);
    }
    const { prompt } = await prepRes.json();

    const userMsgId = uuidv4();
    const usedMaterialList: MessageFile[] = [];
    for (const [id, files] of Object.entries(job.materials)) {
      const matDef = MATERIALS.find(x => x.id === id);
      for (const m of files) {
        if (m.status !== 'ready') continue;
        usedMaterialList.push({
          name: matDef?.label || id,
          desc: m.name,
          url: '',
          content: '',
        });
      }
    }

    const userMessage: Message = {
      id: userMsgId,
      role: 'user',
      content: job.taskName,
      auditPrompt: prompt,
      timestamp: Date.now(),
      files: usedMaterialList,
      images: imageMaterials.length > 0 ? imageMaterials : undefined,
      isTemplateCall: true,
      taskName: job.taskName,
    };

    const assistantId = uuidv4();
    const assistantMsg: Message = {
      id: assistantId,
      role: 'assistant',
      content: '',
      reasoningContent: '',
      timestamp: Date.now(),
      isolated: true,
    };

    let next = [...currentMessages, userMessage, assistantMsg];
    onUpdateMessages(next);

    let finalMessages = await processChatStream(next, assistantId, undefined, true);

    const finalAssistant = finalMessages[finalMessages.length - 1];
    const fullContent = finalAssistant.content || '';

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

        if (saveRes.ok) {
          const data = await saveRes.json();
          finalMessages = finalMessages.map((m, i) =>
            i === finalMessages.length - 1 ? { ...m, reportId: data.id } : m
          );
          onUpdateMessages(finalMessages);

          // ==== 自动发送邮件（HTML 正文 + .md 附件 + 材料附件）====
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
                  message: `任务「${job.taskName}」已完成，报告见下方正文，附件包含报告与本次审核使用的材料。`,
                  extraAttachments: materialAttachmentUrls,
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
              console.log(`[Mail] ${mailRes.ok ? '✅' : '❌'} ${job.taskName} → ${emailConfig.to}（材料 ${materialAttachmentUrls.length} 个）`);
            } catch (mailErr: any) {
              const tip = `\n\n---\n\n> ⚠️ **邮件发送失败：**${mailErr.message}`;
              finalMessages = finalMessages.map((m, i) =>
                i === finalMessages.length - 1 ? { ...m, content: m.content + tip } : m
              );
              onUpdateMessages(finalMessages);
            }
          }
        }
      } catch (e) {
        console.error('[Report] 保存失败:', e);
      }
    }

    return finalMessages;
  };

  // ============================================================
  // 队列执行
  // ============================================================
  const executeAuditQueue = async (
    jobs: { taskId: string; taskName: string; materials: Record<string, MaterialFile[]> }[],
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
        materials={materials}
        parsing={parsing}
        onUploadMaterial={handleUploadMaterial}
        onRemoveMaterial={handleRemoveMaterial}
        onExecuteAudit={executeAuditQueue}
      />
    </div>
  );
}