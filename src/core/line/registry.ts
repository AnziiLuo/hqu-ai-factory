import type { ElementDef } from './types';

// 注册表里的元件参数类型各不相同，取出后都要先经过各自的参数格式解析
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyElement = ElementDef<any>;

const registry = new Map<string, AnyElement>();

export function registerElement<P>(def: ElementDef<P>): void {
  registry.set(def.type, def as AnyElement);
}

export function getElement(type: string): AnyElement | undefined {
  return registry.get(type);
}

export function elementTypes(): string[] {
  return [...registry.keys()];
}
