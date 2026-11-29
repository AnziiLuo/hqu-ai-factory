import type { z } from 'zod';
import type { Batch, Item, Reading } from '../data/types';
import type { Rng } from '../rng';

/** 生产线上的一个节点。生产线是一棵树：传感器和闸门是节点，箱子是叶子。 */
export interface LineNode {
  /** 在一条线内唯一，轨迹和界面都靠它定位 */
  id: string;
  /** 元件类型，对应注册表里的 ElementDef */
  type: string;
  /** 由该元件的参数格式校验 */
  params: Record<string, unknown>;
  /** 输出口；null 是空槽位 */
  out: Record<string, LineNode | null>;
}

export interface LineBlueprint {
  kind: 'line';
  /** 蓝图格式版本 */
  format: 1;
  /** 内核版本 */
  engine: number;
  levelId: string;
  levelVersion: number;
  root: LineNode | null;
}

/** 关卡里可用的一种元件 */
export interface PaletteEntry {
  type: string;
  /** 参数预设，例如传感器读哪个读数 */
  params?: Record<string, unknown>;
  cost?: number;
  /** 最多能放几个 */
  max?: number;
  /** 学生不能修改的参数 */
  locked?: string[];
}

/** 搭建和运行生产线时用到的关卡规则。Level 满足这个接口。 */
export interface LineRules {
  palette: PaletteEntry[];
  limits?: {
    maxElements?: number;
    maxElementCost?: number;
    /** 生产线上必须出现的元件类型，例如 ['learner'] */
    requires?: string[];
  };
  costs?: { reviewPerItem?: number; scrapGood?: number; missedDefect?: number };
}

export type Role = 'annotate' | 'route' | 'sink';

/** 一个对象流到某处时的状态 */
export interface ItemState {
  item: Item;
  /** 沿途累积的读数 */
  readings: Record<string, Reading>;
}

/** 判断依据，追查面板用它说明“为什么走这一边” */
export interface Because {
  reading: string;
  value: Reading;
  op: '>' | '<=' | '=' | 'band';
  threshold: number | string | [number, number];
}

/** 模型内部的一次判断，例如学习机里经过的一道闸门 */
export interface InnerStep {
  because: Because;
  taken: 'yes' | 'no';
}

export type Applied =
  | { kind: 'annotate'; readings: Record<string, Reading>; inner?: InnerStep[] }
  | { kind: 'route'; port: string; because: Because }
  | { kind: 'sink'; sink: string };

export interface TrainStep {
  kind: string;
  data: unknown;
}

export interface FitResult<P> {
  /** 训练后的参数，学到的模型放在这里 */
  params: P;
  /** 训练过程，供回放 */
  trace: TrainStep[];
}

export interface BuildContext {
  rules: LineRules;
  /** 这个位置上游已有的读数 */
  upstream: string[];
  newId(): string;
}

export interface RunContext {
  rules: LineRules;
  batch: Batch;
  /** 各读数的测量误差 */
  noise: Record<string, number>;
}

export interface FitContext {
  rules: LineRules;
  rng: Rng;
  noise: Record<string, number>;
  kinds: Record<string, 'number' | 'category'>;
}

/**
 * 元件定义。每种元件在内核注册一份，界面层另有对应的外观注册表。
 */
export interface ElementDef<P = Record<string, unknown>> {
  /** 注册名，例如 'gate' */
  type: string;
  role: Role;
  /** 输出口：annotate 为 ['next']，sink 为 [] */
  ports: readonly string[];
  /** 参数格式，蓝图校验也用它 */
  params: z.ZodType<P>;
  /** 用来区分元件栏里不同款式的参数，例如传感器的 reading */
  identity?: readonly string[];

  /** 放入槽位时的初始参数 */
  defaults(ctx: BuildContext): P;
  /** 放入时自动带出的下游节点 */
  scaffold?(ctx: BuildContext): Record<string, LineNode>;
  /** 计入简洁度的元件数 */
  size(p: P): number;
  /** 需要上游已提供的读数 */
  requires(p: P): string[];
  /** annotate 元件新增的读数 */
  provides(p: P): string[];
  /** 可训练元件是否已经训练好 */
  ready?(p: P): boolean;
  /** 清掉训练结果 */
  reset?(p: P): P;

  /** 运行，纯函数 */
  apply(state: ItemState, p: P, ctx: RunContext): Applied;
  /** 可训练元件：用流到这里的试产批对象训练 */
  fit?(p: P, train: ItemState[], upstream: string[], ctx: FitContext): FitResult<P>;
}
