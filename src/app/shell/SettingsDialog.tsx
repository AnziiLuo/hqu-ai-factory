import { useRef, useState } from 'react';
import { FACTORY_NAME } from '../../../single-file';
import { ALL_LEVELS, CONTENT_VERSION, levelNumber, WORKSHOPS } from '../content';
import { exportEvents, useProgress } from '../store/progress';
import { Button, copyText, Dialog, downloadText, StatusIcon, Toggle } from '../ui/kit';
import { courseCodeFrom, decodeCourse, encodeCourse, isSingleFile, loadSiteCourse } from './access';

function stamp(): string {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
}

/** 教师用：勾选要开放的关卡，生成可以发给学生的链接（单文件版给的是课程码） */
function CourseLink() {
  const course = useProgress((p) => p.course);
  const [name, setName] = useState(course.name);
  const [open, setOpen] = useState<Set<string>>(new Set(course.open ?? ALL_LEVELS.map((l) => l.id)));
  const [copied, setCopied] = useState(false);

  const ids = ALL_LEVELS.map((l) => l.id);
  const all = ids.every((id) => open.has(id));
  const code = encodeCourse({ name: name.trim(), open: all ? null : ids.filter((id) => open.has(id)) });
  // 单文件版没有网址，文件在每台电脑上的位置也不一样，所以只给课程码，由学生粘贴到设置里
  const single = isSingleFile();
  const shared = single ? code : `${window.location.href.split('#')[0]}#/?course=${code}`;

  const toggle = (id: string) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  };

  return (
    <div className="space-y-2 rounded-md border border-hairline bg-plane p-3">
      <p className="text-xs text-ink-2">
        {single
          ? '勾选现在开放的关卡，把生成的课程码发给学生。学生打开“设置”，把它粘贴到“课程设置”里，浏览器会记住这份设置。'
          : '勾选现在开放的关卡，把生成的链接发给学生。学生打开链接后，浏览器会记住这份设置；链接点不开时，也可以把它粘贴到“设置”的“课程设置”里。同样的内容还可以写进站点根目录的 course.json。'}
      </p>
      <div>
        <label htmlFor="course-name" className="block text-xs font-medium text-ink-2">
          课程名称（选填）
        </label>
        <input
          id="course-name"
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          className="mt-0.5 w-full rounded border border-axis bg-surface px-2 py-1 text-sm"
        />
      </div>
      <fieldset>
        <legend className="text-xs font-medium text-ink-2">开放的关卡</legend>
        {WORKSHOPS.map((workshop) => {
          const levels = ALL_LEVELS.filter((l) => l.workshop === workshop.id);
          if (levels.length === 0) return null;
          return (
            <div key={workshop.id} className="mt-1.5" role="group" aria-label={workshop.name}>
              <div className="text-xs text-ink-2">{workshop.name}</div>
              <div className="mt-0.5 flex flex-wrap gap-1.5">
                {levels.map((level) => (
                  <label
                    key={level.id}
                    data-open-level={level.id}
                    className={`cursor-pointer rounded border px-2 py-0.5 text-xs ${open.has(level.id) ? 'border-ink bg-ink text-white' : 'border-axis bg-surface'}`}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={open.has(level.id)}
                      onChange={() => toggle(level.id)}
                      aria-label={`${workshop.name} 第 ${levelNumber(level.id)} 关`}
                    />
                    第 {levelNumber(level.id)} 关
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </fieldset>
      <div className="flex items-start gap-2">
        <code
          className="min-w-0 flex-1 break-all rounded border border-hairline bg-surface px-2 py-1 text-xs"
          data-course-link
          data-kind={single ? 'code' : 'link'}
        >
          {shared}
        </code>
        <Button
          small
          onClick={async () => {
            if (await copyText(shared)) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }
          }}
        >
          {copied ? '已复制' : '复制'}
        </Button>
      </div>
    </div>
  );
}

/** 现在用的是哪一份课程设置。学生也可以在这里粘贴老师发来的链接或课程码。 */
function CourseSettings() {
  const course = useProgress((p) => p.course);
  const courseSaved = useProgress((p) => p.courseSaved);
  const setCourse = useProgress((p) => p.setCourse);
  const clearCourse = useProgress((p) => p.clearCourse);
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  // 课程配置里可能写了还没有建成的关卡，只数现在有的
  const openCount = course.open === null ? ALL_LEVELS.length : ALL_LEVELS.filter((l) => course.open!.includes(l.id)).length;

  const apply = () => {
    const next = decodeCourse(courseCodeFrom(text));
    if (!next) {
      setResult({ ok: false, text: '这不是有效的课程链接或课程码，课程设置没有改动。' });
      return;
    }
    setCourse(next, true);
    setText('');
    setResult({ ok: true, text: '课程设置已经更新。' });
  };

  const reset = async () => {
    clearCourse();
    setResult(null);
    // 站点自己的课程配置重新生效，不用等到下次打开页面
    const site = await loadSiteCourse();
    if (site && !useProgress.getState().courseSaved) useProgress.getState().setCourse(site, false);
  };

  return (
    <div className="mt-3 border-t border-hairline pt-3" data-course={courseSaved ? 'saved' : 'default'}>
      <h3 className="mb-1 font-semibold">课程设置</h3>
      <p className="text-xs text-ink-2">
        {courseSaved ? '当前使用的是老师发来的课程设置' : '当前使用的是默认的课程设置'}
        {course.name ? `“${course.name}”` : ''}：{course.open === null ? '全部关卡开放' : `开放 ${openCount} 关`}。
      </p>
      <label htmlFor="course-code" className="mt-2 block text-xs font-medium text-ink-2">
        老师发来的课程链接或课程码
      </label>
      <div className="mt-0.5 flex items-start gap-2">
        <input
          id="course-code"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setResult(null);
          }}
          className="min-w-0 flex-1 rounded border border-axis bg-surface px-2 py-1 text-sm"
        />
        <Button small onClick={apply} disabled={text.trim() === ''} data-action="apply-course">
          使用
        </Button>
      </div>
      {result && (
        <p className={`mt-1.5 flex items-start gap-1.5 text-sm ${result.ok ? '' : 'text-critical'}`} role="status" data-course-result={result.ok}>
          <StatusIcon status={result.ok ? 'good' : 'bad'} />
          {result.text}
        </p>
      )}
      {courseSaved && (
        <Button small className="mt-2" data-action="clear-course" onClick={reset}>
          改回默认的课程设置
        </Button>
      )}
    </div>
  );
}

export function SettingsDialog({ onClose }: { onClose(): void }) {
  const settings = useProgress((p) => p.settings);
  const setSetting = useProgress((p) => p.setSetting);
  const storageOk = useProgress((p) => p.storageOk);
  const exportSave = useProgress((p) => p.exportSave);
  const importSave = useProgress((p) => p.importSave);
  const resetAll = useProgress((p) => p.resetAll);

  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmImport, setConfirmImport] = useState<unknown>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setConfirmImport(JSON.parse(await file.text()));
    } catch {
      setMessage({ ok: false, text: '读不懂这个文件，没有导入任何内容。' });
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <Dialog open title="设置" onClose={onClose} wide footer={<Button variant="primary" onClick={onClose}>完成</Button>}>
      <div className="grid gap-5 md:grid-cols-2" data-settings>
        <section>
          <h3 className="mb-1 font-semibold">显示</h3>
          <Toggle
            name="projector"
            checked={settings.projector}
            onChange={(v) => setSetting('projector', v)}
            label="投影模式"
            hint="放大文字和零件，适合在教室里投影。"
          />
          <Toggle
            name="motion"
            checked={settings.motion}
            onChange={(v) => setSetting('motion', v)}
            label="播放动画"
            hint="关闭后，零件不再沿传送带移动，结果直接显示。"
          />
          <Toggle
            name="sound"
            checked={settings.sound}
            onChange={(v) => setSetting('sound', v)}
            label="播放音效"
            hint="零件落箱、设备落位、验收盖章时的短音效。"
          />

          <h3 className="mb-1 mt-4 font-semibold">教师</h3>
          <Toggle
            name="teacher"
            checked={settings.teacher}
            onChange={(v) => setSetting('teacher', v)}
            label="教师模式"
            hint="可以进入任意关卡。这个模式下的操作不记入进度，也不改动存档。它只是一个界面开关，没有密码。"
          />
          <Toggle
            name="hideResults"
            checked={settings.hideResults}
            onChange={(v) => setSetting('hideResults', v)}
            disabled={!settings.teacher}
            label="运行后先不显示结果"
            hint="让学生先猜，再点“揭晓”。只在教师模式下有效。"
          />
          {settings.teacher && (
            <div className="mt-2">
              <CourseLink />
            </div>
          )}
        </section>

        <section>
          <h3 className="mb-1 font-semibold">进度与存档</h3>
          <p className="flex items-start gap-1.5 rounded bg-sunken px-2 py-1.5 text-xs">
            <StatusIcon status={storageOk ? 'info' : 'warn'} />
            <span>
              {storageOk
                ? '进度保存在当前这个浏览器里。清除浏览器数据会丢失进度，换一台电脑也不会自动带过去。需要时请先导出存档。'
                : '这个浏览器不允许保存数据，进度只在本次打开期间有效。'}
            </span>
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button small onClick={() => downloadText(`${FACTORY_NAME}-存档-${stamp()}.json`, JSON.stringify(exportSave(), null, 2))} data-action="export-save">
              导出存档
            </Button>
            <Button small onClick={() => fileRef.current?.click()} data-action="import-save">
              导入存档
            </Button>
            <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" aria-label="选择存档文件" onChange={(e) => onFile(e.target.files?.[0])} />
            <Button
              small
              onClick={async () => downloadText(`${FACTORY_NAME}-操作日志-${stamp()}.json`, JSON.stringify(await exportEvents(), null, 2))}
              data-action="export-log"
            >
              导出操作日志
            </Button>
          </div>
          <p className="mt-1 text-xs text-ink-2">操作日志记录了放置元件、运行、看提示、送检等操作，只保存在本机，用于试玩和试教时分析卡点。</p>

          {message && (
            <p className={`mt-2 flex items-start gap-1.5 text-sm ${message.ok ? '' : 'text-critical'}`} role="status">
              <StatusIcon status={message.ok ? 'good' : 'bad'} />
              {message.text}
            </p>
          )}

          <div className="mt-3 border-t border-hairline pt-3">
            <Button small variant="danger" onClick={() => setConfirmReset(true)} data-action="reset">
              重置全部进度
            </Button>
          </div>

          <CourseSettings />

          <p className="tabular mt-3 text-xs text-ink-3">
            程序版本 {__APP_VERSION__}
            {isSingleFile() ? '（单文件版）' : ''} · 内容版本 {CONTENT_VERSION}
          </p>
        </section>
      </div>

      {confirmReset && (
        <Dialog
          open
          title="重置全部进度"
          onClose={() => setConfirmReset(false)}
          footer={
            <>
              <Button onClick={() => setConfirmReset(false)}>取消</Button>
              <Button
                variant="danger"
                data-action="confirm-reset"
                onClick={async () => {
                  await resetAll();
                  setConfirmReset(false);
                  setMessage({ ok: true, text: '进度已经重置。' });
                }}
              >
                全部删除
              </Button>
            </>
          }
        >
          <p>这会删除这个浏览器里的全部内容：各关的通关记录和评级、保存的蓝图、没做完的草稿、工程师信誉和操作日志。删除后无法恢复。</p>
          <p className="mt-1.5">显示设置和课程设置不受影响。如果以后可能还要用，请先导出存档。</p>
        </Dialog>
      )}

      {confirmImport !== null && (
        <Dialog
          open
          title="导入存档"
          onClose={() => setConfirmImport(null)}
          footer={
            <>
              <Button onClick={() => setConfirmImport(null)}>取消</Button>
              <Button
                variant="danger"
                data-action="confirm-import"
                onClick={async () => {
                  const result = await importSave(confirmImport);
                  setConfirmImport(null);
                  setMessage(result.ok ? { ok: true, text: '存档已经导入。' } : { ok: false, text: result.error });
                }}
              >
                导入并替换
              </Button>
            </>
          }
        >
          <p>导入会用文件里的内容替换这个浏览器里现有的通关记录、蓝图、草稿和工程师信誉。</p>
        </Dialog>
      )}
    </Dialog>
  );
}
