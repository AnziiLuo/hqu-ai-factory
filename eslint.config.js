import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['dist', 'dist-single', 'node_modules', 'playwright-report', 'test-results'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/app/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
  {
    // 内核不能引用界面、内容文件和 React
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/app/**', '**/content/**'], message: '内核不能引用界面层或内容文件。' },
            { group: ['react', 'react-dom', 'zustand', 'dexie'], message: '内核不能依赖界面库。' },
          ],
        },
      ],
      'no-restricted-globals': ['error', 'window', 'document', 'localStorage', 'indexedDB'],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: '请使用带种子的随机数 createRng。' },
        { object: 'Date', property: 'now', message: '内核不读取时间。' },
      ],
    },
  },
  {
    // 工具只调用内核
    files: ['tools/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['**/app/**'], message: '工具不能引用界面层。' }] },
      ],
    },
  },
);
