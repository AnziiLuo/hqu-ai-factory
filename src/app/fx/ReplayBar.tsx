import type { ReactNode } from 'react';
import { Button } from '../ui/kit';
import { STEP_SPEEDS, type Playback } from './playback';

/**
 * 回放的控制条：播放或暂停、单步、跳到结尾、四档速度、进度条。物流区和各工位共用。
 * 回放停在停点上等学生操作时，这几个按钮都按不动；children 是这时候另外给的按钮（例如教师模式的“跳过”）。
 */
export function ReplayBar({ playback, children }: { playback: Playback; children?: ReactNode }) {
  const { held } = playback;
  return (
    <div
      className="replay-bar"
      role="group"
      aria-label="回放控制"
      data-replay
      data-pos={playback.pos}
      data-total={playback.total}
      data-held={held ? 'yes' : 'no'}
    >
      <Button small onClick={playback.toggle} disabled={held}>
        {playback.playing ? '暂停' : playback.active ? '播放' : '重放'}
      </Button>
      <Button small onClick={playback.step} disabled={!playback.active || held}>
        单步
      </Button>
      {playback.active && !held && (
        <Button small onClick={playback.finish} data-action="skip">
          跳到结尾
        </Button>
      )}
      {children}
      <span className="ml-1 text-xs">速度</span>
      {STEP_SPEEDS.map((sp) => (
        <button
          key={sp}
          type="button"
          onClick={() => playback.setSpeed(sp)}
          aria-pressed={playback.speed === sp}
          data-speed={sp}
          className="replay-speed tabular"
        >
          {sp}×
        </button>
      ))}
      <div className="replay-track" aria-hidden>
        <div style={{ width: `${(playback.pos / playback.total) * 100}%` }} />
      </div>
    </div>
  );
}
