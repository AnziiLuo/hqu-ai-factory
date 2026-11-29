import type { Shift, ShiftRow } from '../../core';
import { Sprite } from '../art/pixel';

/**
 * 配电房：把“这个班次订够了没有”摆成看得见的东西。
 *
 * 一台设备、一根功率表、一只总开关、一只浪费箱。功率表上有一道预订线：
 * 这个班次的实际功率涨过了它，总开关跳下来，设备停转；没涨过，多订的那一截算进浪费箱。
 *
 * 这里不算任何数：每个班次的实际、预订、跳没跳闸都是内核算好的（ShiftRow），
 * 页面告诉它现在放到第几个班次、这个班次放到了哪一小步。
 */

/** 一个班次在回放里分几小步：功率表先涨上去（前两步），再亮出结果（后两步） */
export const SHIFT_TICKS = 4;
const RESULT_TICK = 2;

/** 回放放到第 pos 小步时：正在放第几个班次，结果已经亮出来的有几个 */
export function replayAt(
  pos: number,
  count: number,
): { index: number | null; revealed: number; settled: boolean } {
  if (pos >= count * SHIFT_TICKS)
    return { index: count > 0 ? count - 1 : null, revealed: count, settled: true };
  const index = Math.floor(pos / SHIFT_TICKS);
  const settled = pos % SHIFT_TICKS >= RESULT_TICK;
  return { index, revealed: index + (settled ? 1 : 0), settled };
}

const fmt = (v: number) => String(Math.round(v * 10) / 10);

export function PowerRoom({
  rows,
  shifts,
  batchName,
  reading,
  index,
  settled,
  revealed,
  replaying,
}: {
  /** 这一批班次的结果，按先后 */
  rows: readonly ShiftRow[];
  shifts: readonly Shift[];
  batchName: string;
  /** 预估器读的那个读数：班次牌上写出来。不止一个读数时不写 */
  reading: { key: string; name: string; unit?: string } | null;
  /** 功率表上现在是第几个班次；null 是没有指着哪个班次 */
  index: number | null;
  /** 这个班次的结果亮出来了没有：没亮出来时功率表还在往上涨，开关和设备都还是好的 */
  settled: boolean;
  /** 结果已经亮出来的班次有几个：停产几班、浪费多少只数这些 */
  revealed: number;
  replaying: boolean;
}) {
  const row = index !== null ? (rows[index] ?? null) : null;
  const shift = row ? shifts.find((s) => s.id === row.id) : undefined;
  const top = Math.max(1, ...rows.map((r) => Math.max(r.actual, r.reserved))) * 1.08;
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / top) * 100))}%`;

  const tripped = !!row && settled && row.trip;
  const state = !row ? 'idle' : !settled ? 'rising' : row.trip ? 'trip' : 'ok';
  const seen = rows.slice(0, revealed);
  const stops = seen.filter((r) => r.trip).length;
  const wasted = seen.reduce((sum, r) => sum + (r.trip ? 0 : r.reserved - r.actual), 0);
  const spare = row && settled && !row.trip ? row.reserved - row.actual : 0;

  return (
    <section
      className="powerroom px-panel"
      aria-label="配电房"
      data-power-room
      data-state={state}
      data-shift={row?.id ?? ''}
      data-revealed={revealed}
      data-stops={stops}
    >
      <h3 className="powerroom-title">配电房</h3>

      {/* 班次牌：现在是哪个班次 */}
      <p className="powerroom-shift" data-shift-card>
        {row && shift ? (
          <>
            <span className="tabular">
              {batchName} 第 {index! + 1}/{rows.length} 班
            </span>
            <strong>{shift.name}</strong>
            {reading && (
              <span className="tabular">
                {reading.name} {fmt(shift.x[reading.key] ?? 0)}
                {reading.unit ?? ''}
              </span>
            )}
          </>
        ) : (
          <span>{replaying ? '准备开工……' : '指着图上或开关上的一个班次，这里显示它的功率。'}</span>
        )}
      </p>

      <div className="powerroom-floor">
        {/* 功率表：一根立柱。柱子是实际功率，横线是预订的电量 */}
        <div className="gauge" aria-hidden>
          <div className="gauge-tube">
            {row && (
              <>
                {/* 没亮出结果时柱子从 0 往上涨；高度的变化是过渡动画，关掉动画时直接到位 */}
                <div
                  className={`gauge-fill ${tripped ? 'is-over' : ''}`}
                  style={{ height: pct(row.actual) }}
                />
                {spare > 0 && (
                  <div className="gauge-spare" style={{ bottom: pct(row.actual), height: pct(spare) }} />
                )}
                <div className="gauge-mark" style={{ bottom: pct(row.reserved) }}>
                  <span className="tabular">预订 {fmt(row.reserved)}</span>
                </div>
              </>
            )}
          </div>
          <span className="gauge-name">功率表</span>
        </div>

        <div className="powerroom-kit" aria-hidden>
          <div className="powerroom-unit">
            <Sprite
              name={tripped ? 'breaker:off' : 'breaker:on'}
              px={5}
              className={tripped ? 'px-bump' : ''}
            />
            <span>总开关</span>
          </div>
          <div className="powerroom-unit">
            <Sprite
              name={tripped ? 'power:motor-off' : 'power:motor'}
              px={4}
              className={row && !tripped ? 'px-hop' : ''}
            />
            <span>{tripped ? '设备停转' : '设备'}</span>
          </div>
        </div>
      </div>

      {/* 这个班次的结果，写成一句话；读屏软件读这一句 */}
      <p
        className={`powerroom-line ${tripped ? 'is-trip' : ''}`}
        role={replaying ? undefined : 'status'}
        data-power-line
      >
        {!row
          ? ' '
          : !settled
            ? `实际功率……`
            : row.trip
              ? `实际 ${fmt(row.actual)} 千瓦，订少了 ${fmt(row.actual - row.reserved)}：跳闸，停产。`
              : `实际 ${fmt(row.actual)} 千瓦，多订 ${fmt(row.reserved - row.actual)}。`}
      </p>

      <dl className="powerroom-tally tabular">
        <div className={stops > 0 ? 'is-bad' : ''}>
          <dt>
            <Sprite name="breaker:off" px={2} /> 停产
          </dt>
          <dd data-tally="stops">
            {stops} <span>班</span>
          </dd>
        </div>
        <div>
          <dt>
            <Sprite name="power:bin" px={2} /> 浪费箱
          </dt>
          <dd data-tally="waste">
            {/* 多订的那一截掉进浪费箱：硬币每亮出一个班次重新落一次 */}
            {spare > 0 && <Sprite key={row?.id} name="power:coin" px={2} className="powerroom-coin" />}
            {fmt(wasted)} <span>千瓦</span>
          </dd>
        </div>
      </dl>
      <p className="powerroom-note">
        {revealed < rows.length
          ? `已经过了 ${revealed}/${rows.length} 个班次。`
          : `${batchName}，共 ${rows.length} 个。`}
        停产的班次不算浪费。
      </p>
    </section>
  );
}
