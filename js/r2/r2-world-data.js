// [模块职责] R2 世界层静态内容：8 领袖、地图规模、市场物资、胜利/项目常量与默认 cfg；不含运行状态。
// [公开接口] R2.worldData.{leaders,mapSizes,marketGoods,initialResources,initialTechTier,victoryNodes,projectNames,victoryLines,portNames}；R2.world.cfg 默认值（可调）。
// [依赖] 载入期只用 globalThis；dss.item 存在时登记 db_core 与市场物资的兜底物品定义（已被 base 登记则不重复登记，避免覆盖 base 的数值）。
// [覆盖与扩展点] 数值全部在 R2.world.cfg，可在后加载脚本或控制台重赋值；科技节点候选 ID 可用 R2.world.setVictoryTechNodes 追加。
// [本棒未写的档] 无。
// 8 领袖 ID：deepseek / qwen / kimi / glm / gpt / claude / gemini / grok（snake_case）。

globalThis.R2 = globalThis.R2 || {};
R2.world = R2.world || {};

/** 默认可调参数；后加载脚本可重赋值 R2.world.cfg.<键>。 */
R2.world.cfg = Object.assign({
  // —— 数据库核心 / 探索胜利 ——
  coresTotal: 7, // 全图数据库核心总数（7 处神龛）
  coresToStore: 5, // 存入终端多少个后开始倒计时
  exploreHoldDays: 20, // 存满后需要坚持的天数（少于 5 个时暂停，回到 5 个时重置为这个天数）
  requireExplorationProjectTech: false, // 探索倒计时是否要求 T5 探索项目标记（默认 false，按 R2 任务口径；设 true 可用 projects.exploration 门槛）
  // —— 工业胜利项目 ——
  industryDays: 60, // 工业项目推进天数
  requireIndustryProjectTech: true, // 工业项目必须由 tech 解锁数据触发（projects.industry / ai tier5）
  industryCost: { metal: 150, rare_metal: 20, structure: 20, electronics: 15, energy_block: 15 },
  // —— 数据库修复终端 ——
  terminalBuildDays: 5, // 世界层抽象建造天数（有 R1 建筑时用 R1 的工期）
  terminalCost: { metal: 40, structure: 4, energy_block: 2 },
  terminalHp: 600,
  // —— 默认舰船（world 抽象值；space/tech 可用 syncShip 覆写 attack/defense/cargoCap/fuelCap）——
  shipCargoCap: 4, // 普通货舱格数；每个数据库核心占 1 格
  shipFuelCap: 10, // 燃料舱（能量块）
  shipAttackBase: 20, // 舰船攻击力（抽象结算）
  shipAttackPerTier: 6, // 每层科技加成
  shipDefenseBase: 18, // 舰船防御力（抽象结算）
  shipDefensePerTier: 5,
  // —— 数据库核心物品 ——
  coreItemId: 'db_core',
  // —— AI 战略层（只保留地图/外交/市场策略参数；AI 资源、科技、舰船、终端、基地全部来自 R2.ai 真实实例）——
  aiColonyCapBase: 3, // AI 殖民地上限 = base + tier
  aiCoreCapMax: 5,
  aiMarketBuyLimit: 10, // 每个市场周期每种物资最多买入数量
  aiMarketIndustryBuyLimit: 150, // T5 工业包缺口项专用单周期买入限额（industry pending 时生效）
  aiMarketSellLimit: 10, // 每个市场周期每种物资最多卖出数量
  aiMarketEnergyReserve: 20, // 为 AI 采购时保留的真实能量块下限
  aiMarketSellReserve: 10, // needs 未列出的物资卖出时保留的安全库存
  // —— 外交 ——
  proposalTtl: 30, // 待处理提案过期天数
  aiAllianceThreshold: 0.55, // AI 接受结盟的评分阈值
  // —— 市场 ——
  marketLiquidity: 40, // 每买卖 40 个单位使压力变化 1（价格乘 (1+pressure)）
  marketPressureDecay: 0.9, // 每日压力衰减
  marketPressureMin: -0.6,
  marketPressureMax: 1.8,
  // —— 占领/进攻 ——
  attackReturnRatio: 2, // 攻击力低于防御的 1/2 时舰船被毁；介于 1/2 与 1 之间时被击退
  // —— 地图 ——
  laneFuelOnes: 0.7, // 航道燃料为 1 的权重（否则为 2）
  laneDaysMin: 1,
  laneDaysMax: 2,
}, R2.world.cfg || {});

