// @ts-check
// [模块职责] 块 G 开局内容，加载序号 11：载入期逐行登记开局的地点、地板、区域、物品与建筑；新开局（newgame 事件）时把开局设施与开局物资放进轨道空间站。本文件只有内容，没有框架逻辑。
// [公开接口] 本文件不挂任何 dss.* 公开函数、属性与 cfg 键。它做两件事：
//   - 载入期调用别块的登记入口：dss.place.register（地表区块个数取 dss.place.surfaceCount）、dss.floor.register、dss.area.register、dss.tag.register、dss.item.register、dss.recipe.register、dss.build.extend（各登记了什么见下面各段）；
//   - 用 dss.on 订阅 newgame 事件（文末「新开局」一段），处理函数里只调用 dss.build.place、dss.wormhole.coreOf、dss.build.container、dss.item.add、dss.avatar.teleport。
//   本文件调用的 dss 入口就是以上 14 个，由 tests/80-start.test.js 文末的邻接表逐个核对：多调一个或少调一个都会红，改了要同批改那张表。
//   本文件登记的 ID：
//     地点 start_sector、start_system、rock_planet、station_core、rock_planet_s1 … rock_planet_s6（个数取 dss.place.surfaceCount）
//     地板 station_deck、station_vacuum、ore_vein、rare_ore_vein
//     区域 station_space_h、station_space_v、station_deck_h、station_deck_v、rock_planet_s1_ore、rock_planet_s1_rare
//     标签 vein、rare_vein
//     物品 ore、metal、rare_ore、rare_metal
//     配方 metal_smelter、drone_factory、asteroid_catcher、rock_miner、refinery（配方 ID 就是机器的建筑 ID）
//     建筑 wormhole_core、solar_panel、drone_factory、asteroid_catcher、metal_smelter、basic_compute_array、basic_scan_array，
//          模板 damaged_segment 及其两种尺寸 damaged_segment_h、damaged_segment_v，
//          rock_miner、power_tower、battery_bank、power_packer、power_unpacker、laser_station、refinery（这七种开局不放）
// [覆盖与扩展点] 后人怎么扩展本文件（本仓库只能加行、不能改行删行，所以都在后加载的新文件里做，新文件的 script 行插在 index.html 的 js/90-save.js 之前）：
//   - 改一个数：写一行 dss.build.set('metal_smelter', 'cost.metal', 8); 地点、地板、区域、物品同理用各自的 set。set 只能在载入期用。
//   - 整条重写：同 ID 再登记一次，后者覆盖前者（控制台会有一条重复登记的告警，属正常）。
//   - 加新内容：照本文件的写法加登记行。短定义一条一行；建筑一个字段一行、带尾逗号，cost 与 upgrade 这类嵌套对象逐行展开；数一律写字面量。
//     这些写法由 tests/00-core.test.js 的门禁逐行检查，写错会红。
//   - 新建筑从 building_template 抄：dss.build.extend('building_template', '新 id', { … })；没写的字段按 0、false、空读，写 0 就是这个功能不生效。
//   - 废弃一条登记：在它前一行插入斜杠星号、后一行插入星号斜杠把它包起来。本文件没有 JSDoc 块注释，任何一段都可以这样包。
//     登记被包掉以后，存档里引用它的东西不会报错，只会转为空闲并告警一次。
//   - 改开局摆放或开局物资：文末 newgame 处理函数里每座建筑、每种物资各占一行，要去掉哪行就把哪行包起来；
//     要加东西就在新文件里再写一个 dss.on('newgame', …)，它排在本文件的处理函数之后执行，那时核心与开局设施已经放好。
//   - 本文件的全部数值都是暂定值，随便调。开局物资（金属 200、矿石 200、能量块 20、货运无人机 4、工程无人机 16）只是为了让测试能建造，不是平衡过的数。
//   - 已知的两处「开局走不通」是有意留下的：开局能量块 20 个，不够远程开区块（要 50 个加运费）；开局工程无人机 16 架，不够修舱段（一节要 300 或 200 架）。
// [本棒未写的档] 无（P0/P1/P2 全完成）。
// [世界观与设定留档] 留给下一棒的设定，都是已经定下的，本棒没有新编；第一棒不写任何剧情内容，也没有对话引擎，剧情与对话由后面的棒次来做。
//   - 舞台：地球毁于核战。AI 娘们带着人类数据库，乘超光速飞船逃到远离太阳系的星系，从一座破损的空间站起步，再去周边行星建设。
//   - 重心：各个 AI 娘之间的互动。主角是 DeepSeek 的拟人形象（DS 娘）；角色名直接用真实的模型名。
//   - 内核：类星露谷。在废墟上重建社区、经营人物关系；生产系统只是手段。
//   - 人类：留了数据库等待克隆，但缺数据，进展缓慢，可以当长期主线。
//   - 科技不均匀：逃难时只抢存了关键资料，所以有虫洞和超光速，却没有跨天体送电这类看似更简单的技术。
//   - 货币：标准能量块是实物物品，既是钱也是燃料。
//   - 时间：每月 30 天；一个月对应星露谷的一天，一月一收；现实里一天约 30 秒。默认锁速，加减速与暂停要靠升级解锁。
//   - DS 娘的化身来自地球科技，目前无法造第二台。她没有背包、不拿东西，唯一的例外是携带能量块给建筑手动充电；机器磨损到卡死时由她亲手维修兜底。
//   - 物流：区块内靠无人机，跨区块靠虫洞核心之间转运，运费与距离相关。玩家没有背包；物品不分品质。
//   - 电力（第一棒只留了字段，不结算）：缺电就停工。区块内微波短途送电，节点覆盖半径 16 格，没有损耗；空间站整块默认覆盖。
//     长途用激光，只能在同一天体上两端都是真空的区块之间送，只充进接收方的电池；跨天体、跨恒星系只能把电打包成能量块走虫洞。
//     1 个能量块等于 1000 电；打包 1 块耗 1100 电，解包 1 块得 900 电。开局送两块太阳能板，防止没电卡死。
//   - 天体：第一棒只有没有大气的天体（真空）。有大气或有生命的星球留给后面的棒次，登记时不带 vacuum 标签即可。
//   - 装饰：方向是提供舒适度，影响 AI 娘入住与好感，留给下一棒实现；建筑登记允许带任意附加字段（比如 comfort）。
//   - 美术用 PNG。本棒所有建筑的 sprite 都是 placeholder，还没有图。
// 载入期只做登记与挂钩子，不碰 document、window、localStorage（测试在 node 的 vm 里载入本文件）。

