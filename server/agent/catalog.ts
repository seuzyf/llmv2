import { scan } from './extensions.ts';
import { slideSkills } from '../slideSkills.ts';
import type { Action } from '../../src/agent.ts';

export function skills(entries = scan()) {
  const registry = new Map<string, { description: string; instructions: string; style?: string }>();
  registry.set('tmg-audit', {
    description: '设备选型审核 · 预检、分批取证、多轮子任务/子Agent执行 14 项规则与总报告汇总',
    instructions:
      '先调用 inventory 预检材料清单与缺件，再用 plan 制定分步计划。复杂多维核查可派发 subagent 在独立上下文执行，TMG 规则项逐项调用 audit（若未开启自动授权则等待批准）。缺件必须说明影响且不可判为通过。保留 [E编号]，不虚构证据。全部子任务完成后交叉比对差异并汇总总报告。',
  });
  for (const s of slideSkills(entries))
    registry.set(s.name, { ...s, description: '演示文稿大纲、版式与讲稿' });
  for (const s of entries) {
    if (!s.active || !s.instructions || registry.has(s.id) || s.id === 'guizang-ppt-skill') continue;
    registry.set(s.id, {
      description: s.description,
      instructions: s.instructions + '\n可用参考文件 ' + JSON.stringify(s.refs.slice(0, 60)),
    });
  }
  return registry;
}

export const tools = {
  plan: ['更新计划', 'steps:换行分隔的执行清单，最多24步', 'completed:从头已完成的步数'],
  use_skill: ['加载技能', 'name:技能名称'],
  skill_read: ['读取已加载技能的文档', 'name:技能名', 'file:相对路径', 'offset:起始字符，首次写0'],
  script: [
    '运行已加载技能的脚本',
    'name:技能名',
    'file:相对路径',
    'input:JSON字符串，包含字符串数组argv和字符串stdin',
  ],
  mcp: ['调用外部 MCP 工具', 'id:服务名/工具名', 'input:参数对象序列化为JSON字符串'],
  inventory: ['材料预检'],
  search: ['检索原文', 'query:材料中的关键词'],
  read: ['阅读证据', 'id:文件或证据编号 F0001 或 E0001', 'offset:从第几个片段开始，首次写0'],
  audit: ['执行单项 TMG 审核（若未自动授权则须用户批准）', 'taskId:预检中可执行的任务ID'],
  subagent: [
    '派发独立上下文的子 Agent 执行专项子任务',
    'title:子任务简短标题',
    'goal:清晰的子任务目标、取证范围与输出要求',
    'skill:可选技能名，无则写none',
  ],
  report: ['生成 Markdown 文件', 'title:报告名', 'content:完整报告正文'],
  slides: [
    '生成可编辑 PPTX',
    'title:演示标题',
    'content:以 ## 标题 分页，每页2至4条短要点，可用 > 讲稿： 添加演讲备注',
  ],
  open_artifact: ['读取此前产物', 'id:产物编号', 'offset:从第几个字符开始，首次写0'],
  ask: ['暂停并向用户提问', 'text:缺失的必要信息'],
  finish: ['结束本轮并答复', 'text:最终答复，列出已验证的成果和限制'],
};
export function definitions() {
  return Object.entries(tools).map(([name, [description, ...fields]]) => ({
    type: 'function',
    function: {
      name,
      description,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: Object.fromEntries(
          fields.map((f) => [f.split(':')[0], { type: 'string', description: f }]),
        ),
        required: fields.map((f) => f.split(':')[0]),
      },
    },
  }));
}
export function validate(value: unknown): Action {
  const a = value as Action;
  if (!a || typeof a.tool !== 'string' || !Object.hasOwn(tools, a.tool)) throw Error('工具未注册');
  const args = a.args ?? {};
  const fields = tools[a.tool as keyof typeof tools].slice(1).map((f) => f.split(':')[0]);
  if (typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some((k) => !fields.includes(k)))
    throw Error('工具参数不符合定义');
  const result: Record<string, string> = {};
  for (const field of fields) {
    const v = args[field] ?? (['offset', 'completed'].includes(field) ? '0' : '');
    if (
      !['string', 'number'].includes(typeof v) ||
      !String(v).trim() ||
      String(v).length > (['content', 'text', 'input'].includes(field) ? 30000 : 600)
    )
      throw Error('请检查字段 ' + field);
    result[field] = String(v).trim();
  }
  return { tool: a.tool, args: result };
}
