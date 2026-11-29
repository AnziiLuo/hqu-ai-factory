import type { ReactNode } from 'react';
import type { RepairLevel, RepairPlan, RepairResult, RepairTask } from '../../core';
import type { Sfx } from '../fx/sound';

/** 维修站各种玩法的画面共用的几样东西。 */

export interface ViewProps {
  level: RepairLevel;
  task: RepairTask;
  plan: RepairPlan;
  result: RepairResult;
  editable: boolean;
  /** 改方案。sound 是这一下操作的声音；拖旋钮不出声 */
  set(patch: Partial<RepairPlan>, type: string, sound?: Sfx): void;
}

export interface RepairView {
  Deck(props: ViewProps): ReactNode;
  Actions?(props: ViewProps): ReactNode;
  Main(props: ViewProps): ReactNode;
  /** 地上黄线框左上角的牌子 */
  zone(props: ViewProps): string;
}

/** 一张纸：标题、内容 */
export function Sheet({ title, children, className = '', ...rest }: { title?: ReactNode; children: ReactNode; className?: string; [data: `data-${string}`]: unknown }) {
  return (
    <section className={`sheet ${className}`} {...rest}>
      {title && <h3 className="sheet-title">{title}</h3>}
      {children}
    </section>
  );
}

/** 控制台上的一块读数：上面一行小字，中间一个大数，下面一行小字 */
export function Meter({ label, value, note, ...rest }: { label: string; value: ReactNode; note?: string; [data: `data-${string}`]: unknown }) {
  return (
    <div className="hotbar-limits deck-meter" {...rest}>
      <p className="meter-label">{label}</p>
      <p className="meter-value tabular">{value}</p>
      {note && <p className="meter-label">{note}</p>}
    </div>
  );
}

/** 加、拆了东西之后，原来聚焦的按钮不在了：把焦点交给同一个位置上新出现的控件，键盘操作不用从头再找 */
export function focusLater(selector: string): void {
  setTimeout(() => document.querySelector<HTMLElement>(selector)?.focus(), 0);
}
