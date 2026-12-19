// @ts-check
// [模块职责] R2 科技树数据（r2-tech）：科技节点定义、船体定义、模块定义、船体/模块物品与装配厂配方登记。
//   本文件只做静态定义与 R1 登记（dss.item / dss.recipe），不碰 document/window/localStorage，不依赖 R2.base。
// [公开接口]
//   R2.tech.nodeDefs（节点 ID → 定义）、nodeOrder（定义顺序）、T1_NODES（开局已掌握的四个节点 ID）
//   R2.tech.hullDefs（船体 ID → 定义）、hullOrder、moduleDefs（模块 ID → 定义）、moduleOrder
//   R2.tech.leaderCultures（领袖 ID → 'east'|'west'）、leaders（领袖 ID → 中文名/最终科技节点）
//   R2.tech.itemRecipe（船体/模块物品 ID → 装配厂配方 ID）、hullRecipeId(id)、moduleRecipeId(id)
//   R2.tech.assemblerRecipes() / getAssemblerRecipes()（当前 dss.recipe 里 building 为 assembler 的全部配方，含 base 注册的）
//   R2.tech.getHull(id)、getModule(id)、getNode(id)（只读定义；未知返回 null 或 undefined，见各函数说明）
// [本模块占用的 R1 ID]
//   物品：hull_t2_explorer、hull_t3_cn、hull_t3_us、hull_t4_cn、hull_t4_us、hull_t5_cn、hull_t5_us；
//        module_engine_basic、module_engine_advanced、module_survey_pod、module_cargo_bay、module_fuel_tank、
//        module_auto_cannon_basic、module_pulse_cannon、module_swarm_drone_bay、module_point_defense_pulse、
//        module_railgun_precision、module_point_defense_laser、module_shield_deflector、module_pulse_cannon_heavy、
//        module_drone_bay_hive、module_shield_swarm、module_high_energy_cannon、module_composite_shield、
//        module_heavy_swarm_cannon、module_ultimate_swarm_bay、module_swarm_heavy_shield、
//        module_railgun_ultimate、module_quantum_shield
//   配方：make_<物品 ID>（例如 make_hull_t2_explorer、make_module_engine_basic），均登记给装配厂（building: 'assembler'）
// [依赖与假设]
//   - 研究数据 research_data_1..5、结构件 structure、电子件 electronics、东陆中间品 hive_core/hive_matrix/hive_singularity、
//     西环中间品 precision_component/quantum_processor/adaptive_shield_core 由 base 注册；这里只在船体/模块配方里引用它们。
//   - base 的建筑 ID 按契约：assembler、research_station、warehouse、shipyard、basic_turret、barrier_tower、
//     comm_station、database_terminal；升级类型按 research_station_2..5、assembler_2..3、refinery_2..3、
//     battery_bank_2..3、power_packer_2..3、basic_turret_2..4、barrier_tower_2..4 约定；研究层另有语义等级兜底。

