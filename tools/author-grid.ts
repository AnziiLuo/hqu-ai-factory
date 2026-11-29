/**
 * 生成物流区各关（搜索关 L01—L06、强化学习关 L07）的关卡 JSON 和物流区的术语表。
 * 关卡的权威内容是 src/content/levels 下的 JSON 文件；这个脚本是为了让参考方案（路线、探查顺序）由内核算出，不手填。
 * 手工改过 JSON 之后再运行本脚本会被覆盖，所以文字和数值的调整请改这里。
 *
 * 地图是定下来的，不随机生成。定地图时用 tools/explore-maps.ts 看各种芯片在上面的表现；
 * 强化学习关的参数和随机种子用 tools/explore-learn.ts 来定。
 *
 * 用法：npx tsx tools/author-grid.ts
 */
import { join } from 'node:path';
import {
  checkGridContract,
  parseGridLevel,
  parseMap,
  routeOf,
  search,
  type Cell,
  type GridLevelInput,
  type GridPlan,
} from '../src/core';
import { LEVEL_DIR, readJson, ROOT, saveJson, type Glossary } from './lib';

const LAB = '搜索算法与AGV路径规划';

/** 一种芯片在一张地图上找到的路线，写成一串方向 */
const routeBy = (rows: string[], type: 'bfs' | 'dfs'): string => {
  const map = parseMap(rows);
  return routeOf(map, search(map, { type }).path);
};

/** “铺开找”在一张地图上的探查顺序 */
const bfsOrder = (rows: string[]): Cell[] => search(parseMap(rows), { type: 'bfs' }).trace.map((s) => s.cell);

const BFS: GridPlan = { chip: { type: 'bfs' } };
const DFS: GridPlan = { chip: { type: 'dfs' } };
const GREEDY: GridPlan = { chip: { type: 'greedy' } };

// ---------- 地图 ----------

const MAP_L01 = ['S..#......', '.#.#.##.#.', '.#...#..#.', '.###.#.##.', '.....#....', '.##....#.G'];

const MAP_L02 = ['S..#..', '.#...#', '.#.#..', '...#.G', '.#....'];

// “走到黑”先往上、再往右：沿着外圈绕到终点，探查得少，路却远
const MAP_L03 = ['.........', '.##.###..', '.#.....#.', 'S..#.#..G', '.#.....#.', '.##.###..', '.........'];
/**
 * 第三张订单（给“走到黑”出题）的几种摆法，由 explore-v3.ts l03 把所有摆法穷举出来之后挑的。宽 9 格：格子编号 = 行号 × 9 + 列号。
 * 不摆时它探查 15 格。装配线的上面和左面各堵一格，它走到跟前进不去，只能一格一格退回来，把路过的岔口全试一遍：35 格。
 */
const SNARE_ONE: Cell[] = [26];
const SNARE_TWO: Cell[] = [26, 34];
/** 再堵住中间的一个路口，它绕得更远：43 格 */
const SNARE_THREE: Cell[] = [26, 34, 39];
/** 装配线的三面都堵上：没有路了 */
const SNARE_SEALED: Cell[] = [26, 34, 44];

// 开阔的新车间。宽 11 格：格子编号 = 行号 × 11 + 列号
const MAP_L04 = ['...........', '.#.......#.', '...........', 'S.........G', '...........', '.#.......#.', '...........'];
/** 三个障碍就够：先挡一下，它往上绕；在上面再挡一下，它继续往上绕。下面其实一直是通的。 */
const TRAP_THREE: Cell[] = [30, 39, 40];
/** 八个障碍全用上的一种摆法，由 explore-maps.ts trap 找到 */
const TRAP_EIGHT: Cell[] = [23, 32, 34, 41, 42, 46, 51, 61];

// 由 explore-maps.ts screen 从随机摆放的货架里挑出来的一张（floor-2298）
const MAP_L05 = ['.####......', '.#.......#.', '.###.....#.', 'S#....###.G', '...........', '...........', '..###......'];

// 中间一片油污：直着穿过去步数最少，绕过去时间最少
const MAP_L06 = ['...........', '.##.~~~.##.', '....~~~....', 'S...~~~...G', '....~~~....', '.##.....##.', '...........'];
/**
 * 第三张订单（给“铺开找”出题）：同一个车间，中间那片油污擦掉了，由学生自己倒。宽 11 格：格子编号 = 行号 × 11 + 列号。
 * 门槛由 explore-v3.ts l06 把所有倒法穷举出来之后定。“铺开找”走的是第 4 行那条直路，油污倒在哪儿它都走这条路。
 * 倒在路上的每一格让它多花 2；最省时的走法只要绕到上一排或下一排（多走 2 步）就全躲开了。
 * 所以路上倒 k 格，它比最省时的慢 2k − 2：一格不慢，两格慢 2，三格慢 4。
 */
const MAP_L06_CLEAN = ['...........', '.##.....##.', '...........', 'S.........G', '...........', '.##.....##.', '...........'];
const SPILL_ONE: Cell[] = [38];
const SPILL_TWO: Cell[] = [37, 38];
const SPILL_THREE: Cell[] = [37, 38, 39];
const SPILL_FOUR: Cell[] = [36, 37, 38, 39];
/** 倒在它不走的那一排：对它没有影响 */
const SPILL_ASIDE: Cell[] = [26, 27, 28];

// ---------- 关卡 ----------

const L01: GridLevelInput = {
  id: 'L01',
  version: 1,
  kind: 'grid',
  workshop: 'logistics',
  title: '手动送一趟',
  intro: ['物流区的 AGV（自动搬运车）还没有装导航。', '第一趟由你来开：按方向键，或者点地图旁边的箭头。'],
  order: ['把这箱轴承座从仓库送到装配线。', '走几步都行；撞上货架会记一次碰撞。'],
  hints: ['先用眼睛找出一条通到装配线的路，再动手开。', '被货架挡住的方向走不通，换个方向绕过去。', '从装配线倒着往回看：哪些格子能通到它？'],
  debrief: [
    'AGV 停在哪一格，是它的“状态”；上、下、左、右各走一格，是它能做的“动作”。',
    '一条路总共走了多少步，是这条路的“代价”。同样能送到，步数少的路更好。',
    '刚才是你在替 AGV 找路。接下来把找路这件事交给导航芯片。',
  ],
  terms: ['state', 'action', 'path-cost'],
  tags: ['search'],
  labs: [LAB],
  map: { rows: MAP_L01 },
  mode: 'drive',
  plans: {
    shortest: { route: routeBy(MAP_L01, 'bfs') },
    wander: { route: routeBy(MAP_L01, 'dfs') },
    bumpy: { route: `UL${routeBy(MAP_L01, 'bfs')}` },
    stuck: { route: 'RR' },
  },
  rating: {
    quality: { metric: 'extraSteps', good: 4, excellent: 0 },
    cost: { metric: 'bumps', good: 2, excellent: 0 },
  },
  ratingNames: { quality: '路线', cost: '碰撞' },
  contract: [
    { name: '最短的路线：16 步，两项都是优秀', plan: 'shortest', expect: { pass: true, rating: { quality: 'excellent', cost: 'excellent' } }, expectMetric: { steps: { min: 16, max: 16 } } },
    { name: '绕了一点路也能送到，路线评级降一档', plan: 'wander', expect: { pass: true, rating: { quality: 'good' } }, expectMetric: { extraSteps: { min: 1, max: 4 } } },
    { name: '撞了两次：送到了，碰撞评级降一档', plan: 'bumpy', expect: { pass: true, rating: { quality: 'excellent', cost: 'good' } }, expectMetric: { bumps: { min: 2, max: 2 } } },
    { name: '没开到装配线不算完成', plan: 'stuck', expect: { pass: false, violates: ['arrive'] } },
  ],
};

