import { useMemo, useSyncExternalStore } from 'react';

/**
 * 极简的 hash 路由。放在任意子路径下都能用，不需要服务器配置。
 *   #/                 工厂地图
 *   #/level/Q03        关卡
 *   #/demo/demo-rnn    拆机演示
 *   #/glossary         术语手册
 *   #/title            标题页和开场
 *   #/?course=...      带课程码的链接
 */

export interface Route {
  name: 'map' | 'level' | 'glossary' | 'demo' | 'title';
  id: string | null;
  query: URLSearchParams;
}

export function parseRoute(hash: string): Route {
  const [path, queryText = ''] = hash.replace(/^#/, '').split('?');
  const query = new URLSearchParams(queryText);
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'level' && parts[1]) return { name: 'level', id: parts[1], query };
  if (parts[0] === 'demo' && parts[1]) return { name: 'demo', id: parts[1], query };
  if (parts[0] === 'title') return { name: 'title', id: null, query };
  if (parts[0] === 'glossary') return { name: 'glossary', id: null, query };
  return { name: 'map', id: null, query };
}

function subscribe(callback: () => void): () => void {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return useMemo(() => parseRoute(hash), [hash]);
}

export function go(path: string): void {
  window.location.hash = path;
}
