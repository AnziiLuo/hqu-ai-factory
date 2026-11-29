import { useEffect } from 'react';
import type { Level } from '../../core';
import { Sprite, spriteUrl } from '../art/pixel';
import { ALL_LEVELS, ANY_BY_ID, levelNumber, type AnyLevel, type StationKindLevel } from '../content';
import { ControlPage } from '../control/ControlPage';
import { EnergyPage } from '../energy/EnergyPage';
import { GridPage } from '../grid/GridPage';
import { NeuronPage } from '../neuron/NeuronPage';
import { VisionPage } from '../vision/VisionPage';
import { RepairPage } from '../repair/RepairPage';
import { go } from '../router';
import { levelAccess } from '../shell/access';
import { useProgress } from '../store/progress';
import { Button } from '../ui/kit';
import { LinePage } from './LinePage';
import { ManualPage } from './ManualPage';
import { useLevel } from './store';

/** 进不去的关、没有的关：厂区草地上的一块告示。locked 时上面画一把锁 */
function Notice({ title, text, locked }: { title: string; text: string; locked?: boolean }) {
  return (
    <div className="px yard yard-notice" style={{ backgroundImage: spriteUrl('tile:yard') }} data-page="notice">
      <div className="px-panel">
        {locked && <Sprite name="ui:lock" px={4} />}
        <h1 className="text-lg font-extrabold">{title}</h1>
        <p className="text-sm text-ink-2">{text}</p>
        <Button className="btn-big btn-cta mt-2" onClick={() => go('/')}>
          回到工厂地图
        </Button>
      </div>
    </div>
  );
}

function Blocked({ levelId, closed }: { levelId: string; closed: boolean }) {
  return closed ? (
    <Notice locked title={`第 ${levelNumber(levelId)} 关还没有开放`} text="老师开放这一关之后，就可以从工厂地图进入。" />
  ) : (
    <Notice locked title={`第 ${levelNumber(levelId)} 关还没有解锁`} text="请先完成前面的关卡。" />
  );
}

/** 这一关现在能不能进 */
function useAccess(level: AnyLevel) {
  const progress = useProgress((p) => p.levels);
  const course = useProgress((p) => p.course);
  const teacher = useProgress((p) => p.settings.teacher);
  return { access: levelAccess(level, ALL_LEVELS, progress, course, teacher), teacher };
}

/** 生产线关卡（含手动分拣）：会话状态在 useLevel 里 */
function LineEntry({ level }: { level: Level }) {
  const { access, teacher } = useAccess(level);
  const enter = useLevel((s) => s.enter);
  const loaded = useLevel((s) => s.level?.id === level.id && !s.loading);
  // 已经在这一关里时，通关会改变进度，但不应该把学生挡在门外
  const allowed = access === 'open' || loaded;

  useEffect(() => {
    if (access === 'open') void enter(level.id);
    // 只在换关卡、切换教师模式时重新进入；进度变化不重新进入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level.id, teacher]);

  if (!allowed) return <Blocked levelId={level.id} closed={access === 'closed'} />;
  if (!loaded) return <p className="px-4 pt-16 text-center text-sm text-ink-2">正在准备生产线……</p>;
  return level.kind === 'manual' ? <ManualPage /> : <LinePage />;
}

/** 网格关卡（物流区）、能源站和维修站的关卡：会话状态在页面组件自己手里 */
function StationEntry({ level }: { level: StationKindLevel }) {
  const { access } = useAccess(level);
  if (access !== 'open') return <Blocked levelId={level.id} closed={access === 'closed'} />;
  // 换关卡时整页重来：key 让上一关留下的会话状态不带过来
  if (level.kind === 'grid') return <GridPage key={level.id} level={level} />;
  if (level.kind === 'energy') return <EnergyPage key={level.id} level={level} />;
  if (level.kind === 'neuron') return <NeuronPage key={level.id} level={level} />;
  if (level.kind === 'vision') return <VisionPage key={level.id} level={level} />;
  if (level.kind === 'control') return <ControlPage key={level.id} level={level} />;
  return <RepairPage key={level.id} level={level} />;
}

export function LevelPage({ levelId }: { levelId: string }) {
  const level = ANY_BY_ID[levelId];
  if (!level) return <Notice title="没有这一关" text="链接里的关卡编号不存在。" />;
  // 生产线关卡的 kind 有两种取值，类型上要从另一头排除：先认出各种工位关卡
  if (level.kind === 'grid' || level.kind === 'energy' || level.kind === 'repair' || level.kind === 'neuron' || level.kind === 'vision' || level.kind === 'control') return <StationEntry level={level} />;
  return <LineEntry level={level} />;
}
