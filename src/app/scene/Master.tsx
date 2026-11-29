import { useEffect, useState, type ReactNode } from 'react';
import { Portrait, Sprite } from '../art/pixel';
import { useProgress } from '../store/progress';
import { Button, Dialog } from '../ui/kit';

/**
 * 师傅：有头像、会说话的那个人。订单、提示和验收结果都由他讲出来。
 * 这里是各个页面共用的几件：头像、一个字一个字打出来的话、开工前交代任务的对话框。
 */

/** 现在放不放动画：设置里开着，系统也没有要求减少动态效果 */
export function useMotion(): boolean {
  const on = useProgress((p) => p.settings.motion);
  return (
    on && !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

/** 打字的速度：一个字多少毫秒 */
export const TYPE_MS = 26;

/**
 * 一个字一个字打出来的一句话。不放动画时直接是全文。
 * 读屏软件读到的始终是全文，而且只读一遍：全文单独放在一份只给读屏软件的文字里，
 * 看得见的那一份对读屏软件隐藏，打字的过程不会被一个字一个字地念出来。
 * 还没打出来的字先占着位置，句子不会跳。
 */
export function Typed({ text, delay = 0 }: { text: string; delay?: number }) {
  const motion = useMotion();
  const [shown, setShown] = useState(motion ? 0 : text.length);
  useEffect(() => {
    if (!motion) {
      setShown(text.length);
      return;
    }
    setShown(0);
    let count = 0;
    let timer = window.setTimeout(function tick() {
      count += 1;
      setShown(count);
      if (count < text.length) timer = window.setTimeout(tick, TYPE_MS);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [text, delay, motion]);
  if (!motion) return <>{text}</>;
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden>
        {text.slice(0, shown)}
        <span className="invisible">{text.slice(shown)}</span>
      </span>
    </>
  );
}

/** 师傅的头像，下面挂一块名牌 */
export function Master({ talking, px = 3 }: { talking: boolean; px?: number }) {
  return (
    <div className="master" aria-hidden>
      <Portrait talking={talking} px={px} />
      <div className="master-name">师傅</div>
    </div>
  );
}

/** 一段话说多久，嘴就动多久 */
export function useTalking(text: string, ms: number): boolean {
  const motion = useMotion();
  const [talking, setTalking] = useState(false);
  useEffect(() => {
    if (!motion || ms <= 0) return;
    setTalking(true);
    const timer = window.setTimeout(() => setTalking(false), ms);
    return () => {
      window.clearTimeout(timer);
      setTalking(false);
    };
  }, [text, ms, motion]);
  return talking;
}

/** 几句话接着打出来：后一句等前一句打完 */
export function TypedLines({ lines, className = '' }: { lines: string[]; className?: string }) {
  let before = 0;
  return (
    <>
      {lines.map((line, i) => {
        const delay = before * TYPE_MS + i * 120;
        before += line.length;
        return (
          <p key={`${i}-${line}`} className={`${i > 0 ? 'mt-1' : ''} ${className}`}>
            <Typed text={line} delay={delay} />
          </p>
        );
      })}
    </>
  );
}

/** 夹板上的一张订单 */
export function OrderSheet({ order, children }: { order: string[]; children?: ReactNode }) {
  return (
    <div className="clipboard" data-order>
      <div className="clipboard-paper">
        <div className="clipboard-title">订单</div>
        <ul className="space-y-0.5">
          {order.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
        {children}
      </div>
    </div>
  );
}

/**
 * 开工前师傅交代任务：他说几句话，递过来一张订单。
 */
export function Briefing({
  title,
  intro,
  order,
  onStart,
}: {
  title: string;
  intro: string[];
  order: string[];
  onStart(): void;
}) {
  const said = intro.join('');
  const talking = useTalking(said, said.length * TYPE_MS + 200);
  return (
    <Dialog
      open
      wide
      title={title}
      className="briefing"
      aside={<Master talking={talking} px={4} />}
      footer={
        <Button variant="primary" className="btn-big btn-cta" onClick={onStart} data-action="start">
          <Sprite name="ui:play" px={2} />
          开始
        </Button>
      }
    >
      {intro.length > 0 && (
        <div className="speech speech-left mb-3">
          <TypedLines lines={intro} />
        </div>
      )}
      <OrderSheet order={order} />
    </Dialog>
  );
}