globalThis.dss = globalThis.dss || {};

// —— 地点、地板种类与区域 ——
// 地点四级：星区 → 恒星系 → 天体 → 区块。真空与岩石写在天体上，下面的区块不写 tags 就沿用天体的。
// 轨道空间站也是挂在天体下的一个区块（zone 为 orbit），58×48，floor 写 null 表示先不铺地板，只有下面四块区域盖到的格子才有地板：
//   十字形甲板：横条 x 4–53、y 14–33，纵条 x 14–43、y 4–43；两条重叠的中央 30×20 是 x 14–43、y 14–33，四条臂是四节舱段。
//   十字外缘 4 格以内铺舱外真空；再往外的四个角没有地板，不可选取、不可建造。
// 区域按登记顺序铺，后登记的盖住先登记的，所以先铺舱外真空、再铺甲板。
// 地表区块按天体尺寸算个数，一行循环登记；不写尺寸就是 128×128，不写 floor 就是整块铺 plain（地面）。只有第 1 块开局可见，其余要扫描。
// [P0]
dss.place.register('start_sector', { kind: 'sector', parent: null, name: '起始星区', state: 'open' });
dss.place.register('start_system', { kind: 'system', parent: 'start_sector', name: '起始恒星系', state: 'open' });
dss.place.register('rock_planet', { kind: 'body', parent: 'start_system', name: '岩石行星', state: 'open', size: 3, tags: ['vacuum', 'rock'] });
dss.place.register('station_core', { kind: 'block', parent: 'rock_planet', zone: 'orbit', name: '轨道空间站', state: 'open', w: 58, h: 48, floor: null, tags: ['vacuum', 'powered', 'no_remove_block'] });
dss.floor.register('station_deck', { name: '空间站地板', tags: ['station', 'low_gravity'] });
dss.floor.register('station_vacuum', { name: '舱外真空', tags: ['vacuum', 'low_gravity'] });
dss.area.register('station_space_h', { block: 'station_core', name: '舱外真空（横）', x: 0, y: 10, w: 58, h: 28, floor: 'station_vacuum' });
dss.area.register('station_space_v', { block: 'station_core', name: '舱外真空（纵）', x: 10, y: 0, w: 38, h: 48, floor: 'station_vacuum' });
dss.area.register('station_deck_h', { block: 'station_core', name: '甲板（横）', x: 4, y: 14, w: 50, h: 20, floor: 'station_deck' });
dss.area.register('station_deck_v', { block: 'station_core', name: '甲板（纵）', x: 14, y: 4, w: 30, h: 40, floor: 'station_deck' });
for (let i = 1; i <= dss.place.surfaceCount('rock_planet'); i++) dss.place.register('rock_planet_s' + i, { kind: 'block', parent: 'rock_planet', zone: 'surface', name: '岩石行星地表 ' + i, state: i === 1 ? 'available' : 'hidden' });
// 矿脉是一种地板：带 vein 标签，yields 写每格每单出什么。矿采不完，采矿不改地板。
// 下面这片 6×4 的矿脉只是给手动测试用的（暂定）；自动测试自己铺矿，不依赖它。
// [P1]
dss.tag.register('vein', { name: '矿脉（任一种）' });
dss.floor.register('ore_vein', { name: '矿脉', tags: ['vacuum', 'rock', 'vein'], yields: { ore: 1 } });
dss.area.register('rock_planet_s1_ore', { block: 'rock_planet_s1', name: '矿脉（手动测试）', x: 20, y: 20, w: 6, h: 4, floor: 'ore_vein' });
// 稀有矿脉也带 vein，所以采矿机同样能压；另带 rare_vein 供后人区分。紧挨着上面那片矿脉再铺 3×4，方便手动试「一台采矿机混压两种矿脉」。
// [P2]
dss.tag.register('rare_vein', { name: '稀有矿脉' });
dss.floor.register('rare_ore_vein', { name: '稀有矿脉', tags: ['vacuum', 'rock', 'vein', 'rare_vein'], yields: { rare_ore: 1 } });
dss.area.register('rock_planet_s1_rare', { block: 'rock_planet_s1', name: '稀有矿脉（手动测试）', x: 26, y: 20, w: 3, h: 4, floor: 'rare_ore_vein' });

