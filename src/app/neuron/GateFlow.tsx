import { gateSteps } from '../../core';

/**
 * “把软闸门拆开看”：选中一个零件时，画在闸门那台机器上的一小块。
 * 两个输入各沿一根线流进来，各乘上权重，加上偏置，得出一个数；这个数过最后那道判定，灯亮或者不亮。
 * 乘出来的数、加起来的数都由内核的 gateSteps 给，这里只管摆。
 */

export interface FlowEnd {
  /** 灯：亮（放行）、灭（拦下）、半亮（拿不准，或者只是交给下一个闸门的一个分数） */
  lamp: 'on' | 'off' | 'dim';
  text: string;
}

/** 显示用：最多三位小数，负号用全角的减号 */
export const shown = (v: number): string => {
  const r = Math.round(v * 1000) / 1000;
  return r < 0 ? `−${Math.abs(r)}` : String(r);
};
const weightText = (v: number): string => (v < 0 ? `× (${shown(v)})` : `× ${shown(v)}`);

const LAMP_TEXT = { on: '灯亮', off: '灯灭', dim: '灯半亮' } as const;

export function GateFlow({
  id,
  part,
  names,
  inputs,
  gate,
  end,
}: {
  /** 哪个闸门，写在 data-flow 上 */
  id: string;
  /** 零件的编号 */
  part: string;
  /** 两个输入叫什么 */
  names: [string, string];
  inputs: [number, number];
  /** 两个权重和偏置 */
  gate: readonly number[];
  end: FlowEnd;
}) {
  const steps = gateSteps(gate, inputs[0], inputs[1]);
  return (
    <div className="nr-flow tabular" data-flow={id} data-part={part} data-z={steps.z} data-lamp={end.lamp}>
      <p className="nr-flow-title">零件 {part} 流过这台机器</p>
      <ol className="nr-wires">
        {[0, 1].map((i) => (
          <li key={i} className="nr-wire">
            <span className="nr-wire-in">
              {names[i]} <strong>{shown(inputs[i])}</strong>
            </span>
            <span className="nr-wire-line" aria-hidden />
            <span className="nr-wire-op">{weightText(gate[i])}</span>
            <span className="nr-wire-line" aria-hidden />
            <span className="nr-wire-out">= {shown(steps.products[i])}</span>
          </li>
        ))}
        <li className="nr-wire">
          <span className="nr-wire-in">偏置</span>
          <span className="nr-wire-line" aria-hidden />
          <span className="nr-wire-op" />
          <span className="nr-wire-line" aria-hidden />
          <span className="nr-wire-out">{steps.bias < 0 ? shown(steps.bias) : `+ ${shown(steps.bias)}`}</span>
        </li>
        <li className="nr-wire is-sum">
          <span className="nr-wire-in">加起来</span>
          <span className="nr-wire-line" aria-hidden />
          <span className="nr-wire-op" />
          <span className="nr-wire-line" aria-hidden />
          <span className="nr-wire-out" data-flow-z>
            {shown(steps.z)}
          </span>
        </li>
      </ol>
      <p className="nr-lamp-row" data-flow-end>
        <span className={`nr-lamp is-${end.lamp}`} aria-hidden />
        <span>
          <strong>{LAMP_TEXT[end.lamp]}</strong>：{end.text}
        </span>
      </p>
    </div>
  );
}