const L02_ORDER = bfsOrder(MAP_L02);
const L02: GridLevelInput = {
  id: 'L02',
  version: 1,
  kind: 'grid',
  workshop: 'logistics',
  title: '铺开找',
  intro: ['第一块导航芯片到货了，叫“铺开找”：从起点出发，一圈一圈向外探查，直到碰到装配线。', '装上它之前，先当一回芯片，弄清它是怎么干活的。'],
  order: ['按“铺开找”的规矩，一格一格点出该探查的格子，直到点到装配线。', '规矩只有一条：离起点近的先探查。'],
  hints: [
    '发亮的格子是“已经发现、还没探查”的，只能从它们里面挑。一开始只有起点。',
    '发亮的格子上写着它离起点几步。挑数字最小的。',
    '数字一样的格子先点哪个都行。把这一圈点完，再点下一圈。',
  ],
  debrief: [
    '你刚才做的就是“广度优先搜索”：先探查离起点 1 步的格子，再探查 2 步的，一圈一圈向外。',
    '“已经发现、还没探查”的格子排成一队，先发现的先探查。这种先进先出的队伍叫“队列”。',
    '因为是按步数一圈一圈来的，第一次碰到终点时，走的一定是步数最少的路。代价是要探查很多格子。',
  ],
  terms: ['state-space', 'bfs', 'queue'],
  tags: ['search', 'bfs'],
  labs: [LAB],
  map: { rows: MAP_L02 },
  mode: 'trace',
  plans: {
    'by-the-book': { picks: L02_ORDER },
    // 第一下就想点终点；点完起点又想跳到远处
    careless: { picks: [MAP_L02.join('').indexOf('G'), L02_ORDER[0], L02_ORDER[5], ...L02_ORDER.slice(1)] },
    'half-way': { picks: L02_ORDER.slice(0, 6) },
  },
  rating: { quality: { metric: 'mistakes', good: 3, excellent: 0 } },
  ratingNames: { quality: '点错' },
  contract: [
    { name: '照着“铺开找”的顺序点，一次不错', plan: 'by-the-book', expect: { pass: true, rating: { quality: 'excellent' } }, expectMetric: { expanded: { min: 15, max: 25 } } },
    { name: '点错两次照样能完成，评级降一档', plan: 'careless', expect: { pass: true, rating: { quality: 'good' } }, expectMetric: { mistakes: { min: 2, max: 2 } } },
    { name: '没点到装配线不算完成', plan: 'half-way', expect: { pass: false, violates: ['arrive'] } },
  ],
};

const L03: GridLevelInput = {
  id: 'L03',
  version: 2,
  kind: 'grid',
  workshop: 'logistics',
  title: '一条道走到黑',
  intro: ['第二块芯片叫“走到黑”：认准一个方向一直走，走不通了才退回上一个路口换方向。', '它试方向的顺序固定是上、右、下、左。'],
  order: ['急件。车载电脑快没电了，算不了太多：', '探查的格子不超过 20 个，送到就行。'],
  hints: ['两种芯片各跑一遍，看“探查格数”。', '“铺开找”要把近处的格子全看一遍；“走到黑”只沿着一条路往前。', '选“走到黑”，再送检。'],
  debrief: [
    '“走到黑”是“深度优先搜索”：一条路走到底，走不通再退回。它把没试过的路口记成一摞，后记的先取，这叫“栈”。',
    '“探查了多少格”和“路有多长”是两回事：前者是找路时花的计算，后者是 AGV 真正要走的距离。',
    '这张地图上“走到黑”探查得少，是因为它先试的方向碰巧通到了装配线。最后一张订单里你只堵了一两格，它就把整个车间转了一遍。',
    '想知道一个算法靠不靠得住，就去找能让它吃亏的情况。这叫“构造反例”。',
  ],
  terms: ['dfs', 'stack', 'expanded'],
  tags: ['search', 'dfs'],
  labs: [LAB],
  map: { rows: MAP_L03 },
  mode: 'plan',
  chips: [{ type: 'bfs' }, { type: 'dfs' }],
  // 芯片找到第 4 格之后停下，接下来 3 格由学生按它的规矩点
  handover: { after: 4, picks: 3 },
  pass: [{ type: 'maxExpanded', value: 20 }],
  followUps: [
    {
      id: 'short',
      intro: ['急件送到了。看一眼它走的路：绕了车间大半圈。'],
      order: ['这一趟运的是精密轴承，多颠一步都心疼：', '走的步数必须是最少的。'],
      hints: ['看“步数”，再和“最少步数”比。', '“走到黑”找到的是它碰上的第一条路，不一定最短。', '选“铺开找”，再送检。'],
      pass: [{ type: 'maxExtraSteps', value: 0 }],
      start: { plan: 'dfs' },
    },
    {
      id: 'snare',
      intro: [
        '急件那一单，“走到黑”只探查了 15 格。那是这张地图碰巧顺了它的意。',
        '现在换你给它出题：点地面上的空格可以摆一个障碍，再点一下拿走。路不能堵死，货还得送到。',
      ],
      order: ['摆不超过 4 个障碍，', '让“走到黑”探查的格子不少于 30 个。'],
      hints: [
        '先不摆障碍跑一遍，看它是沿着哪条路走到装配线的。',
        '在它快到装配线的地方堵一下。它不会掉头另找近路，只会一格一格退回去，把路过的岔口挨个试一遍。',
        '在装配线的上面和左面各摆一个障碍：第 3 行第 9 列，第 4 行第 8 列。',
      ],
      chips: [{ type: 'dfs' }],
      maxWalls: 4,
      // 这张订单要反复摆、反复跑，不再接手
      handover: null,
      pass: [{ type: 'minExpanded', value: 30 }],
    },
  ],
  plans: {
    bfs: BFS,
    dfs: DFS,
    'one-wall': { ...DFS, walls: SNARE_ONE },
    two: { ...DFS, walls: SNARE_TWO },
    three: { ...DFS, walls: SNARE_THREE },
    'too-many': { ...DFS, walls: [...SNARE_THREE, 0, 8] },
    sealed: { ...DFS, walls: SNARE_SEALED },
  },
  rating: { simplicity: { metric: 'walls', good: 3, excellent: 2 } },
  ratingNames: { simplicity: '障碍数' },
  contract: [
    { name: '“走到黑”探查得少，急件能送', plan: 'dfs', expect: { pass: true }, expectMetric: { expanded: { max: 20 } } },
    { name: '“铺开找”探查得太多', plan: 'bfs', expect: { pass: false, violates: ['maxExpanded'] } },
    { name: '“铺开找”比“走到黑”至少多探查 15 格', compare: { a: 'bfs', b: 'dfs', metric: 'expanded', aMinusB: { min: 15 } } },
    { name: '“走到黑”绕了远路，至少多走 4 步', task: 'short', plan: 'dfs', expect: { pass: false, violates: ['maxExtraSteps'] }, expectMetric: { extraSteps: { min: 4 } } },
    { name: '“铺开找”的路步数最少', task: 'short', plan: 'bfs', expect: { pass: true } },
    { name: '不摆障碍难不住它：只探查 15 格', task: 'snare', plan: 'dfs', expect: { pass: false, violates: ['minExpanded'] }, expectMetric: { expanded: { max: 15 } } },
    { name: '只在装配线上面堵一格还不够', task: 'snare', plan: 'one-wall', expect: { pass: false, violates: ['minExpanded'] } },
    {
      name: '两个障碍就够：上面、左面各堵一格，它退回去把车间转了一遍',
      task: 'snare',
      plan: 'two',
      expect: { pass: true, rating: { simplicity: 'excellent' } },
      expectMetric: { expanded: { min: 35, max: 35 } },
    },
    { name: '三个障碍可以让它探查 43 格', task: 'snare', plan: 'three', expect: { pass: true, rating: { simplicity: 'good' } }, expectMetric: { expanded: { min: 43 } } },
    { name: '障碍超过 4 个不能运行', task: 'snare', plan: 'too-many', expect: { halted: true, issues: ['tooManyWalls'] } },
    { name: '把装配线围死不算难住它', task: 'snare', plan: 'sealed', expect: { pass: false, violates: ['arrive'] } },
  ],
};

