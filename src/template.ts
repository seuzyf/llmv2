import type JSZip from 'jszip';

export interface Slot {
  id: number;
  page: number;
  sample: string;
  key: string;
  start: number;
  end: number;
  paragraph: number;
}
type Part = { path: string; xml: string };
export type Template = { file: File; parts: Part[]; slots: Slot[] };
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
function parse(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw Error('模板 XML 无效');
  return doc;
}
async function part(zip: JSZip, path: string) {
  const xml = await zip.file(path)?.async('string');
  if (!xml) throw Error('模板缺少幻灯片或关系文件');
  return parse(xml);
}
const paragraphs = (doc: Document) => Array.from(doc.getElementsByTagNameNS(drawing, 'p'));
const runs = (p: Element) => Array.from(p.getElementsByTagNameNS(drawing, 't'));

export async function readTemplate(file: File): Promise<Template> {
  const { default: Zip } = await import('jszip');
  const zip = await Zip.loadAsync(file);
  const presentation = await part(zip, 'ppt/presentation.xml');
  const rels = await part(zip, 'ppt/_rels/presentation.xml.rels');
  const parts: Part[] = [],
    slots: Slot[] = [];
  for (const slide of Array.from(presentation.getElementsByTagNameNS('*', 'sldId'))) {
    const id = slide.getAttributeNS(
      'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
      'id',
    );
    const rel = Array.from(rels.getElementsByTagNameNS('*', 'Relationship')).find(
      (r) => r.getAttribute('Id') === id,
    );
    const target = rel?.getAttribute('Target') || '';
    const path = target.startsWith('/') ? target.slice(1) : 'ppt/' + target;
    const xml = await zip.file(path)?.async('string');
    if (!xml) throw Error('无法读取幻灯片');
    parts.push({ path, xml });
    paragraphs(parse(xml)).forEach((p, paragraph) => {
      const text = runs(p)
        .map((t) => t.textContent)
        .join('');
      const cell = p.parentElement?.parentElement;
      const row = cell?.parentElement;
      const table = row?.parentElement;
      if (!text.trim() && cell?.localName === 'tc' && row && table) {
        const rowNo = Array.from(table.getElementsByTagNameNS(drawing, 'tr')).indexOf(row) + 1;
        const colNo = Array.from(row.getElementsByTagNameNS(drawing, 'tc')).indexOf(cell) + 1;
        const first = row.getElementsByTagNameNS(drawing, 'tc')[0]?.textContent?.trim() || '';
        slots.push({
          id: slots.length,
          page: parts.length,
          paragraph,
          sample: `空单元格 · 第${rowNo}行第${colNo}列 ${first}`,
          key: '',
          start: 0,
          end: 0,
        });
        return;
      }
      if (!text.trim()) return;
      const tags = [...text.matchAll(/\{\{([^{}]+)\}\}/g)];
      if (!tags.length)
        slots.push({
          id: slots.length,
          page: parts.length,
          paragraph,
          sample: text,
          key: '',
          start: 0,
          end: text.length,
        });
      for (const tag of tags)
        slots.push({
          id: slots.length,
          page: parts.length,
          paragraph,
          sample: text,
          key: tag[1].trim(),
          start: tag.index!,
          end: tag.index! + tag[0].length,
        });
    });
  }
  if (!slots.length) throw Error('模板没有可编辑文字，请添加文本框或表格');
  return { file, parts, slots };
}

// Replace in reverse order so offsets survive even when PowerPoint splits a marker across styled runs.
export async function exportTemplate(template: Template, slots: Slot[], values?: Map<string, string>) {
  const { default: Zip } = await import('jszip');
  const zip = await Zip.loadAsync(template.file);
  template.parts.forEach(({ path, xml }, i) => {
    const changes = slots.filter((s) => s.page === i + 1).reverse();
    if (!changes.length) return;
    const doc = parse(xml),
      ps = paragraphs(doc);
    for (const slot of changes) {
      const value = values ? values.get(slot.key)?.trim() || '待补充' : '{{' + slot.key + '}}';
      if (slot.end === 0) {
        const p = ps[slot.paragraph];
        const run = doc.createElementNS(drawing, 'a:r');
        const node = doc.createElementNS(drawing, 'a:t');
        node.textContent = value;
        run.appendChild(node);
        p.insertBefore(run, p.getElementsByTagNameNS(drawing, 'endParaRPr')[0] || null);
        continue;
      }
      let offset = 0;
      for (const run of runs(ps[slot.paragraph])) {
        const original = run.textContent || '';
        const start = offset;
        offset += original.length;
        if (offset <= slot.start || start >= slot.end) continue;
        run.textContent =
          original.slice(0, Math.max(0, slot.start - start)) +
          (start <= slot.start ? value : '') +
          original.slice(Math.max(0, slot.end - start));
      }
    }
    zip.file(path, new XMLSerializer().serializeToString(doc));
  });
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = template.file.name.replace(/\.pptx$/i, '') + (values ? '_已填充' : '_字段模板') + '.pptx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