// —— 物品 ——
// 能量块与两种无人机（cargo_drone、work_drone）由 js/30-item.js 登记，这里只登记材料。
// [P0]
dss.item.register('ore', { name: '矿石' });
dss.item.register('metal', { name: '金属' });
// [P2]
dss.item.register('rare_ore', { name: '稀有矿石' });
dss.item.register('rare_metal', { name: '稀有金属' });

// —— 配方 ——
// 配方 ID 就是机器的建筑 ID，一台机器一条配方。点一下机器＝取走上一单的产出、从核心扣原料、开下一单；没有自动续。
// mode 写 timer 是计时作业，days 是天数（实际天数还要乘离核心的距离系数）；不写 mode 是月作业，到下个月第 1 天结束。
// tokens 是开一单预支的下月算力。采矿机的 out 留空：它按压住的矿脉格逐格出产，出什么看地板的 yields。
// [P1]
dss.recipe.register('metal_smelter', { mode: 'timer', days: 3, tokens: 10000, in: { ore: 4 }, out: { metal: 2 } });
dss.recipe.register('drone_factory', { tokens: 20000, in: { metal: 2 }, out: { cargo_drone: 1, work_drone: 1 } });
dss.recipe.register('asteroid_catcher', { tokens: 5000, in: {}, out: { ore: 4 } });
dss.recipe.register('rock_miner', { tokens: 5000, in: {}, out: {} });
// [P2]
dss.recipe.register('refinery', { mode: 'timer', days: 3, tokens: 10000, in: { rare_ore: 4 }, out: { rare_metal: 1 } });

