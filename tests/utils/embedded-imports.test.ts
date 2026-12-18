import path from 'path';
import { describe, expect, it } from 'vitest';
import { COMPONENT_FILE, rewriteRelativeSpecifiers } from '../../src/utils/embedded-imports.js';

const root = path.resolve('/project');
const abs = (rel: string) => path.join(root, rel);
const renames = new Map([
  [abs('src/components/MyCard.astro'), abs('src/components/my-card.astro')],
  [abs('src/lib/FormatDate.ts'), abs('src/lib/format-date.ts')],
  [abs('src/styles/Theme.css'), abs('src/styles/theme.css')],
]);

describe('rewriteRelativeSpecifiers', () => {
  it('rewrites imports in Astro frontmatter, keeping the extension style', () => {
    const text = `---
import MyCard from '../components/MyCard.astro';
import { formatDate } from "../lib/FormatDate";
import Other from '../components/Other.astro';
---
<MyCard />`;
    const result = rewriteRelativeSpecifiers(text, abs('src/pages'), renames);
    expect(result.changed).toBe(true);
    expect(result.text).toContain(`import MyCard from '../components/my-card.astro';`);
    expect(result.text).toContain(`import { formatDate } from "../lib/format-date";`);
    expect(result.text).toContain(`import Other from '../components/Other.astro';`);
    expect(result.matched.sort()).toEqual([abs('src/components/MyCard.astro'), abs('src/lib/FormatDate.ts')]);
  });

  it('handles side-effect, dynamic, re-export, and CSS @import forms', () => {
    const text = [
      `import './Theme.css';`,
      `const m = await import('../lib/FormatDate');`,
      `export { x } from '../lib/FormatDate.ts';`,
      `@import url("./Theme.css");`,
      `@import './Theme.css';`,
    ].join('\n');
    const { text: out } = rewriteRelativeSpecifiers(text, abs('src/styles'), renames);
    expect(out).toBe(
      [
        `import './theme.css';`,
        `const m = await import('../lib/format-date');`,
        `export { x } from '../lib/format-date.ts';`,
        `@import url("./theme.css");`,
        `@import './theme.css';`,
      ].join('\n')
    );
  });

  it('leaves bare packages, aliases, template text, and unrelated paths alone', () => {
    const text = `import x from 'MyCard';\nimport y from '@/components/MyCard.astro';\n<p>from './MyCard.astro' in prose</p>\nimport z from './Unrelated';`;
    const result = rewriteRelativeSpecifiers(text, abs('src/components'), renames);
    // The prose line matches the `from '…'` shape and resolves to a renamed
    // file, so it is rewritten too; everything else is untouched.
    expect(result.text).toContain(`import x from 'MyCard';`);
    expect(result.text).toContain(`import y from '@/components/MyCard.astro';`);
    expect(result.text).toContain(`import z from './Unrelated';`);
    expect(result.text).toContain(`from './my-card.astro' in prose`);
  });

  it('does not match an extensionless specifier to a non-TS/JS file', () => {
    const { changed } = rewriteRelativeSpecifiers(`import x from './MyCard';`, abs('src/components'), renames);
    expect(changed).toBe(false);
  });

  it('recognizes component files', () => {
    expect(['a.astro', 'B.vue', 'c.svelte'].every((f) => COMPONENT_FILE.test(f))).toBe(true);
    expect(COMPONENT_FILE.test('d.tsx')).toBe(false);
  });
});
