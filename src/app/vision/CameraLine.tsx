import type { ReactNode } from 'react';
import { Sprite } from '../art/pixel';
import { StatusIcon } from '../ui/kit';
import { Thumb } from './pictures';

/**
 * 相机线：这一批照片一张一张从相机下面过，判成什么就落进哪只箱子。
 * 判错的在箱子里标出来（一个叉，不只靠颜色），点箱子里的一张，就在下面看它的像素和特征图。
 *
 * 这里不算任何数：每张照片判成了什么、对不对，都是内核算好的；
 * 页面告诉它现在放到第几张、这一张落箱了没有。
 */

/** 一张照片在回放里分两小步：先停在相机下面，再落箱 */
export const PHOTO_TICKS = 2;

/** 回放放到第 pos 小步时：相机下面是第几张，已经落箱的有几张 */
export function cameraAt(pos: number, count: number): { index: number | null; revealed: number } {
  if (pos >= count * PHOTO_TICKS) return { index: null, revealed: count };
  const index = Math.floor(pos / PHOTO_TICKS);
  const dropped = pos % PHOTO_TICKS === PHOTO_TICKS - 1;
  return { index: dropped ? null : index, revealed: index + (dropped ? 1 : 0) };
}

export interface CameraItem {
  id: string;
  px: readonly number[];
  /** 落进哪只箱子 */
  bin: string;
  wrong: boolean;
  /** 这一张的结果，一句话 */
  text: string;
}

export interface CameraBin {
  key: string;
  label: string;
  icon: ReactNode;
}

export function CameraLine({
  batchName,
  items,
  bins,
  max,
  index,
  revealed,
  replaying,
  idleText,
  picked,
  onPick,
}: {
  batchName: string;
  /** 这一批照片的结果，按先后；null 是还没有运行过 */
  items: readonly CameraItem[] | null;
  bins: readonly CameraBin[];
  /** 缩略图的亮度按它定标 */
  max: number;
  /** 相机下面现在是第几张；null 是没有 */
  index: number | null;
  /** 已经落箱的有几张 */
  revealed: number;
  replaying: boolean;
  /** 还没有运行过时说的话 */
  idleText: string;
  picked: string | null;
  onPick(id: string): void;
}) {
  const total = items?.length ?? 0;
  const under = items && index !== null ? (items[index] ?? null) : null;
  const seen = items ? items.slice(0, revealed) : [];
  const last = seen[seen.length - 1];
  const wrongs = seen.filter((it) => it.wrong).length;
  const state = !items ? 'idle' : revealed < total ? 'running' : 'done';
  return (
    <section className="camline px-panel" aria-label="相机线" data-camera data-state={state} data-revealed={revealed} data-total={total} data-wrongs={wrongs}>
      <h3 className="camline-title">相机线：{batchName}</h3>
      <div className="camline-row">
        <div className="camline-cam" aria-hidden>
          <Sprite name="vision:camera" px={4} className={under ? 'px-hop' : ''} />
          <div className="camline-tray">{under && <Thumb px={under.px} max={max} />}</div>
        </div>
        <div className="camline-bins">
          {bins.map((bin) => {
            const inside = seen.filter((it) => it.bin === bin.key);
            return (
              <div key={bin.key} className="camline-bin" data-bin={bin.key} data-count={inside.length}>
                <p className="camline-bin-head">
                  <span aria-hidden>{bin.icon}</span>
                  <span>{bin.label}</span>
                  <strong className="tabular">{inside.length} 张</strong>
                </p>
                <ul className="camline-pile">
                  {inside.map((it) => (
                    <li key={it.id}>
                      <button
                        type="button"
                        onClick={() => onPick(it.id)}
                        aria-pressed={picked === it.id}
                        aria-label={`${it.text}点开看它的特征图。`}
                        data-binned={it.id}
                        data-wrong={it.wrong}
                        className={`shot ${it.wrong ? 'is-wrong' : ''}`}
                      >
                        <Thumb px={it.px} max={max} />
                        {it.wrong && (
                          <span className="shot-mark">
                            <StatusIcon status="bad" size={13} />
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
      {/* 回放的每一张不逐条念给读屏软件；放完了这一句才是 status */}
      <p className="camline-line" role={replaying || !items ? undefined : 'status'} data-camera-line>
        {!items
          ? idleText
          : revealed < total
            ? `已经过了 ${revealed}/${total} 张。${last ? last.text : ''}`
            : `${batchName} ${total} 张都过完了：判错 ${wrongs} 张${wrongs > 0 ? '，箱子里打了叉的就是，点开可以看' : ''}。`}
      </p>
    </section>
  );
}
