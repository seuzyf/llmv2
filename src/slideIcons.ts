export type IconName =
  | 'target'
  | 'shield'
  | 'cpu'
  | 'trending'
  | 'alert'
  | 'check'
  | 'clock'
  | 'users'
  | 'layers'
  | 'zap'
  | 'chart'
  | 'wrench'
  | 'award'
  | 'file'
  | 'globe'
  | 'lock'
  | 'rocket'
  | 'compass'
  | 'database'
  | 'settings'
  | 'lightbulb'
  | 'dollar'
  | 'factory'
  | 'arrow';

export interface IconDef {
  label: string;
  elements: string[]; // SVG child tags inside viewBox="0 0 24 24"
}

export const ICON_LIBRARY: Record<IconName, IconDef> = {
  target: {
    label: '目标',
    elements: [
      '<circle cx="12" cy="12" r="9"/>',
      '<circle cx="12" cy="12" r="5"/>',
      '<circle cx="12" cy="12" r="1.5"/>',
    ],
  },
  shield: {
    label: '安全合规',
    elements: [
      '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
      '<path d="m9 12 2 2 4-4"/>',
    ],
  },
  cpu: {
    label: '设备技术',
    elements: [
      '<rect x="6" y="6" width="12" height="12" rx="2"/>',
      '<rect x="9" y="9" width="6" height="6"/>',
      '<path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    ],
  },
  trending: {
    label: '趋势增长',
    elements: [
      '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/>',
      '<polyline points="16 7 22 7 22 13"/>',
    ],
  },
  alert: {
    label: '风险预警',
    elements: [
      '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>',
      '<line x1="12" y1="9" x2="12" y2="13"/>',
      '<line x1="12" y1="17" x2="12.01" y2="17"/>',
    ],
  },
  check: {
    label: '达成通过',
    elements: [
      '<circle cx="12" cy="12" r="9"/>',
      '<path d="m9 12 2 2 4-4"/>',
    ],
  },
  clock: {
    label: '周期进度',
    elements: [
      '<circle cx="12" cy="12" r="9"/>',
      '<polyline points="12 7 12 12 15.5 14"/>',
    ],
  },
  users: {
    label: '团队供应',
    elements: [
      '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>',
      '<circle cx="9" cy="7" r="4"/>',
      '<path d="M22 21v-2a4 4 0 0 0-3-3.87"/>',
      '<path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    ],
  },
  layers: {
    label: '架构分层',
    elements: [
      '<polygon points="12 2 2 7 12 12 22 7 12 2"/>',
      '<polyline points="2 12 12 17 22 12"/>',
      '<polyline points="2 17 12 22 22 17"/>',
    ],
  },
  zap: {
    label: '高效性能',
    elements: [
      '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    ],
  },
  chart: {
    label: '数据分析',
    elements: [
      '<line x1="4" y1="20" x2="20" y2="20"/>',
      '<rect x="6" y="12" width="3" height="8" rx="0.5"/>',
      '<rect x="11" y="8" width="3" height="12" rx="0.5"/>',
      '<rect x="16" y="4" width="3" height="16" rx="0.5"/>',
    ],
  },
  wrench: {
    label: '工程运维',
    elements: [
      '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    ],
  },
  award: {
    label: '质量认证',
    elements: [
      '<circle cx="12" cy="8" r="6"/>',
      '<path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/>',
    ],
  },
  file: {
    label: '文档方案',
    elements: [
      '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>',
      '<polyline points="14 2 14 8 20 8"/>',
      '<line x1="8" y1="13" x2="16" y2="13"/>',
      '<line x1="8" y1="17" x2="13" y2="17"/>',
    ],
  },
  globe: {
    label: '生态市场',
    elements: [
      '<circle cx="12" cy="12" r="9"/>',
      '<line x1="3" y1="12" x2="21" y2="12"/>',
      '<path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z"/>',
    ],
  },
  lock: {
    label: '风控权限',
    elements: [
      '<rect x="5" y="11" width="14" height="10" rx="2"/>',
      '<path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    ],
  },
  rocket: {
    label: '落地推进',
    elements: [
      '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/>',
      '<path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>',
      '<path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/>',
      '<path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    ],
  },
  compass: {
    label: '战略方向',
    elements: [
      '<circle cx="12" cy="12" r="9"/>',
      '<polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
    ],
  },
  database: {
    label: '数据资产',
    elements: [
      '<ellipse cx="12" cy="5" rx="8" ry="3"/>',
      '<path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/>',
      '<path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>',
    ],
  },
  settings: {
    label: '参数配置',
    elements: [
      '<circle cx="12" cy="12" r="3"/>',
      '<path d="M12 2v3M12 19v3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M2 12h3M19 12h3M4.93 19.07l2.12-2.12M16.95 7.05l2.12-2.12"/>',
    ],
  },
  lightbulb: {
    label: '洞察建议',
    elements: [
      '<path d="M9 18h6"/>',
      '<path d="M10 22h4"/>',
      '<path d="M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2z"/>',
    ],
  },
  dollar: {
    label: '成本预算',
    elements: [
      '<circle cx="12" cy="12" r="9"/>',
      '<path d="M12 7v10"/>',
      '<path d="M15 9.5a2.5 2.5 0 0 0-2.5-2h-1a2 2 0 0 0 0 4h1.5a2 2 0 0 1 0 4h-2a2.5 2.5 0 0 1-2.5-2"/>',
    ],
  },
  factory: {
    label: '生产制造',
    elements: [
      '<path d="M3 20h18V9l-5 3V9l-5 3V4H3z"/>',
      '<line x1="7" y1="16" x2="9" y2="16"/>',
      '<line x1="12" y1="16" x2="14" y2="16"/>',
    ],
  },
  arrow: {
    label: '推进流转',
    elements: [
      '<circle cx="12" cy="12" r="9"/>',
      '<path d="M8 12h8"/>',
      '<path d="m12 8 4 4-4 4"/>',
    ],
  },
};

export const ICON_NAMES = Object.keys(ICON_LIBRARY) as IconName[];

const KEYWORD_ICON_RULES: [RegExp, IconName][] = [
  [/风险|预警|隐患|异常|警告|缺陷|短板|排他|缺件|问题/i, 'alert'],
  [/合规|安全|审核|风控|保障|防线|护航/i, 'shield'],
  [/预算|成本|报价|费用|金额|资金|投资|万元|价格|ROI/i, 'dollar'],
  [/周期|进度|排期|交付|时间|截止|里程碑|阶段|计划/i, 'clock'],
  [/供应商|厂商|团队|人员|部门|客户|组织|角色|协同/i, 'users'],
  [/设备|精度|硬件|芯片|系统|算法|AI|模型|技术/i, 'cpu'],
  [/产线|制造|生产|工艺|车间|产能|良率|测试|实测/i, 'factory'],
  [/效率|节拍|性能|提速|优化|瓶颈|突破|亮点/i, 'zap'],
  [/数据|指标|统计|对比|评估|占比|量化|报表/i, 'chart'],
  [/增长|趋势|收益|提升|预测|曲线/i, 'trending'],
  [/目标|定位|核心|关键|聚焦|选型/i, 'target'],
  [/通过|达标|完成|满足|验证|结论|确认/i, 'check'],
  [/架构|分层|流程|模块|框架|体系|集成/i, 'layers'],
  [/运维|工程|实施|部署|调试|改造|维护/i, 'wrench'],
  [/质量|认证|标准|资质|优势|标杆|领先/i, 'award'],
  [/文档|材料|报告|合同|清单|规范|记录/i, 'file'],
  [/市场|行业|生态|全球|趋势|外部/i, 'globe'],
  [/权限|保密|管控|隔离|锁/i, 'lock'],
  [/启动|落地|推进|行动|下一步|上线|执行/i, 'rocket'],
  [/策略|方向|路线|规划|路径|决策/i, 'compass'],
  [/数据库|存储|资产|证据|知识库/i, 'database'],
  [/参数|配置|设置|指标项/i, 'settings'],
  [/建议|洞察|思路|方案|总结|启示/i, 'lightbulb'],
];

export function resolveIconName(hint?: string, fallbackText = '', index = 0): IconName {
  if (hint) {
    const normalized = hint.trim().toLowerCase() as IconName;
    if (normalized in ICON_LIBRARY) return normalized;
    for (const [pattern, icon] of KEYWORD_ICON_RULES) {
      if (pattern.test(hint)) return icon;
    }
  }
  if (fallbackText) {
    for (const [pattern, icon] of KEYWORD_ICON_RULES) {
      if (pattern.test(fallbackText)) return icon;
    }
  }
  const defaults: IconName[] = ['target', 'layers', 'chart', 'lightbulb', 'rocket', 'shield'];
  return defaults[index % defaults.length];
}

export function iconToSvgString(name: IconName, colorHex: string, size = 24): string {
  const def = ICON_LIBRARY[name] || ICON_LIBRARY.target;
  const stroke = colorHex.startsWith('#') ? colorHex : `#${colorHex}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${def.elements.join('')}</svg>`;
}

const pngCache = new Map<string, Promise<string | null>>();

export function iconToPngDataUrl(name: IconName, colorHex: string, size = 128): Promise<string | null> {
  const key = `${name}:${colorHex}:${size}`;
  const cached = pngCache.get(key);
  if (cached) return cached;

  const task = new Promise<string | null>((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const svg = iconToSvgString(name, colorHex, size);
      const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.clearRect(0, 0, size, size);
          ctx.drawImage(img, 0, 0, size, size);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    } catch {
      resolve(null);
    }
  });

  pngCache.set(key, task);
  return task;
}
