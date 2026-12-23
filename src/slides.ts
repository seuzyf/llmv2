// All layout coordinates are points on a widescreen PowerPoint canvas.
export const themes = [
  { name: '深海蓝', ink: '112644', accent: '167D87', paper: 'F5F8FB', light: '6ADCCA' },
  { name: '松石绿', ink: '133B37', accent: '207451', paper: 'F6F9F1', light: 'CAEA80' },
  { name: '暮光紫', ink: '302350', accent: '7946AD', paper: 'FAF7FF', light: 'E3B5FF' },
];

type Element = {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  text?: string;
  size?: number;
  bold?: boolean;
  font?: string;
};
export type Slide = { notes?: string; background: string; elements: Element[] };

function wrap(text: string, capacity: number) {
  const lines: string[] = [];
  let line = '',
    used = 0;
  for (const char of text.match(/\[[EF]\d{4,}\]|./gu) || []) {
    const width =
      char.startsWith('[') && char.length > 1
        ? char.length * 0.66
        : /[ -~]/.test(char)
          ? /[MW@%]/.test(char)
            ? 1
            : 0.66
          : 1;
    if (used + width > capacity) {
      lines.push(line);
      line = '';
      used = 0;
    }
    line += char;
    used += width;
  }
  if (line) lines.push(line);
  return lines;
}

