export type RunStatus = 'running' | 'approval' | 'question' | 'paused' | 'failed' | 'done';
export type TaskMode = 'general' | 'tmg_workflow';
export type SubtaskStatus = 'queued' | 'running' | 'approval' | 'done' | 'failed' | 'skipped';
export type Action = { version?: string; grant?: string; tool: string; args: Record<string, string> };
export type Entry = {
  kind: 'user' | 'assistant' | 'tool' | 'notice' | 'question';
  text: string;
  tool?: string;
  args?: Record<string, string>;
  error?: boolean;
  run?: string;
};
export interface SubtaskStep {
  time: number;
  phase: string;
  label: string;
  detail?: string;
}
export interface Subtask {
  id: string;
  kind: 'tmg_audit' | 'subagent';
  taskId?: string;
  title: string;
  goal?: string;
  partial?: boolean;
  status: SubtaskStatus;
  progress: string;
  verdict?: string;
  summary?: string;
  artifactId?: string;
  reportId?: string;
  units?: number;
  batches?: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  logs: SubtaskStep[];
}
export interface Artifact {
  id: string;
  name: string;
  description: string;
  run?: string;
  taskId?: string;
  verdict?: string;
  reportId?: string;
  kind?: 'report' | 'summary' | 'slides' | 'file';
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
  mode?: TaskMode;
  subtasks?: Subtask[];
  roles?: Record<string, string>;
  autoApproveAudit?: boolean;
  emailConfig?: { enabled: boolean; to: string; cc?: string };
}
export type Summary = Pick<AgentTask, 'id' | 'title' | 'updated' | 'status'> & {
  mode?: TaskMode;
  doneCount?: number;
  totalCount?: number;
};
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
export const subtaskStatuses: Record<SubtaskStatus, string> = {
  queued: '排队中',
  running: '执行中',
  approval: '待授权',
  done: '已完成',
  failed: '失败',
  skipped: '已跳过',
};
