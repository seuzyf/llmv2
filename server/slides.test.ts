import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { listServerTemplates, resolveServerTemplate } from './slideTemplates.ts';
import {
  buildSlides,
  convertSlideLayout,
  createStarterDeck,
  makeDeck,
  parseDeckFromOutput,
  renderDeck,
  renderSlideToSvgInner,
  themes,
} from '../src/slides.ts';

test('listServerTemplates scans both template/ and templates/, prioritizes custom templates over demo.pptx, and ignores lock files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'llmv2-tpl-'));
  try {
    fs.mkdirSync(path.join(root, 'template'));
    fs.mkdirSync(path.join(root, 'templates'));
    fs.writeFileSync(path.join(root, 'templates', 'demo.pptx'), 'demo');
    fs.writeFileSync(path.join(root, 'template', '公司汇报模板.pptx'), 'custom');
    fs.writeFileSync(path.join(root, 'template', '~$公司汇报模板.pptx'), 'lock');
    fs.writeFileSync(path.join(root, 'template', 'notes.txt'), 'ignore');

    const list = listServerTemplates(root);
    assert.equal(list.length, 2);
    assert.equal(list[0].id, 'template/公司汇报模板.pptx');
    assert.equal(list[0].isDemo, false);
    assert.equal(list[1].id, 'templates/demo.pptx');
    assert.equal(list[1].isDemo, true);

    assert.equal(resolveServerTemplate({}, root)?.id, 'template/公司汇报模板.pptx');
    assert.equal(resolveServerTemplate({ id: '../etc/passwd' }, root), undefined);

    // default.pptx takes highest priority regardless of directory
    fs.writeFileSync(path.join(root, 'templates', 'default.pptx'), 'def');
    assert.equal(resolveServerTemplate({}, root)?.name, 'default.pptx');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parseDeckFromOutput parses structured JSON decks and falls back to multi-layout Markdown conversion', () => {
  const jsonOutput = `<think>规划版式</think>
\`\`\`json
{
  "title": "自动化产线改造汇报",
  "slides": [
    { "layout": "cover", "title": "自动化产线改造汇报", "meta": ["制造部", "2026"] },
    {
      "layout": "flowchart",
      "title": "实施流程",
      "steps": [
        { "icon": "file", "title": "需求冻结", "desc": "确认节拍目标" },
        { "icon": "shield", "title": "风险评审", "desc": "核验安全合规", "kind": "decision" },
        { "icon": "rocket", "title": "产线投产", "desc": "试产转量产", "kind": "highlight" }
      ]
    },
    {
      "layout": "table",
      "title": "方案对比",
      "table": {
        "headers": ["指标", "方案A", "方案B"],
        "rows": [["预算", "100万", "130万"], ["周期", "4周", "6周"]]
      }
    }
  ]
}
\`\`\``;
  const deck = parseDeckFromOutput(jsonOutput, '默认标题');
  assert.equal(deck.title, '自动化产线改造汇报');
  assert.equal(deck.slides.length, 3);
  assert.equal(deck.slides[1].layout, 'flowchart');
  assert.equal(deck.slides[1].steps?.length, 3);
  assert.equal(deck.slides[2].layout, 'table');
  assert.equal(deck.slides[2].table?.rows.length, 2);

  const md = `# 评审汇报
## 核心指标
- 采购预算：120万元 控制良好
- 生产节拍：10.5秒 满足需求

## 参数对比
| 维度 | 厂商A | 厂商B |
| --- | --- | --- |
| 精度 | ±0.015mm | ±0.02mm |
| 风险 | 低风险 | 空载高风险 |

## 后续验证流程
- 样件准备 → 连续试产 → 精度判定 → 复审定标

## 评审结论与下一步
- 下发测试大纲：本周五前完成
- 现场连续测试：下周三前完成`;

  const mdDeck = parseDeckFromOutput(md, '评审汇报');
  const layouts = mdDeck.slides.map((s) => s.layout);
  assert.ok(layouts.includes('cover'));
  assert.ok(layouts.includes('metrics'));
  assert.ok(layouts.includes('table'));
  assert.ok(layouts.includes('flowchart'));
  assert.ok(layouts.includes('summary'));
});

test('renderDeck, convertSlideLayout, SVG rendering, and native PPTX generation succeed for all 10 layouts', async () => {
  const starter = createStarterDeck();
  const rendered = renderDeck(starter, themes[0], 'modern');
  assert.equal(rendered.length, starter.slides.length);

  // Verify flowchart has arrows & diamond, table has native table primitive, metrics has rects & icons
  assert.ok(rendered.some((s) => s.primitives.some((p) => p.kind === 'arrow')));
  assert.ok(rendered.some((s) => s.primitives.some((p) => p.kind === 'diamond')));
  assert.ok(rendered.some((s) => s.primitives.some((p) => p.kind === 'table')));
  assert.ok(rendered.some((s) => s.primitives.some((p) => p.kind === 'icon')));

  // Verify SVG serialization escapes properly and contains shapes
  const svgInner = renderSlideToSvgInner(rendered[2]);
  assert.ok(svgInner.includes('<rect') && svgInner.includes('<text'));

  // Verify layout conversion across all layouts
  const baseSlide = starter.slides[1];
  for (const target of ['cards', 'flowchart', 'table', 'comparison', 'timeline', 'split', 'summary', 'agenda'] as const) {
    const converted = convertSlideLayout(baseSlide, target);
    assert.equal(converted.layout, target);
    const out = renderDeck({ title: '测试', slides: [converted] }, themes[1], 'swiss');
    assert.ok(out[0].primitives.length > 0);
  }

  // Verify native pptxgenjs binary export & backwards-compatible buildSlides
  const ppt = await makeDeck(rendered, starter.title);
  const buf = (await ppt.write({ outputType: 'nodebuffer' })) as Buffer;
  assert.ok(Buffer.isBuffer(buf) && buf.length > 10000);

  const compatSlides = buildSlides('兼容性测试', '## 概览\n- 要点一\n- 要点二', undefined, 'magazine');
  assert.ok(compatSlides.length >= 2);
});