// —— 建筑 ——
// 每座都从 building_template 抄一份再改；模板给的缺省是 1×1、建造算力 5000、工期 1 天、耐久 30、每月磨损 1、放在 building 层、读 floor 层的地块特征。
// 机器的原料与产出记在作业里，不占容器，所以机器都不写 slots；只有虫洞核心有容器。
// [P0]
dss.build.extend('building_template', 'wormhole_core', {
  cat: 'logistics', // 物流类
  name: '虫洞核心',
  w: 3,
  h: 3,
  core: true, // 区块的核心：每块区块恰一座，材料与无人机都存在它的容器里
  noRemove: true, // 不能单独拆
  hp: 0, // 不磨损、不用维护
  slots: 20, // 容器 20 格
  cost: {
    metal: 10,
    energy_block: 50,
  },
  tokens: 400000, // 远程开一块区块要花的算力
  buildDays: 10,
});
dss.build.extend('building_template', 'solar_panel', {
  cat: 'production', // 生产类
  name: '太阳能板',
  w: 2,
  h: 2,
  cost: {
    metal: 5,
  },
  buildDays: 3,
  powerGen: 1000, // 月发电量；第一棒只留字段，不结算电力
  requires: ['vacuum'], // 占的每一格都要是真空
  forbids: ['station'], // 不能放在空间站地板上，只能放舱外
});
dss.build.extend('building_template', 'drone_factory', {
  cat: 'logistics', // 物流类
  name: '无人机工厂',
  w: 3,
  h: 2,
  cost: {
    metal: 20,
  },
  buildDays: 5,
});
dss.build.extend('building_template', 'asteroid_catcher', {
  cat: 'production', // 生产类
  name: '小行星捕获器',
  w: 3,
  h: 3,
  cost: {
    metal: 15,
  },
  buildDays: 5,
});
dss.build.extend('building_template', 'metal_smelter', {
  cat: 'processing', // 加工类；不写 requires、forbids，哪种地板都能放
  name: '金属冶炼炉',
  w: 2,
  h: 2,
  cost: {
    metal: 10,
  },
  buildDays: 5,
});
dss.build.extend('building_template', 'basic_compute_array', {
  cat: 'compute', // 算力类
  name: '基础计算阵列',
  w: 2,
  h: 2,
  compute: 1000000, // 每月提供的算力容量
  load: 200000, // 它自己每月的基础消耗，所以开局每月可用 800000
  cost: {
    metal: 10,
  },
  buildDays: 5,
});
dss.build.extend('building_template', 'basic_scan_array', {
  cat: 'transport', // 运输类
  name: '基础扫描阵列',
  w: 2,
  h: 2,
  scan: true, // 能扫描同一天体上隐藏的区块
  cost: {
    metal: 10,
  },
  buildDays: 5,
});
dss.build.extend('building_template', 'damaged_segment', {
  template: true, // 模板：自己不能放，供下面两种尺寸抄
  cat: 'decor', // 装饰类
  name: '未修舱段',
  hp: 0, // 不磨损
  noRemove: true, // 不能拆，只能修
  tokens: 0,
  upgrade: {
    cost: {
      metal: 10,
    },
    tokens: 500000, // 修一节花的算力
    days: 90, // 修一节要 90 天
    to: null, // 修好＝把这座「未修舱段」移除，腾出下面的甲板
  },
});
dss.build.extend('damaged_segment', 'damaged_segment_h', {
  name: '未修舱段（南北）',
  w: 30, // 30×10＝300 格，修它要 300 架工程无人机
  h: 10,
});
dss.build.extend('damaged_segment', 'damaged_segment_v', {
  name: '未修舱段（东西）',
  w: 10, // 10×20＝200 格，修它要 200 架工程无人机
  h: 20,
});
// 采矿机开局不放，要玩家自己建。
// [P1]
dss.build.extend('building_template', 'rock_miner', {
  cat: 'production', // 生产类
  name: '采矿机',
  w: 2,
  h: 2,
  cost: {
    metal: 10,
  },
  buildDays: 5,
  requiresAny: ['vein'], // 占的四格里至少一格是矿脉才能建
  yieldTag: 'vein', // 压住几格矿脉就出几格的产量
});
// 五座电力建筑只登记：能放置、会磨损，但第一棒不结算电力，电力字段要等后人接上电网才起作用。它们和精炼炉开局都不放。
// [P2]
dss.build.extend('building_template', 'power_tower', {
  cat: 'logistics', // 物流类
  name: '电力塔',
  w: 1,
  h: 1,
  cost: {
    metal: 5,
  },
  buildDays: 2,
  powerRange: 16, // 短途送电节点的覆盖半径（格）
});
dss.build.extend('building_template', 'battery_bank', {
  cat: 'production', // 生产类
  name: '电池',
  w: 2,
  h: 1,
  cost: {
    metal: 10,
  },
  buildDays: 3,
  powerCap: 10000, // 储电上限，单位「电」（1 个能量块＝1000 电）
  battery: true, // 为真时储电上限算作电网的电池容量
});
dss.build.extend('building_template', 'power_packer', {
  cat: 'processing', // 加工类
  name: '打包机',
  w: 2,
  h: 2,
  cost: {
    metal: 15,
  },
  buildDays: 5,
  pack: 10, // 每月最多把电打包成几个能量块（打包 1 块耗 1100 电）
});
dss.build.extend('building_template', 'power_unpacker', {
  cat: 'processing', // 加工类
  name: '解包机',
  w: 2,
  h: 2,
  cost: {
    metal: 15,
  },
  buildDays: 5,
  unpack: 10, // 每月最多把几个能量块解包成电（解包 1 块得 900 电）
});
dss.build.extend('building_template', 'laser_station', {
  cat: 'logistics', // 物流类
  name: '激光发射站',
  w: 3,
  h: 3,
  cost: {
    metal: 30,
  },
  tokens: 20000,
  buildDays: 10,
  laserRate: 10000, // 每月最多送出的电量
});
dss.build.extend('building_template', 'refinery', {
  cat: 'processing', // 加工类
  name: '精炼炉',
  w: 2,
  h: 2,
  cost: {
    metal: 10,
  },
  buildDays: 5,
  requires: ['vacuum', 'low_gravity'], // 占的每一格都要既真空又低重力：只有空间站的舱外真空满足，甲板与行星地表都不行
});

