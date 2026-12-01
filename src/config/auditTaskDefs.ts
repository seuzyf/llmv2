// src/config/auditTaskDefs.ts
export interface AuditTaskDef {
    id: string;
    name: string;
    hint: string;
    iconName: string;
    theme: 'blue' | 'cyan';
    requires: string[];
    optional?: string[];
  }
  
  export const AUDIT_TASK_DEFS: AuditTaskDef[] = [
    {
      id: 'req_satisfaction', name: '需求满足性检查', iconName: 'Target', theme: 'cyan',
      hint: '技术标准是否满足需求评审表每一条要求',
      requires: ['technical_standard', 'requirement_review'],
      optional: ['review_meeting_minutes', 'supplier_reply_mail', 'supplier_tech_proposal', 'tech_evaluation_report'],
    },
    {
      id: 'standard_completeness', name: '技术标准完整性规范性', iconName: 'ClipboardCheck', theme: 'blue',
      hint: '关键技术要求 / 供应商信息 / DFS/ESD/网络安全 / 唯一性',
      requires: ['technical_standard'],
    },
    {
      id: 'framework_equipment', name: '框架设备检查', iconName: 'Layers', theme: 'cyan',
      hint: '框架技术标准与本次需求技术标准是否一致',
      requires: ['tech_evaluation_report'],
    },
    {
      id: 'spec_final_version', name: '技术应答规格书最终版', iconName: 'FileCheck2', theme: 'blue',
      hint: '技术标准与评估报告中的规格书是否一致',
      requires: ['technical_standard', 'tech_evaluation_report'],
    },
    {
      id: 'supplier_proposal_satisfaction', name: '供应商技术方案满足性', iconName: 'Wrench', theme: 'cyan',
      hint: '技术方案是否满足最终设备技术标准',
      requires: ['tech_evaluation_report'],
    },
    {
      id: 'standard_change_check', name: '技术标准变更检查', iconName: 'GitBranch', theme: 'blue',
      hint: '技术应答过程中是否有变更、评审时间是否合理',
      requires: ['tech_evaluation_report'],
    },
    {
      id: 'timeline_check', name: '时间逻辑检查', iconName: 'Clock', theme: 'cyan',
      hint: '会签 → 评审 → 技术应答 → 评估会签 → TMG 的时间顺序',
      requires: ['tech_evaluation_report', 'review_meeting_minutes'],
      optional: ['evaluation_sign_log', 'tmg_review_minutes', 'technical_standard'],
    },
    {
      // ★ 供应商应答符合性：只要求供应商应答文件
      id: 'supplier_reply_compliance',
      name: '供应商应答符合性',
      iconName: 'ListChecks',
      theme: 'blue',
      hint: '核验供应商技术应答文件对招标技术要求的符合性',
      requires: ['supplier_reply_mail'],
      optional: [
        'technical_standard',
        'requirement_review',
        'supplier_tech_proposal',
        'tech_evaluation_report',
        'review_meeting_minutes',
      ],
    },
    {
      id: 'potential_supplier', name: '潜在供应商检查', iconName: 'Users', theme: 'cyan',
      hint: '潜在供应商来源信息是否完整、扩大寻源是否经过审批',
      requires: ['tech_evaluation_report'],
    },
    {
      id: 'long_list_supplier', name: '长名单供应商检查', iconName: 'List', theme: 'blue',
      hint: '长名单筛选规则、应答邮件、是否含交付周期/价格/商务',
      requires: ['tech_evaluation_report'],
    },
    {
      id: 'short_list_supplier', name: '短名单供应商检查', iconName: 'Filter', theme: 'cyan',
      hint: '短名单是否来自长名单、筛选规则是否合规',
      requires: ['tech_evaluation_report'],
    },
    {
      id: 'tech_comparison', name: '技术对比分析检查', iconName: 'BarChart3', theme: 'blue',
      hint: '技术对比分析是否与最终技术标准一致',
      requires: ['tech_evaluation_report', 'technical_standard'],
    },
    {
      id: 'tmg_review_check', name: '是否经过 TMG 评审', iconName: 'Gavel', theme: 'cyan',
      hint: '首页项目名称 / 评审建议供应商是否在决策页',
      requires: ['tech_evaluation_report', 'tmg_review_minutes'],
    },
    {
      id: 'exclusive_risk', name: '独家风险评估检查', iconName: 'ShieldAlert', theme: 'blue',
      hint: '独家选型是否按金额经过对应层级主管审批',
      requires: ['tech_evaluation_report', 'exclusive_risk_mail'],
    },
  ];