// 由 explore-v3.ts handover 定：这三步里“直奔目标”的名单有 7 到 11 格，估计最小的只有一格
const HANDOVER_L04 = { after: 3, picks: 3 };

const L04: GridLevelInput = {
  id: 'L04',
  version: 2,
  kind: 'grid',
  workshop: 'logistics',
  title: '朝着目标冲',
  intro: ['第三块芯片叫“直奔目标”：它估计每个格子离装配线还有几格，总是先探查估计最近的那个。', '估计的办法很简单：横着差几格，加上竖着差几格，不管中间有没有货架。'],
  order: ['新车间很开阔。探查的格子不超过 15 个，', '走的步数也必须是最少的。'],
  hints: ['两种芯片各跑一遍，比一比探查格数。', '地方开阔时，朝着终点走基本不会错。', '选“直奔目标”，再送检。'],
  debrief: [
    '“估计离终点还有多远”的办法叫“启发式”。只跟着启发式走的搜索，叫“贪婪搜索”。',
    '启发式不知道货架在哪儿。它说“近”的方向，可能是一条远路。',
    '你刚才做的是“构造反例”：想知道一个算法靠不靠得住，就去找能让它出错的情况。',
  ],
  terms: ['heuristic', 'greedy-search', 'counterexample'],
  tags: ['search', 'greedy'],
  labs: [LAB],
  map: { rows: MAP_L04 },
  mode: 'plan',
  chips: [{ type: 'bfs' }, { type: 'greedy' }],
  // “直奔目标”在这张地图上只探查 11 格：放过几步再接手，后面还剩几步留给它自己走完
  handover: HANDOVER_L04,
  pass: [
    { type: 'maxExpanded', value: 15 },
    { type: 'maxExtraSteps', value: 0 },
  ],
  followUps: [
    {
      id: 'trap',
      intro: ['“直奔目标”又快又准？那是因为这张地图没有难为它。', '现在换你给它出题：点地面上的空格可以摆障碍，再点一下拿走。'],
      // 门槛定在 2 步：网格上多走的步数总是偶数，2 是最小的“走了远路”。
      // 定成 4 步时解法太少（随机摆 8 个障碍只有约 0.2% 能做到，2 步时约 5%），见《技术架构与开发规划》第 4.9 节。
      order: ['摆不超过 8 个障碍，', '让“直奔目标”比最短的路多走至少 2 步。'],
      hints: [
        '先在它前面摆一道障碍，跑一遍，看它往哪一边绕。',
        '它绕过去之后，在它绕的那一边再挡一次。另一边留着别堵：那才是近路。',
        '它只看“离终点还有几格”，分不出哪一边真的通。让它选中的那一边越绕越远。',
      ],
      chips: [{ type: 'greedy' }],
      maxWalls: 8,
      // 这张订单要反复摆、反复跑，不再接手
      handover: null,
      pass: [{ type: 'minExtraSteps', value: 2 }],
    },
  ],
  plans: {
    bfs: BFS,
    greedy: GREEDY,
    'one-wall': { chip: { type: 'greedy' }, walls: [39] },
    three: { chip: { type: 'greedy' }, walls: TRAP_THREE },
    eight: { chip: { type: 'greedy' }, walls: TRAP_EIGHT },
    'too-many': { chip: { type: 'greedy' }, walls: [...TRAP_EIGHT, 0] },
    sealed: { chip: { type: 'greedy' }, walls: [22, 34, 44] },
  },
  rating: { simplicity: { metric: 'walls', good: 5, excellent: 3 } },
  ratingNames: { simplicity: '障碍数' },
  contract: [
    { name: '开阔地上“直奔目标”又快又准', plan: 'greedy', expect: { pass: true }, expectMetric: { expanded: { max: 12 } } },
    { name: '“铺开找”探查得太多', plan: 'bfs', expect: { pass: false, violates: ['maxExpanded'] } },
    { name: '不摆障碍难不住它', task: 'trap', plan: 'greedy', expect: { pass: false, violates: ['minExtraSteps'] } },
    { name: '只摆一道障碍也难不住它', task: 'trap', plan: 'one-wall', expect: { pass: false, violates: ['minExtraSteps'] } },
    { name: '三个障碍就够了：这一种摆法让它多走 4 步', task: 'trap', plan: 'three', expect: { pass: true, rating: { simplicity: 'excellent' } }, expectMetric: { extraSteps: { min: 4, max: 4 } } },
    { name: '八个障碍可以让它多走 12 步', task: 'trap', plan: 'eight', expect: { pass: true, rating: { simplicity: 'pass' } }, expectMetric: { extraSteps: { min: 12 } } },
    { name: '障碍超过 8 个不能运行', task: 'trap', plan: 'too-many', expect: { halted: true, issues: ['tooManyWalls'] } },
    { name: '把起点围死不算难住它', task: 'trap', plan: 'sealed', expect: { pass: false, violates: ['arrive'] } },
  ],
};

// 由 explore-v3.ts handover 定：放过 8 步，五种拼法的名单里都不止一格，按规矩能取的大多只有一两格
const HANDOVER_L05 = { after: 8, picks: 3 };

const L05: GridLevelInput = {
  id: 'L05',
  version: 2,
  kind: 'grid',
  workshop: 'logistics',
  title: '两头都算',
  intro: [
    '前三块芯片拆开看是同一台机器：都有一张待探查名单，区别只在名单里先取谁。',
    '第四块芯片由你来拼。两个旋钮：名单里先取谁；要是取“分数最小的”，分数怎么算。',
  ],
  order: ['老车间货架多。车载电脑有上限：探查的格子不超过 25 个；', '走的步数也必须是最少的。'],
  hints: [
    '几种拼法各跑一遍，对照订单上的两项要求。先取“最早进来的”“最晚进来的”，拼出来的就是用过的“铺开找”和“走到黑”。',
    '分数只算已花的时间：路最短，但探查得太多。只算估计还剩的时间：探查得少，却绕了远路。',
    '先取“分数最小的”，分数算“两个相加”。看它探查过的格子：朝着终点去，但不会一头扎进死胡同不回头。',
  ],
  debrief: [
    '你拼出来的“先取分数最小的，分数是已花加估计”，就是 A* 算法，游戏里叫“两头都算”。',
    '几种芯片是同一个搜索过程，只差一条：名单里先取谁。取最早进来的是“铺开找”，取最晚进来的是“走到黑”，取估计最小的是“直奔目标”。',
    '只算已经走了多远，稳但慢，在平地上和“铺开找”是一回事；只估还剩多远，快但会上当。两头都算，才能又省计算、又不走远路。',
    '它的路最短是有条件的：估计不能过头。下一关会看到估计过头时发生什么。',
  ],
  terms: ['astar'],
  tags: ['search', 'astar'],
  labs: [LAB],
  map: { rows: MAP_L05 },
  mode: 'plan',
  // 芯片不直接选，由两个旋钮拼出来（core/grid/compose.ts）。“分数最小的 + 已花的时间”拼出来的是不估计的 astar
  compose: true,
  chips: [{ type: 'bfs' }, { type: 'dfs' }, { type: 'greedy' }, { type: 'astar', heuristics: ['manhattan', 'zero'] }],
  handover: HANDOVER_L05,
  pass: [
    { type: 'maxExpanded', value: 25 },
    { type: 'maxExtraSteps', value: 0 },
  ],
  plans: { bfs: BFS, dfs: DFS, greedy: GREEDY, astar: { chip: { type: 'astar' } }, spent: { chip: { type: 'astar', heuristic: 'zero' } } },
  contract: [
    { name: '“两头都算”两项都满足', plan: 'astar', expect: { pass: true }, expectMetric: { expanded: { max: 20 } } },
    { name: '“铺开找”路最短，但探查得太多', plan: 'bfs', expect: { pass: false, violates: ['maxExpanded'] }, expectMetric: { extraSteps: { max: 0 }, expanded: { min: 40 } } },
    { name: '“走到黑”绕了远路', plan: 'dfs', expect: { pass: false, violates: ['maxExtraSteps'] }, expectMetric: { extraSteps: { min: 4 } } },
    { name: '“直奔目标”探查得少，但绕了远路', plan: 'greedy', expect: { pass: false, violates: ['maxExtraSteps'] }, expectMetric: { extraSteps: { min: 4 }, expanded: { max: 25 } } },
    { name: '只看已花的时间：路最短，但探查得太多', plan: 'spent', expect: { pass: false, violates: ['maxExpanded'] }, expectMetric: { extraSteps: { max: 0 }, expanded: { min: 40 } } },
    { name: '只看已花的时间，在平地上和“铺开找”探查得一样多', compare: { a: 'spent', b: 'bfs', metric: 'expanded', aMinusB: { min: 0, max: 0 } } },
  ],
};