// —— 新开局 ——
// 没有存档时，启动流程先重置存档再发 newgame；读档成功时不发。这里把开局的东西放进轨道空间站。
// 全部用 free 放置：不要材料、不占无人机、不花算力，当场建成。每座建筑一行、每种物资一行，坐标与个数都写字面量。
// 不改时间与算力，它们在重置时已经归零。
dss.on('newgame', function () {
  // 开局出错只报错、不抛，后面的步骤照做；三处报错都走这一个入口。
  const fail = function (msg) {
    console.error('[dss.start] ' + msg);
  };
  // 放一座开局建筑；十二座都走这一个入口。
  const put = function (type, x, y) {
    const r = dss.build.place('station_core', type, x, y, { free: true });
    if (!r.ok) {
      fail('开局放置失败：' + type + ' 在 (' + x + ', ' + y + ')，原因 ' + r.reason);
    }
  };
  // 1. 先放虫洞核心（已开的区块必须恰有一座），放在中央。
  put('wormhole_core', 20, 20);
  // 2. 四节未修舱段盖满十字的四条臂：北、南、西、东。
  put('damaged_segment_h', 14, 4);
  put('damaged_segment_h', 14, 34);
  put('damaged_segment_v', 4, 14);
  put('damaged_segment_v', 44, 14);
  // 3. 两块太阳能板放在十字外的舱外真空；其余设施放在中央 30×20 里，互不重叠。
  put('solar_panel', 0, 12);
  put('solar_panel', 0, 16);
  put('drone_factory', 24, 20);
  put('asteroid_catcher', 28, 20);
  put('metal_smelter', 20, 24);
  put('basic_compute_array', 24, 24);
  put('basic_scan_array', 28, 24);
  // 4. 开局物资放进核心的容器（暂定值，只为测试建造）。
  const core = dss.wormhole.coreOf('station_core');
  if (core === null) {
    fail('开局空间站没有虫洞核心，开局物资没处放');
  } else {
    const box = dss.build.container(core);
    dss.item.add(box, 'metal', 200);
    dss.item.add(box, 'ore', 200);
    dss.item.add(box, 'energy_block', 20);
    dss.item.add(box, 'cargo_drone', 4);
    dss.item.add(box, 'work_drone', 16);
  }
  // 5. 化身瞬移进中央的一个空格。
  if (!dss.avatar.teleport('station_core', 23, 23)) {
    fail('开局化身瞬移失败');
  }
});

