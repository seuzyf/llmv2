// src/config/materials.ts
export interface MaterialDef {
    id: string;
    label: string;
    short: string;
    desc?: string;
    accept: string;
    isImage?: boolean;
  }
  
  export const MATERIALS: MaterialDef[] = [
    { id: 'technical_standard',     label: '《生产设备技术标准》',             short: '技术标准',   desc: '含会签信息的 PDF',   accept: '*/*' },
    { id: 'review_meeting_minutes', label: '《技术标准评审会议纪要邮件》',     short: '评审纪要',                          accept: '*/*' },
    { id: 'supplier_reply_mail',    label: '《供应商技术应答邮件》',           short: '供应商应答', desc: '含技术标准附件',     accept: '*/*' },
    { id: 'requirement_review',     label: '《生产设备引入需求评审表_机关》',   short: '需求评审表', desc: 'IEM 下载的 PDF',     accept: '*/*' },
    { id: 'tech_evaluation_report', label: '《生产设备技术评估报告》',         short: '评估报告',                          accept: '*/*' },
    { id: 'evaluation_sign_log',    label: '《技术评估报告会签日志截图》',     short: '会签截图',   desc: '走多模态',           accept: '*/*', isImage: true },
    { id: 'tmg_review_minutes',     label: '《技术评估报告 TMG 评审纪要》',   short: 'TMG纪要',                           accept: '*/*' },
    { id: 'exclusive_risk_mail',    label: '《独家选型综合风险评估及决策邮件》', short: '独家邮件',                          accept: '*/*' },
    { id: 'supplier_tech_proposal', label: '《供应商技术方案》',               short: '技术方案',   desc: '可选',              accept: '*/*' },
  ];
  
  export const getMaterial = (id: string) => MATERIALS.find((m) => m.id === id);