import { useEffect, useState } from 'react';
import { DemoPage } from './demo/DemoPage';
import { LevelPage } from './level/LevelPage';
import { go, useRoute } from './router';
import { decodeCourse, loadSiteCourse } from './shell/access';
import { FactoryMap } from './shell/FactoryMap';
import { Glossary } from './shell/Glossary';
import { SettingsDialog } from './shell/SettingsDialog';
import { introSeen, TitlePage } from './shell/TitlePage';
import { useProgress } from './store/progress';

/** 启动时确定课程配置：链接里的课程码 > 浏览器里保存的 > 站点的 course.json（单文件版是并在页面里的那一份） > 全部开放 */
async function resolveCourse(courseCode: string | null): Promise<void> {
  const progress = useProgress.getState();
  if (courseCode) {
    const course = decodeCourse(courseCode);
    if (course) {
      progress.setCourse(course, true);
      return;
    }
  }
  if (progress.courseSaved) return;
  // 没有站点的课程配置时全部开放
  const site = await loadSiteCourse();
  if (site) useProgress.getState().setCourse(site, false);
}

export function App() {
  const route = useRoute();
  const ready = useProgress((p) => p.ready);
  const settings = useProgress((p) => p.settings);
  const [courseReady, setCourseReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await useProgress.getState().load();
      const code = route.query.get('course');
      await resolveCourse(code);
      if (cancelled) return;
      setCourseReady(true);
      // 课程码用过之后从地址里去掉，免得分享链接时带上
      if (code) go(route.name === 'level' && route.id ? `/level/${route.id}` : '/');
      // 地址里什么都没带、又是第一次来：先看标题页和开场。带着课程码或关卡地址来的，直接去该去的地方
      else if (['', '#', '#/'].includes(window.location.hash) && !introSeen() && !useProgress.getState().settings.teacher) go('/title');
    })();
    return () => {
      cancelled = true;
    };
    // 只在启动时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 页面已经开着时，又在地址栏里粘贴了一个带课程码的链接：只有 # 后面变了，页面不会重新加载
  const lateCode = route.query.get('course');
  useEffect(() => {
    if (!courseReady || !lateCode) return;
    const course = decodeCourse(lateCode);
    if (course) useProgress.getState().setCourse(course, true);
    go(route.name === 'level' && route.id ? `/level/${route.id}` : '/');
  }, [courseReady, lateCode, route]);

  // 投影模式和动画开关作用在整个页面上
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.projector = String(settings.projector);
    root.dataset.motion = settings.motion ? 'on' : 'off';
  }, [settings.projector, settings.motion]);

  if (!ready || !courseReady) return <p className="px-4 pt-16 text-center text-sm text-ink-2">正在打开工厂……</p>;

  return (
    <>
      {route.name === 'level' && route.id ? (
        <LevelPage key={route.id} levelId={route.id} />
      ) : route.name === 'demo' && route.id ? (
        <DemoPage key={route.id} demoId={route.id} />
      ) : route.name === 'title' ? (
        <TitlePage />
      ) : route.name === 'glossary' ? (
        <Glossary />
      ) : (
        <FactoryMap onSettings={() => setSettingsOpen(true)} />
      )}
      {/* 设置是从厂区打开的，厂区是像素画面：对话框跟着用同一套样子 */}
      {settingsOpen && (
        <div className="px">
          <SettingsDialog onClose={() => setSettingsOpen(false)} />
        </div>
      )}
    </>
  );
}
