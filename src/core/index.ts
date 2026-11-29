/**
 * 内核入口。浏览器、命令行工具和测试共用这一份。
 * 内核不引用界面、浏览器接口和内容文件。
 */

/** 内核版本。修改任何会改变运行结果的代码时加一。 */
export const ENGINE_VERSION = 1;

export * from './rng';
export * from './data/types';
export * from './data/quality';
export * from './ml/normal';
export * from './ml/metrics';
export * from './ml/tree';
export * from './line';
export * from './level';
export * from './blueprint/code';
export * from './grid';
export * from './station/kit';
export * from './energy';
export * from './repair';
export * from './neuron';
export * from './vision';
export * from './demo';
export * from './control';
