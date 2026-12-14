import { defineConfig, globalIgnores } from 'eslint/config';
import nextPlugin from '@next/eslint-plugin-next';
import typescript from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default defineConfig([
  ...typescript.configs.recommended,
  { files: ['src/**/*.ts', 'src/**/*.tsx'], plugins: { '@next/next': nextPlugin, 'react-hooks': reactHooks },
    rules: { ...nextPlugin.configs['core-web-vitals'].rules, ...reactHooks.configs.recommended.rules } },
  globalIgnores(['.next/**', 'node_modules/**', '.runtime/**', '.data/**', 'next-env.d.ts']),
]);
