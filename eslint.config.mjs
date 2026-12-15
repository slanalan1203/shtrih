import { defineConfig, globalIgnores } from 'eslint/config';
import next from 'eslint-config-next/core-web-vitals';
import ts from 'eslint-config-next/typescript';
export default defineConfig([
  ...next,
  ...ts,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } },
  globalIgnores([
    '.next/**',
    '.data/**',
    '.runtime/**',
    'next-env.d.ts',
    'test-results/**',
    'playwright-report/**',
  ]),
]);
