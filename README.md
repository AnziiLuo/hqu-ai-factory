<div align="center">

# 🏭 华大数智工厂

**面向智能制造与工科本科生的白盒 AI 交互式教学游戏**

*用像素车间、真实算法计算与过程回放，把“分类、搜索、回归、视觉卷积、神经网络、集成学习与强化学习”变成亲手搭建与调试的工业流水线。*

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![React 19](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-6-646cff?logo=vite&logoColor=white)](https://vite.dev/)
[![Levels](https://img.shields.io/badge/关卡-44%20关%20%2B%203%20拆机演示-orange)](#车间与关卡全景)

<br />

<img src="docs/images/campus.png" alt="华大数智工厂全景" width="900" />

<br />

### 🎬 8 分钟实机试玩演示 & 免安装体验

[![在线试玩演示（抖音）](https://img.shields.io/badge/🎬_在线观看-抖音_8分钟实机试玩-fe2c55?style=for-the-badge)](https://v.douyin.com/mp20L6NknbI/)
[![高清原片下载](https://img.shields.io/badge/📥_高清原片-GitHub_Release_MP4-24292f?style=for-the-badge)](https://github.com/AnziiLuo/hqu-ai-factory/releases/download/v3.0.0/hqu-ai-factory-demo-8min.mp4)
[![下载单文件离线版](https://img.shields.io/badge/🚀_免安装试玩-下载单文件_HTML-2ea44f?style=for-the-badge)](https://github.com/AnziiLuo/hqu-ai-factory/releases/tag/v3.0.0)

</div>

---

## ✨ 为什么做「华大数智工厂」？

在传统人工智能与机器学习课堂上，学生常常面对抽象的数学公式和黑盒调包代码，很难建立**工程直觉**。

「华大数智工厂」将 AI 核心原理转译为一座等待重启的现代轴承工厂——学生作为新入职的智能化工程师，接下一张张生产订单，**亲手搭建产线、调校探头、给算法出题，并在逐件回放中目睹每个决策造成的真实工业后果**：

- 🧩 **白盒真实计算，拒绝假动画**：所有决策树、搜索队列、梯度下降、2D 卷积、反向传播与 Q-Learning 均在浏览器内确定性实时计算，每个零件、每格像素、每步算式都可点开追查。
- 🎬 **参与感与逐件过程回放**：不是“选一个选项立刻出分数”，而是亲手拖回归线、填卷积核、摆障碍物难倒搜索算法、中途接手选下一步；运行后逐件流过传送带/相机/配电房，图表随过程同步生长，支持暂停、单步与倍速。
- 📦 **零后端 & 单文件离线分发**：纯前端静态应用，支持一键打包为**单个离线 HTML 文件**（`华大数智工厂.html`），机房断网双击即玩，自带本地存档、蓝图码分享与课程进度码。
- 🖥️ **专为课堂与无障碍打磨**：内置教室大屏**投影模式**、**关闭动画模式**、全键盘导航与读屏无障碍支持（通过 `@axe-core/playwright` 自动化校验），全部像素画面由程序化 SVG 绘制，任意放大不模糊。

---

## 🏭 车间与关卡全景

全厂共包含 **7 大主题模块、44 道渐进式关卡 + 3 个可动手拆机演示**，覆盖人工智能基础与实验核心知识链：

| 模块 | 关卡数 | 核心工业场景 | 对应 AI / ML 知识点 |
| --- | :---: | --- | --- |
| **质检线** (`Q01–Q09`) | 9 关 | 搭建传感器、闸门与学习机流水线，应对“试产批 / 抽检批 / 封存验收批”与数据漂移 | 特征与阈值、决策树、训练集/验证集/测试集防泄漏、过拟合、数据分布迁移 |
| **物流区** (`L01–L09`) | 9 关 | 仓库 AGV 导航，查看待探查队列、半路接手选格、摆障碍/倒油污考倒算法、学徒试跑 | BFS、DFS、贪婪搜索、A* 启发式搜索、马尔可夫决策与强化学习（Q-Learning） |
| **能源站** (`E01–E07`) | 7 关 | 配电房功率预订、直接拖线拟合负载、U 形槽调步长、排查异常班次与新设备突变 | 线性回归、最小二乘、梯度下降与学习率、特征选择、异常值影响、外推风险 |
| **维修站** (`M01–M08`) | 8 关 | 设备体检卡诊断线，对比单树、投票集成、接力纠错与文本日志分类 | 决策树深度与剪枝、随机森林（Bagging）、提升树（Boosting）、文本特征与不平衡代价 |
| **视觉工位** (`V01–V05`) | 5 关 | 相机线逐张质检、手填 3×3 探头滑动扫描、权衡出口件/普通件错漏代价、三缺陷分类 | 2D 卷积核与特征图、自动学习卷积核、目标定位、FP/FN 代价权衡、混淆矩阵 |
| **拆机关** (`D01–D03`) | 3 关 | 拆解软闸门内部权重算式、双层感知机切分非线性区域、多起点与步长自动训练 | 感知机、激活函数、多层神经网络（MLP）、反向传播、局部极小与学习率震荡 |
| **控制中心** (`C01–C03`) | 3 关 | 跨车间综合订单与全局工程权衡 | 系统级方案评估与综合决策 |
| **拆机演示** (3 节) | 3 节 | 可交互微实验：单步反向传播、记忆带拧衰减系数、词序与位置编码移动 | 反向传播算式、RNN 记忆与梯度衰减、Self-Attention 与位置编码 |

---

## 📸 实机画面预览

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/quality-line.png" alt="质检线回放" />
      <p align="center"><b>质检线</b>：搭传感器与闸门，看零件流过传送带并逐件追查错件</p>
    </td>
    <td width="50%">
      <img src="docs/images/logistics.png" alt="物流区搜索与接手" />
      <p align="center"><b>物流区</b>：可视化待探查名单，半路接手替导航芯片选下一格</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/images/energy.png" alt="能源站配电房与拖线回归" />
      <p align="center"><b>能源站</b>：直接在图上拖回归线，配电房实时演示跳闸与浪费</p>
    </td>
    <td width="50%">
      <img src="docs/images/vision.png" alt="视觉工位卷积扫描" />
      <p align="center"><b>视觉工位</b>：手填 3×3 卷积核，在像素图上逐格滑动点亮特征图</p>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="docs/images/neuron.png" alt="拆机关神经网络自动训练" width="760" />
      <p align="center"><b>拆机关</b>：拆开三台软闸门观察权重算式，设置步长与起点看神经网络自动训练</p>
    </td>
  </tr>
</table>

---

## 🚀 快速开始

### 环境要求
- Node.js `>= 20`
- npm `>= 10`

### 本地运行
```bash
# 1. 安装依赖
npm install

# 2. 启动开发服务器
npm run dev
```

### 打包部署
```bash
# 标准静态站点构建（输出至 dist/，可部署到 GitHub Pages / Nginx / 任意静态托管）
npm run build
npm run serve

# 单文件离线版构建（输出至 dist-single/华大数智工厂.html，无需服务器双击打开即可运行）
npm run build:single
```

> 💡 **课堂分发提示**：执行 `npm run build:single` 后，可将 `dist-single/华大数智工厂.html` 直接发给学生，或搭配 `tools/teacher-demo/` 中的脚本一键启动；也可以通过链接参数 `?course=<课程码>` 控制按周开放的关卡范围。

---

## 🧪 质量保障与测试

项目采用确定性纯算法内核 + 关卡契约校验 + 端到端与无障碍自动化测试：

```bash
# 一键运行：类型检查 + ESLint + 单元测试 + 44 关契约校验 + 生产构建
npm run check

# 单独运行单元测试（Vitest）
npm run test

# 校验所有关卡的数学契约、可解性与边界门槛
npm run levels:validate

# 运行 Playwright 端到端测试与无障碍校验（包含单文件版验证）
npm run e2e
npm run e2e:single
```

---

## 🏗️ 项目架构

核心设计原则是 **`src/core` 与 `src/app` 彻底解耦**：所有算法推演、关卡契约与回放明细均在纯 TypeScript 内核中完成，视图层只负责像素呈现与时间轴回放。

```text
├── src/
│   ├── core/              # 纯算法与确定性模拟内核（无 React/DOM 依赖）
│   │   ├── line/          # 质检线拓扑校验、执行与决策树拟合
│   │   ├── grid/          # 物流区地图、BFS/DFS/Greedy/A* 搜索与强化学习
│   │   ├── energy/        # 回归模型、梯度下降与班次供电模拟
│   │   ├── repair/        # 决策树、随机森林、提升树与文本分类
│   │   ├── vision/        # 2D 卷积、特征图、定位与自动寻优
│   │   ├── neuron/        # 软闸门、双层神经网络与反向传播
│   │   └── demo/          # 三个可交互拆机微实验内核
│   ├── content/           # 44 个关卡 JSON 与术语表（glossary）
│   └── app/               # React 19 + Tailwind v4 + 程序化 SVG 像素画视图
│       ├── art/           # Sweetie 16 色板与程序化像素图生成器
│       ├── fx/            # 统一回放时间轴、音效与控制条
│       └── ...            # 各车间交互舞台与全局壳层
├── tests/                 # 内容一致性与快照测试
├── e2e/                   # Playwright 端到端与 axe-core 无障碍测试
├── tools/                 # 关卡生成、穷举验证、参考解求解与教师演示工具
└── docs/images/           # README 展示截图
```

---

## 📄 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎高校教师、学生与开发者自由使用、二次开发或用于课程教学。
