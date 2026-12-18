/**
 * Vue adapter (Vite + Vue, as `create-vue` scaffolds it).
 *
 *  Tailwind → https://tailwindcss.com/docs/installation/using-vite
 *  ESLint   → https://eslint.vuejs.org/user-guide/ (`flat/essential`, the
 *             preset `create-vue` uses; vue-eslint-parser with the
 *             typescript-eslint parser for `<script lang="ts">`)
 *  Vitest   → https://vuejs.org/guide/scaling-up/testing (Vitest +
 *             @vue/test-utils + jsdom, merged into vite.config as create-vue does)
 *  Cypress  → https://docs.cypress.io/app/component-testing/vue/overview
 *  Jest is not offered: the Vue docs recommend Vitest for Vite projects.
 */
import { firstExisting, patchViteConfigForTailwind, VITE_CONFIGS } from './shared.js';
import type { EslintContribution, FileEntry, FrameworkAdapter } from './types.js';

/** eslint-plugin-vue rules shared by Vue and Nuxt. */
export function vueEslint(hasTs: boolean, extraEntries: string[] = []): EslintContribution {
  return {
    packages: ['eslint-plugin-vue'],
    imports: ["import pluginVue from 'eslint-plugin-vue';"],
    entries: [
      "...pluginVue.configs['flat/essential']",
      // <script lang="ts"> in .vue files: vue-eslint-parser hands the script
      // to the TypeScript parser, and (as for .ts files) TypeScript's own
      // checks replace `no-undef`.
      ...(hasTs
        ? [`{ files: ['**/*.vue'], languageOptions: { parserOptions: { parser: tseslint.parser } }, rules: { 'no-undef': 'off' } }`]
        : []),
      ...extraEntries,
    ],
  };
}

async function vueVitest(projectDir: string, hasTs: boolean): Promise<FileEntry[]> {
  const viteConfig = await firstExisting(projectDir, VITE_CONFIGS);
  const ext = hasTs ? 'ts' : 'js';
  const config = viteConfig
    ? `import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './${viteConfig}';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      exclude: [...configDefaults.exclude, 'e2e/**'],
    },
  }),
);
`
    : `import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'jsdom',
  },
});
`;
  return [
    [`vitest.config.${ext}`, config],
    [
      `__tests__/example.spec.${ext}`,
      `import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';

// Replace with your own component: import MyComponent from '../src/components/MyComponent.vue';
const Hello = defineComponent({
  props: { msg: { type: String, required: true } },
  setup: (props) => () => h('h1', props.msg),
});

describe('Hello', () => {
  it('renders the message', () => {
    const wrapper = mount(Hello, { props: { msg: 'Hello Vitest' } });
    expect(wrapper.text()).toContain('Hello Vitest');
  });
});
`,
    ],
  ];
}

function vueCypress(hasTs: boolean): FileEntry[] {
  const ext = hasTs ? 'ts' : 'js';
  return [
    [
      `cypress.config.${ext}`,
      `import { defineConfig } from 'cypress';

export default defineConfig({
  component: {
    devServer: {
      framework: 'vue',
      bundler: 'vite',
    },
  },
});
`,
    ],
    [`cypress/support/component.${ext}`, `// Runs before every component test. Put global config and imports here.\n`],
    [
      `cypress/component/example.cy.${ext}`,
      `import { mount } from 'cypress/vue';
import { defineComponent, h } from 'vue';

// Replace with your own component.
const Hello = defineComponent({ setup: () => () => h('h1', 'Hello World') });

describe('Hello', () => {
  it('renders', () => {
    mount(Hello);
    cy.get('h1').should('contain', 'Hello World');
  });
});
`,
    ],
  ];
}

export const vue: FrameworkAdapter = {
  id: 'vue',
  name: 'Vue',
  // No Vue-specific config file: a Vite project with the `vue` dependency.
  detect: { configFiles: [], dependencies: ['vue'] },
  usesVite: true,
  ui: 'vue',
  sourceExtensions: ['vue'],
  outputDirs: ['dist', 'dist-ssr', 'coverage'],
  lintIgnores: [],
  // Vue Router maps routes in code, so no file name is load-bearing.
  isProtectedFile: () => false,
  protectedGlobs: [],
  tailwind: {
    cssCandidates: ['./src/assets/main.css', './src/style.css', './src/index.css'],
    packages: ['@tailwindcss/vite'],
    patchConfig: patchViteConfigForTailwind,
  },
  eslint: ({ hasTs }) => vueEslint(hasTs),
  prettier: { plugins: [], overrides: [] },
  test: {
    runners: ['vitest', 'cypress'],
    dependencies: (runner) =>
      runner === 'cypress' ? ['cypress'] : ['vitest', '@vue/test-utils', 'jsdom'],
    files: (runner, hasTs, projectDir) =>
      runner === 'cypress' ? Promise.resolve(vueCypress(hasTs)) : vueVitest(projectDir, hasTs),
  },
  // shadcn-vue is a community port, not part of shadcn/ui.
  shadcn: { supported: false },
};