export function buildSlides(title: string, markdown: string, theme = themes[0], style = 'classic') {
  const magazine = style === 'magazine',
    swiss = style === 'swiss';
  const serif = magazine ? 'SimSun' : 'Microsoft YaHei';
  const slides: Slide[] = [];
  const { ink, accent, paper, light } = theme;
  const bodyPaper = magazine ? 'F9F5EA' : swiss ? 'FFFFFF' : paper;
  const create = (background: string) => {
    const page: Slide = { background, elements: [] };
    slides.push(page);
    return page;
  };
  const box = (page: Slide, x: number, y: number, w: number, h: number, color: string) => {
    page.elements.push({ x, y, w, h, color });
  };
  const label = (
    page: Slide,
    text: string,
    x: number,
    y: number,
    w: number,
    size: number,
    color: string,
    bold = false,
  ) => {
    page.elements.push({ font: bold ? serif : undefined, text, x, y, w, size, h: size * 1.35, color, bold });
  };
  const cover = create(swiss ? accent : ink);
  box(cover, 60, 65, 65, 6, light);
  label(
    cover,
    magazine ? 'EDITORIAL    /    01' : swiss ? 'GRID    +    01' : 'PRESENTATION',
    60,
    89,
    420,
    15,
    light,
    true,
  );
  const heading = wrap(title.trim() || '演示文稿', 16);
  heading.forEach((line, i) =>
    label(cover, line, 60, 258 - heading.length * 31 + i * 62, 840, 46, 'FFFFFF', true),
  );
  let section = '内容概览';
  let groups: string[][] = [];
  let rows = 0;
  let notes: string[] = [];
  function flush() {
    if (!groups.length) return;
    const page = create(bodyPaper);
    page.notes = notes.join('\n');
    notes = [];
    const short = groups.every((g) => g.join('').length <= 38);
    if (
      (magazine || swiss) &&
      short &&
      groups.length <= 4 &&
      (slides.length % 2 === 0 || groups.length === 2)
    ) {
      // Editorial lead and supporting points on a shared two-column grid.
      const split = swiss ? 384 : 432;
      box(page, 0, 0, split, 540, swiss ? accent : ink);
      label(page, String(slides.length - 1).padStart(2, '0'), 40, 30, 230, swiss ? 72 : 36, 'FFFFFF', true);
      const lines = wrap(section, 10);
      lines.forEach((line, i) => label(page, line, 40, 170 + 48 * i, split - 60, 30, 'FFFFFF', true));
      const step = 428 / groups.length;
      groups.forEach((g, i) => {
        const y = 58 + i * step;
        box(page, split + 34, y, 960 - split - 76, 1, accent);
        const body = wrap(g.join(''), 21);
        body.forEach((line, n) => label(page, line, split + 34, y + 15 + n * 30, 960 - split - 76, 20, ink));
      });
      label(page, String(slides.length).padStart(2, '0'), 860, 494, 70, 13, ink, true);
      groups = [];
      rows = 0;
      return;
    }
    label(page, 'SECTION   /   ' + String(slides.length - 1).padStart(2, '0'), 52, 28, 400, 14, accent, true);
    label(page, section, 52, 60, 856, section.length > 22 ? 23 : 31, ink, true);
    box(page, 52, 120, 856, 2, accent);
    let y = 148;
    const spacing = (330 - rows * 30) / groups.length;
    groups.forEach((lines, i) => {
      label(page, String(i + 1).padStart(2, '0'), 54, y + 3, 50, 15, accent, true);
      for (const line of lines) {
        label(page, line, 108, y, 795, 20, ink);
        y += 30;
      }
      y += spacing;
    });
    label(page, 'PRESENTATION', 52, 494, 450, 12, accent, true);
    label(page, String(slides.length).padStart(2, '0'), 860, 494, 70, 13, ink, true);
    groups = [];
    rows = 0;
  }
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const note = line.match(/^>\s*(?:讲稿|演讲备注)[：:]\s*(.+)/);
    if (note) {
      notes.push(note[1]);
      continue;
    }
    if (!line || /^[-| :]+$/.test(line) || line.startsWith('```')) continue;
    const clean = line
      .replace(/^#{1,6}\s+|^[-*>+]\s+/, '')
      .replace(/\*\*|`/g, '')
      .replace(/^\||\|$/g, '')
      .trim();
    if (!clean) continue;
    if (/^#{1,6}\s+/.test(line) && clean.length <= 34) {
      if (section !== '内容概览' && section !== title.trim() && !groups.length) groups.push([section]);
      flush();
      section = clean;
      continue;
    }
    const lines = wrap(clean, 37);
    while (lines.length) {
      if (groups.length >= 5 || rows === 10 || (rows && lines.length <= 10 && rows + lines.length > 10))
        flush();
      const part = lines.splice(0, 10 - rows);
      rows += part.length;
      groups.push(part);
    }
  }
  if (!groups.length && section !== '内容概览') groups.push([section]);
  flush();
  label(cover, `共 ${slides.length} 页`, 60, 460, 250, 16, light);
  for (let i = 0; i < 5; i++)
    box(cover, 742 + 31 * i, 472 - i * 14, 19, 18 + i * 14, i === 4 ? light : accent);
  return slides;
}

export async function makeDeck(slides: Slide[], title: string) {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const ppt = new PptxGenJS();
  ppt.layout = 'LAYOUT_WIDE';
  ppt.title = title;
  for (const slide of slides) {
    const page = ppt.addSlide();
    page.background = { color: slide.background };
    if (slide.notes) page.addNotes(slide.notes);
    for (const el of slide.elements) {
      const pos = { x: el.x / 72, y: el.y / 72, w: el.w / 72, h: el.h / 72 };
      if (el.text === undefined)
        page.addShape(ppt.ShapeType.rect, { ...pos, line: { transparency: 100 }, fill: { color: el.color } });
      else
        page.addText(el.text, {
          ...pos,
          margin: 0,
          fontFace: el.font || 'Microsoft YaHei',
          fontSize: el.size,
          bold: el.bold,
          color: el.color,
          fit: 'shrink',
          valign: 'middle',
          wrap: false,
        });
    }
  }
  return ppt;
}

export async function downloadSlides(slides: Slide[], title: string) {
  const ppt = await makeDeck(slides, title);
  await ppt.writeFile({ fileName: (title.trim().replace(/[\\/:*?"<>|]/g, '_') || '演示文稿') + '.pptx' });
}

// Standalone offline viewer. Only escaped slide text is embedded, never model-generated HTML.
export function downloadHtml(slides: Slide[], title: string) {
  const escape = (v: string) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const pages = slides
    .map((slide, i) => {
      const shapes = slide.elements
        .map((e) =>
          e.text === undefined
            ? `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="#${e.color}"/>`
            : `<text x="${e.x}" y="${e.y + e.size!}" font-size="${e.size}" font-weight="${e.bold ? 700 : 400}" font-family="${e.font || 'sans-serif'}" fill="#${e.color}">${escape(e.text)}</text>`,
        )
        .join('');
      return `<section ${i ? 'hidden' : ''}><svg viewBox="0 0 960 540" style="background:#${slide.background}">${shapes}</svg><aside>${escape(slide.notes || '')}</aside></section>`;
    })
    .join('');
  const html = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title>
<style>body{margin:0;background:#141821;color:white;display:grid;place-items:center;min-height:100dvh;font:15px system-ui}svg{width:min(100vw,calc((100dvh - 64px)*16/9));display:block}nav{display:flex;align-items:center;gap:18px;justify-content:center;height:50px}button{font:inherit;color:inherit;background:#30394b;border:0;padding:7px 12px;cursor:pointer}aside{display:none;position:absolute;bottom:65px;left:5%;right:5%;white-space:pre-wrap;background:#111e;padding:16px}.notes aside:not(:empty){display:block}</style>
<main>${pages}<nav><button onclick="move(-1)">上一页</button><span id="count"></span><button onclick="move(1)">下一页</button><button onclick="document.body.classList.toggle('notes')">讲稿</button></nav></main>
<script>
let n=0, start=0;const pages=document.querySelectorAll('section');
function move(d){pages[n].hidden=true;n=Math.max(0,Math.min(n+d,pages.length-1));pages[n].hidden=false;document.getElementById('count').textContent=(n+1)+' / '+pages.length}
document.onkeydown=e=>{if(e.key==='ArrowRight')move(1);if(e.key==='ArrowLeft')move(-1)};
document.ontouchstart=e=>start=e.touches[0].clientX;
document.ontouchend=e=>{const dx=e.changedTouches[0].clientX-start;if(Math.abs(dx)>55)move(dx<0?1:-1)};
move(0);
</script></html>`;
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  anchor.download = (title.trim().replace(/[\\/:*?"<>|]/g, '_') || '演示文稿') + '.html';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
}