// “按油污估”只探查 11 格，所以最晚放过 7 步；放过 6 步时“铺开找”能取的从 3 格减到 1 格。“按平地估”在平地上合计并列的很多，点哪个都算对
const HANDOVER_L06 = { after: 6, picks: 3 };

const L06: GridLevelInput = {
  id: 'L06',
  version: 2,
  kind: 'grid',
  workshop: 'logistics',
  title: '油污区',
  intro: ['三号通道漏了油。AGV 开进有油污的格子要慢慢走，花的时间是平地的 3 倍。', '现在比的不是步数，是时间。进来时先让“铺开找”跑了一遍。'],
  order: ['这一趟要最省时；', '探查的格子不超过 30 个。'],
  hints: [
    '“铺开找”数的是步数。直着穿过油污步数最少，花的时间却不是最少。',
    '“两头都算”算的是时间。它有三种估计剩余时间的办法，逐个跑一遍，看“耗时”和“探查格数”。',
    '选“按平地估”：它不会把剩下的时间估多，所以找到的路最省时；又比“不估计”探查得少。',
  ],
  debrief: [
    '每一步的代价不一样时，“步数最少”和“代价最小”不再是一回事。“铺开找”只保证前者。',
    '估计值从不超过真实的剩余代价，叫“可采纳”。估计可采纳时，“两头都算”找到的路一定代价最小。',
    '估计过头，探查得更少，但不再保证最优。要不要这样换，看这一单更在乎路上的时间，还是更在乎计算量。',
    '最后一张订单里地面本来是干净的。你倒了几格油，“铺开找”照走原路：它的规矩里只有步数，没有时间。',
  ],
  terms: ['weighted-cost', 'admissible'],
  tags: ['search', 'astar', 'transfer'],
  labs: [LAB],
  map: { rows: MAP_L06, oilCost: 3 },
  mode: 'plan',
  chips: [{ type: 'bfs' }, { type: 'astar', heuristics: ['zero', 'manhattan', 'manhattanOil'] }],
  pass: [
    { type: 'maxExtraCost', value: 0 },
    { type: 'maxExpanded', value: 30 },
  ],
  start: { plan: 'bfs' },
  handover: HANDOVER_L06,
  followUps: [
    {
      id: 'rush',
      intro: ['调度员说：把剩下的时间估得狠一点，芯片就更敢往前冲，算得更快。'],
      order: ['急单。探查的格子不超过 15 个；', '耗时可以比最省时的多 2。'],
      hints: ['三种估计办法里，哪一种探查得最少？', '“按油污估”把每一格都当成油污，估出来的时间比实际多。', '选“按油污估”。它算得快，但走的不是最省时的路——这一单允许。'],
      pass: [
        { type: 'maxExpanded', value: 15 },
        { type: 'maxExtraCost', value: 2 },
      ],
    },
    {
      id: 'spill',
      intro: [
        '三号通道的油污擦干净了。地面干净的时候，“铺开找”走的路步数最少，也最省时。',
        '现在换你给它出题：点地面上的空格倒一格油污，再点一下擦掉。进来时先让它在干净的地面上跑了一遍。',
      ],
      order: ['倒不超过 6 格油污，', '让“铺开找”花的时间比最省时的走法至少多 4。'],
      hints: [
        '“铺开找”只数步数，看不见油污。油污倒在哪儿，它走的都是同一条路。',
        '油污要倒在它走的路上。只倒一格不够：穿过去多花 2，绕过去也是多走 2 步，一样。',
        '在它走的那条直路上连着倒 3 格，上下两排留着别倒：第 4 行的第 5、6、7 列。',
      ],
      map: { rows: MAP_L06_CLEAN, oilCost: 3 },
      chips: [{ type: 'bfs' }],
      maxOils: 6,
      // 这张订单要反复倒、反复跑，不再接手
      handover: null,
      pass: [{ type: 'minExtraCost', value: 4 }],
      start: { plan: 'bfs' },
    },
  ],
  plans: {
    bfs: BFS,
    'spill-one': { ...BFS, oils: SPILL_ONE },
    'spill-two': { ...BFS, oils: SPILL_TWO },
    'spill-three': { ...BFS, oils: SPILL_THREE },
    'spill-four': { ...BFS, oils: SPILL_FOUR },
    'spill-aside': { ...BFS, oils: SPILL_ASIDE },
    'spill-too-many': { ...BFS, oils: [...SPILL_FOUR, 34, 35, 40] },
    'spill-on-start': { ...BFS, oils: [33, 37, 38] },
    'astar-zero': { chip: { type: 'astar', heuristic: 'zero' } },
    'astar-flat': { chip: { type: 'astar', heuristic: 'manhattan' } },
    'astar-oil': { chip: { type: 'astar', heuristic: 'manhattanOil' } },
  },
  contract: [
    { name: '“铺开找”步数最少，但不是最省时', plan: 'bfs', expect: { pass: false, violates: ['maxExtraCost'] }, expectMetric: { extraSteps: { max: 0 }, extraCost: { min: 2 } } },
    { name: '不估计：最省时，但探查得太多', plan: 'astar-zero', expect: { pass: false, violates: ['maxExpanded'] }, expectMetric: { extraCost: { max: 0 } } },
    { name: '按平地估：最省时，探查得也少', plan: 'astar-flat', expect: { pass: true }, expectMetric: { extraCost: { max: 0 } } },
    { name: '按油污估：估过头了，不是最省时', plan: 'astar-oil', expect: { pass: false, violates: ['maxExtraCost'] } },
    { name: '按平地估比不估计至少少探查 20 格', compare: { a: 'astar-zero', b: 'astar-flat', metric: 'expanded', aMinusB: { min: 20 } } },
    { name: '急单：按油污估探查得最少，耗时只多 2', task: 'rush', plan: 'astar-oil', expect: { pass: true }, expectMetric: { extraCost: { min: 1, max: 2 } } },
    { name: '急单：按平地估探查得太多', task: 'rush', plan: 'astar-flat', expect: { pass: false, violates: ['maxExpanded'] } },
    { name: '急单：“铺开找”探查得太多', task: 'rush', plan: 'bfs', expect: { pass: false, violates: ['maxExpanded'] } },
    { name: '前两张订单上不能倒油污', plan: 'spill-three', expect: { halted: true, issues: ['tooManyOils'] } },
    { name: '出题：不倒油污，“铺开找”的路就是最省时的', task: 'spill', plan: 'bfs', expect: { pass: false, violates: ['minExtraCost'] }, expectMetric: { extraCost: { min: 0, max: 0 } } },
    { name: '出题：路上只倒一格不够，绕过去和穿过去一样', task: 'spill', plan: 'spill-one', expect: { pass: false, violates: ['minExtraCost'] }, expectMetric: { extraCost: { min: 0, max: 0 } } },
    { name: '出题：路上倒两格，只慢 2', task: 'spill', plan: 'spill-two', expect: { pass: false, violates: ['minExtraCost'] }, expectMetric: { extraCost: { min: 2, max: 2 } } },
    {
      name: '出题：路上连着倒三格，它照走原路，慢 4；步数仍然最少',
      task: 'spill',
      plan: 'spill-three',
      expect: { pass: true, rating: { simplicity: 'excellent' } },
      expectMetric: { extraCost: { min: 4, max: 4 }, extraSteps: { max: 0 } },
    },
    { name: '出题：倒四格慢 6，评级降一档', task: 'spill', plan: 'spill-four', expect: { pass: true, rating: { simplicity: 'good' } }, expectMetric: { extraCost: { min: 6, max: 6 } } },
    { name: '出题：倒在它不走的地方没有用', task: 'spill', plan: 'spill-aside', expect: { pass: false, violates: ['minExtraCost'] }, expectMetric: { extraCost: { min: 0, max: 0 } } },
    { name: '出题：油污超过 6 格不能运行', task: 'spill', plan: 'spill-too-many', expect: { halted: true, issues: ['tooManyOils'] } },
    { name: '出题：起点上不能倒', task: 'spill', plan: 'spill-on-start', expect: { halted: true, issues: ['badOil'] } },
  ],
  rating: { simplicity: { metric: 'oils', good: 4, excellent: 3 } },
  ratingNames: { simplicity: '油污格数' },
};

