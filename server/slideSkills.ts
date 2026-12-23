import { scan } from './agent/extensions.ts';
export function slideSkills(entries = scan()) {
  return entries
    .filter((s) => s.active)
    .flatMap((entry) => {
      const { md } = entry;
      if (entry.id === 'guizang-ppt-skill') {
        const plan = md.split('#### 大纲协助')[1]?.split('#### 图片约定')[0];
        const styles = md.split('## 核心设计原则')[1];
        if (!plan || !styles) return [];
        return ['杂志风', '瑞士风'].map((name, i) => ({
          name: '归藏 · ' + name,
          style: i ? 'swiss' : 'magazine',
          instructions:
            '大纲协助' + plan + '\n' + styles.split('### 风格 ')[i + 1]?.split('\n## ')[0].slice(0, 1200),
        }));
      }
      // Other local profiles opt in with an explicit, bounded web instruction section.
      const instructions = md.match(/^## PPT_WEB\s*\n([\s\S]+?)(?=^## |(?![\s\S]))/m)?.[1]?.trim();
      if (!instructions || instructions.length > 6000) return [];
      return [{ name: entry.id, style: 'classic', instructions }];
    });
}
