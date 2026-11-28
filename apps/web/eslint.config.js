// @ts-check
import nextPlugin from '@next/eslint-plugin-next';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import root from '../../eslint.config.js';

/** Repo-wide flat config plus Next.js and React Hooks rules for the website. */
export default [
  ...root,
  { ignores: ['public/**', '.next/**', 'playwright-report/**', 'test-results/**'] },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
  },
  nextPlugin.configs['core-web-vitals'],
  reactHooks.configs.flat.recommended,
];
