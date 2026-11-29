import { Sprite, spriteUrl } from '../art/pixel';
import { ALL_LEVELS, DEMOS, GLOSSARY, levelNumber, workshopOf } from '../content';
import { go } from '../router';
import { Button } from '../ui/kit';

/** 一组术语：一块订单板那样的面板，标题条上写着是哪一关引入的 */
function TermBoard({ id, icon, where, title, terms }: { id: string; icon: string; where: string; title: string; terms: string[] }) {
  return (
    <section className="shop" aria-labelledby={`g-${id}`}>
      <div className="shop-head">
        <Sprite name={icon} px={2} />
        <h2 id={`g-${id}`} className="shop-name">
          {where} <span>{title}</span>
        </h2>
      </div>
      <dl className="space-y-1.5 p-3">
        {terms.map((term) =>
          GLOSSARY[term] ? (
            <div key={term} className="term">
              <dt>{GLOSSARY[term].term}</dt>
              <dd>{GLOSSARY[term].text}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </section>
  );
}

/** 术语手册：每个术语注明它是在哪一关引入的。画面和厂区是同一套 */
export function Glossary() {
  const groups = ALL_LEVELS.filter((level) => (level.terms ?? []).length > 0);
  return (
    <div className="px yard" style={{ backgroundImage: spriteUrl('tile:yard') }} data-page="glossary">
      <header className="stage-top yard-top">
        <Button small onClick={() => go('/')}>
          ← 工厂地图
        </Button>
        <div className="min-w-0">
          <h1 className="stage-title">术语手册</h1>
          <p className="yard-lead">术语在需要它的那一关出现。这里按关卡的顺序列出，方便回头查。</p>
        </div>
      </header>
      <div className="yard-body yard-book">
        {groups.map((level) => (
          <TermBoard
            key={level.id}
            id={level.id}
            icon={`ws:${level.workshop}`}
            where={`${workshopOf(level)?.name ?? ''} 第 ${levelNumber(level.id)} 关`}
            title={level.title}
            terms={level.terms ?? []}
          />
        ))}
        {DEMOS.map((demo) => (
          <TermBoard key={demo.id} id={demo.id} icon="ws:demos" where="拆机演示" title={demo.title} terms={demo.terms} />
        ))}
      </div>
    </div>
  );
}
