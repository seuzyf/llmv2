import { adminName, localPage, localHeaders } from './localAdmin';
export interface AuditNode {
  id: string;
  name: string;
  path: string;
  format: string;
  role: string;
  basis: string;
  readable: boolean;
  count: number;
  error: string;
}
export interface Task {
  id: string;
  name: string;
  requires: string[];
  optional: string[];
  extra_evidence_roles: string[];
}
export interface Plan {
  run: string;
  nodes: AuditNode[];
  tasks: Task[];
  warnings: string[];
  attachments: { name: string; state: string; reason: string; source_chain: string }[];
  materials: { id: string; label: string; short: string }[];
}
export interface AuditJob {
  run: string;
  taskId: string;
  taskName: string;
  roles: Record<string, string>;
  files: { name: string; desc: string }[];
}
export interface EmailConfig {
  enabled: boolean;
  to: string;
  cc?: string;
}
export interface Report {
  content: string;
  units: number;
  batches: number;
  verdict?: string;
  summary?: string;
  missingRequired?: string[];
}

export async function tmgRequest<T>(
  route: string,
  body: FormData | object,
  progress?: (text: string) => void,
  signal?: AbortSignal,
): Promise<T> {
  const headers = new Headers({
    ...localHeaders(),
    'x-user-name': encodeURIComponent(
      localPage ? adminName : localStorage.getItem('chat_username') || 'anonymous',
    ),
  });
  if (!(body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const res = await fetch('/api/tmg/' + route, {
    method: 'POST',
    headers,
    signal,
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error || '审核服务不可用');
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  while (true) {
    const { done, value } = await reader.read();
    const lines = (pending + (value || '')).split('\n');
    pending = done ? '' : lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      if (event.error) throw new Error(event.error);
      if (event.progress) progress?.(event.progress);
      if (event.result) return event.result;
    }
    if (done) throw new Error('审核服务中断，请检查 Python 环境或重试');
  }
}
