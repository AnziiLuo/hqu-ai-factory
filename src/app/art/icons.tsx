import type { ReactNode } from 'react';
import type { Grade } from '../../core';

/**
 * 第二版的图标和小图形。全部是代码画的矢量图，放大不糊，单文件版不用带图片。
 * 图标只是装饰：旁边总有文字，所以一律 aria-hidden。
 */

const S = 'var(--color-steel)';
const SL = 'var(--color-steel-light)';
const SD = 'var(--color-steel-dark)';
const INK = 'var(--color-ink)';

function Frame({ size, children, title }: { size: number; children: ReactNode; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} aria-label={title} className="shrink-0">
      {children}
    </svg>
  );
}

/** 设备的底座：一块带厚度的小台子，各种元件图标共用 */
function Base({ tone = SL }: { tone?: string }) {
  return (
    <>
      <rect x={3} y={8} width={26} height={20} rx={4} fill={SD} />
      <rect x={3} y={5} width={26} height={20} rx={4} fill={tone} stroke={SD} strokeWidth={1.4} />
    </>
  );
}

/** 元件图标的内容，画在 32×32 的格子里。生产线上的元件和元件栏用同一套。 */
export function elementArt(type: string, params: Record<string, unknown> = {}): ReactNode {
  const reading = String(params.reading ?? '');
  const sink = String(params.sink ?? '');
  switch (type) {
    case 'sensor':
      if (reading === 'crack')
        return (
          <>
            <Base />
            <path d="M8 19l4-5 3 3 4-6" fill="none" stroke="var(--color-critical)" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
            <circle cx={19} cy={13} r={5.5} fill="rgba(255,255,255,0.55)" stroke={INK} strokeWidth={1.6} />
            <path d="M23 17l4 4" stroke={INK} strokeWidth={2.4} strokeLinecap="round" />
          </>
        );
      if (reading === 'round')
        return (
          <>
            <Base />
            <circle cx={16} cy={15} r={7} fill="none" stroke={INK} strokeWidth={1.6} />
            <ellipse cx={16} cy={15} rx={7} ry={5.2} fill="none" stroke="var(--color-accent)" strokeWidth={1.4} strokeDasharray="2.5 2" />
            <circle cx={16} cy={15} r={1.3} fill={INK} />
          </>
        );
      if (reading === 'tray')
        return (
          <>
            <Base />
            <rect x={7} y={10} width={8} height={10} rx={1.5} fill="var(--color-tray-gray)" stroke={INK} strokeWidth={1.2} />
            <rect x={17} y={10} width={8} height={10} rx={1.5} fill="var(--color-tray-blue)" stroke={INK} strokeWidth={1.2} />
          </>
        );
      return (
        <>
          <Base />
          <path d="M8 20a8 8 0 0 1 16 0" fill="none" stroke={INK} strokeWidth={1.6} />
          <path d="M16 20l4-6" stroke="var(--color-critical)" strokeWidth={1.8} strokeLinecap="round" />
          <circle cx={16} cy={20} r={1.4} fill={INK} />
        </>
      );
    case 'gate':
      return (
        <>
          <Base tone="var(--color-warning-soft)" />
          <path d="M6 15h8l8-5h4M14 15l8 5h4" fill="none" stroke={SD} strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M14 15l9-5.5" stroke="var(--color-warning)" strokeWidth={2.2} strokeLinecap="round" />
          <circle cx={14} cy={15} r={2.2} fill={INK} />
        </>
      );
    case 'band':
      return (
        <>
          <Base tone="var(--color-warning-soft)" />
          <path d="M6 15h20M13 15l8-6h5M13 15l8 6h5" fill="none" stroke={SD} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={13} cy={15} r={2.2} fill={INK} />
        </>
      );
    case 'learner':
      return (
        <>
          <Base tone="var(--color-accent-soft)" />
          <rect x={10} y={9} width={12} height={12} rx={2} fill="var(--color-accent)" stroke={INK} strokeWidth={1.2} />
          <path d="M13 6v3M16 6v3M19 6v3M13 21v3M16 21v3M19 21v3M7 12h3M7 15h3M7 18h3M22 12h3M22 15h3M22 18h3" stroke={INK} strokeWidth={1.2} strokeLinecap="round" />
          <path d="M13 17l2-4 2 3 2-2" fill="none" stroke="#fff" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'bin': {
      const crate = (
        <>
          <path d="M5 12h22l-2 15H7z" fill="var(--color-crate)" stroke="var(--color-crate-dark)" strokeWidth={1.4} strokeLinejoin="round" />
          <path d="M4 9h24v4H4z" fill="var(--color-crate-dark)" />
          <path d="M11 13l1 14M21 13l-1 14" stroke="var(--color-crate-dark)" strokeWidth={1.2} />
        </>
      );
      if (sink === 'scrap')
        return (
          <>
            <path d="M6 11h20l-2 16H8z" fill={S} stroke={SD} strokeWidth={1.4} strokeLinejoin="round" />
            <path d="M4 8h24v4H4z" fill={SD} />
            <path d="M12 16l8 7M20 16l-8 7" stroke="var(--color-critical)" strokeWidth={2.2} strokeLinecap="round" />
          </>
        );
      if (sink === 'review')
        return (
          <>
            <rect x={6} y={7} width={20} height={21} rx={2} fill={SL} stroke={SD} strokeWidth={1.4} />
            <rect x={12} y={4.5} width={8} height={5} rx={1.5} fill={SD} />
            <path d="M10 14h12M10 18h12M10 22h7" stroke={SD} strokeWidth={1.4} strokeLinecap="round" />
            <circle cx={21.5} cy={22.5} r={3.4} fill="#fff" stroke={INK} strokeWidth={1.4} />
            <path d="M24 25l3 3" stroke={INK} strokeWidth={1.8} strokeLinecap="round" />
          </>
        );
      return (
        <>
          {crate}
          <path d="M11.5 20l3.2 3.2 6-6.4" fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    }
    default:
      return <Base />;
  }
}

export function ElementIcon({ type, params, size = 32 }: { type: string; params?: Record<string, unknown>; size?: number }) {
  return <Frame size={size}>{elementArt(type, params)}</Frame>;
}

/** 各车间的小图标 */
export function WorkshopIcon({ id, size = 28 }: { id: string; size?: number }) {
  let art: ReactNode;
  switch (id) {
    case 'quality':
      art = (
        <>
          <circle cx={16} cy={16} r={10} fill={SL} stroke={SD} strokeWidth={2} />
          <circle cx={16} cy={16} r={4} fill="#fff" stroke={SD} strokeWidth={1.6} />
          <path d="M11 16l3.4 3.4 6.4-7" fill="none" stroke="var(--color-good)" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
      break;
    case 'logistics':
      art = (
        <>
          <rect x={5} y={12} width={22} height={10} rx={3} fill="var(--color-series-2)" stroke={INK} strokeWidth={1.4} />
          <rect x={9} y={7} width={10} height={6} rx={1} fill="var(--color-crate)" stroke="var(--color-crate-dark)" strokeWidth={1.2} />
          <circle cx={10} cy={24} r={3} fill={INK} />
          <circle cx={22} cy={24} r={3} fill={INK} />
        </>
      );
      break;
    case 'energy':
      art = <path d="M18 3L7 18h7l-2 11 13-16h-8z" fill="var(--color-warning)" stroke={INK} strokeWidth={1.4} strokeLinejoin="round" />;
      break;
    case 'repair':
      art = (
        <path
          d="M22 4a6.5 6.5 0 0 0-6 9L5 24a2.6 2.6 0 0 0 3.7 3.7L19.6 16.6A6.5 6.5 0 0 0 28 9l-4 4-4-1-1-4z"
          fill={S}
          stroke={INK}
          strokeWidth={1.4}
          strokeLinejoin="round"
        />
      );
      break;
    case 'vision':
      art = (
        <>
          <rect x={4} y={9} width={24} height={16} rx={3} fill={SD} stroke={INK} strokeWidth={1.4} />
          <rect x={11} y={5.5} width={8} height={4} rx={1} fill={SD} stroke={INK} strokeWidth={1.2} />
          <circle cx={16} cy={17} r={5.5} fill="var(--color-accent-soft)" stroke={INK} strokeWidth={1.4} />
          <circle cx={16} cy={17} r={2.2} fill="var(--color-accent)" />
        </>
      );
      break;
    case 'control':
      art = (
        <>
          <rect x={4} y={6} width={24} height={16} rx={2} fill={SD} stroke={INK} strokeWidth={1.4} />
          <path d="M8 17l4-5 4 3 6-6" fill="none" stroke="var(--color-lamp)" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12 27h8M16 22v5" stroke={INK} strokeWidth={2} strokeLinecap="round" />
        </>
      );
      break;
    case 'teardown':
      art = (
        <>
          <circle cx={16} cy={16} r={5} fill="#fff" stroke={INK} strokeWidth={1.6} />
          <path
            d="M16 3v5M16 24v5M3 16h5M24 16h5M6.8 6.8l3.5 3.5M21.7 21.7l3.5 3.5M6.8 25.2l3.5-3.5M21.7 10.3l3.5-3.5"
            stroke={SD}
            strokeWidth={3}
            strokeLinecap="round"
          />
          <circle cx={16} cy={16} r={8} fill="none" stroke={SD} strokeWidth={2.4} />
        </>
      );
      break;
    default:
      art = <circle cx={16} cy={16} r={9} fill={SL} stroke={SD} strokeWidth={2} />;
  }
  return <Frame size={size}>{art}</Frame>;
}

const MEDAL_TONE: Record<Grade, { fill: string; name: string }> = {
  pass: { fill: 'var(--color-bronze)', name: '铜' },
  good: { fill: 'var(--color-silver)', name: '银' },
  excellent: { fill: 'var(--color-gold)', name: '金' },
};

/**
 * 奖章：达标是铜、良好是银、优秀是金。
 * 三档不只靠颜色区分：章面上的星星个数是一、二、三。
 */
export function Medal({ grade, size = 22, pop = false }: { grade: Grade; size?: number; pop?: boolean }) {
  const tone = MEDAL_TONE[grade];
  const stars = grade === 'excellent' ? 3 : grade === 'good' ? 2 : 1;
  const star = (cx: number, cy: number, r: number) => {
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? r : r * 0.45;
      pts.push(`${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`);
    }
    return <polygon key={`${cx}`} points={pts.join(' ')} fill="#fff" />;
  };
  const xs = stars === 1 ? [16] : stars === 2 ? [12.5, 19.5] : [10.5, 16, 21.5];
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className={`shrink-0 ${pop ? 'rf-pop' : ''}`} data-medal={grade}>
      <path d="M9 2h5l2 9-4 2zM23 2h-5l-2 9 4 2z" fill="var(--color-accent)" stroke={INK} strokeWidth={1} strokeLinejoin="round" />
      <circle cx={16} cy={19} r={10.5} fill={tone.fill} stroke={INK} strokeWidth={1.4} />
      <circle cx={16} cy={19} r={7.6} fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth={1} />
      {xs.map((x) => star(x, 19, stars === 1 ? 5 : stars === 2 ? 3.6 : 2.9))}
    </svg>
  );
}

/** 盖在订单上的章 */
export function Stamp({ text, tone = 'var(--color-stamp)' }: { text: string; tone?: string }) {
  return (
    <span
      aria-hidden
      data-stamp
      className="rf-stamp inline-block select-none rounded-md border-[3px] px-2.5 py-0.5 text-lg font-black tracking-[0.2em]"
      style={{ color: tone, borderColor: tone, boxShadow: `inset 0 0 0 2px var(--color-surface), inset 0 0 0 3.5px ${tone}` }}
    >
      {text}
    </span>
  );
}

/** 工牌 */
export function BadgeArt({ size = 56 }: { size?: number }) {
  return (
    <svg width={size} height={size * 1.25} viewBox="0 0 48 60" aria-hidden className="shrink-0">
      <path d="M18 0h12v9H18z" fill="var(--color-accent)" />
      <rect x={3} y={8} width={42} height={50} rx={5} fill="#fff" stroke={SD} strokeWidth={2} />
      <rect x={19} y={11} width={10} height={3} rx={1.5} fill={SD} />
      <circle cx={24} cy={28} r={8} fill={SL} stroke={SD} strokeWidth={1.6} />
      <path d="M11 50a13 11 0 0 1 26 0z" fill="var(--color-accent)" stroke={SD} strokeWidth={1.6} />
      <path d="M15.5 25.5a8.5 7 0 0 1 17 0z" fill="var(--color-warning)" stroke={SD} strokeWidth={1.4} />
    </svg>
  );
}
