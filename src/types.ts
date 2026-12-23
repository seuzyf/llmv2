// src/types.ts
export interface MessageFile {
  name: string;
  url: string;
  content: string;
  isTruncated?: boolean;
  hasError?: boolean;
  desc?: string;              // 材料副标题（实际文件名）
}

export interface MessageImage {
  name: string;
  base64: string;
}

export interface Citation {
  id: string;
  name: string;
  content: string;
  url?: string;
  type?: 'file' | 'history';
}

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  reasoningContent?: string;
  timestamp: number;
  files?: MessageFile[];
  images?: MessageImage[];
  citations?: Citation[];
  isUploading?: boolean;
  progress?: number;
  isTemplateCall?: boolean;
  taskName?: string;
  auditRun?: string;
  auditPrompt?: string;       // 真正发给模型的 prompt（不进气泡）
  reportId?: string;          // 保存后的报告 ID
  isolated?: boolean;         // 【新增】审核任务专用：隔离上下文，不带历史
  speed?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  messages: Message[];
  updatedAt: number;
}