R2.worldData = {
  // 初始物资（与设计 v0.2 一致；玩家在 R1 走自己的库存；AI 的资源只来自 R2.ai 真实实例库存）
  initialResources: { metal: 100, ore: 50, energy_block: 5, cargo_drone: 4, work_drone: 16 },
  initialTechTier: 1,
  victoryLines: {
    explore: { id: 'explore', name: '探索胜利', desc: '把 5 个数据库核心存入数据库修复终端并坚持 20 天' },
    industry: { id: 'industry', name: '工业胜利', desc: '完成星环巨构（工业项目）' },
    conquest: { id: 'conquest', name: '征服胜利', desc: '消灭所有其他领袖（无虫洞核心即淘汰）' },
  },
  projectNames: { industry: '星环巨构', exploration: '人类数据库修复' },
  portNames: { orbital_station: '轨道空间站', planet_surface: '行星地表', asteroid_wreck: '小行星残骸' },
  // 科技模块可用 setVictoryTechNodes 追加/替换；默认 ID 与 R2 tech 对齐（east_/west_），旧候选保留作兜底。
  victoryNodes: {
    cn: {
      industry: ['east_t5_planetary_industry', 'cn_t5_planetary_industry', 'cn_t5_industry', 't5_cn_industry', 't5_industry_cn'],
      exploration: ['east_t5_database_interface', 'cn_t5_database_interface', 'cn_t5_explore', 't5_cn_explore', 't5_explore_cn'],
    },
    us: {
      industry: ['west_t5_ultimate_engineering', 'us_t5_ultimate_engineering', 'us_t5_industry', 't5_us_industry', 't5_industry_us'],
      exploration: ['west_t5_cognitive_network', 'us_t5_cognitive_network', 'us_t5_explore', 't5_us_explore', 't5_explore_us'],
    },
  },
  // 市场可交易物资（能量块是货币，不在此表；研究数据/数据库核心/船体模块/科技不卖）。
  marketGoods: [
    { id: 'ore', name: '矿石', base: 1 },
    { id: 'metal', name: '金属', base: 2 },
    { id: 'rare_ore', name: '稀有矿石', base: 3 },
    { id: 'rare_metal', name: '稀有金属', base: 6 },
    { id: 'structure', name: '结构件', base: 4 },
    { id: 'electronics', name: '电子件', base: 8 },
    { id: 'hive_core', name: '蜂群核心', base: 16 },
    { id: 'precision_component', name: '精密元件', base: 16 },
    { id: 'hive_matrix', name: '蜂巢矩阵', base: 38 },
    { id: 'quantum_processor', name: '量子处理器', base: 38 },
  ],
  // 地图规模：2/4/8 人 → 小/中/大
  mapSizes: {
    small: { id: 'small', name: '小星图', players: 2, systems: 12, lanes: 17 },
    medium: { id: 'medium', name: '中星图', players: 4, systems: 18, lanes: 26 },
    large: { id: 'large', name: '大星图', players: 8, systems: 26, lanes: 38 },
  },
  systemNames: [
    '天枢', '天璇', '天玑', '天权', '玉衡', '开阳', '摇光', '紫微', '太微', '天市',
    '角宿', '亢宿', '氐宿', '房宿', '心宿', '尾宿', '箕宿', '斗宿', '牛宿', '女宿',
    '虚宿', '危宿', '室宿', '壁宿', '奎宿', '娄宿', '胃宿', '昴宿', '毕宿', '觜宿',
    '参宿', '井宿', '鬼宿', '柳宿', '星宿', '张宿', '翼宿', '轸宿',
  ],
  planetNames: [
    '荒芜星', '熔岩星', '冰封星', '气态巨行星', '蔚蓝星', '赤砂星', '翠绿星', '黑曜星',
    '苍白星', '风暴星', '静海星', '绯红星', '霜环星', '古岩星', '雾隐星', '流银星',
  ],
  // 8 领袖：文化 cn=东陆共同体 / us=西环联合会；母港类型按设计建议分配；颜色/标记一律纯黑白并用领袖图像 ID。
  leaders: [
    {
      id: 'deepseek', name: 'DeepSeek', title: '开源领航者', culture: 'cn', cultureName: '东陆共同体',
      homePort: 'orbital_station', home: 'orbital_station', homePortName: '轨道空间站',
      imageId: 'leader_deepseek', markerId: 'leader_deepseek', colorId: 'leader_deepseek',
      uniqueTech: { id: 'deepseek_open_workshop', name: '开源工坊', tier: 3 },
      finalTech: { id: 'deepseek_compute_tide', name: '算力潮汐', desc: '研究站产出 +50%，研究时间 -20%' },
      personality: { explore: 0.6, industry: 0.65, conquest: 0.3, diplomacy: 0.8, aggression: 0.2, trade: 0.6, expansion: 0.7 },
    },
    {
      id: 'qwen', name: 'Qwen', title: '并行工匠', culture: 'cn', cultureName: '东陆共同体',
      homePort: 'planet_surface', home: 'planet_surface', homePortName: '行星地表',
      imageId: 'leader_qwen', markerId: 'leader_qwen', colorId: 'leader_qwen',
      uniqueTech: { id: 'qwen_parallel_assembly', name: '并行装配', tier: 3 },
      finalTech: { id: 'qwen_matrix', name: '千问矩阵', desc: '装配厂可并行多生产一组配方' },
      personality: { explore: 0.45, industry: 0.75, conquest: 0.3, diplomacy: 0.65, aggression: 0.25, trade: 0.7, expansion: 0.8 },
    },
    {
      id: 'kimi', name: 'Kimi', title: '长夜测绘者', culture: 'cn', cultureName: '东陆共同体',
      homePort: 'asteroid_wreck', home: 'asteroid_wreck', homePortName: '小行星残骸',
      imageId: 'leader_kimi', markerId: 'leader_kimi', colorId: 'leader_kimi',
      uniqueTech: { id: 'kimi_deep_space_charting', name: '深空测绘', tier: 3 },
      finalTech: { id: 'kimi_long_night_beacon', name: '长夜航标', desc: '扫描/探索范围提升，航行燃料 -20%', fuelFactor: 0.8 },
      personality: { explore: 0.85, industry: 0.45, conquest: 0.25, diplomacy: 0.55, aggression: 0.2, trade: 0.5, expansion: 0.6 },
    },
    {
      id: 'glm', name: 'GLM', title: '调度推演者', culture: 'cn', cultureName: '东陆共同体',
      homePort: 'orbital_station', home: 'orbital_station', homePortName: '轨道空间站',
      imageId: 'leader_glm', markerId: 'leader_glm', colorId: 'leader_glm',
      uniqueTech: { id: 'glm_scheduling', name: '调度算法', tier: 3 },
      finalTech: { id: 'glm_deduction', name: '智谱推演', desc: '网络仓储 +50%，虫洞运费 -25%' },
      personality: { explore: 0.5, industry: 0.6, conquest: 0.35, diplomacy: 0.7, aggression: 0.3, trade: 0.65, expansion: 0.65 },
    },
    {
      id: 'gpt', name: 'GPT', title: '生成式产线', culture: 'us', cultureName: '西环联合会',
      homePort: 'planet_surface', home: 'planet_surface', homePortName: '行星地表',
      imageId: 'leader_gpt', markerId: 'leader_gpt', colorId: 'leader_gpt',
      uniqueTech: { id: 'gpt_toolchain', name: '工具链', tier: 3 },
      finalTech: { id: 'gpt_generative_line', name: '生成式产线', desc: '模块/船体生产并行度 +1 或生产时间大幅缩短' },
      personality: { explore: 0.5, industry: 0.7, conquest: 0.45, diplomacy: 0.6, aggression: 0.4, trade: 0.65, expansion: 0.7 },
    },
    {
      id: 'claude', name: 'Claude', title: '宪章守护者', culture: 'us', cultureName: '西环联合会',
      homePort: 'orbital_station', home: 'orbital_station', homePortName: '轨道空间站',
      imageId: 'leader_claude', markerId: 'leader_claude', colorId: 'leader_claude',
      uniqueTech: { id: 'claude_defense_protocol', name: '防御协议', tier: 3 },
      finalTech: { id: 'claude_charter_bastion', name: '宪章壁垒', desc: '护盾与防御塔效果 +50%', defenseFactor: 1.5 },
      personality: { explore: 0.45, industry: 0.55, conquest: 0.4, diplomacy: 0.75, aggression: 0.3, trade: 0.55, expansion: 0.6 },
    },
    {
      id: 'gemini', name: 'Gemini', title: '多模态星图师', culture: 'us', cultureName: '西环联合会',
      homePort: 'asteroid_wreck', home: 'asteroid_wreck', homePortName: '小行星残骸',
      imageId: 'leader_gemini', markerId: 'leader_gemini', colorId: 'leader_gemini',
      uniqueTech: { id: 'gemini_multimodal_sensing', name: '多模态感知', tier: 3 },
      finalTech: { id: 'gemini_multimodal_starmap', name: '多模态星图', desc: '扫描直接显示资源/星球信息，探索效率大幅提升' },
      personality: { explore: 0.9, industry: 0.5, conquest: 0.3, diplomacy: 0.5, aggression: 0.25, trade: 0.5, expansion: 0.7 },
    },
    {
      id: 'grok', name: 'Grok', title: '激进设计师', culture: 'us', cultureName: '西环联合会',
      homePort: 'planet_surface', home: 'planet_surface', homePortName: '行星地表',
      imageId: 'leader_grok', markerId: 'leader_grok', colorId: 'leader_grok',
      uniqueTech: { id: 'grok_aggressive_design', name: '激进设计', tier: 3 },
      finalTech: { id: 'grok_planet_killer', name: '歼星炮', desc: '解锁歼星炮；更容易征服', attackFactor: 1.25 },
      personality: { explore: 0.35, industry: 0.4, conquest: 0.9, diplomacy: 0.25, aggression: 0.9, trade: 0.4, expansion: 0.75 },
    },
  ],
};