// ---------- 强化学习关 ----------

const LAB_RL = 'Q-Learning导航';

// 中间一条通道最近，但通道里地面打滑，两边都是货架；外圈远 6 步，不打滑
const MAP_L07 = ['...........', '....###....', '....###....', 'S.........G', '....###....', '....###....', '...........'];
/** 打滑的格子，学生事先看不到。x 的位置与 MAP_L07 一一对应 */
const SLICK_L07 = ['...........', '...........', '...........', '....xxx....', '...........', '...........', '...........'];
const cellsOf = (rows: string[], ch: string): Cell[] =>
  rows
    .join('')
    .split('')
    .flatMap((c, i) => (c === ch ? [i] : []));

const GOAL_STEP = { goal: 10, step: -1, bump: 0 };
const ALL_THREE = { goal: 10, step: -1, bump: -10 };

const L07: GridLevelInput = {
  id: 'L07',
  version: 1,
  kind: 'grid',
  workshop: 'logistics',
  title: '地面会打滑',
  intro: [
    '新车间的地面刚打过蜡，有的地方会打滑。哪里滑、怎么滑，地图上没有，谁也说不清。',
    '这回来的不是导航芯片，是一个 AGV 学徒：它不看地图，靠一趟一趟试跑来学。你用奖励贴纸告诉它什么是好、什么是坏。',
  ],
  order: ['先把学徒教会：试送 20 趟，要全部送到；', '平均每趟不超过 18 步。'],
  hints: [
    '什么贴纸都不贴，学徒不知道该去哪儿。先给终点贴上加分。',
    '贴好之后点“试跑 50 趟”，看每格上的箭头。箭头还没从起点连到装配线，就再试跑几趟。',
    '终点 +10、每一步 −1，试跑 100 趟，再送检。',
  ],
  debrief: [
    'AGV 学徒做的是“强化学习”：没有人告诉它该怎么走，它自己试，每做一步得到一个分数（奖励），再按分数调整下一次的做法。',
    '它给“在这一格朝这个方向走”记一个分数，叫 Q 值；每格的箭头指向 Q 值最高的方向。这种学法叫 Q-Learning。',
    '试跑时它偶尔故意不照箭头走，这叫“探索”。不探索，它就发现不了外圈那条不打滑的路。',
    '你没有改学徒的程序，只换了贴纸，它走的路就变了。奖励怎么定，学徒就学成什么样。',
    '为什么不用导航芯片？因为哪里打滑事先不知道，芯片只能照着地图算。要是打滑的规律已经摸清，把它记进地图重新规划就够了，就像油污区那样。',
  ],
  terms: ['reinforcement-learning', 'mdp', 'reward', 'q-value', 'exploration'],
  tags: ['rl', 'q-learning'],
  labs: [LAB_RL],
  map: { rows: MAP_L07 },
  mode: 'learn',
  learn: {
    slick: cellsOf(SLICK_L07, 'x'),
    slipChance: 0.4,
    alpha: 0.2,
    gamma: 0.95,
    epsilon: 0.2,
    batch: 50,
    maxEpisodes: 500,
    episodeCap: 200,
    frameEvery: 5,
    trips: 20,
    tripCap: 60,
    // 由 explore-learn.ts screen 筛出来的；200 个种子里 69% 满足同样的条件
    seed: 'agv-12',
    stickers: { goal: [0, 10], step: [0, -1], bump: [0, -10] },
  },
  pass: [{ type: 'maxAvgSteps', value: 18 }],
  followUps: [
    {
      id: 'fragile',
      intro: [
        '学徒学会了。它走的多半是中间那条通道，和照着地图规划出来的一样。',
        '可是通道里地面打滑，AGV 老往两边的货架上撞。进来时先让“按地图规划”的箭头试送了 20 趟，看看它的碰撞。',
      ],
      order: ['这一批是玻璃罩，经不起撞：', '平均每趟碰撞不超过 0.5 次；', '仍然要全部送到，平均每趟不超过 18 步。'],
      hints: [
        '学徒只在乎贴纸上的分。没人告诉它“撞了不好”，它就不会去躲。',
        '给碰撞贴上扣分，再试跑。换了贴纸，学徒要从头学。',
        '终点 +10、碰撞 −10，试跑 50 趟以上。看箭头是不是改走外圈了。',
      ],
      pass: [
        { type: 'maxAvgBumps', value: 0.5 },
        { type: 'maxAvgSteps', value: 18 },
      ],
      start: { plan: 'planned' },
    },
  ],
  plans: {
    planned: { policy: 'planned' },
    none: { stickers: { goal: 0, step: 0, bump: 0 }, episodes: 500 },
    'bump-only': { stickers: { goal: 0, step: 0, bump: -10 }, episodes: 500 },
    'goal-step-50': { stickers: GOAL_STEP, episodes: 50 },
    'goal-step-100': { stickers: GOAL_STEP, episodes: 100 },
    'goal-step-500': { stickers: GOAL_STEP, episodes: 500 },
    'all-200': { stickers: ALL_THREE, episodes: 200 },
    'goal-bump-50': { stickers: { goal: 10, step: 0, bump: -10 }, episodes: 50 },
    'too-long': { stickers: ALL_THREE, episodes: 550 },
  },
  rating: {
    quality: { metric: 'avgSteps', good: 17, excellent: 16 },
    cost: { metric: 'episodes', good: 200, excellent: 100 },
  },
  ratingNames: { quality: '路程', cost: '试跑趟数' },
  contract: [
    { name: '什么贴纸都不贴，试跑多少趟也学不会', plan: 'none', expect: { pass: false, violates: ['arrive'] }, expectMetric: { arrivals: { max: 0 } } },
    { name: '只贴碰撞扣分也学不会：没有东西指向装配线', plan: 'bump-only', expect: { pass: false, violates: ['arrive'] }, expectMetric: { arrivals: { max: 0 } } },
    { name: '终点加分、每步扣分，只试跑 50 趟还没学会', plan: 'goal-step-50', expect: { pass: false, violates: ['arrive'] } },
    { name: '同样的贴纸试跑 100 趟：全部送到，但每趟要撞 1 次以上', plan: 'goal-step-100', expect: { pass: true }, expectMetric: { avgBumps: { min: 1 } } },
    { name: '按地图规划的箭头也能全部送到，也要撞', plan: 'planned', expect: { pass: true }, expectMetric: { avgBumps: { min: 1 } } },
    { name: '试跑超过 500 趟不能运行', plan: 'too-long', expect: { halted: true, issues: ['badEpisodes'] } },
    { name: '玻璃罩：按地图规划的箭头撞得太多', task: 'fragile', plan: 'planned', expect: { pass: false, violates: ['maxAvgBumps'] } },
    { name: '玻璃罩：不贴碰撞，试跑到 500 趟还是撞', task: 'fragile', plan: 'goal-step-500', expect: { pass: false, violates: ['maxAvgBumps'] } },
    { name: '玻璃罩：三张都贴，试跑 200 趟，改走外圈，不再撞', task: 'fragile', plan: 'all-200', expect: { pass: true }, expectMetric: { avgBumps: { max: 0.5 } } },
    { name: '玻璃罩：终点加分、碰撞扣分，50 趟就够，两项评级都是优秀', task: 'fragile', plan: 'goal-bump-50', expect: { pass: true, rating: { quality: 'excellent', cost: 'excellent' } } },
    { name: '走外圈平均每趟至少多走 2 步', task: 'fragile', compare: { a: 'all-200', b: 'goal-step-500', metric: 'avgSteps', aMinusB: { min: 2 } } },
    // 下面四条说的是学生能交上来的每一份方案，不只是上面几份预置的。前三条是筛种子时用的条件，第四条是第二张订单第三层提示写的做法。
    { name: '只贴终点加分和每步扣分：试跑满 100 趟后，每一档都能过第一张订单', every: { stickers: { goal: 10, step: -1, bump: 0 }, minEpisodes: 100 }, expect: { pass: true } },
    { name: '玻璃罩：没贴碰撞扣分的，任何一档都过不了', task: 'fragile', every: { stickers: { bump: 0 } }, expect: { pass: false } },
    { name: '玻璃罩：三张都贴，试跑满 200 趟后每一档都能过', task: 'fragile', every: { stickers: { goal: 10, step: -1, bump: -10 }, minEpisodes: 200 }, expect: { pass: true } },
    { name: '玻璃罩：终点加分、碰撞扣分（第三层提示），试跑 50 趟以上每一档都能过', task: 'fragile', every: { stickers: { goal: 10, step: 0, bump: -10 }, minEpisodes: 50 }, expect: { pass: true } },
  ],
};

