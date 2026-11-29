import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { EMBEDDED_COURSE_ID, SINGLE_DIR, SINGLE_NAME } from './single-file';

/**
 * 单文件版（npm run build:single）要额外做的事。
 * 直接打开的本地文件读不了旁边的文件，所以图标和课程配置也并进这一个 HTML：
 * - 图标改成内嵌的地址；
 * - public/course.json 的内容放进一个 JSON 元素，程序启动时从这里读，不再去请求 course.json。
 */
function embedSiteFiles(): Plugin {
  return {
    name: 'reboot-factory:embed-site-files',
    transformIndexHtml: {
      // 赶在 Vite 处理地址之前：public 目录在单文件版里是关掉的，/favicon.svg 会被当成找不到的资源
      order: 'pre',
      handler(html) {
        const icon = readFileSync('public/favicon.svg').toString('base64');
        // 先解析一遍：course.json 写坏了就在构建时报错，不把坏的内容发出去
        const course = JSON.stringify(JSON.parse(readFileSync('public/course.json', 'utf8')));
        const withIcon = html.replace('href="/favicon.svg"', `href="data:image/svg+xml;base64,${icon}"`);
        if (withIcon === html) throw new Error('index.html 里没有找到图标的链接，单文件版无法内嵌图标。');
        return {
          html: withIcon,
          tags: [
            {
              tag: 'script',
              attrs: { type: 'application/json', id: EMBEDDED_COURSE_ID },
              // 课程名称里如果有 “<”，不能让它提前结束这个元素
              children: course.replace(/</g, '\\u003c'),
              injectTo: 'head',
            },
          ],
        };
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  return {
    // 相对路径，放在任意子路径下都能用
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      ...(single ? [embedSiteFiles(), viteSingleFile({ outputFileName: SINGLE_NAME })] : []),
    ],
    publicDir: single ? false : 'public',
    build: single
      ? {
          outDir: SINGLE_DIR,
          // 脚本已经并进页面，不需要预加载模块的那段兼容代码
          modulePreload: { polyfill: false },
        }
      : {},
    define: {
      __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? 'dev'),
    },
    test: {
      include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
      environment: 'node',
    },
  };
});