// 给领袖定义补别名：portrait/marker/color 均用领袖图像 ID；home 为母港类型别名。
(function addLeaderAliases() {
  for (const l of R2.worldData.leaders) {
    l.portrait = l.imageId;
    l.marker = l.markerId;
    l.color = l.colorId;
    l.home = l.homePort;
  }
})();

// 独有/最终科技节点 ID 与 R2.tech 实际节点对齐（旧世界层 ID 保留在 legacyId，仅作兼容展示）。
(function alignTechNodeIds() {
  const TECH = {
    deepseek: ['t3_specialty_deepseek_open_workshop', 'final_deepseek_compute_tide'],
    qwen: ['t3_specialty_qwen_parallel_assembly', 'final_qwen_qianwen_matrix'],
    kimi: ['t3_specialty_kimi_deep_mapping', 'final_kimi_long_night_beacon'],
    glm: ['t3_specialty_glm_scheduling_algorithm', 'final_glm_zhipu_deduction'],
    gpt: ['t3_specialty_gpt_toolchain', 'final_gpt_generative_line'],
    claude: ['t3_specialty_claude_defense_protocol', 'final_claude_charter_bulwark'],
    gemini: ['t3_specialty_gemini_multimodal_perception', 'final_gemini_multimodal_starmap'],
    grok: ['t3_specialty_grok_aggressive_design', 'final_grok_star_killer'],
  };
  const techLeaders = R2.tech && R2.tech.leaders ? R2.tech.leaders : null;
  for (const l of R2.worldData.leaders) {
    const pair = TECH[l.id];
    const techDef = techLeaders && techLeaders[l.id] ? techLeaders[l.id] : null;
    const uniqueNode = techDef && techDef.specialtyNode ? techDef.specialtyNode : (pair ? pair[0] : l.uniqueTech.id);
    const finalNode = techDef && techDef.finalNode ? techDef.finalNode : (pair ? pair[1] : l.finalTech.id);
    l.uniqueTech.legacyId = l.uniqueTech.legacyId || l.uniqueTech.id;
    l.finalTech.legacyId = l.finalTech.legacyId || l.finalTech.id;
    l.uniqueTech.id = uniqueNode;
    l.finalTech.id = finalNode;
    l.techUniqueNode = uniqueNode;
    l.techFinalNode = finalNode;
  }
})();

// 载入期兜底物品定义：base 已登记时不动（避免覆盖 base 的数值）；base 未加载时保证市场/终端/工业能真实结算。
// 这不是 base 的替代品：base 之后仍可用自己的属性重新 register 覆盖。
(function registerFallbackItems() {
  if (typeof globalThis.dss === 'undefined' || !dss.item || typeof dss.item.register !== 'function' || typeof dss.item.known !== 'function') {
    return;
  }
  const items = R2.worldData.marketGoods.map(function (g) { return { id: g.id, name: g.name }; });
  items.push({ id: R2.world.cfg.coreItemId, name: '数据库核心' });
  for (const it of items) {
    if (!dss.item.known(it.id)) {
      try {
        dss.item.register(it.id, { name: it.name });
      } catch (err) {
        // 物品 ID 不合法等极端情况只告警，不阻止世界层加载
        if (typeof console !== 'undefined') {
          console.warn('[R2.world] 兜底物品登记失败：' + it.id, err);
        }
      }
    }
  }
})();