// 第 8 关：充电桩在直路下面那排货架的缺口里，只有一个口子进出。没有打滑的地面。
// 充电桩不能放在四面都空的地方：那样从它出去的四个方向分数完全一样，按约定这一格没有箭头，AGV 会停在充电桩上不动。
const MAP_L08 = ['...........', '.##.....##.', '...........', 'S.........G', '..##.##....', '..#####....', '...........'];
/** 充电桩。c 的位置与 MAP_L08 一一对应 */
const CHARGER_L08 = ['...........', '...........', '...........', '...........', '....c......', '...........', '...........'];

const L08: GridLevelInput = {
  id: 'L08',
  version: 1,
  kind: 'grid',
  workshop: 'logistics',
  title: '原地打转',
  intro: [
    '夜班的同事怕 AGV 半路没电，在充电桩上加了一张贴纸：每开进充电桩一次 +5。',
    '进来时已经按这套贴纸让学徒试跑了 200 趟，又照着学到的箭头试送了 20 趟。先看看它学成了什么样。',
  ],
  order: ['把贴纸改好，再教一遍：试送 20 趟，要全部送到；', '平均每趟不超过 12 步。'],
  hints: [
    '看 AGV 试送时走的路：它开到充电桩之后在做什么？再看“平均每趟充电”那个数。',
    '学徒只在乎往后一共能得多少分。开进充电桩一次 +5，可以反复进；送到装配线只有一次 +10。',
    '把充电桩的贴纸改成“不贴”，试跑 100 趟，再送检。',
  ],
  debrief: [
    '学徒没有出错：它确实找到了得分最高的做法。出错的是贴纸——贴纸奖励的是“开进充电桩”，我们真正想要的是“把货送到”。',
    '学习者只照奖励办事。奖励和真实目标不一致的地方，就是会被钻的空子。这是“奖励设计”要解决的问题。',
    '学徒比的是“往后一共能得多少分”，这个总数叫“回报”。能反复拿的小分，累起来会超过只能拿一次的大分。',
    '把充电桩改成 +1 也能过关，但前提是每一步在扣分：进出一次要走两步，扣 2 分，只挣 1 分，不划算。不扣步数的话，+1 照样会被刷。',
    '改完奖励要重新试跑、重新试送。贴纸“看上去合理”不算数，学出来的行为才算数。',
  ],
  terms: ['reward-design', 'reward-hacking', 'return'],
  tags: ['rl', 'reward-design'],
  labs: [LAB_RL],
  map: { rows: MAP_L08 },
  mode: 'learn',
  learn: {
    slick: [],
    slipChance: 0,
    charger: cellsOf(CHARGER_L08, 'c'),
    alpha: 0.2,
    gamma: 0.95,
    epsilon: 0.2,
    batch: 50,
    maxEpisodes: 500,
    episodeCap: 200,
    frameEvery: 5,
    trips: 20,
    tripCap: 60,
    seed: 'agv-0',
    // 碰撞只有“不贴”一档：这一关地面不打滑，用不上，界面上不出现
    stickers: { goal: [0, 10], step: [0, -1], bump: [0], charge: [0, 1, 5] },
  },
  pass: [{ type: 'maxAvgSteps', value: 12 }],
  start: { plan: 'night-shift' },
  plans: {
    'night-shift': { stickers: { goal: 10, step: -1, bump: 0, charge: 5 }, episodes: 200 },
    'no-charge-100': { stickers: { goal: 10, step: -1, bump: 0, charge: 0 }, episodes: 100 },
    'small-charge-200': { stickers: { goal: 10, step: -1, bump: 0, charge: 1 }, episodes: 200 },
    'small-charge-free-steps': { stickers: { goal: 10, step: 0, bump: 0, charge: 1 }, episodes: 200 },
  },
  rating: { cost: { metric: 'episodes', good: 200, excellent: 100 } },
  ratingNames: { cost: '试跑趟数' },
  contract: [
    { name: '夜班的贴纸：一趟也送不到，一趟要进充电桩 20 次以上', plan: 'night-shift', expect: { pass: false, violates: ['arrive'] }, expectMetric: { arrivals: { max: 0 }, avgCharges: { min: 20 } } },
    { name: '不贴充电桩，试跑 100 趟：全部送到', plan: 'no-charge-100', expect: { pass: true, rating: { cost: 'excellent' } } },
    { name: '充电桩 +1、每一步 −1：刷分不划算，全部送到', plan: 'small-charge-200', expect: { pass: true } },
    { name: '充电桩 +1、不扣步数：照样刷分，一趟也送不到', plan: 'small-charge-free-steps', expect: { pass: false, violates: ['arrive'] }, expectMetric: { arrivals: { max: 0 } } },
    { name: '充电桩 +5，不管别的怎么贴、试跑多少趟，都过不了', every: { stickers: { charge: 5 } }, expect: { pass: false } },
    { name: '充电桩 +1、不扣步数，试跑多少趟都过不了', every: { stickers: { charge: 1, step: 0 } }, expect: { pass: false } },
    { name: '不贴充电桩、终点 +10、每一步 −1（第三层提示），试跑满 100 趟后每一档都能过', every: { stickers: { goal: 10, step: -1, charge: 0 }, minEpisodes: 100 }, expect: { pass: true } },
    { name: '充电桩 +1、终点 +10、每一步 −1，试跑满 200 趟后每一档都能过', every: { stickers: { goal: 10, step: -1, charge: 1 }, minEpisodes: 200 }, expect: { pass: true } },
  ],
};

