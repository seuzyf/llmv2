// src/config/auditTasks.tsx
import {
    FileSpreadsheet, Target, ClipboardCheck, Layers, FileCheck2, Wrench,
    GitBranch, Clock, ListChecks, Users, List, Filter, BarChart3, Gavel, ShieldAlert,
  } from 'lucide-react';
  import type { LucideIcon } from 'lucide-react';
  import { AUDIT_TASK_DEFS, AuditTaskDef } from './auditTaskDefs';
  
  const ICON_MAP: Record<string, LucideIcon> = {
    FileSpreadsheet, Target, ClipboardCheck, Layers, FileCheck2, Wrench,
    GitBranch, Clock, ListChecks, Users, List, Filter, BarChart3, Gavel, ShieldAlert,
  };
  
  export interface AuditTask extends AuditTaskDef { icon: LucideIcon; }
  
  export const AUDIT_TASKS: AuditTask[] = AUDIT_TASK_DEFS.map((d) => ({
    ...d,
    icon: ICON_MAP[d.iconName] ?? FileCheck2,
  }));
  
  export const getAuditTask = (id: string) => AUDIT_TASKS.find((t) => t.id === id);