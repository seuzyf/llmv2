export type RunStatus = 'running' | 'approval' | 'question' | 'paused' | 'failed' | 'done';
export type Action = { version?: string; grant?: string; tool: string; args: Record<string, string> };
export type Entry = {
  kind: 'user' | 'assistant' | 'tool' | 'notice' | 'question';
  text: string;
  tool?: string;
  args?: Record<string, string>;
  error?: boolean;
  run?: string;
};
export interface Artifact {
  id: string;
  name: string;
  description: string;
  run?: string;
}
export interface AgentTask {
  id: string;
  title: string;
  updated: number;
  revision: number;
  status: RunStatus;
  events: Entry[];
  steps: number;
  progress: string;
  pending?: Action;
  files: Artifact[];
  run?: string;
  skills: string[];
  plan: string[];
  completed: number;
}
export type Summary = Pick<AgentTask, 'id' | 'title' | 'updated' | 'status'>;
export type Catalog = {
  extensions?: { name: string; access: string }[];
  skills: { name: string; description: string }[];
  tools: Record<string, string>;
};
export const statuses: Record<RunStatus, string> = {
  running: '执行中',
  approval: '等待授权',
  question: '等待补充',
  paused: '已暂停',
  failed: '执行中断',
  done: '已完成',
};