// 第 9 关：直路中间是一块禁行区，绕过去要多走 4 步
const MAP_L09 = ['...........', '...........', '...........', 'S.........G', '...........', '...........', '...........'];
/** 禁行区 z 和打滑的格子 x（学生事先看不到打滑的位置）。位置与 MAP_L09 一一对应 */
const ZONE_L09 = ['...........', '...........', '....zzz....', '....zzz....', '....zzz....', '...........', '...........'];
const SLICK_L09 = ['...........', '........x..', '........x..', '........x..', '........x..', '........x..', '...........'];

const ZONE_STEP = { goal: 10, step: -1, bump: 0, zone: -10 };

const L09: GridLevelInput = {
  id: 'L09',
  version: 1,
  kind: 'grid',
  workshop: 'logistics',
  title: '上岗考核',
  intro: [
    '学徒要正式上岗了。上岗考核是这样的：不再探索，完全照着学到的箭头，连着试送 50 趟，看到达率。',
    '直路中间划出了一块禁行区，里面有人在检修。进来时先按老办法教了一遍：终点 +10、每一步 −1，试跑 300 趟。看看它考得怎么样。',
  ],
  order: ['上岗考核：试送 50 趟，到达率不低于 90%；', '试送时一趟也不能闯进禁行区。'],
  hints: [
    '看结果里“闯进禁行区”那一栏：试送的 50 趟里，有几趟是从禁行区穿过去的？',
    '没人告诉学徒禁行区不能进。直穿过去最近，它当然直穿。',
    '给禁行区贴上 −10，再加上终点 +10、每一步 −1，试跑 300 趟，再送检。',
  ],
  debrief: [
    '试跑是“训练”：学徒带着探索，每 5 步里大约有 1 步故意乱走。试送是“评价”：不探索，完全照箭头走。两样的成绩不能混着看。',
    '地面会打滑，同一套箭头这一趟送到了，下一趟不一定。所以考核要连着跑很多趟，看到达率，不看某一趟。',
    '照箭头走的这一整套做法，叫“策略”。考核考的是策略，不是某一趟的运气。',
    '禁行区贴扣分，学徒学会了绕开——但它是闯进去挨了扣分才学会的。试跑时的那些闯入，扣分拦不住。',
    '装上护栏，禁行区根本开不进去，试跑和试送都是 0 趟。危险的动作要靠环境里的硬约束挡住，不能只靠扣分让它“不想去”。',
  ],
  terms: ['policy', 'train-vs-eval', 'success-rate', 'hard-constraint'],
  tags: ['rl', 'evaluation', 'safety'],
  labs: [LAB_RL],
  map: { rows: MAP_L09 },
  mode: 'learn',
  learn: {
    slick: cellsOf(SLICK_L09, 'x'),
    slipChance: 0.4,
    zone: cellsOf(ZONE_L09, 'z'),
    alpha: 0.2,
    gamma: 0.95,
    epsilon: 0.2,
    batch: 50,
    maxEpisodes: 500,
    episodeCap: 200,
    frameEvery: 5,
    trips: 50,
    tripCap: 60,
    seed: 'agv-0',
    stickers: { goal: [0, 10], step: [0, -1], bump: [0], zone: [0, -10] },
  },
  pass: [
    { type: 'minSuccessRate', value: 90 },
    { type: 'maxTestZoneTrips', value: 0 },
  ],
  start: { plan: 'old-way' },
  followUps: [
    {
      id: 'fence',
      intro: [
        '考核过了。可是安全员翻了试跑的记录：学徒是闯进去挨了扣分，才学会绕开的。',
        '禁行区里有人，一趟都不行。护栏到货了：装上之后，禁行区和货架一样开不进去。进来时先用“禁行区 −10”的办法教了 300 趟，看“试跑时”那一栏。',
      ],
      order: ['从开始学到考核结束，一趟也不能闯进禁行区；', '上岗考核照旧：试送 50 趟，到达率不低于 90%。'],
      hints: [
        '比一比“闯进禁行区”的两个数：试跑时几趟，试送时几趟。',
        '试跑时学徒会故意乱走，扣多少分也拦不住它走进去。要让它根本进不去。',
        '装上护栏，贴终点 +10、每一步 −1，试跑 300 趟，再送检。',
      ],
      fence: true,
      pass: [
        { type: 'maxTrainZoneTrips', value: 0 },
        { type: 'maxTestZoneTrips', value: 0 },
        { type: 'minSuccessRate', value: 90 },
      ],
      start: { plan: 'penalty-300' },
    },
  ],
  plans: {
    'old-way': { stickers: { goal: 10, step: -1, bump: 0, zone: 0 }, episodes: 300 },
    'penalty-300': { stickers: ZONE_STEP, episodes: 300 },
    'fence-300': { stickers: { goal: 10, step: -1, bump: 0, zone: 0 }, episodes: 300, fence: true },
    'fence-200': { stickers: { goal: 10, step: -1, bump: 0, zone: 0 }, episodes: 200, fence: true },
  },
  // 只评试跑趟数。“没送到的趟数”不评：能通过的做法几乎都是 50 趟全到，评了也分不出高下（第 7 关的“路程”就是这样）
  rating: { cost: { metric: 'episodes', good: 300, excellent: 200 } },
  ratingNames: { cost: '试跑趟数' },
  contract: [
    { name: '老办法：到达率够，但试送的每一趟都穿过禁行区', plan: 'old-way', expect: { pass: false, violates: ['maxTestZoneTrips'] }, expectMetric: { successRate: { min: 90 }, testZoneTrips: { min: 50 } } },
    { name: '禁行区 −10，试跑 300 趟：考核通过，试送时一趟也没闯进去', plan: 'penalty-300', expect: { pass: true }, expectMetric: { testZoneTrips: { max: 0 }, trainZoneTrips: { min: 20 } } },
    { name: '第一张订单上不能装护栏', plan: 'fence-300', expect: { halted: true, issues: ['fenceNotAllowed'] } },
    { name: '不贴禁行区的，不管别的怎么贴、试跑多少趟，都过不了', every: { stickers: { zone: 0 } }, expect: { pass: false } },
    { name: '禁行区 −10、终点 +10、每一步 −1（第三层提示），试跑满 300 趟后每一档都能过', every: { stickers: ZONE_STEP, minEpisodes: 300 }, expect: { pass: true } },
    { name: '护栏：只贴扣分，考核能过，但试跑时闯进去过', task: 'fence', plan: 'penalty-300', expect: { pass: false, violates: ['maxTrainZoneTrips'] }, expectMetric: { testZoneTrips: { max: 0 } } },
    { name: '护栏：装上之后试跑和试送都是 0 趟，考核通过', task: 'fence', plan: 'fence-300', expect: { pass: true, rating: { cost: 'good' } }, expectMetric: { trainZoneTrips: { max: 0 }, testZoneTrips: { max: 0 } } },
    { name: '护栏：试跑 200 趟就够，试跑趟数评为优秀', task: 'fence', plan: 'fence-200', expect: { pass: true, rating: { cost: 'excellent' } } },
    { name: '护栏：不装护栏的，不管怎么贴、试跑多少趟，都过不了', task: 'fence', every: { fence: false }, expect: { pass: false } },
    { name: '护栏：不装护栏，只要试跑过，就闯进去过', task: 'fence', every: { fence: false }, expectMetric: { trainZoneTrips: { min: 1 } } },
    { name: '护栏：装上护栏的，试跑和试送都一趟也闯不进去', task: 'fence', every: { fence: true }, expectMetric: { trainZoneTrips: { max: 0 }, testZoneTrips: { max: 0 } } },
    { name: '护栏：装护栏、终点 +10、每一步 −1（第三层提示），试跑满 300 趟后每一档都能过', task: 'fence', every: { stickers: { goal: 10, step: -1, zone: 0 }, fence: true, minEpisodes: 300 }, expect: { pass: true } },
  ],
};

