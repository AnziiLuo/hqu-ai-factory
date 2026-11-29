import { useEffect, useMemo, useState } from 'react';
import { formatCondition, PORT_NAMES, treeDepth, treeSize, type ReadingSpec, type TreeNode } from '../../core';
import { layoutTree, MODEL_LAYOUT, toPath } from './layout';
import { PartShape } from './PartGlyph';
import { modelTree } from './trees';

/**
 * 学习机学到的闸门。
 * 画法与生产线相同：闸门向右是“是”，向下是“否”，末端是结论。
 */
export function ModelView({
  model,
  specs,
  highlight,
  growing,
  token,
  onGrown,
}: {
  model: TreeNode;
  specs: Record<string, ReadingSpec>;
  /** 被追查的零件在学习机里经过的节点 */
  highlight: string[] | null;
  /** 正在播放“长出闸门”的过程 */
  growing: boolean;
  token: number;
  onGrown(): void;
}) {
  const layout = useMemo(() => layoutTree(modelTree(model), MODEL_LAYOUT), [model]);
  const total = layout.nodes.length;
  const [visible, setVisible] = useState(total);

  useEffect(() => {
    if (!growing) {
      setVisible(total);
      return;
    }
    setVisible(0);
    // 闸门多的时候加快，整个过程不超过三秒左右
    const per = Math.max(40, Math.min(220, 3000 / Math.max(1, total)));
    let shown = 0;
    const timer = setInterval(() => {
      shown += 1;
      setVisible(shown);
      if (shown >= total) {
        clearInterval(timer);
        onGrown();
      }
    }, per);
    return () => clearInterval(timer);
    // onGrown 每次渲染都是新的函数，不放进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [growing, token, total]);

  const lit = useMemo(() => new Set(highlight ?? []), [highlight]);
  const shown = (id: string) => (layout.byId.get(id)?.data.order ?? 0) < visible;

  return (
    <div>
      <p className="mb-1 text-xs text-ink-2">
        共 {treeSize(model)} 道闸门，{treeDepth(model)} 层。向右是“是”，向下是“否”。结论后面的数字表示：试产批里流到这里的零件中，有几件与结论一致。
      </p>
      {/* 闸门多了会超出这个框：让键盘也能聚焦到这里，用方向键滚动 */}
      <div className="max-h-[19rem] overflow-auto rounded-md border border-hairline bg-plane" tabIndex={0} role="group" aria-label="学到的闸门，可以滚动查看">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label={`学习机学到的 ${treeSize(model)} 道闸门`}
          style={{ width: `${layout.width / 16}rem`, height: 'auto' }}
          className="block"
        >
          {layout.edges
            .filter((edge) => edge.parent !== null && shown(edge.child))
            .map((edge) => {
              const on = lit.has(edge.child) && lit.has(edge.parent ?? '');
              return (
                <g key={edge.key}>
                  <path
                    d={toPath(edge.points)}
                    fill="none"
                    stroke={on ? 'var(--color-accent)' : 'var(--color-axis)'}
                    strokeWidth={on ? 2.5 : 1.5}
                    strokeLinejoin="round"
                  />
                  <text x={edge.labelAt[0]} y={edge.labelAt[1] + 3} textAnchor={edge.labelAnchor} fontSize={9.5} fill="var(--color-ink-3)">
                    {PORT_NAMES[edge.port]}
                  </text>
                </g>
              );
            })}
          {layout.nodes
            .filter((n) => n.data.order < visible)
            .map((n) => {
              const node = n.data.node;
              const on = lit.has(n.id);
              if (node.leaf) {
                const agree = node.counts[node.pred];
                const all = node.counts[0] + node.counts[1];
                return (
                  <g key={n.id} transform={`translate(${n.x} ${n.y})`}>
                    <rect
                      width={n.w}
                      height={n.h}
                      rx={n.h / 2}
                      fill={on ? 'var(--color-accent-soft)' : 'var(--color-surface)'}
                      stroke={on ? 'var(--color-accent)' : 'var(--color-hairline)'}
                      strokeWidth={on ? 2 : 1}
                    />
                    <PartShape x={13} y={n.h / 2} truth={node.pred} r={5} />
                    <text x={24} y={n.h / 2 + 4} fontSize={11.5} fill="var(--color-ink)">
                      <tspan fontWeight={600}>{node.pred === 1 ? '缺陷' : '合格'}</tspan>
                      <tspan fill="var(--color-ink-2)" className="tabular">
                        {' '}
                        {agree}/{all}
                      </tspan>
                    </text>
                  </g>
                );
              }
              return (
                <g key={n.id} transform={`translate(${n.x} ${n.y})`}>
                  <path
                    d={`M8 0H${n.w - 8}L${n.w} ${n.h / 2}L${n.w - 8} ${n.h}H8L0 ${n.h / 2}Z`}
                    fill={on ? 'var(--color-accent-soft)' : 'var(--color-surface)'}
                    stroke={on ? 'var(--color-accent)' : 'var(--color-axis)'}
                    strokeWidth={on ? 2 : 1.2}
                  />
                  <text x={n.w / 2} y={n.h / 2 + 4} textAnchor="middle" fontSize={11.5} fill="var(--color-ink)">
                    {formatCondition(node.reading, node.op, node.threshold, specs)}？
                  </text>
                </g>
              );
            })}
        </svg>
      </div>
    </div>
  );
}
