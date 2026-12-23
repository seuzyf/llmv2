import fs from 'node:fs';
import path from 'node:path';

export interface ServerTemplateInfo {
  id: string;
  name: string;
  dir: string;
  size: number;
  updatedAt: number;
  isDemo: boolean;
}

export interface ServerTemplateEntry extends ServerTemplateInfo {
  filePath: string;
}

const TEMPLATE_DIRS = ['template', 'templates'] as const;

export function listServerTemplates(rootDir = process.cwd()): ServerTemplateEntry[] {
  const entries: ServerTemplateEntry[] = [];
  for (const dir of TEMPLATE_DIRS) {
    const absDir = path.resolve(rootDir, dir);
    if (!fs.existsSync(absDir)) continue;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(absDir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;

    let names: string[];
    try {
      names = fs.readdirSync(absDir);
    } catch {
      continue;
    }

    for (const name of names) {
      if (!name.toLowerCase().endsWith('.pptx')) continue;
      if (name.startsWith('~$') || name.startsWith('.')) continue;
      const filePath = path.join(absDir, name);
      try {
        const fileStat = fs.statSync(filePath);
        if (!fileStat.isFile()) continue;
        entries.push({
          id: `${dir}/${name}`,
          name,
          dir,
          filePath,
          size: fileStat.size,
          updatedAt: fileStat.mtimeMs,
          isDemo: name.toLowerCase() === 'demo.pptx',
        });
      } catch {
        continue;
      }
    }
  }

  entries.sort((a, b) => {
    const rank = (e: ServerTemplateEntry) => {
      const lower = e.name.toLowerCase();
      if (lower === 'default.pptx') return 0;
      if (!e.isDemo) return 1;
      return 2;
    };
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    if (a.dir !== b.dir) return a.dir === 'template' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  return entries;
}

export function resolveServerTemplate(
  query: { id?: string; name?: string } = {},
  rootDir = process.cwd(),
): ServerTemplateEntry | undefined {
  const entries = listServerTemplates(rootDir);
  if (!entries.length) return undefined;
  if (query.id) {
    return entries.find((e) => e.id === query.id);
  }
  if (query.name) {
    return entries.find((e) => e.name === query.name);
  }
  return entries[0];
}