// —— 手动测试步骤（第一棒没有界面，全靠控制台）——
// 1. 用最新版 Chrome 双击打开 index.html。画面是空白的，这是第一棒的设计；按 F12 打开开发者工具的 Console，应当没有红字。
//    如果之前玩过，先清档再试：dss.save.clear(); location.reload();
// 2. 看开局：
//      dss.time.format()                                   期望 '2401.01.01'
//      dss.build.list({ block: 'station_core' }).length    期望 12（核心 1、未修舱段 4、太阳能板 2、其余设施 5）
//      dss.item.contents(dss.build.container(dss.wormhole.coreOf('station_core')))
//                                                          期望 { metal: 200, ore: 200, energy_block: 20, cargo_drone: 4, work_drone: 16 }
//      dss.compute.tokens()                                期望 800000
//      dss.avatar.get()                                    期望 { block: 'station_core', x: 23, y: 23, carry: 0 }
// 3. 试建造：在舱外真空放一座冶炼炉，它先是工地，无人机干 7 天后建成。
//      const c = dss.wormhole.coreOf('station_core');
//      dss.build.place('station_core', 'metal_smelter', 0, 20, { from: c })     期望 { ok: true, … }
//      dss.build.isBuilt({ block: 'station_core', x: 0, y: 20 })                期望 false（还是工地）
//      dss.drone.work('station_core')                                           期望 used 为 4
//      dss.item.count(dss.build.container(c), 'metal')                          期望 190（造价 10 金属）
//      dss.time.advance(10);
//      dss.build.isBuilt({ block: 'station_core', x: 0, y: 20 })                期望 true
//    再试几条拒绝：
//      dss.build.place('station_core', 'metal_smelter', 20, 6, { from: c })     期望 reason 为 'blocked'（压在未修舱段上）
//      dss.build.place('station_core', 'solar_panel', 32, 28, { from: c })      期望 reason 为 'tags'（太阳能板不能放在空间站地板上）
// 4. 试生产：点一下机器就开工，到期再点一下收货。
//      const m = { block: 'station_core', x: 20, y: 24 };      开局那座冶炼炉
//      dss.job.operate(m)                                      期望 { ok: true, collected: {}, end: 今天 + 4 }；核心里矿石少 4
//      dss.compute.planned()                                   期望 10000（预支下个月的算力，本月已花不变）
//      dss.time.advance(4);
//      dss.job.operate(m)                                      期望 collected 为 { metal: 2 }，并接着开下一单
//    试矿脉：先免费放一座核心打开岩石行星地表 1，往它的核心放几架货运无人机，再在手动测试矿区放采矿机。
//      dss.build.place('rock_planet_s1', 'wormhole_core', 60, 60, { free: true });
//      dss.item.add(dss.build.container(dss.wormhole.coreOf('rock_planet_s1')), 'cargo_drone', 4);
//      dss.build.place('rock_planet_s1', 'rock_miner', 50, 50, { free: true })      期望 reason 为 'tags'、missing 为 ['vein']（没压到矿脉）
//      dss.build.place('rock_planet_s1', 'rock_miner', 20, 20, { free: true })      期望 ok（四格都是矿脉）
//      dss.job.operate({ block: 'rock_planet_s1', x: 20, y: 20 })                   期望 ok；月作业，到下个月第 1 天结束
//      dss.build.get({ block: 'rock_planet_s1', x: 20, y: 20 }).obj.job.out         期望 { ore: 4 }
//      dss.time.advance(30);
//      dss.job.operate({ block: 'rock_planet_s1', x: 20, y: 20 })                   期望 collected 为 { ore: 4 }
//    试混压：(25, 20) 起的 2×2，左边两格是矿脉、右边两格是稀有矿脉，一台采矿机两样都出。
//      dss.build.place('rock_planet_s1', 'rock_miner', 25, 20, { free: true })      期望 ok
//      dss.job.operate({ block: 'rock_planet_s1', x: 25, y: 20 })                   期望 ok
//      dss.build.get({ block: 'rock_planet_s1', x: 25, y: 20 }).obj.job.out         期望 { ore: 2, rare_ore: 2 }
//    试精炼炉：只能放在空间站的舱外真空。
//      dss.build.place('station_core', 'refinery', 32, 28, { free: true })          期望 reason 为 'tags'、missing 为 ['vacuum']（甲板不是真空）
//      dss.build.place('station_core', 'refinery', 0, 24, { free: true })           期望 ok
//      dss.item.add(dss.build.container(dss.wormhole.coreOf('station_core')), 'rare_ore', 4);
//      dss.job.operate({ block: 'station_core', x: 0, y: 24 })                      期望 ok；4 稀有矿石炼 1 稀有金属，4 天后再点收货
// 5. 试存读档与清档：
//      dss.save.save();     然后刷新页面，再做第 2 步：日期应停在刚才推进到的那天，前面建的东西都还在。
//      dss.save.clear(); location.reload();     回到全新的开局。