(function () {
  'use strict';
  var root = globalThis;
  root.R2 = root.R2 || {};
  var T = root.R2.tech = root.R2.tech || {};
  var dss = root.dss || {};

  T.T1_NODES = [
    't1_energy_extraction',
    't1_logistics_storage',
    't1_basic_compute',
    't1_assembly_research',
  ];

  T.leaderCultures = {
    deepseek: 'east',
    qwen: 'east',
    kimi: 'east',
    glm: 'east',
    gpt: 'west',
    claude: 'west',
    gemini: 'west',
    grok: 'west',
  };

  T.leaders = {
    deepseek: { id: 'deepseek', name: 'DeepSeek', culture: 'east', specialtyNode: 't3_specialty_deepseek_open_workshop', finalNode: 'final_deepseek_compute_tide' },
    qwen: { id: 'qwen', name: 'Qwen', culture: 'east', specialtyNode: 't3_specialty_qwen_parallel_assembly', finalNode: 'final_qwen_qianwen_matrix' },
    kimi: { id: 'kimi', name: 'Kimi', culture: 'east', specialtyNode: 't3_specialty_kimi_deep_mapping', finalNode: 'final_kimi_long_night_beacon' },
    glm: { id: 'glm', name: 'GLM', culture: 'east', specialtyNode: 't3_specialty_glm_scheduling_algorithm', finalNode: 'final_glm_zhipu_deduction' },
    gpt: { id: 'gpt', name: 'GPT', culture: 'west', specialtyNode: 't3_specialty_gpt_toolchain', finalNode: 'final_gpt_generative_line' },
    claude: { id: 'claude', name: 'Claude', culture: 'west', specialtyNode: 't3_specialty_claude_defense_protocol', finalNode: 'final_claude_charter_bulwark' },
    gemini: { id: 'gemini', name: 'Gemini', culture: 'west', specialtyNode: 't3_specialty_gemini_multimodal_perception', finalNode: 'final_gemini_multimodal_starmap' },
    grok: { id: 'grok', name: 'Grok', culture: 'west', specialtyNode: 't3_specialty_grok_aggressive_design', finalNode: 'final_grok_star_killer' },
  };

  // ———————————————————————————— 船体（design-v0.3 §3.1） ————————————————————————————
  // 字段：id/name/tier/culture/slotLayout（槽位顺序）/slots（各槽位数量）/baseShield/baseArmor（设计表基础值）/
  //       speed（基础速度倍率）/fuel/cargo/scan（探索倍率）/assemblyDays（船坞组装天数的声明值）/cost（装配厂制造船体物品的原料）
  T.hullDefs = {};
  T.hullOrder = [];

  /** 登记一种船体定义（一行一条）。 */
  function defineHull(def) {
    T.hullOrder.push(def.id);
    T.hullDefs[def.id] = def;
    return def;
  }

  defineHull({
    id: 'hull_t2_explorer',
    name: '探索艇',
    tier: 2,
    culture: 'shared',
    slotLayout: ['engine', 'function'],
    slots: { engine: 1, weapon: 0, defense: 0, function: 1 },
    baseShield: 40,
    baseArmor: 100,
    speed: 1.0,
    fuel: 100,
    cargo: 20,
    scan: 1.0,
    assemblyDays: 2,
    recipeDays: 2,
    cost: { metal: 20, structure: 4, electronics: 2 },
    sprite: 'hull_t2_explorer',
    desc: 'T2 第一艘船：2 槽（引擎 + 功能），无武器；定位探索、采矿/运输。',
  });
  defineHull({
    id: 'hull_t3_cn',
    name: '蜂群护卫舰',
    tier: 3,
    culture: 'east',
    slotLayout: ['engine', 'weapon', 'function'],
    slots: { engine: 1, weapon: 1, defense: 0, function: 1 },
    baseShield: 70,
    baseArmor: 160,
    speed: 1.1,
    fuel: 140,
    cargo: 20,
    scan: 1.0,
    assemblyDays: 4,
    recipeDays: 3,
    cost: { metal: 40, structure: 10, electronics: 6, hive_core: 2 },
    sprite: 'hull_t3_cn',
    desc: '东陆 T3：偏功能/无人机，引擎 + 武器 + 功能。',
  });
  defineHull({
    id: 'hull_t3_us',
    name: '模块护卫舰',
    tier: 3,
    culture: 'west',
    slotLayout: ['engine', 'weapon', 'defense'],
    slots: { engine: 1, weapon: 1, defense: 1, function: 0 },
    baseShield: 120,
    baseArmor: 170,
    speed: 1.05,
    fuel: 140,
    cargo: 15,
    scan: 1.1,
    assemblyDays: 4,
    recipeDays: 3,
    cost: { metal: 40, structure: 8, electronics: 8, precision_component: 2 },
    sprite: 'hull_t3_us',
    desc: '西环 T3：偏防御/护盾，引擎 + 武器 + 防御。',
  });
  defineHull({
    id: 'hull_t4_cn',
    name: '蜂群巡洋舰',
    tier: 4,
    culture: 'east',
    slotLayout: ['engine', 'weapon', 'defense', 'function'],
    slots: { engine: 1, weapon: 1, defense: 1, function: 1 },
    baseShield: 110,
    baseArmor: 280,
    speed: 1.0,
    fuel: 200,
    cargo: 35,
    scan: 1.1,
    assemblyDays: 6,
    recipeDays: 4,
    cost: { metal: 70, structure: 18, electronics: 12, hive_core: 4, hive_matrix: 2 },
    sprite: 'hull_t4_cn',
    desc: '东陆 T4 巡洋舰：引擎 + 武器 + 防御 + 功能。',
  });
  defineHull({
    id: 'hull_t4_us',
    name: '精英巡洋舰',
    tier: 4,
    culture: 'west',
    slotLayout: ['engine', 'weapon', 'defense', 'function'],
    slots: { engine: 1, weapon: 1, defense: 1, function: 1 },
    baseShield: 200,
    baseArmor: 300,
    speed: 1.05,
    fuel: 200,
    cargo: 30,
    scan: 1.2,
    assemblyDays: 6,
    recipeDays: 4,
    cost: { metal: 70, structure: 16, electronics: 14, precision_component: 4, quantum_processor: 2 },
    sprite: 'hull_t4_us',
    desc: '西环 T4 巡洋舰：高盾高甲，引擎 + 武器 + 防御 + 功能。',
  });
  defineHull({
    id: 'hull_t5_cn',
    name: '蜂群旗舰',
    tier: 5,
    culture: 'east',
    slotLayout: ['engine', 'weapon', 'weapon', 'defense', 'function'],
    slots: { engine: 1, weapon: 2, defense: 1, function: 1 },
    baseShield: 180,
    baseArmor: 420,
    speed: 0.95,
    fuel: 260,
    cargo: 45,
    scan: 1.2,
    assemblyDays: 9,
    recipeDays: 5,
    cost: { metal: 110, structure: 28, electronics: 20, hive_core: 6, hive_matrix: 4, hive_singularity: 2 },
    sprite: 'hull_t5_cn',
    desc: '东陆 T5 旗舰：2 武器槽，偏无人机/蜂群。',
  });
  defineHull({
    id: 'hull_t5_us',
    name: '精英旗舰',
    tier: 5,
    culture: 'west',
    slotLayout: ['engine', 'weapon', 'weapon', 'defense', 'function'],
    slots: { engine: 1, weapon: 2, defense: 1, function: 1 },
    baseShield: 320,
    baseArmor: 460,
    speed: 1.0,
    fuel: 260,
    cargo: 40,
    scan: 1.25,
    assemblyDays: 9,
    recipeDays: 5,
    cost: { metal: 110, structure: 24, electronics: 24, precision_component: 6, quantum_processor: 4, adaptive_shield_core: 2 },
    sprite: 'hull_t5_us',
    desc: '西环 T5 旗舰：2 武器槽，高盾高甲、精密武器。',
  });

  // ———————————————————————————— 模块（design-v0.3 §3.3） ————————————————————————————
  // 字段：id/name/tier/culture/slot（engine/weapon/defense/function）/category/ship（能否装舰，缺省 true）/
  //       武器：attackType（energy/kinetic）、damage（单发或单架）、shots（一轮几发/几架）、range、cooldown（秒）、
  //             arc（度）、pd（是否点防）、interceptable（能否被点防拦截）、tracking（none/weak/guided）、instant、
  //             pdIntercept（点防可拦截的弹种，pd 为真时有效）
  //       引擎：speedMultiplier、fuelBonus；功能：scanBonus/cargoBonus/fuelBonus；防御：shieldBonus
  //       recipeDays（装配厂生产天数）、cost（装配厂制造该模块物品的原料）
  T.moduleDefs = {};
  T.moduleOrder = [];

  /** 登记一种模块定义（一行一条）。 */
  function defineModule(def) {
    T.moduleOrder.push(def.id);
    T.moduleDefs[def.id] = def;
    return def;
  }

  defineModule({
    id: 'module_engine_basic',
    name: '基础引擎',
    tier: 2,
    culture: 'shared',
    slot: 'engine',
    category: 'engine',
    speedMultiplier: 1.0,
    fuelBonus: 0,
    recipeDays: 1,
    cost: { metal: 10, structure: 2, electronics: 2 },
    sprite: 'module_basic_engine',
    desc: 'T2 基础引擎，占引擎槽。',
  });
  defineModule({
    id: 'module_engine_advanced',
    name: '先进引擎',
    tier: 4,
    culture: 'shared',
    slot: 'engine',
    category: 'engine',
    speedMultiplier: 1.5,
    fuelBonus: 20,
    recipeDays: 3,
    cost: { metal: 24, structure: 8, electronics: 8, rare_metal: 4 },
    sprite: 'module_advanced_engine',
    desc: 'T4 可选高级引擎：速度倍率 1.5，燃料 +20。东西方 T4 舰船节点均解锁。',
  });
  defineModule({
    id: 'module_survey_pod',
    name: '勘测舱',
    tier: 2,
    culture: 'shared',
    slot: 'function',
    category: 'function',
    scanBonus: 0.5,
    recipeDays: 1,
    cost: { metal: 6, structure: 2, electronics: 1 },
    sprite: 'module_survey',
    desc: 'T2 功能模块：扫描/探索能力 +0.5。',
  });
  defineModule({
    id: 'module_cargo_bay',
    name: '货舱',
    tier: 2,
    culture: 'shared',
    slot: 'function',
    category: 'function',
    cargoBonus: 20,
    recipeDays: 1,
    cost: { metal: 8, structure: 3 },
    sprite: 'module_cargo',
    desc: 'T2 功能模块：货舱容量 +20。',
  });
  defineModule({
    id: 'module_fuel_tank',
    name: '燃料舱',
    tier: 2,
    culture: 'shared',
    slot: 'function',
    category: 'function',
    fuelBonus: 50,
    recipeDays: 1,
    cost: { metal: 6, structure: 2, electronics: 1 },
    sprite: 'module_fuel',
    desc: 'T2 功能模块：燃料容量 +50。',
  });
  defineModule({
    id: 'module_auto_cannon_basic',
    name: '基础自动炮',
    tier: 2,
    culture: 'shared',
    slot: 'weapon',
    category: 'weapon',
    ship: false,
    turret: true,
    attackType: 'kinetic',
    damage: 12,
    shots: 1,
    range: 14,
    cooldown: 1.5,
    arc: 360,
    pd: false,
    interceptable: true,
    tracking: 'weak',
    instant: false,
    recipeDays: 1,
    cost: { metal: 8, structure: 2, electronics: 1 },
    sprite: 'module_auto_cannon_basic',
    desc: '自动炮塔自带武器（炮塔 360°），不是舰船模块；T2 基础防御塔解锁。',
  });
  defineModule({
    id: 'module_pulse_cannon',
    name: '脉冲炮',
    tier: 3,
    culture: 'east',
    slot: 'weapon',
    category: 'weapon',
    attackType: 'energy',
    damage: 24,
    shots: 1,
    range: 18,
    cooldown: 1.0,
    arc: 90,
    pd: false,
    interceptable: false,
    tracking: 'none',
    instant: true,
    recipeDays: 2,
    cost: { metal: 12, structure: 4, electronics: 3, hive_core: 1 },
    sprite: 'module_pulse_cannon',
    desc: '东陆 T3 能量武器：直射、破盾主力，不可被拦截。',
  });
  defineModule({
    id: 'module_swarm_drone_bay',
    name: '蜂群无人机舱',
    tier: 3,
    culture: 'east',
    slot: 'function',
    category: 'function',
    attackType: 'kinetic',
    damage: 8,
    shots: 3,
    range: 22,
    cooldown: 2.5,
    arc: 180,
    pd: false,
    interceptable: true,
    tracking: 'guided',
    instant: false,
    recipeDays: 2,
    cost: { metal: 14, structure: 5, electronics: 2, hive_core: 1 },
    sprite: 'module_swarm_drone_bay',
    desc: '东陆 T3 功能槽动能制导：3 架制导无人机，可被点防拦截/机动甩开。',
  });
  defineModule({
    id: 'module_point_defense_pulse',
    name: '近防脉冲',
    tier: 3,
    culture: 'east',
    slot: 'weapon',
    category: 'point_defense',
    attackType: 'energy',
    damage: 4,
    shots: 1,
    range: 8,
    cooldown: 0.3,
    arc: 360,
    pd: true,
    interceptable: false,
    tracking: 'none',
    instant: true,
    pdIntercept: true,
    recipeDays: 2,
    cost: { metal: 8, structure: 2, electronics: 2, hive_core: 1 },
    sprite: 'module_point_defense_pulse',
    desc: '东陆 T3 能量点防：360° 自动拦截动能弹/无人机，对舰伤害很低。',
  });
  defineModule({
    id: 'module_railgun_precision',
    name: '精准轨道炮',
    tier: 3,
    culture: 'west',
    slot: 'weapon',
    category: 'weapon',
    attackType: 'kinetic',
    damage: 30,
    shots: 1,
    range: 28,
    cooldown: 2.0,
    arc: 60,
    pd: false,
    interceptable: true,
    tracking: 'weak',
    instant: false,
    recipeDays: 2,
    cost: { metal: 16, structure: 4, electronics: 4, precision_component: 1 },
    sprite: 'module_railgun_precision',
    desc: '西环 T3 高速动能弹：弱追踪，仍可被点防拦截。',
  });
  defineModule({
    id: 'module_point_defense_laser',
    name: '点防激光',
    tier: 3,
    culture: 'west',
    slot: 'weapon',
    category: 'point_defense',
    attackType: 'energy',
    damage: 4,
    shots: 1,
    range: 9,
    cooldown: 0.25,
    arc: 360,
    pd: true,
    interceptable: false,
    tracking: 'none',
    instant: true,
    pdIntercept: true,
    recipeDays: 2,
    cost: { metal: 8, structure: 2, electronics: 3, precision_component: 1 },
    sprite: 'module_point_defense_laser',
    desc: '西环 T3 能量点防：360° 自动拦截动能弹/无人机。',
  });
  defineModule({
    id: 'module_shield_deflector',
    name: '偏导护盾',
    tier: 3,
    culture: 'west',
    slot: 'defense',
    category: 'defense',
    shieldBonus: 60,
    recipeDays: 2,
    cost: { metal: 10, structure: 2, electronics: 3, precision_component: 1 },
    sprite: 'module_shield_deflector',
    desc: '西环 T3 防御模块：护盾 +60。',
  });
  defineModule({
    id: 'module_pulse_cannon_heavy',
    name: '重型脉冲炮',
    tier: 4,
    culture: 'east',
    slot: 'weapon',
    category: 'weapon',
    attackType: 'energy',
    damage: 42,
    shots: 1,
    range: 20,
    cooldown: 1.2,
    arc: 90,
    pd: false,
    interceptable: false,
    tracking: 'none',
    instant: true,
    recipeDays: 3,
    cost: { metal: 20, structure: 6, electronics: 5, hive_core: 2, hive_matrix: 1 },
    sprite: 'module_pulse_cannon_heavy',
    desc: '东陆 T4 能量武器。',
  });
  defineModule({
    id: 'module_drone_bay_hive',
    name: '母巢无人机舱',
    tier: 4,
    culture: 'east',
    slot: 'function',
    category: 'function',
    attackType: 'kinetic',
    damage: 11,
    shots: 4,
    range: 24,
    cooldown: 3.0,
    arc: 180,
    pd: false,
    interceptable: true,
    tracking: 'guided',
    instant: false,
    recipeDays: 3,
    cost: { metal: 22, structure: 8, electronics: 4, hive_core: 2, hive_matrix: 1 },
    sprite: 'module_drone_bay_hive',
    desc: '东陆 T4 功能槽动能制导：4 架制导无人机。',
  });
  defineModule({
    id: 'module_shield_swarm',
    name: '蜂群护盾',
    tier: 4,
    culture: 'east',
    slot: 'defense',
    category: 'defense',
    shieldBonus: 70,
    recipeDays: 3,
    cost: { metal: 14, structure: 3, electronics: 4, hive_core: 1, hive_matrix: 1 },
    sprite: 'module_shield_swarm',
    desc: '东陆 T4 防御模块：护盾 +70。',
  });
  defineModule({
    id: 'module_high_energy_cannon',
    name: '高能精准炮',
    tier: 4,
    culture: 'west',
    slot: 'weapon',
    category: 'weapon',
    attackType: 'energy',
    damage: 52,
    shots: 1,
    range: 26,
    cooldown: 1.5,
    arc: 90,
    pd: false,
    interceptable: false,
    tracking: 'none',
    instant: true,
    recipeDays: 3,
    cost: { metal: 24, structure: 6, electronics: 6, precision_component: 2, quantum_processor: 1 },
    sprite: 'module_high_energy_cannon',
    desc: '西环 T4 能量武器。',
  });
  defineModule({
    id: 'module_composite_shield',
    name: '复合护盾',
    tier: 4,
    culture: 'west',
    slot: 'defense',
    category: 'defense',
    shieldBonus: 100,
    recipeDays: 3,
    cost: { metal: 16, structure: 3, electronics: 5, precision_component: 2, quantum_processor: 1 },
    sprite: 'module_composite_shield',
    desc: '西环 T4 防御模块：护盾 +100。',
  });
  defineModule({
    id: 'module_heavy_swarm_cannon',
    name: '重型蜂群炮',
    tier: 5,
    culture: 'east',
    slot: 'weapon',
    category: 'weapon',
    attackType: 'kinetic',
    damage: 62,
    shots: 1,
    range: 28,
    cooldown: 2.5,
    arc: 120,
    pd: false,
    interceptable: true,
    tracking: 'guided',
    instant: false,
    recipeDays: 4,
    cost: { metal: 30, structure: 10, electronics: 8, hive_core: 3, hive_matrix: 2, hive_singularity: 1 },
    sprite: 'module_heavy_swarm_cannon',
    desc: '东陆 T5 重型动能导弹/弹群：可被点防拦截。',
  });
  defineModule({
    id: 'module_ultimate_swarm_bay',
    name: '终极蜂群舱',
    tier: 5,
    culture: 'east',
    slot: 'function',
    category: 'function',
    attackType: 'kinetic',
    damage: 16,
    shots: 6,
    range: 26,
    cooldown: 3.5,
    arc: 180,
    pd: false,
    interceptable: true,
    tracking: 'guided',
    instant: false,
    recipeDays: 4,
    cost: { metal: 32, structure: 12, electronics: 6, hive_core: 3, hive_matrix: 2, hive_singularity: 1 },
    sprite: 'module_ultimate_swarm_bay',
    desc: '东陆 T5 功能槽动能制导：6 架制导无人机。',
  });
  defineModule({
    id: 'module_swarm_heavy_shield',
    name: '蜂群重盾',
    tier: 5,
    culture: 'east',
    slot: 'defense',
    category: 'defense',
    shieldBonus: 120,
    recipeDays: 4,
    cost: { metal: 20, structure: 4, electronics: 5, hive_core: 2, hive_matrix: 2, hive_singularity: 1 },
    sprite: 'module_swarm_heavy_shield',
    desc: '东陆 T5 防御模块：护盾 +120。',
  });
  defineModule({
    id: 'module_railgun_ultimate',
    name: '终极轨道炮',
    tier: 5,
    culture: 'west',
    slot: 'weapon',
    category: 'weapon',
    attackType: 'kinetic',
    damage: 88,
    shots: 1,
    range: 34,
    cooldown: 2.2,
    arc: 60,
    pd: false,
    interceptable: true,
    tracking: 'weak',
    instant: false,
    recipeDays: 4,
    cost: { metal: 36, structure: 10, electronics: 10, precision_component: 3, quantum_processor: 2, adaptive_shield_core: 1 },
    sprite: 'module_railgun_ultimate',
    desc: '西环 T5 高速动能弹：可被点防拦截。',
  });
  defineModule({
    id: 'module_quantum_shield',
    name: '量子护盾',
    tier: 5,
    culture: 'west',
    slot: 'defense',
    category: 'defense',
    shieldBonus: 160,
    recipeDays: 4,
    cost: { metal: 24, structure: 4, electronics: 6, precision_component: 2, quantum_processor: 2, adaptive_shield_core: 1 },
    sprite: 'module_quantum_shield',
    desc: '西环 T5 防御模块：护盾 +160。',
  });

  // ———————————————————————————— 物品与配方登记 ————————————————————————————
  // 船体/模块物品与它们的装配厂配方由 tech 负责；研究数据/中间品配方由 base 负责。
  T.itemRecipe = {};

  /** 装配厂配方 ID：make_<物品 ID>。 */
  function recipeIdOf(itemId) {
    return 'make_' + itemId;
  }

  /** 登记一种船体/模块物品及其装配厂配方。 */
  function registerItemAndRecipe(itemId, def, kind) {
    if (dss.item && typeof dss.item.register === 'function') {
      dss.item.register(itemId, {
        name: def.name,
        stack: 999,
        sprite: def.sprite || itemId,
        r2TechItem: kind,
        tier: def.tier,
      });
    }
    var rid = recipeIdOf(itemId);
    T.itemRecipe[itemId] = rid;
    if (dss.recipe && typeof dss.recipe.register === 'function') {
      dss.recipe.register(rid, {
        name: '制造' + def.name,
        building: 'assembler',
        category: kind,
        target: itemId,
        in: def.cost,
        out: (function () {
          var o = {};
          o[itemId] = 1;
          return o;
        })(),
        mode: 'timer',
        days: def.recipeDays,
        tokens: 0,
      });
    }
  }

  for (var hi = 0; hi < T.hullOrder.length; hi += 1) {
    registerItemAndRecipe(T.hullOrder[hi], T.hullDefs[T.hullOrder[hi]], 'hull');
  }
  for (var mi = 0; mi < T.moduleOrder.length; mi += 1) {
    registerItemAndRecipe(T.moduleOrder[mi], T.moduleDefs[T.moduleOrder[mi]], 'module');
  }

  /** 船体 ID → 它的装配厂配方 ID；未知返回 null。 */
  T.hullRecipeId = function (hullId) {
    return Object.prototype.hasOwnProperty.call(T.itemRecipe, hullId) ? T.itemRecipe[hullId] : null;
  };

  /** 模块 ID → 它的装配厂配方 ID；未知返回 null。 */
  T.moduleRecipeId = function (moduleId) {
    return Object.prototype.hasOwnProperty.call(T.itemRecipe, moduleId) ? T.itemRecipe[moduleId] : null;
  };

  /** 只读取船体定义；未知返回 null。 */
  T.getHull = function (hullId) {
    return Object.prototype.hasOwnProperty.call(T.hullDefs, hullId) ? T.hullDefs[hullId] : null;
  };

  /** 只读取模块定义；未知返回 null。 */
  T.getModule = function (moduleId) {
    return Object.prototype.hasOwnProperty.call(T.moduleDefs, moduleId) ? T.moduleDefs[moduleId] : null;
  };

  // world 早先的默认候选节点 ID（cn_t5_* / us_t5_*）作为别名保留；canonical 仍是 east_t5_* / west_t5_*。
  T.nodeAliases = {
    cn_t5_planetary_industry: 'east_t5_planetary_industry',
    cn_t5_database_interface: 'east_t5_database_interface',
    us_t5_ultimate_engineering: 'west_t5_ultimate_engineering',
    us_t5_cognitive_network: 'west_t5_cognitive_network',
  };
  T.canonicalNodeId = function (nodeId) {
    return typeof nodeId === 'string' && Object.prototype.hasOwnProperty.call(T.nodeAliases, nodeId) ? T.nodeAliases[nodeId] : nodeId;
  };

  /** 只读取节点定义；未知返回 null。 */
  T.getNode = function (nodeId) {
    nodeId = T.canonicalNodeId(nodeId);
    return Object.prototype.hasOwnProperty.call(T.nodeDefs, nodeId) ? T.nodeDefs[nodeId] : null;
  };

  /**
   * 装配厂可生产的全部配方（dss.recipe 里 building 为 'assembler' 的项），供 base 多配方选择/UI 列表使用。
   * @returns {Array<any>} 每项为配方定义（带 id），未知字段按 R1 0 值；不缓存，运行时现查。
   */
  T.assemblerRecipes = function () {
    var out = [];
    if (!dss.recipe || typeof dss.recipe.ids !== 'function') {
      return out;
    }
    var ids = dss.recipe.ids();
    for (var i = 0; i < ids.length; i += 1) {
      var def = dss.recipe.get(ids[i]);
      if (def && def.building === 'assembler') {
        out.push(def);
      }
    }
    return out;
  };
  T.getAssemblerRecipes = function () {
    return T.assemblerRecipes();
  };

  // ———————————————————————————— 科技节点 ————————————————————————————
  // 字段：id/name/tier/tierLabel/culture（shared/east/west）/leaderId（专长与最终科技）/category/column/
  //       prereqNodes（前置节点）/requiresBuildings（要求已建成的建筑类型）/
  //       dataLevel（消耗 research_data_<level>）/dataCount/seconds（设计秒数，研究层折算为天）/power（暂定电力）/
  //       unlocks { buildings, recipes, hulls, modules, towerTiers, victoryProjects, special,
  //                 researchStationLevel, assemblerLevel, refineryLevel, energyLevel, towerTier }/
  //       effects（给 base/world/space 的数值效果，按名字相加）
  var T2_ALL = [
    't2_shipyard_hull',
    't2_basic_turrets',
    't2_research_station_ii',
    't2_energy_storage',
  ];
  var EAST_T5_ALL = [
    'east_t5_planetary_industry',
    'east_t5_swarm_flagship',
    'east_t5_database_interface',
    'east_t5_ultimate_mass_production',
  ];
  var WEST_T5_ALL = [
    'west_t5_ultimate_engineering',
    'west_t5_elite_flagship',
    'west_t5_cognitive_network',
    'west_t5_quantum_modules',
  ];

  /** 建一份 unlocks 对象并补齐空字段。 */
  function unlock(o) {
    var u = {
      buildings: [],
      recipes: [],
      hulls: [],
      modules: [],
      towerTiers: {},
      victoryProjects: [],
      special: [],
      researchStationLevel: 0,
      assemblerLevel: 0,
      refineryLevel: 0,
      energyLevel: 0,
      towerTier: 0,
    };
    if (o) {
      for (var k in o) {
        if (Object.prototype.hasOwnProperty.call(o, k)) {
          u[k] = o[k];
        }
      }
    }
    return u;
  }

  /** 登记一个节点（一行一条大定义；保持书写顺序）。 */
  function defineNode(def) {
    var node = {
      id: def.id,
      name: def.name,
      tier: def.tier,
      tierLabel: def.tierLabel || ('T' + def.tier),
      culture: def.culture || 'shared',
      leaderId: def.leaderId || null,
      category: def.category || 'foundation',
      column: def.column || 'shared',
      prereqNodes: def.prereqNodes || [],
      requiresBuildings: def.requiresBuildings || [],
      dataLevel: def.dataLevel || 0,
      dataCount: def.dataCount || 0,
      seconds: def.seconds || 0,
      power: def.power || 0,
      unlocks: unlock(def.unlocks),
      effects: def.effects || {},
      desc: def.desc || '',
      isFinal: def.tierLabel === '最终',
    };
    T.nodeDefs[node.id] = node;
    T.nodeOrder.push(node.id);
    return node;
  }

  T.nodeDefs = {};
  T.nodeOrder = [];

  // —— T1：开局已掌握的四个共享节点 ——
  defineNode({
    id: 't1_energy_extraction',
    name: '基础能源与采冶',
    tier: 1,
    culture: 'shared',
    category: 'foundation',
    column: 'foundation',
    unlocks: unlock({
      buildings: ['solar_panel', 'power_tower', 'asteroid_catcher', 'metal_smelter', 'refinery'],
    }),
    desc: '开局已掌握：太阳能板、电力塔、小行星捕获器、金属冶炼炉、精炼炉。',
  });
  defineNode({
    id: 't1_logistics_storage',
    name: '基础物流与仓储',
    tier: 1,
    culture: 'shared',
    category: 'foundation',
    column: 'foundation',
    unlocks: unlock({
      buildings: ['drone_factory', 'warehouse', 'basic_scan_array'],
    }),
    desc: '开局已掌握：无人机工厂、仓库、基础扫描阵列。',
  });
  defineNode({
    id: 't1_basic_compute',
    name: '基础计算',
    tier: 1,
    culture: 'shared',
    category: 'foundation',
    column: 'foundation',
    unlocks: unlock({
      buildings: ['basic_compute_array'],
    }),
    desc: '开局已掌握：基础计算阵列。',
  });
  defineNode({
    id: 't1_assembly_research',
    name: '基础装配与研究',
    tier: 1,
    culture: 'shared',
    category: 'foundation',
    column: 'foundation',
    unlocks: unlock({
      buildings: ['assembler', 'research_station', 'rock_miner'],
      recipes: ['structure'],
      researchStationLevel: 1,
      assemblerLevel: 1,
      refineryLevel: 1,
    }),
    desc: '开局已掌握：装配厂、研究站 I、采矿机、结构件配方。',
  });

  // —— T2：四个共享节点（各 2 × 研究数据 I，15 秒） ——
  defineNode({
    id: 't2_shipyard_hull',
    name: '船坞 / 第一艘船 / 基础舰船模块',
    tier: 2,
    culture: 'shared',
    category: 'ship',
    column: 'military',
    tierLabel: 'T2',
    prereqNodes: T.T1_NODES.slice(),
    requiresBuildings: ['assembler'],
    dataLevel: 1,
    dataCount: 2,
    seconds: 15,
    power: 100,
    unlocks: unlock({
      buildings: ['shipyard'],
      hulls: ['hull_t2_explorer'],
      modules: ['module_engine_basic', 'module_survey_pod', 'module_cargo_bay', 'module_fuel_tank'],
    }),
    desc: '解锁船坞、探索艇（引擎 + 功能，2 槽）、基础引擎、勘测舱、货舱、燃料舱。需要装配厂已建成。',
  });
  defineNode({
    id: 't2_basic_turrets',
    name: '基础防御塔',
    tier: 2,
    culture: 'shared',
    category: 'ship',
    column: 'military',
    tierLabel: 'T2',
    prereqNodes: T.T1_NODES.slice(),
    requiresBuildings: ['assembler'],
    dataLevel: 1,
    dataCount: 2,
    seconds: 15,
    power: 100,
    unlocks: unlock({
      buildings: ['basic_turret', 'barrier_tower'],
      modules: ['module_auto_cannon_basic'],
      towerTiers: { basic_turret: 1, barrier_tower: 1 },
      towerTier: 1,
    }),
    desc: '解锁基础自动炮塔、基础屏障塔与基础自动炮武器模块（塔体 I）。',
  });
  defineNode({
    id: 't2_research_station_ii',
    name: '研究站 II',
    tier: 2,
    culture: 'shared',
    category: 'explore',
    column: 'explore',
    tierLabel: 'T2',
    prereqNodes: T.T1_NODES.slice(),
    requiresBuildings: ['research_station'],
    dataLevel: 1,
    dataCount: 2,
    seconds: 15,
    power: 100,
    unlocks: unlock({
      buildings: ['research_station_2'],
      recipes: ['research_data_2'],
      researchStationLevel: 2,
    }),
    desc: '解锁研究站 II 升级与研究数据 II 配方。需要研究站 I 已建成。',
  });
  defineNode({
    id: 't2_energy_storage',
    name: '能量块 / 储电升级',
    tier: 2,
    culture: 'shared',
    category: 'industry',
    column: 'industry',
    tierLabel: 'T2',
    prereqNodes: T.T1_NODES.slice(),
    requiresBuildings: ['assembler'],
    dataLevel: 1,
    dataCount: 2,
    seconds: 15,
    power: 100,
    unlocks: unlock({
      buildings: ['battery_bank', 'power_packer', 'power_unpacker'],
      recipes: ['electronics'],
      energyLevel: 1,
    }),
    desc: '解锁电池组、能量打包机、能量解包机与电子件配方。',
  });

  // —— 东陆 T3 ——
  defineNode({
    id: 'east_t3_efficient_energy',
    name: '高效能源',
    tier: 3,
    culture: 'east',
    category: 'industry',
    column: 'industry',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    unlocks: unlock({
      buildings: ['battery_bank_2', 'power_packer_2', 'power_unpacker_2'],
      energyLevel: 2,
    }),
    desc: '东陆 T3：电池组 II、打包机 II 等能源升级。',
  });
  defineNode({
    id: 'east_t3_drone_swarm',
    name: '无人机蜂群',
    tier: 3,
    culture: 'east',
    category: 'ship',
    column: 'military',
    prereqNodes: T2_ALL.slice(),
    requiresBuildings: ['assembler'],
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    unlocks: unlock({
      hulls: ['hull_t3_cn'],
      modules: ['module_pulse_cannon', 'module_swarm_drone_bay', 'module_point_defense_pulse'],
      buildings: ['basic_turret_2', 'barrier_tower_2'],
      towerTiers: { basic_turret: 2, barrier_tower: 2 },
      towerTier: 2,
    }),
    desc: '解锁蜂群护卫舰、脉冲炮、蜂群无人机舱、近防脉冲；塔体 II。',
  });
  defineNode({
    id: 'east_t3_deep_scan',
    name: '深空扫描',
    tier: 3,
    culture: 'east',
    category: 'explore',
    column: 'explore',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    unlocks: unlock({
      buildings: ['research_station_3', 'deep_space_scan_array'],
      recipes: ['research_data_3'],
      researchStationLevel: 3,
    }),
    desc: '解锁研究站 III、研究数据 III、深空扫描阵列。',
  });
  defineNode({
    id: 'east_t3_mass_production',
    name: '量产工艺',
    tier: 3,
    culture: 'east',
    category: 'faction',
    column: 'faction',
    prereqNodes: T2_ALL.slice(),
    requiresBuildings: ['assembler'],
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    unlocks: unlock({
      buildings: ['assembler_2'],
      recipes: ['hive_core'],
      assemblerLevel: 2,
    }),
    desc: '解锁东陆唯一中间品「蜂群核心」与装配厂 II。',
  });

  // —— 东陆 T4 ——
  defineNode({
    id: 'east_t4_scaled_energy',
    name: '规模化能源',
    tier: 4,
    culture: 'east',
    category: 'industry',
    column: 'industry',
    prereqNodes: ['east_t3_deep_scan', 'east_t3_efficient_energy'],
    dataLevel: 3,
    dataCount: 2,
    seconds: 30,
    power: 400,
    unlocks: unlock({
      buildings: ['battery_bank_3', 'power_packer_3', 'power_unpacker_3'],
      energyLevel: 3,
    }),
    desc: '东陆 T4：电池组 III、打包机 III 等。',
  });
  defineNode({
    id: 'east_t4_swarm_carrier',
    name: '蜂群母舰',
    tier: 4,
    culture: 'east',
    category: 'ship',
    column: 'military',
    prereqNodes: ['east_t3_deep_scan', 'east_t3_drone_swarm'],
    requiresBuildings: ['assembler'],
    dataLevel: 3,
    dataCount: 2,
    seconds: 30,
    power: 400,
    unlocks: unlock({
      hulls: ['hull_t4_cn'],
      modules: ['module_pulse_cannon_heavy', 'module_drone_bay_hive', 'module_shield_swarm', 'module_engine_advanced'],
      buildings: ['basic_turret_3', 'barrier_tower_3'],
      towerTiers: { basic_turret: 3, barrier_tower: 3 },
      towerTier: 3,
    }),
    desc: '解锁蜂群巡洋舰、重型脉冲炮、母巢无人机舱、蜂群护盾、先进引擎；塔体 III。',
  });
  defineNode({
    id: 'east_t4_deep_network',
    name: '深空网络',
    tier: 4,
    culture: 'east',
    category: 'explore',
    column: 'explore',
    prereqNodes: ['east_t3_deep_scan'],
    dataLevel: 3,
    dataCount: 2,
    seconds: 30,
    power: 400,
    unlocks: unlock({
      buildings: ['research_station_4', 'deep_space_beacon', 'comm_station'],
      recipes: ['research_data_4'],
      researchStationLevel: 4,
    }),
    desc: '解锁研究站 IV、研究数据 IV、深空信标；并解锁通讯站（外交/贸易页面需要）。',
  });
  defineNode({
    id: 'east_t4_smart_swarm',
    name: '智能蜂群',
    tier: 4,
    culture: 'east',
    category: 'faction',
    column: 'faction',
    prereqNodes: ['east_t3_deep_scan', 'east_t3_mass_production'],
    requiresBuildings: ['assembler'],
    dataLevel: 3,
    dataCount: 2,
    seconds: 30,
    power: 400,
    unlocks: unlock({
      recipes: ['hive_matrix', 'auto_swarm_module'],
    }),
    desc: '解锁东陆 T4 唯一中间品「蜂巢矩阵」与自动蜂群模块。',
  });

  // —— 东陆 T5 ——
  defineNode({
    id: 'east_t5_planetary_industry',
    name: '行星工业',
    tier: 5,
    culture: 'east',
    category: 'industry',
    column: 'industry',
    prereqNodes: ['east_t4_deep_network', 'east_t4_scaled_energy'],
    dataLevel: 4,
    dataCount: 3,
    seconds: 45,
    power: 800,
    unlocks: unlock({
      victoryProjects: ['ring_megastructure'],
    }),
    desc: '解锁工业胜利项目「星环巨构」。',
  });
  defineNode({
    id: 'east_t5_swarm_flagship',
    name: '蜂群旗舰',
    tier: 5,
    culture: 'east',
    category: 'ship',
    column: 'military',
    prereqNodes: ['east_t4_deep_network', 'east_t4_swarm_carrier'],
    requiresBuildings: ['assembler'],
    dataLevel: 4,
    dataCount: 3,
    seconds: 45,
    power: 800,
    unlocks: unlock({
      hulls: ['hull_t5_cn'],
      modules: ['module_heavy_swarm_cannon', 'module_ultimate_swarm_bay', 'module_swarm_heavy_shield'],
      buildings: ['basic_turret_4', 'barrier_tower_4'],
      towerTiers: { basic_turret: 4, barrier_tower: 4 },
      towerTier: 4,
    }),
    desc: '解锁蜂群旗舰、重型蜂群炮、终极蜂群舱、蜂群重盾；塔体 IV。',
  });
  defineNode({
    id: 'east_t5_database_interface',
    name: '数据库接口',
    tier: 5,
    culture: 'east',
    category: 'explore',
    column: 'explore',
    prereqNodes: ['east_t4_deep_network'],
    dataLevel: 4,
    dataCount: 3,
    seconds: 45,
    power: 800,
    unlocks: unlock({
      buildings: ['research_station_5', 'database_terminal'],
      recipes: ['research_data_5'],
      researchStationLevel: 5,
      victoryProjects: ['human_database_repair'],
    }),
    desc: '解锁研究站 V、研究数据 V、探索胜利项目「人类数据库修复」与数据库修复终端。',
  });
  defineNode({
    id: 'east_t5_ultimate_mass_production',
    name: '终极量产',
    tier: 5,
    culture: 'east',
    category: 'faction',
    column: 'faction',
    prereqNodes: ['east_t4_deep_network', 'east_t4_smart_swarm'],
    requiresBuildings: ['assembler'],
    dataLevel: 4,
    dataCount: 3,
    seconds: 45,
    power: 800,
    unlocks: unlock({
      recipes: ['hive_singularity', 'ultimate_mass_production_module'],
    }),
    desc: '解锁东陆 T5 唯一中间品「蜂群奇点」与终极量产模块。',
  });

  // —— 西环 T3 ——
  defineNode({
    id: 'west_t3_precision_manufacturing',
    name: '精密制造',
    tier: 3,
    culture: 'west',
    category: 'industry',
    column: 'industry',
    prereqNodes: T2_ALL.slice(),
    requiresBuildings: ['assembler'],
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    unlocks: unlock({
      buildings: ['assembler_2', 'refinery_2'],
      assemblerLevel: 2,
      refineryLevel: 2,
    }),
    desc: '解锁装配厂 II、精炼炉 II。',
  });
  defineNode({
    id: 'west_t3_precision_weapons_shields',
    name: '精准武器与护盾',
    tier: 3,
    culture: 'west',
    category: 'ship',
    column: 'military',
    prereqNodes: T2_ALL.slice(),
    requiresBuildings: ['assembler'],
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    unlocks: unlock({
      hulls: ['hull_t3_us'],
      modules: ['module_railgun_precision', 'module_point_defense_laser', 'module_shield_deflector'],
      buildings: ['basic_turret_2', 'barrier_tower_2'],
      towerTiers: { basic_turret: 2, barrier_tower: 2 },
      towerTier: 2,
    }),
    desc: '解锁模块护卫舰、精准轨道炮、点防激光、偏导护盾；塔体 II。',
  });
  defineNode({
    id: 'west_t3_info_network',
    name: '信息网络',
    tier: 3,
    culture: 'west',
    category: 'explore',
    column: 'explore',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    unlocks: unlock({
      buildings: ['research_station_3', 'quantum_sensor'],
      recipes: ['research_data_3'],
      researchStationLevel: 3,
    }),
    desc: '解锁研究站 III、研究数据 III、量子传感器。',
  });
  defineNode({
    id: 'west_t3_modular_design',
    name: '模块化设计',
    tier: 3,
    culture: 'west',
    category: 'faction',
    column: 'faction',
    prereqNodes: T2_ALL.slice(),
    requiresBuildings: ['assembler'],
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    unlocks: unlock({
      recipes: ['precision_component', 'module_adapter'],
    }),
    desc: '解锁西环唯一中间品「精密元件」与模块适配器。',
  });

  // —— 西环 T4 ——
  defineNode({
    id: 'west_t4_advanced_manufacturing',
    name: '先进制造',
    tier: 4,
    culture: 'west',
    category: 'industry',
    column: 'industry',
    prereqNodes: ['west_t3_info_network', 'west_t3_precision_manufacturing'],
    requiresBuildings: ['assembler'],
    dataLevel: 3,
    dataCount: 2,
    seconds: 30,
    power: 400,
    unlocks: unlock({
      buildings: ['assembler_3', 'refinery_3'],
      assemblerLevel: 3,
      refineryLevel: 3,
    }),
    desc: '解锁装配厂 III、精炼炉 III。',
  });
  defineNode({
    id: 'west_t4_elite_ships',
    name: '精英舰',
    tier: 4,
    culture: 'west',
    category: 'ship',
    column: 'military',
    prereqNodes: ['west_t3_info_network', 'west_t3_precision_weapons_shields'],
    requiresBuildings: ['assembler'],
    dataLevel: 3,
    dataCount: 2,
    seconds: 30,
    power: 400,
    unlocks: unlock({
      hulls: ['hull_t4_us'],
      modules: ['module_high_energy_cannon', 'module_composite_shield', 'module_engine_advanced'],
      buildings: ['basic_turret_3', 'barrier_tower_3'],
      towerTiers: { basic_turret: 3, barrier_tower: 3 },
      towerTier: 3,
    }),
    desc: '解锁精英巡洋舰、高能精准炮、复合护盾、先进引擎；塔体 III。',
  });
  defineNode({
    id: 'west_t4_deep_observation',
    name: '深空观测网',
    tier: 4,
    culture: 'west',
    category: 'explore',
    column: 'explore',
    prereqNodes: ['west_t3_info_network'],
    dataLevel: 3,
    dataCount: 2,
    seconds: 30,
    power: 400,
    unlocks: unlock({
      buildings: ['research_station_4', 'quantum_observation_array', 'comm_station'],
      recipes: ['research_data_4'],
      researchStationLevel: 4,
    }),
    desc: '解锁研究站 IV、研究数据 IV、量子观测阵列；并解锁通讯站（外交/贸易页面需要）。',
  });
  defineNode({
    id: 'west_t4_adaptive_modules',
    name: '自适应模块',
    tier: 4,
    culture: 'west',
    category: 'faction',
    column: 'faction',
    prereqNodes: ['west_t3_info_network', 'west_t3_modular_design'],
    requiresBuildings: ['assembler'],
    dataLevel: 3,
    dataCount: 2,
    seconds: 30,
    power: 400,
    unlocks: unlock({
      recipes: ['quantum_processor', 'adaptive_module'],
    }),
    desc: '解锁西环 T4 唯一中间品「量子处理器」与自适应模块。',
  });

  // —— 西环 T5 ——
  defineNode({
    id: 'west_t5_ultimate_engineering',
    name: '终极工程',
    tier: 5,
    culture: 'west',
    category: 'industry',
    column: 'industry',
    prereqNodes: ['west_t4_deep_observation', 'west_t4_advanced_manufacturing'],
    dataLevel: 4,
    dataCount: 3,
    seconds: 45,
    power: 800,
    unlocks: unlock({
      victoryProjects: ['ring_megastructure'],
    }),
    desc: '解锁工业胜利项目「星环巨构」。',
  });
  defineNode({
    id: 'west_t5_elite_flagship',
    name: '精英旗舰',
    tier: 5,
    culture: 'west',
    category: 'ship',
    column: 'military',
    prereqNodes: ['west_t4_deep_observation', 'west_t4_elite_ships'],
    requiresBuildings: ['assembler'],
    dataLevel: 4,
    dataCount: 3,
    seconds: 45,
    power: 800,
    unlocks: unlock({
      hulls: ['hull_t5_us'],
      modules: ['module_railgun_ultimate', 'module_quantum_shield'],
      buildings: ['basic_turret_4', 'barrier_tower_4'],
      towerTiers: { basic_turret: 4, barrier_tower: 4 },
      towerTier: 4,
    }),
    desc: '解锁精英旗舰、终极轨道炮、量子护盾；塔体 IV。',
  });
  defineNode({
    id: 'west_t5_cognitive_network',
    name: '认知网络',
    tier: 5,
    culture: 'west',
    category: 'explore',
    column: 'explore',
    prereqNodes: ['west_t4_deep_observation'],
    dataLevel: 4,
    dataCount: 3,
    seconds: 45,
    power: 800,
    unlocks: unlock({
      buildings: ['research_station_5', 'database_terminal'],
      recipes: ['research_data_5'],
      researchStationLevel: 5,
      victoryProjects: ['human_database_repair'],
    }),
    desc: '解锁研究站 V、研究数据 V、探索胜利项目「人类数据库修复」与数据库修复终端。',
  });
  defineNode({
    id: 'west_t5_quantum_modules',
    name: '量子模块',
    tier: 5,
    culture: 'west',
    category: 'faction',
    column: 'faction',
    prereqNodes: ['west_t4_deep_observation', 'west_t4_adaptive_modules'],
    requiresBuildings: ['assembler'],
    dataLevel: 4,
    dataCount: 3,
    seconds: 45,
    power: 800,
    unlocks: unlock({
      recipes: ['adaptive_shield_core', 'ultimate_module'],
    }),
    desc: '解锁西环 T5 唯一中间品「自适应护盾核心」与终极模块。',
  });

  // —— 8 个 AI 娘的 T3 专长节点（不占文化主干四个节点） ——
  defineNode({
    id: 't3_specialty_deepseek_open_workshop',
    name: '开源工坊',
    tier: 3,
    culture: 'east',
    leaderId: 'deepseek',
    category: 'specialty',
    column: 'specialty',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    effects: { research_data_output_bonus: 0.25 },
    desc: 'DeepSeek 专长：研究数据产出 +25%。',
  });
  defineNode({
    id: 't3_specialty_qwen_parallel_assembly',
    name: '并行装配',
    tier: 3,
    culture: 'east',
    leaderId: 'qwen',
    category: 'specialty',
    column: 'specialty',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    effects: { assembler_output_bonus: 0.25 },
    desc: 'Qwen 专长：装配厂产出 +25%。',
  });
  defineNode({
    id: 't3_specialty_kimi_deep_mapping',
    name: '深空测绘',
    tier: 3,
    culture: 'east',
    leaderId: 'kimi',
    category: 'specialty',
    column: 'specialty',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    effects: { scan_range_bonus: 0.5 },
    desc: 'Kimi 专长：扫描范围 +50%。',
  });
  defineNode({
    id: 't3_specialty_glm_scheduling_algorithm',
    name: '调度算法',
    tier: 3,
    culture: 'east',
    leaderId: 'glm',
    category: 'specialty',
    column: 'specialty',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    effects: { storage_bonus: 0.25 },
    desc: 'GLM 专长：仓储容量 +25%。',
  });
  defineNode({
    id: 't3_specialty_gpt_toolchain',
    name: '工具链',
    tier: 3,
    culture: 'west',
    leaderId: 'gpt',
    category: 'specialty',
    column: 'specialty',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    effects: { build_time_reduction: 0.2 },
    desc: 'GPT 专长：建造/模块组装时间 -20%。',
  });
  defineNode({
    id: 't3_specialty_claude_defense_protocol',
    name: '防御协议',
    tier: 3,
    culture: 'west',
    leaderId: 'claude',
    category: 'specialty',
    column: 'specialty',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    effects: { shield_and_tower_bonus: 0.2 },
    desc: 'Claude 专长：护盾/防御塔效果 +20%。',
  });
  defineNode({
    id: 't3_specialty_gemini_multimodal_perception',
    name: '多模态感知',
    tier: 3,
    culture: 'west',
    leaderId: 'gemini',
    category: 'specialty',
    column: 'specialty',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    effects: { scan_resource_visibility: 1 },
    desc: 'Gemini 专长：扫描可显示资源类型。',
  });
  defineNode({
    id: 't3_specialty_grok_aggressive_design',
    name: '激进设计',
    tier: 3,
    culture: 'west',
    leaderId: 'grok',
    category: 'specialty',
    column: 'specialty',
    prereqNodes: T2_ALL.slice(),
    dataLevel: 2,
    dataCount: 2,
    seconds: 20,
    power: 200,
    effects: { weapon_damage_bonus: 0.15 },
    desc: 'Grok 专长：武器伤害 +15%。',
  });

  // —— 8 个 AI 娘的最终科技（3 × 研究数据 V + 120 秒；前置：本文化 T5 四节点 + 自己的 T3 专长） ——
  defineNode({
    id: 'final_deepseek_compute_tide',
    name: '算力潮汐',
    tier: 5,
    tierLabel: '最终',
    culture: 'east',
    leaderId: 'deepseek',
    category: 'final',
    column: 'final',
    prereqNodes: EAST_T5_ALL.concat(['t3_specialty_deepseek_open_workshop']),
    dataLevel: 5,
    dataCount: 3,
    seconds: 120,
    power: 1600,
    effects: { research_station_output_bonus: 0.5, research_time_reduction: 0.2 },
    desc: 'DeepSeek 最终科技：研究站产出 +50%，研究时间 -20%。',
  });
  defineNode({
    id: 'final_qwen_qianwen_matrix',
    name: '千问矩阵',
    tier: 5,
    tierLabel: '最终',
    culture: 'east',
    leaderId: 'qwen',
    category: 'final',
    column: 'final',
    prereqNodes: EAST_T5_ALL.concat(['t3_specialty_qwen_parallel_assembly']),
    dataLevel: 5,
    dataCount: 3,
    seconds: 120,
    power: 1600,
    effects: { assembler_parallel_bonus: 1 },
    desc: 'Qwen 最终科技：装配厂可并行多生产一组配方。',
  });
  defineNode({
    id: 'final_kimi_long_night_beacon',
    name: '长夜航标',
    tier: 5,
    tierLabel: '最终',
    culture: 'east',
    leaderId: 'kimi',
    category: 'final',
    column: 'final',
    prereqNodes: EAST_T5_ALL.concat(['t3_specialty_kimi_deep_mapping']),
    dataLevel: 5,
    dataCount: 3,
    seconds: 120,
    power: 1600,
    effects: { scan_range_bonus: 1.0, fuel_use_reduction: 0.2 },
    desc: 'Kimi 最终科技：扫描/探索范围 +100%，航行燃料 -20%。',
  });
  defineNode({
    id: 'final_glm_zhipu_deduction',
    name: '智谱推演',
    tier: 5,
    tierLabel: '最终',
    culture: 'east',
    leaderId: 'glm',
    category: 'final',
    column: 'final',
    prereqNodes: EAST_T5_ALL.concat(['t3_specialty_glm_scheduling_algorithm']),
    dataLevel: 5,
    dataCount: 3,
    seconds: 120,
    power: 1600,
    effects: { storage_bonus: 0.5, wormhole_freight_reduction: 0.25 },
    desc: 'GLM 最终科技：网络仓储 +50%，虫洞运费 -25%。',
  });
  defineNode({
    id: 'final_gpt_generative_line',
    name: '生成式产线',
    tier: 5,
    tierLabel: '最终',
    culture: 'west',
    leaderId: 'gpt',
    category: 'final',
    column: 'final',
    prereqNodes: WEST_T5_ALL.concat(['t3_specialty_gpt_toolchain']),
    dataLevel: 5,
    dataCount: 3,
    seconds: 120,
    power: 1600,
    effects: { module_production_parallel_bonus: 1, module_production_time_reduction: 0.5, hull_assembly_time_reduction: 0.5 },
    desc: 'GPT 最终科技：模块/船体生产并行度 +1，模块生产时间 -50%，船坞组装时间 -50%。',
  });
  defineNode({
    id: 'final_claude_charter_bulwark',
    name: '宪章壁垒',
    tier: 5,
    tierLabel: '最终',
    culture: 'west',
    leaderId: 'claude',
    category: 'final',
    column: 'final',
    prereqNodes: WEST_T5_ALL.concat(['t3_specialty_claude_defense_protocol']),
    dataLevel: 5,
    dataCount: 3,
    seconds: 120,
    power: 1600,
    effects: { shield_and_tower_bonus: 0.5 },
    desc: 'Claude 最终科技：护盾与防御塔效果 +50%。',
  });
  defineNode({
    id: 'final_gemini_multimodal_starmap',
    name: '多模态星图',
    tier: 5,
    tierLabel: '最终',
    culture: 'west',
    leaderId: 'gemini',
    category: 'final',
    column: 'final',
    prereqNodes: WEST_T5_ALL.concat(['t3_specialty_gemini_multimodal_perception']),
    dataLevel: 5,
    dataCount: 3,
    seconds: 120,
    power: 1600,
    effects: { scan_reveals_resources: 1, exploration_efficiency_bonus: 0.5 },
    desc: 'Gemini 最终科技：扫描直接显示资源/星球信息，探索效率大幅提升。',
  });
  defineNode({
    id: 'final_grok_star_killer',
    name: '歼星炮',
    tier: 5,
    tierLabel: '最终',
    culture: 'west',
    leaderId: 'grok',
    category: 'final',
    column: 'final',
    prereqNodes: WEST_T5_ALL.concat(['t3_specialty_grok_aggressive_design']),
    dataLevel: 5,
    dataCount: 3,
    seconds: 120,
    power: 1600,
    effects: { star_killer_cannon: 1 },
    unlocks: unlock({ special: ['star_killer_cannon'] }),
    desc: 'Grok 最终科技：解锁歼星炮（world/space 消费 special 标记），更容易征服。',
  });

  // 节点内 hulls/modules 与自身装配厂配方互为镜像：查询层会经 itemRecipe 互查，这里不做重复登记。
})();