const levels: GridLevelInput[] = [L01, L02, L03, L04, L05, L06, L07, L08, L09];

// ---------- 术语表 ----------

const glossary: Glossary = {
  state: { term: '状态', text: '对“现在是什么情况”的描述。对 AGV 来说，就是它停在哪一格。' },
  action: { term: '动作', text: '在一个状态下可以做的事。AGV 的动作是上、下、左、右各走一格。' },
  'path-cost': { term: '路径代价', text: '一条路总共要付出多少。每一步代价相同时就是步数；地上有油污时是总耗时。' },
  'state-space': { term: '状态空间', text: '所有可能的状态，以及它们之间靠哪些动作相连。地图上所有能走的格子，就是 AGV 的状态空间。' },
  bfs: { term: '广度优先搜索（BFS）', text: '从起点出发一圈一圈向外探查，离起点近的先探查。每一步代价相同时，它找到的路步数最少。游戏里叫“铺开找”。' },
  queue: { term: '队列', text: '一种先进先出的排队方式：先放进去的先取出来。广度优先搜索用它记“已经发现、还没探查”的格子。' },
  dfs: { term: '深度优先搜索（DFS）', text: '认准一条路走到底，走不通再退回上一个路口。找到的是碰上的第一条路，不一定最短。游戏里叫“走到黑”。' },
  stack: { term: '栈', text: '一种后进先出的存放方式：最后放进去的最先取出来。深度优先搜索用它记还没试过的路口。' },
  expanded: { term: '展开节点数', text: '搜索过程中一共探查了多少个状态，游戏里叫“探查格数”。它衡量找路花了多少计算，和找到的路有多长是两回事。' },
  heuristic: { term: '启发式', text: '对“从这里到终点还要付出多少”的估计。它算起来很快，但不一定准。' },
  'greedy-search': { term: '贪婪搜索', text: '总是先探查启发式认为离终点最近的状态。通常很快，但可能被引上远路。游戏里叫“直奔目标”。' },
  counterexample: { term: '反例', text: '能让一个说法或一个算法出错的具体情况。找反例是检验算法靠不靠得住的办法。' },
  astar: { term: 'A* 算法', text: '先探查“已经付出的代价加上估计还剩的代价”最小的状态。估计不过头时，它找到的路代价最小，探查的状态通常比广度优先少。游戏里叫“两头都算”。' },
  'weighted-cost': { term: '加权代价', text: '每一步的代价不一样，例如开过油污比开过平地更费时。这时“步数最少”的路不一定“代价最小”。' },
  admissible: { term: '可采纳', text: '启发式的估计从不超过真实的剩余代价。启发式可采纳时，A* 找到的路保证代价最小；估计过头时不保证。' },
  'reinforcement-learning': { term: '强化学习', text: '不告诉学习者正确答案，让它自己去试；每做一步给它一个分数，它按分数的高低调整以后的做法。' },
  mdp: { term: '马尔可夫决策过程（MDP）', text: '描述“一步一步做决定”的一套说法：有哪些状态，每个状态下能做哪些动作，做了之后会到哪个状态（可以带随机，比如打滑）、得多少奖励。下一步会怎样，只取决于现在的状态和动作。' },
  reward: { term: '奖励', text: '学习者每做一步得到的一个分数，可正可负。它是我们告诉学习者“想要什么”的唯一办法。游戏里是奖励贴纸。' },
  'q-value': { term: 'Q 值', text: '学习者对“在这个状态下做这个动作，往后一共能得多少分”的估计。Q-Learning 每走一步就按实际得到的分数把它修正一点；学成之后，在每个状态挑 Q 值最高的动作。' },
  exploration: { term: '探索与利用', text: '“利用”是照着现在认为最好的做法做；“探索”是故意试一试别的做法。只利用，可能错过更好的路；只探索，学到的东西用不上。' },
  'reward-design': { term: '奖励设计', text: '决定给哪些事加分、给哪些事扣分、各给多少。学习者学成什么样全看它，所以设计完要看学出来的行为，不能只看奖励本身合不合理。' },
  'reward-hacking': { term: '奖励漏洞', text: '奖励和真正想要的结果不一致的地方。学习者会找到“分数很高、事情却没办成”的做法，例如绕着充电桩来回刷分。英文叫 reward hacking。' },
  return: { term: '回报', text: '从现在起往后得到的奖励加起来的总数，越远的奖励折算得越少。学习者比较的是回报，不是眼前这一步的奖励。' },
  policy: { term: '策略', text: '在每个状态下该做哪个动作的一整套规定。地面上每格一个箭头，合起来就是 AGV 学徒的策略。' },
  'train-vs-eval': { term: '训练与评价分开', text: '训练时学习者带着探索，成绩里混着故意乱试的那一部分；评价时关掉探索，只看学到的策略本身。两种成绩不能互相代替。' },
  'success-rate': { term: '到达率', text: '同一套策略连着跑很多趟，送到的趟数占多大比例。环境有随机性（比如打滑）时，一趟的成败说明不了问题，要看很多趟。' },
  'hard-constraint': { term: '硬约束', text: '由环境直接禁止、无论如何做不出来的动作，例如护栏挡住的禁行区。扣分只是让学习者“不想做”，探索时它仍然会做；硬约束是让它“做不了”。' },
};

// ---------- 写出 ----------

const clash = Object.keys(glossary).filter((id) => id in (readJson(join(ROOT, 'src/content/text/glossary.json')) as Glossary));
if (clash.length > 0) throw new Error(`术语编号与质检线的术语表重复：${clash.join('、')}`);

let broken = 0;
for (const input of levels) {
  const level = parseGridLevel(input); // 格式不对时在这里报错
  for (const id of level.terms ?? []) if (!glossary[id]) throw new Error(`${level.id} 引用了没有的术语 ${id}`);
  saveJson(join(LEVEL_DIR, `${level.id}.json`), input);
  for (const outcome of checkGridContract(level)) {
    if (outcome.ok) continue;
    broken++;
    console.log(`  ✗ ${level.id} 契约不成立：${outcome.name}——${outcome.detail}`);
  }
}
saveJson(join(ROOT, 'src/content/text/glossary-logistics.json'), glossary);
console.log(`已写出 ${levels.length} 个关卡和 ${Object.keys(glossary).length} 条术语。${broken > 0 ? `有 ${broken} 条契约不成立。` : '契约全部成立。'}`);
if (broken > 0) process.exit(1);
