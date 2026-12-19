// R2 base · 内容与查询（生产/开局/建造/电力/自动循环 模块；加载顺序 0/4，建议顺序 content → start → power → auto，插在 js/99-boot.js 那一行之前）
// [模块职责] 只登记 R2 通用内容，并提供建筑/配方/解锁/前置的查询 API，不改任何 R1 既有文件与既有行。
//   - 物品（dss.item.register）：structure、electronics、research_data_1..5、hive_core、hive_matrix、hive_singularity、precision_component、quantum_processor、adaptive_shield_core
//   - 新建筑（dss.build.extend）：assembler、research_station、warehouse、shipyard、basic_turret、barrier_tower、comm_station、database_terminal
//     以及升级目标型（template:true，不可直接放置，只作 upgrade.to）：assembler_2/_3、research_station_2..5、warehouse_2/_3、shipyard_2/_3、
//     basic_turret_2..4、barrier_tower_2..4、battery_bank_2/_3、power_packer_2/_3、power_unpacker_2/_3、refinery_2/_3
//   - R1 既有建筑补属性（dss.build.set）：wormhole_core 基础算力 compute=100000、armor=800；各生产建筑 powerUse/powerCap/前置/升级；
//     battery_bank/power_packer/power_unpacker/refinery 升级链；未修舱段 buildHidden
//   - 配方：装配厂通用配方（结构件/电子件/阵营中间品）、研究站研究数据 I–V（按文化分 east/west 变体）、精炼炉升级型配方
// [公开 API（R2.base.*）]
//   内容查询：items()、item(id)、buildings(opts)、building(id)、buildingInfo(id, have?)、listBuildable(opts)、
//             isUnlocked(type)、isUpgradeUnlocked(type)、prereqMet(type, have?)、missingPrereq(type, have?)、blockedReasons(type)、
//             upgrade(addr, from)、place(block, type, x, y, opts)、nodeUnlocked(nodeId)、setUnlockOverride(type, nodes)、setUnlockOverrides(map)、
//             nodes（节点 ID 常量表）、initialItems、version
//   配方：registerRecipe(def)、recipe(key)、recipes(opts)、recipesFor(type, opts)、isRecipeUnlocked(keyOrDef)、
//         recipeOf(addrOrBuilding)、resolveRecipe(addrOrBuilding)、selectedRecipeKey(addrOrBuilding)、selectRecipe(addr, key)、
//         setRecipePreference(type, keys)、recipePreference(type)、recipeObject(key)、r1Recipe(def)、
//         researchLevel()、setResearchDataLevel(n)、setAllRecipe(type, key)、setResearchRecipe(key)
//   解锁口径：建筑 def 的 unlock（单节点）/ unlockAny（节点数组）走 R2.base.nodeUnlocked：
//     有 R2.tech.isUnlocked(nodeId) 时以它为准；没有 tech 时只有 t1_ 前缀的节点视为已掌握；没有任何 unlock 字段的建筑默认已解锁。
//     科技节点 ID 若与 tech 不同，由 lead/tech 调 R2.base.setUnlockOverride(type, 节点ID|节点数组|true|false) 映射。
//     R2.base.place 只检查模板/隐藏/前置建筑，不重复科技门禁（tech 会包裹 dss.build.place）；科技门禁由 listBuildable 的 unlocked 标志与 tech 自己负责。
//   升级：dss.drone.upgrade 保持 R1 行为；R2.base.upgrade(addr, from) 会先查 isUpgradeUnlocked(type)，UI 建议用它。
//   多配方：base 自己的 R2 配方表（键 = 配方 ID）；同时包裹 dss.recipe.register（本文件末尾安装）：
//     之后有人用 dss.recipe.register(id, def) 注册、且 id 不是建筑类型时，若 def 带 building/buildings/machine 字段，就并入 R2 多配方表；
//     若 id 是建筑类型（如 'assembler'），也镜像成一条该建筑的多配方。自动循环/recipeOf 会枚举 base R2 配方 + dss.recipe 里属于该建筑的条目。
//     建议 tech 用 R2.base.registerRecipe({ id, building:'assembler', in, out, mode, days|seconds, tokens, power, name, unlock })。
//   研究数据：研究站运行时读取 R2.tech.getSelectedResearchDataLevel()（缺失/不合用时默认 1），只生产选中等级的研究数据；
//     R2.base.researchLevel()/setResearchDataLevel(n) 在 tech 存在时委派给 tech，否则用 R2.base.state.researchLevel（随 r2_base 存档）。
// [依赖] 运行期用 dss.item、dss.build、dss.recipe、dss.drone（升级/操作包装）、dss.wormhole。载入期只登记与包装函数，不碰 document/window/localStorage。
// [保守缺省注释]
//   - 研究数据产出时间按设计为 10/15/20/30/60 秒（实机毫秒，暂停时不走）；其它装配配方设计未给时间，暂定 1–4 天计时作业。
//   - 装配厂/研究站/船坞/炮塔升级数值、仓库 II/III、船坞 II/III、电池/打包/解包/精炼炉 II/III 的耗电与造价均为保守拟值。
//   - 仓库/电池/打包/解包/精炼炉的建筑字段 powerUse 为 0（设计：电力设施不耗电；精炼炉按加工建筑记 150）；R1 基础采集/冶炼/无人机工厂/计算/扫描/采矿耗电为缺省拟值。
{
  globalThis.R2 = globalThis.R2 || {};
  R2.base = R2.base || {};

  R2.base.version = 2;

  /** 科技节点 ID（base 侧口径；tech 不同时用 setUnlockOverride 映射）。 */
  R2.base.nodes = {
    t1_energy_extraction: 't1_energy_extraction',
    t1_logistics_storage: 't1_logistics_storage',
    t1_basic_compute: 't1_basic_compute',
    t1_assembly_research: 't1_assembly_research',
    t2_shipyard_hull: 't2_shipyard_hull',
    t2_basic_turrets: 't2_basic_turrets',
    t2_research_station_ii: 't2_research_station_ii',
    t2_energy_storage: 't2_energy_storage',
    east_t3_efficient_energy: 'east_t3_efficient_energy',
    east_t3_drone_swarm: 'east_t3_drone_swarm',
    east_t3_deep_scan: 'east_t3_deep_scan',
    east_t3_mass_production: 'east_t3_mass_production',
    west_t3_precision_manufacturing: 'west_t3_precision_manufacturing',
    west_t3_precision_weapons_shields: 'west_t3_precision_weapons_shields',
    west_t3_info_network: 'west_t3_info_network',
    west_t3_modular_design: 'west_t3_modular_design',
    east_t4_scaled_energy: 'east_t4_scaled_energy',
    east_t4_swarm_carrier: 'east_t4_swarm_carrier',
    east_t4_deep_network: 'east_t4_deep_network',
    east_t4_smart_swarm: 'east_t4_smart_swarm',
    west_t4_advanced_manufacturing: 'west_t4_advanced_manufacturing',
    west_t4_elite_ships: 'west_t4_elite_ships',
    west_t4_deep_observation: 'west_t4_deep_observation',
    west_t4_adaptive_modules: 'west_t4_adaptive_modules',
    east_t5_planetary_industry: 'east_t5_planetary_industry',
    east_t5_swarm_flagship: 'east_t5_swarm_flagship',
    east_t5_database_interface: 'east_t5_database_interface',
    east_t5_ultimate_mass_production: 'east_t5_ultimate_mass_production',
    west_t5_ultimate_engineering: 'west_t5_ultimate_engineering',
    west_t5_elite_flagship: 'west_t5_elite_flagship',
    west_t5_cognitive_network: 'west_t5_cognitive_network',
    west_t5_quantum_modules: 'west_t5_quantum_modules',
  };

  /** 新开局物资（JS 侧只读常量；实际由 r2-base-start.js 在 newgame 后写入核心容器）。 */
  R2.base.initialItems = {
    metal: 100,
    ore: 50,
    energy_block: 5,
    cargo_drone: 4,
    work_drone: 16,
  };

  // —— 建筑零值表补充（R1 的 dss.build.field 对未入表键按 0 返回；字符串/数组/布尔字段先入表）——
  dss.build.zero.prereq = [];
  dss.build.zero.prereqAny = [];
  dss.build.zero.unlock = '';
  dss.build.zero.unlockAny = [];
  dss.build.zero.powerUse = 0;
  dss.build.zero.powerAlways = false;
  dss.build.zero.storage = 0;
  dss.build.zero.shield = 0;
  dss.build.zero.armor = 0;
  dss.build.zero.sharedShield = 0;
  dss.build.zero.weaponSlots = 0;
  dss.build.zero.defenseSlots = 0;
  dss.build.zero.shipyard = false;
  dss.build.zero.comm = false;
  dss.build.zero.databaseTerminal = false;
  dss.build.zero.databaseSlots = 0;
  dss.build.zero.turret = false;
  dss.build.zero.barrier = false;
  dss.build.zero.researchStation = false;
  dss.build.zero.buildHidden = false;
  dss.build.zero['upgrade.unlock'] = '';
  dss.build.zero['upgrade.unlockAny'] = [];
  dss.build.zero['upgrade.allowResize'] = false;

  /**
   * 写 R1 既有建筑的一个字段（载入期用）：先给初始副本补一个占位键，避免 dss.build.set 的“键在定义里没有”告警，
   * 再经官方 dss.build.set 写入真值并重算生效定义。只用于本文件对 R1 建筑的属性补全。
   * @param {string} type 建筑类型
   * @param {string} path 点路径
   * @param {any} value
   * @returns {void}
   */
  R2.base._setBuildField = function (type, path, value) {
    const init = dss.build.registry.get(type);
    if (init) {
      const segs = path.split('.');
      let obj = init;
      let changed = false;
      for (let i = 0; i < segs.length; i += 1) {
        const k = segs[i];
        const own = Object.prototype.hasOwnProperty.call(obj, k);
        if (!own) {
          dss.setOwn(obj, k, i === segs.length - 1 ? null : {});
          changed = true;
        } else if (i < segs.length - 1 && (obj[k] === null || typeof obj[k] !== 'object' || Array.isArray(obj[k]))) {
          dss.setOwn(obj, k, {});
          changed = true;
        }
        if (i < segs.length - 1) {
          obj = obj[k];
        }
      }
      if (changed) {
        dss.build.recompute(type);
      }
    }
    dss.build.set(type, path, value);
  };

  // ===================== 物品 =====================
  dss.item.register('structure', { name: '结构件', sprite: 'items/structure.png' });
  dss.item.register('electronics', { name: '电子件', sprite: 'items/electronics.png' });
  dss.item.register('research_data_1', { name: '研究数据 I', sprite: 'items/research_data.png' });
  dss.item.register('research_data_2', { name: '研究数据 II', sprite: 'items/research_data.png' });
  dss.item.register('research_data_3', { name: '研究数据 III', sprite: 'items/research_data.png' });
  dss.item.register('research_data_4', { name: '研究数据 IV', sprite: 'items/research_data.png' });
  dss.item.register('research_data_5', { name: '研究数据 V', sprite: 'items/research_data.png' });
  dss.item.register('hive_core', { name: '蜂群核心', sprite: 'items/hive_core.png' });
  dss.item.register('hive_matrix', { name: '蜂巢矩阵', sprite: 'items/hive_matrix.png' });
  dss.item.register('hive_singularity', { name: '蜂群奇点', sprite: 'items/hive_singularity.png' });
  dss.item.register('precision_component', { name: '精密元件', sprite: 'items/precision_component.png' });
  dss.item.register('quantum_processor', { name: '量子处理器', sprite: 'items/quantum_processor.png' });
  dss.item.register('adaptive_shield_core', { name: '自适应护盾核心', sprite: 'items/adaptive_shield_core.png' });

  // ===================== 新建筑（从 building_template 抄） =====================
  // 装配厂：3×2，金属 20，5 天，耗电 150，T1 基础装配与研究（前置 金属冶炼炉 + 无人机工厂/基础计算阵列 至少一座）
  dss.build.extend('building_template', 'assembler', {
    cat: 'processing',
    name: '装配厂',
    w: 3,
    h: 2,
    powerUse: 150,
    powerCap: 1000,
    cost: {
      metal: 20,
    },
    buildDays: 5,
    prereq: ['metal_smelter'],
    prereqAny: ['drone_factory', 'basic_compute_array'],
    upgrade: {
      cost: {
        metal: 30,
        structure: 6,
        electronics: 3,
      },
      tokens: 50000,
      days: 10,
      to: 'assembler_2',
      unlockAny: ['east_t3_mass_production', 'west_t3_precision_manufacturing'],
    },
  });
  dss.build.extend('assembler', 'assembler_2', {
    template: true,
    name: '装配厂 II',
    w: 3,
    h: 2,
    powerUse: 250,
    cost: {
      metal: 40,
      structure: 8,
      electronics: 4,
    },
    buildDays: 7,
    upgrade: {
      cost: {
        metal: 50,
        structure: 12,
        electronics: 6,
      },
      tokens: 120000,
      days: 15,
      to: 'assembler_3',
      unlockAny: ['west_t4_advanced_manufacturing'],
    },
  });
  dss.build.extend('assembler_2', 'assembler_3', {
    template: true,
    name: '装配厂 III',
    w: 3,
    h: 2,
    powerUse: 350,
    cost: {
      metal: 60,
      structure: 16,
      electronics: 8,
    },
    buildDays: 9,
    upgrade: null,
  });

  // 研究站 I：2×2，金属 20 + 结构件 2，5 天，耗电 200；升级消耗对应研究数据
  dss.build.extend('building_template', 'research_station', {
    cat: 'research',
    name: '研究站 I',
    w: 2,
    h: 2,
    powerUse: 200,
    powerCap: 1000,
    researchStation: true,
    cost: {
      metal: 20,
      structure: 2,
    },
    buildDays: 5,
    prereq: ['assembler'],
    upgrade: {
      cost: {
        metal: 30,
        structure: 4,
        electronics: 2,
        research_data_1: 2,
      },
      tokens: 50000,
      days: 10,
      to: 'research_station_2',
      unlock: 't2_research_station_ii',
    },
  });
  dss.build.extend('research_station', 'research_station_2', {
    template: true,
    name: '研究站 II',
    w: 2,
    h: 2,
    powerUse: 250,
    cost: {
      metal: 30,
      structure: 4,
      electronics: 2,
    },
    buildDays: 6,
    upgrade: {
      cost: {
        metal: 40,
        structure: 6,
        electronics: 4,
        research_data_2: 2,
      },
      tokens: 100000,
      days: 15,
      to: 'research_station_3',
      unlockAny: ['east_t3_deep_scan', 'west_t3_info_network'],
    },
  });
  dss.build.extend('research_station_2', 'research_station_3', {
    template: true,
    name: '研究站 III',
    w: 2,
    h: 2,
    powerUse: 300,
    cost: {
      metal: 40,
      structure: 6,
      electronics: 4,
    },
    buildDays: 7,
    upgrade: {
      cost: {
        metal: 50,
        structure: 8,
        electronics: 6,
        research_data_3: 2,
      },
      tokens: 200000,
      days: 20,
      to: 'research_station_4',
      unlockAny: ['east_t4_deep_network', 'west_t4_deep_observation'],
    },
  });
  dss.build.extend('research_station_3', 'research_station_4', {
    template: true,
    name: '研究站 IV',
    w: 2,
    h: 2,
    powerUse: 400,
    cost: {
      metal: 50,
      structure: 8,
      electronics: 6,
    },
    buildDays: 8,
    upgrade: {
      cost: {
        metal: 60,
        structure: 10,
        electronics: 8,
        research_data_4: 2,
      },
      tokens: 400000,
      days: 25,
      to: 'research_station_5',
      unlockAny: ['east_t5_database_interface', 'west_t5_cognitive_network'],
    },
  });
  dss.build.extend('research_station_4', 'research_station_5', {
    template: true,
    name: '研究站 V',
    w: 2,
    h: 2,
    powerUse: 600,
    cost: {
      metal: 60,
      structure: 10,
      electronics: 8,
    },
    buildDays: 10,
    upgrade: null,
  });

  // 仓库：2×2，金属 10，3 天，自带 20 格容器；升级扩容（allowResize 由本文件包裹 finishUpgrade 支持）
  dss.build.extend('building_template', 'warehouse', {
    cat: 'logistics',
    name: '仓库',
    w: 2,
    h: 2,
    slots: 20,
    storage: 20,
    powerUse: 0,
    cost: {
      metal: 10,
    },
    buildDays: 3,
    prereq: ['research_station'],
    upgrade: {
      cost: {
        metal: 20,
        structure: 2,
      },
      tokens: 20000,
      days: 5,
      to: 'warehouse_2',
      allowResize: true,
    },
  });
  dss.build.extend('warehouse', 'warehouse_2', {
    template: true,
    name: '仓库 II',
    w: 2,
    h: 2,
    slots: 40,
    storage: 40,
    cost: {
      metal: 20,
      structure: 2,
    },
    buildDays: 4,
    upgrade: {
      cost: {
        metal: 40,
        structure: 4,
        electronics: 1,
      },
      tokens: 40000,
      days: 7,
      to: 'warehouse_3',
      allowResize: true,
    },
  });
  dss.build.extend('warehouse_2', 'warehouse_3', {
    template: true,
    name: '仓库 III',
    w: 2,
    h: 2,
    slots: 80,
    storage: 80,
    cost: {
      metal: 40,
      structure: 4,
      electronics: 1,
    },
    buildDays: 5,
    upgrade: null,
  });

  // 船坞：4×3，金属 40 + 结构件 6 + 电子件 2，8 天，耗电 300，T2「船坞/第一艘船」节点解锁
  dss.build.extend('building_template', 'shipyard', {
    cat: 'transport',
    name: '船坞',
    w: 4,
    h: 3,
    powerUse: 300,
    powerCap: 2000,
    shipyard: true,
    cost: {
      metal: 40,
      structure: 6,
      electronics: 2,
    },
    buildDays: 8,
    unlock: 't2_shipyard_hull',
    prereq: ['assembler', 'research_station'],
    upgrade: {
      cost: {
        metal: 60,
        structure: 10,
        electronics: 6,
      },
      tokens: 80000,
      days: 12,
      to: 'shipyard_2',
    },
  });
  dss.build.extend('shipyard', 'shipyard_2', {
    template: true,
    name: '船坞 II',
    w: 4,
    h: 3,
    powerUse: 400,
    cost: {
      metal: 70,
      structure: 12,
      electronics: 8,
    },
    buildDays: 10,
    upgrade: {
      cost: {
        metal: 90,
        structure: 16,
        electronics: 10,
      },
      tokens: 160000,
      days: 16,
      to: 'shipyard_3',
    },
  });
  dss.build.extend('shipyard_2', 'shipyard_3', {
    template: true,
    name: '船坞 III',
    w: 4,
    h: 3,
    powerUse: 500,
    cost: {
      metal: 100,
      structure: 20,
      electronics: 12,
    },
    buildDays: 12,
    upgrade: null,
  });

  // 基础自动炮塔：1×1，金属 15 + 结构件 2，3 天，耗电 60；战斗数值见 design-v0.3 §4.2
  dss.build.extend('building_template', 'basic_turret', {
    cat: 'production',
    name: '基础自动炮塔',
    w: 1,
    h: 1,
    powerUse: 60,
    powerCap: 1000,
    powerAlways: true,
    turret: true,
    weaponSlots: 1,
    shield: 50,
    armor: 120,
    sharedShield: 20,
    cost: {
      metal: 15,
      structure: 2,
    },
    buildDays: 3,
    unlock: 't2_basic_turrets',
    prereq: ['assembler'],
    upgrade: {
      cost: {
        metal: 20,
        structure: 4,
        electronics: 2,
      },
      tokens: 30000,
      days: 5,
      to: 'basic_turret_2',
      unlockAny: ['east_t3_drone_swarm', 'west_t3_precision_weapons_shields'],
    },
  });
  dss.build.extend('basic_turret', 'basic_turret_2', {
    template: true,
    name: '基础自动炮塔 II',
    w: 1,
    h: 1,
    powerUse: 70,
    shield: 80,
    armor: 180,
    sharedShield: 30,
    cost: {
      metal: 25,
      structure: 5,
      electronics: 3,
    },
    buildDays: 4,
    upgrade: {
      cost: {
        metal: 30,
        structure: 6,
        electronics: 4,
      },
      tokens: 60000,
      days: 6,
      to: 'basic_turret_3',
      unlockAny: ['east_t4_swarm_carrier', 'west_t4_elite_ships'],
    },
  });
  dss.build.extend('basic_turret_2', 'basic_turret_3', {
    template: true,
    name: '基础自动炮塔 III',
    w: 1,
    h: 1,
    powerUse: 80,
    shield: 110,
    armor: 260,
    sharedShield: 45,
    cost: {
      metal: 35,
      structure: 8,
      electronics: 5,
    },
    buildDays: 5,
    upgrade: {
      cost: {
        metal: 40,
        structure: 10,
        electronics: 6,
      },
      tokens: 120000,
      days: 8,
      to: 'basic_turret_4',
      unlockAny: ['east_t5_swarm_flagship', 'west_t5_elite_flagship'],
    },
  });
  dss.build.extend('basic_turret_3', 'basic_turret_4', {
    template: true,
    name: '基础自动炮塔 IV',
    w: 1,
    h: 1,
    powerUse: 90,
    shield: 150,
    armor: 360,
    sharedShield: 60,
    cost: {
      metal: 50,
      structure: 12,
      electronics: 8,
    },
    buildDays: 6,
    upgrade: null,
  });

  // 基础屏障塔：2×2，金属 15 + 结构件 2 + 电子件 1，4 天，耗电 80
  dss.build.extend('building_template', 'barrier_tower', {
    cat: 'production',
    name: '基础屏障塔',
    w: 2,
    h: 2,
    powerUse: 80,
    powerCap: 1000,
    powerAlways: true,
    barrier: true,
    defenseSlots: 1,
    shield: 120,
    armor: 140,
    sharedShield: 80,
    cost: {
      metal: 15,
      structure: 2,
      electronics: 1,
    },
    buildDays: 4,
    unlock: 't2_basic_turrets',
    prereq: ['assembler'],
    upgrade: {
      cost: {
        metal: 20,
        structure: 4,
        electronics: 2,
      },
      tokens: 30000,
      days: 5,
      to: 'barrier_tower_2',
      unlockAny: ['east_t3_drone_swarm', 'west_t3_precision_weapons_shields'],
    },
  });
  dss.build.extend('barrier_tower', 'barrier_tower_2', {
    template: true,
    name: '基础屏障塔 II',
    w: 2,
    h: 2,
    powerUse: 100,
    shield: 180,
    armor: 210,
    sharedShield: 120,
    cost: {
      metal: 25,
      structure: 5,
      electronics: 3,
    },
    buildDays: 5,
    upgrade: {
      cost: {
        metal: 30,
        structure: 6,
        electronics: 4,
      },
      tokens: 60000,
      days: 6,
      to: 'barrier_tower_3',
      unlockAny: ['east_t4_swarm_carrier', 'west_t4_elite_ships'],
    },
  });
  dss.build.extend('barrier_tower_2', 'barrier_tower_3', {
    template: true,
    name: '基础屏障塔 III',
    w: 2,
    h: 2,
    powerUse: 120,
    shield: 250,
    armor: 300,
    sharedShield: 170,
    cost: {
      metal: 35,
      structure: 8,
      electronics: 5,
    },
    buildDays: 6,
    upgrade: {
      cost: {
        metal: 40,
        structure: 10,
        electronics: 6,
      },
      tokens: 120000,
      days: 8,
      to: 'barrier_tower_4',
      unlockAny: ['east_t5_swarm_flagship', 'west_t5_elite_flagship'],
    },
  });
  dss.build.extend('barrier_tower_3', 'barrier_tower_4', {
    template: true,
    name: '基础屏障塔 IV',
    w: 2,
    h: 2,
    powerUse: 140,
    shield: 340,
    armor: 420,
    sharedShield: 230,
    cost: {
      metal: 50,
      structure: 12,
      electronics: 8,
    },
    buildDays: 7,
    upgrade: null,
  });

  // 通讯站：2×2，T3 解锁（信息/扫描节点），常驻耗电 80；至少一座可打开外交/贸易（world 判定）
  dss.build.extend('building_template', 'comm_station', {
    cat: 'logistics',
    name: '通讯站',
    w: 2,
    h: 2,
    powerUse: 80,
    powerCap: 1000,
    powerAlways: true,
    comm: true,
    cost: {
      metal: 30,
      structure: 4,
      electronics: 3,
    },
    buildDays: 5,
    unlockAny: ['east_t3_deep_scan', 'west_t3_info_network'],
    prereq: ['assembler', 'research_station'],
  });

  // 数据库修复终端：2×2，T5 探索/科技节点解锁；自带 5 格容器存数据库核心（world 判定上限与倒计时）
  dss.build.extend('building_template', 'database_terminal', {
    cat: 'research',
    name: '数据库修复终端',
    w: 2,
    h: 2,
    slots: 5,
    databaseSlots: 5,
    powerUse: 200,
    powerCap: 2000,
    powerAlways: true,
    databaseTerminal: true,
    cost: {
      metal: 80,
      structure: 12,
      electronics: 10,
    },
    buildDays: 10,
    unlockAny: ['east_t5_database_interface', 'west_t5_cognitive_network'],
    prereq: ['research_station'],
  });

  // ===================== R1 既有建筑的属性补全（不新增/不改 R1 建筑 ID） =====================
  // 虫洞核心：基础算力容量 100000、基础消耗 0（load 未写按 0）、装甲 800（design-v0.3：核心纯装甲无盾）
  R2.base._setBuildField('wormhole_core', 'compute', 100000);
  R2.base._setBuildField('wormhole_core', 'armor', 800);

  // T1 建造前置链（design-v0.2 §2.2）：太阳能板 → 小行星捕获器/采矿机 → 金属冶炼炉 → 无人机工厂/计算阵列 → 装配厂 → 研究站 → 精炼炉/扫描阵列/仓库
  R2.base._setBuildField('asteroid_catcher', 'prereq', ['solar_panel']);
  R2.base._setBuildField('rock_miner', 'prereq', ['solar_panel']);
  R2.base._setBuildField('metal_smelter', 'prereq', ['solar_panel']);
  R2.base._setBuildField('metal_smelter', 'prereqAny', ['asteroid_catcher', 'rock_miner']);
  R2.base._setBuildField('drone_factory', 'prereq', ['metal_smelter']);
  R2.base._setBuildField('basic_compute_array', 'prereq', ['metal_smelter']);
  R2.base._setBuildField('basic_scan_array', 'prereq', ['research_station']);
  R2.base._setBuildField('refinery', 'prereq', ['research_station']);
  R2.base._setBuildField('laser_station', 'prereq', ['research_station']);
  R2.base._setBuildField('battery_bank', 'prereq', ['assembler']);
  R2.base._setBuildField('power_packer', 'prereq', ['assembler']);
  R2.base._setBuildField('power_unpacker', 'prereq', ['assembler']);

  // 月度耗电（design-notes 第 32 条：在运行就耗电、闲置不耗；核心/仓库/电力设施不耗电）——R1 无耗电值，以下为保守拟值
  R2.base._setBuildField('asteroid_catcher', 'powerUse', 80);
  R2.base._setBuildField('metal_smelter', 'powerUse', 100);
  R2.base._setBuildField('drone_factory', 'powerUse', 100);
  R2.base._setBuildField('basic_compute_array', 'powerUse', 100);
  R2.base._setBuildField('basic_scan_array', 'powerUse', 50);
  R2.base._setBuildField('rock_miner', 'powerUse', 50);
  R2.base._setBuildField('refinery', 'powerUse', 150);
  // 自带储电缓冲（1 个能量块＝1000 电的量级；供“先吃建筑自带储电”与 DS 娘手动充电）
  R2.base._setBuildField('asteroid_catcher', 'powerCap', 1000);
  R2.base._setBuildField('metal_smelter', 'powerCap', 1000);
  R2.base._setBuildField('drone_factory', 'powerCap', 1000);
  R2.base._setBuildField('basic_compute_array', 'powerCap', 1000);
  R2.base._setBuildField('basic_scan_array', 'powerCap', 1000);
  R2.base._setBuildField('rock_miner', 'powerCap', 1000);
  R2.base._setBuildField('refinery', 'powerCap', 1000);
  // 计算阵列与扫描阵列建成后常驻运行（不靠点机器），月度按 powerAlways 计耗电
  R2.base._setBuildField('basic_compute_array', 'powerAlways', true);
  R2.base._setBuildField('basic_scan_array', 'powerAlways', true);

  // T2 节点解锁（design-v0.2 §6）
  R2.base._setBuildField('battery_bank', 'unlock', 't2_energy_storage');
  R2.base._setBuildField('power_packer', 'unlock', 't2_energy_storage');
  R2.base._setBuildField('power_unpacker', 'unlock', 't2_energy_storage');

  // 电池组 / 打包机 / 解包机：设计造价补结构件；升级链 ID 对齐 lead 要求
  R2.base._setBuildField('battery_bank', 'cost.structure', 1);
  R2.base._setBuildField('power_packer', 'cost.structure', 2);
  R2.base._setBuildField('power_unpacker', 'cost.structure', 2);
  R2.base._setBuildField('battery_bank', 'upgrade', {
    cost: {
      metal: 20,
      structure: 4,
      electronics: 2,
    },
    tokens: 30000,
    days: 5,
    to: 'battery_bank_2',
    unlockAny: ['east_t3_efficient_energy'],
  });
  R2.base._setBuildField('power_packer', 'upgrade', {
    cost: {
      metal: 20,
      structure: 4,
      electronics: 2,
    },
    tokens: 30000,
    days: 5,
    to: 'power_packer_2',
    unlockAny: ['east_t3_efficient_energy'],
  });
  R2.base._setBuildField('power_unpacker', 'upgrade', {
    cost: {
      metal: 20,
      structure: 4,
      electronics: 2,
    },
    tokens: 30000,
    days: 5,
    to: 'power_unpacker_2',
    unlockAny: ['east_t3_efficient_energy'],
  });

  dss.build.extend('battery_bank', 'battery_bank_2', {
    template: true,
    name: '电池组 II',
    w: 2,
    h: 1,
    powerCap: 20000,
    powerUse: 0,
    cost: {
      metal: 15,
      structure: 2,
    },
    buildDays: 4,
    upgrade: {
      cost: {
        metal: 30,
        structure: 6,
        electronics: 4,
      },
      tokens: 60000,
      days: 8,
      to: 'battery_bank_3',
      unlockAny: ['east_t4_scaled_energy'],
    },
  });
  dss.build.extend('battery_bank_2', 'battery_bank_3', {
    template: true,
    name: '电池组 III',
    w: 2,
    h: 1,
    powerCap: 40000,
    powerUse: 0,
    cost: {
      metal: 25,
      structure: 4,
    },
    buildDays: 5,
    upgrade: null,
  });
  dss.build.extend('power_packer', 'power_packer_2', {
    template: true,
    name: '能量打包机 II',
    w: 2,
    h: 2,
    pack: 20,
    powerUse: 0,
    cost: {
      metal: 25,
      structure: 4,
    },
    buildDays: 6,
    upgrade: {
      cost: {
        metal: 35,
        structure: 8,
        electronics: 4,
      },
      tokens: 60000,
      days: 8,
      to: 'power_packer_3',
      unlockAny: ['east_t4_scaled_energy'],
    },
  });
  dss.build.extend('power_packer_2', 'power_packer_3', {
    template: true,
    name: '能量打包机 III',
    w: 2,
    h: 2,
    pack: 40,
    powerUse: 0,
    cost: {
      metal: 35,
      structure: 8,
    },
    buildDays: 7,
    upgrade: null,
  });
  dss.build.extend('power_unpacker', 'power_unpacker_2', {
    template: true,
    name: '能量解包机 II',
    w: 2,
    h: 2,
    unpack: 20,
    powerUse: 0,
    cost: {
      metal: 25,
      structure: 4,
    },
    buildDays: 6,
    upgrade: {
      cost: {
        metal: 35,
        structure: 8,
        electronics: 4,
      },
      tokens: 60000,
      days: 8,
      to: 'power_unpacker_3',
      unlockAny: ['east_t4_scaled_energy'],
    },
  });
  dss.build.extend('power_unpacker_2', 'power_unpacker_3', {
    template: true,
    name: '能量解包机 III',
    w: 2,
    h: 2,
    unpack: 40,
    powerUse: 0,
    cost: {
      metal: 35,
      structure: 8,
    },
    buildDays: 7,
    upgrade: null,
  });

  // 精炼炉升级链（西环 T3 精密制造 / T4 先进制造），沿用真空 + 低重力限制
  R2.base._setBuildField('refinery', 'upgrade', {
    cost: {
      metal: 20,
      structure: 4,
      electronics: 2,
    },
    tokens: 40000,
    days: 8,
    to: 'refinery_2',
    unlockAny: ['west_t3_precision_manufacturing'],
  });
  dss.build.extend('refinery', 'refinery_2', {
    template: true,
    name: '精炼炉 II',
    w: 2,
    h: 2,
    powerUse: 200,
    cost: {
      metal: 30,
      structure: 4,
      electronics: 2,
    },
    buildDays: 6,
    upgrade: {
      cost: {
        metal: 40,
        structure: 8,
        electronics: 4,
      },
      tokens: 80000,
      days: 10,
      to: 'refinery_3',
      unlockAny: ['west_t4_advanced_manufacturing'],
    },
  });
  dss.build.extend('refinery_2', 'refinery_3', {
    template: true,
    name: '精炼炉 III',
    w: 2,
    h: 2,
    powerUse: 250,
    cost: {
      metal: 50,
      structure: 10,
      electronics: 6,
    },
    buildDays: 8,
    upgrade: null,
  });

  // R1 未修舱段：保留在存档与开局里，但不进建造菜单（设计：只作既有未修舱段）
  R2.base._setBuildField('damaged_segment_h', 'buildHidden', true);
  R2.base._setBuildField('damaged_segment_v', 'buildHidden', true);

  // ===================== 配方 =====================
  R2.base.recipeTable = {};
  R2.base.recipeOrder = [];
  R2.base.recipePref = {};
  R2.base.unlockOverrides = R2.base.unlockOverrides || {};

  /** 捕获 R1 的配方登记入口：本文件自己的登记与多配方镜像都走它，避免被本文件末尾的包裹再镜像一次。 */
  const r1RecipeRegister = dss.recipe.register;

  /**
   * 把一条 R2 配方转换成 R1 dss.recipe 能接受的形式（mode 只认 month/timer）。
   * @param {any} r R2 配方（R2.base.recipeTable 里的条目）
   * @returns {{ name: string, mode: 'month'|'timer', days: number, tokens: number, in: any, out: any }}
   */
  R2.base.r1Recipe = function (r) {
    let days = 0;
    if (r.mode === 'timer') {
      days = r.days;
    } else if (r.mode === 'seconds') {
      const perDay = dss.cfg.msPerDay && dss.cfg.msPerDay[0] > 0 ? dss.cfg.msPerDay[0] : 30000;
      days = Math.max(1, Math.ceil((r.seconds * 1000) / perDay));
    }
    return {
      name: r.name,
      mode: r.mode === 'month' ? 'month' : 'timer',
      days,
      tokens: r.tokens,
      in: { ...r.in },
      out: { ...r.out },
    };
  };

  /**
   * 取一条 R2 配方的对外只读拷贝（含 key）。
   * @param {string} key 配方 ID
   * @returns {any | null}
   */
  R2.base.recipeObject = function (key) {
    const r = R2.base.recipeTable[key];
    if (!r) {
      return null;
    }
    return {
      key,
      id: r.id,
      name: r.name,
      buildings: r.buildings.slice(),
      in: { ...r.in },
      out: { ...r.out },
      mode: r.mode,
      days: r.days,
      seconds: r.seconds,
      tokens: r.tokens,
      power: r.power,
      unlock: r.unlock,
      unlockAny: r.unlockAny.slice(),
      prereq: r.prereq.slice(),
      researchLevel: r.researchLevel,
    };
  };

  /**
   * 配方信息（给 UI/tech 枚举）。
   * @param {string} key
   * @returns {any | null}
   */
  R2.base.recipeInfo = function (key) {
    const r = R2.base.recipeTable[key];
    if (!r) {
      return null;
    }
    return {
      key,
      id: r.id,
      name: r.name,
      source: 'r2',
      buildings: r.buildings.slice(),
      in: { ...r.in },
      out: { ...r.out },
      mode: r.mode,
      days: r.days,
      seconds: r.seconds,
      tokens: r.tokens,
      power: r.power,
      unlock: r.unlock,
      unlockAny: r.unlockAny.slice(),
      unlocked: R2.base.isRecipeUnlocked(r),
      prereq: r.prereq.slice(),
      researchLevel: r.researchLevel,
    };
  };

  /**
   * 登记/覆盖一条 R2 多配方（载入期与运行期都可用；运行期供 tech 追加船体/模块等配方）。
   * 同 ID 再登记＝覆盖；首次登记的配方会兜底写入 dss.recipe 对应建筑类型的单配方槽（若该槽还空着）。
   * @param {{ id: string, building: string|string[], in?: any, out?: any, mode?: 'month'|'timer'|'seconds', days?: number, seconds?: number, tokens?: number, power?: number, name?: string, unlock?: string, unlockAny?: string[], prereq?: string[], researchLevel?: number }} def
   * @returns {any} 配方信息
   */
  R2.base.registerRecipe = function (def) {
    if (def === null || typeof def !== 'object' || Array.isArray(def)) {
      throw new TypeError('[R2.base] registerRecipe 的定义须为对象');
    }
    const id = def.id !== undefined ? def.id : def.key;
    if (typeof id !== 'string' || !dss.idPattern.test(id)) {
      throw new TypeError('[R2.base] 配方 ID 须为 snake_case：' + String(id));
    }
    const buildings = Array.isArray(def.building) ? def.building.slice() : [def.building];
    if (buildings.length === 0 || buildings.some((b) => typeof b !== 'string' || !dss.idPattern.test(b))) {
      throw new TypeError('[R2.base] 配方 ' + id + ' 的 building 须为建筑类型 ID 或 ID 数组');
    }
    const mode = def.mode === undefined ? 'timer' : def.mode;
    if (mode !== 'month' && mode !== 'timer' && mode !== 'seconds') {
      throw new TypeError('[R2.base] 配方 ' + id + ' 的 mode 须为 month/timer/seconds：' + String(mode));
    }
    const inItems = dss.item.demand(def.in || {});
    const outItems = dss.item.demand(def.out || {});
    const tokens = def.tokens === undefined ? 0 : def.tokens;
    if (!Number.isInteger(tokens) || tokens < 0) {
      throw new RangeError('[R2.base] 配方 ' + id + ' 的 tokens 须为非负整数');
    }
    const power = def.power === undefined ? 0 : def.power;
    if (typeof power !== 'number' || !Number.isFinite(power) || power < 0) {
      throw new RangeError('[R2.base] 配方 ' + id + ' 的 power 须为非负数');
    }
    const days = def.days === undefined ? 1 : def.days;
    if (mode === 'timer' && (typeof days !== 'number' || !Number.isFinite(days) || days <= 0)) {
      throw new RangeError('[R2.base] 配方 ' + id + ' 的 days 须为正数');
    }
    const seconds = def.seconds === undefined ? 0 : def.seconds;
    if (mode === 'seconds' && (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0)) {
      throw new RangeError('[R2.base] 配方 ' + id + ' 的 seconds 须为正数');
    }
    const unlock = typeof def.unlock === 'string' ? def.unlock : '';
    const unlockAny = Array.isArray(def.unlockAny) ? def.unlockAny.filter((n) => typeof n === 'string') : [];
    const prereq = Array.isArray(def.prereq) ? def.prereq.filter((n) => typeof n === 'string') : [];
    const researchLevel = Number.isInteger(def.researchLevel) ? def.researchLevel : 0;
    const stored = {
      id,
      name: typeof def.name === 'string' && def.name !== '' ? def.name : id,
      buildings,
      in: inItems,
      out: outItems,
      mode,
      days: mode === 'timer' ? days : 0,
      seconds: mode === 'seconds' ? seconds : 0,
      tokens,
      power,
      unlock,
      unlockAny,
      prereq,
      researchLevel,
    };
    if (!R2.base.recipeTable[id]) {
      R2.base.recipeOrder.push(id);
    }
    R2.base.recipeTable[id] = stored;
    for (const t of buildings) {
      if (!R2.base.recipePref[t]) {
        R2.base.recipePref[t] = [];
      }
      if (!R2.base.recipePref[t].includes(id)) {
        R2.base.recipePref[t].push(id);
      }
      if (!dss.recipe.has(t)) {
        r1RecipeRegister.call(dss.recipe, t, R2.base.r1Recipe(stored));
      }
    }
    return R2.base.recipeInfo(id);
  };

  /**
   * 配方是否已登记（R2 配方表）。
   * @param {string} key
   * @returns {boolean}
   */
  R2.base.recipe = function (key) {
    return R2.base.recipeTable[key] || null;
  };

  /**
   * 某建筑可用的全部配方（R2 表 + dss.recipe 里归属该建筑的外来条目），供 UI 枚举。
   * @param {string} type 建筑类型
   * @param {{ availableOnly?: boolean }} [opts]
   * @returns {any[]}
   */
  R2.base.recipesFor = function (type, opts) {
    const o = opts || {};
    const out = [];
    for (const key of R2.base.recipeOrder) {
      const r = R2.base.recipeTable[key];
      if (!r.buildings.includes(type)) {
        continue;
      }
      const info = R2.base.recipeInfo(key);
      if (o.availableOnly && !info.unlocked) {
        continue;
      }
      out.push(info);
    }
    for (const foreign of R2.base._foreignRecipes(type)) {
      const def = foreign.recipe;
      const info = {
        key: foreign.key,
        id: foreign.key,
        name: typeof def.name === 'string' && def.name ? def.name : foreign.key,
        source: 'dss.recipe',
        buildings: [type],
        in: { ...(def.in || {}) },
        out: { ...(def.out || {}) },
        mode: def.mode === 'month' ? 'month' : 'timer',
        days: def.days || 0,
        seconds: 0,
        tokens: def.tokens || 0,
        power: typeof def.power === 'number' ? def.power : 0,
        unlock: typeof def.unlock === 'string' ? def.unlock : '',
        unlockAny: Array.isArray(def.unlockAny) ? def.unlockAny.slice() : [],
        unlocked: R2.base._recipeUnlockedDef(def),
        prereq: Array.isArray(def.prereq) ? def.prereq.slice() : [],
        researchLevel: Number.isInteger(def.researchLevel) ? def.researchLevel : 0,
      };
      if (o.availableOnly && !info.unlocked) {
        continue;
      }
      out.push(info);
    }
    return out;
  };

  /**
   * 全部 R2 配方（可按建筑、是否解锁筛选）。
   * @param {{ building?: string, availableOnly?: boolean }} [opts]
   * @returns {any[]}
   */
  R2.base.recipes = function (opts) {
    const o = opts || {};
    const out = [];
    for (const key of R2.base.recipeOrder) {
      const r = R2.base.recipeTable[key];
      if (o.building && !r.buildings.includes(o.building)) {
        continue;
      }
      const info = R2.base.recipeInfo(key);
      if (o.availableOnly && !info.unlocked) {
        continue;
      }
      out.push(info);
    }
    return out;
  };

  /**
   * 某建筑类型当前的配方优先顺序（缺省选择）。
   * @param {string} type
   * @returns {string[]}
   */
  R2.base.recipePreference = function (type) {
    return (R2.base.recipePref[type] || []).slice();
  };

  /**
   * 改某建筑类型的配方优先顺序（tech/UI 可把船体模块配方排到前面）。
   * @param {string} type
   * @param {string[]} keys
   * @returns {void}
   */
  R2.base.setRecipePreference = function (type, keys) {
    if (typeof type !== 'string' || !Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) {
      throw new TypeError('[R2.base] setRecipePreference 须为 (建筑类型, 配方 ID 数组)');
    }
    R2.base.recipePref[type] = keys.slice();
  };

  /**
   * 一条 dss.recipe 外来配方的解锁判定：带 unlock/unlockAny 就读节点，否则视为可用。
   * @param {any} def
   * @returns {boolean}
   */
  R2.base._recipeUnlockedDef = function (def) {
    if (!def || typeof def !== 'object') {
      return true;
    }
    const one = typeof def.unlock === 'string' && def.unlock ? def.unlock : '';
    const any = Array.isArray(def.unlockAny) ? def.unlockAny : [];
    if (!one && any.length === 0) {
      return true;
    }
    if (one && R2.base.nodeUnlocked(one)) {
      return true;
    }
    return any.some((n) => R2.base.nodeUnlocked(n));
  };

  /**
   * 配方是否已解锁（可传配方 ID 或配方对象）。
   * @param {string|any} keyOrDef
   * @returns {boolean}
   */
  R2.base.isRecipeUnlocked = function (keyOrDef) {
    const r = typeof keyOrDef === 'string' ? R2.base.recipeTable[keyOrDef] || dss.recipe.get(keyOrDef) : keyOrDef;
    if (!r) {
      return false;
    }
    if (r.id !== undefined && Array.isArray(r.buildings)) {
      if (!r.unlock && (!r.unlockAny || r.unlockAny.length === 0)) {
        return true;
      }
      if (r.unlock && R2.base.nodeUnlocked(r.unlock)) {
        return true;
      }
      return (r.unlockAny || []).some((n) => R2.base.nodeUnlocked(n));
    }
    return R2.base._recipeUnlockedDef(r);
  };

  /**
   * dss.recipe 里归属于某建筑、但不在 R2 配方表里的条目（例如 tech 用 dss.recipe.register 注册的额外配方）。
   * @param {string} type
   * @returns {Array<{ key: string, recipe: any }>}
   */
  R2.base._foreignRecipes = function (type) {
    const out = [];
    const hasR2 = (R2.base.recipePref[type] || []).length > 0;
    for (const key of dss.recipe.ids()) {
      if (R2.base.recipeTable[key]) {
        continue;
      }
      const def = dss.recipe.get(key);
      if (!def) {
        continue;
      }
      let declared = null;
      if (Array.isArray(def.buildings)) {
        declared = def.buildings;
      } else if (Array.isArray(def.building)) {
        declared = def.building;
      } else if (typeof def.building === 'string') {
        declared = [def.building];
      } else if (typeof def.machine === 'string') {
        declared = [def.machine];
      }
      if (declared) {
        if (!declared.includes(type)) {
          continue;
        }
      } else if (key === type) {
        if (hasR2) {
          continue;
        }
      } else {
        continue;
      }
      out.push({ key, recipe: def });
    }
    return out;
  };

  /**
   * 按字符串键取一条对某建筑有效的配方（R2 表或 dss.recipe），并检查解锁。
   * @param {string} key
   * @param {string} type
   * @returns {{ key: string, recipe: any } | null}
   */
  R2.base._recipeByKey = function (key, type) {
    if (typeof key !== 'string' || key === '') {
      return null;
    }
    const r = R2.base.recipeTable[key];
    if (r) {
      if (!r.buildings.includes(type) || !R2.base.isRecipeUnlocked(r)) {
        return null;
      }
      return { key, recipe: R2.base.recipeObject(key) };
    }
    const def = dss.recipe.get(key);
    if (!def) {
      return null;
    }
    const foreign = R2.base._foreignRecipes(type);
    if (!foreign.some((f) => f.key === key)) {
      return null;
    }
    if (!R2.base._recipeUnlockedDef(def)) {
      return null;
    }
    return { key, recipe: def };
  };

  /**
   * 研究站按当前选中的研究数据等级挑配方（tech 的选择为权威，缺失默认 1）。
   * 选中等级的配方不被该建筑等级支持或未解锁时返回 null（研究站闲置，不偷产低等级数据）。
   * @param {any} b 建筑记录
   * @returns {any | null}
   */
  R2.base._researchRecipeFor = function (b) {
    const level = R2.base.researchLevel();
    const keys = [];
    for (const key of R2.base.recipeOrder) {
      const r = R2.base.recipeTable[key];
      if (r && r.researchLevel === level && r.buildings.includes(b.type) && R2.base.isRecipeUnlocked(r)) {
        keys.push(key);
      }
    }
    if (keys.length === 0) {
      return null;
    }
    if (keys.length === 1) {
      return R2.base.recipeObject(keys[0]);
    }
    const box = dss.drone && typeof dss.drone.coreBox === 'function' ? dss.drone.coreBox(b.block) : null;
    if (box) {
      for (const key of keys) {
        if (dss.item.has(box, R2.base.recipeTable[key].in)) {
          return R2.base.recipeObject(key);
        }
      }
    }
    return R2.base.recipeObject(keys[0]);
  };

  /**
   * 解析某建筑当前该用哪条配方（不看解锁时返回 null）。研究站走 tech 选择的研究数据等级。
   * @param {any} b 建筑记录（dss.build.get/list 给的对象）或地址
   * @returns {{ key: string, recipe: any } | null}
   */
  R2.base.resolveRecipe = function (bOrAddr) {
    let b = bOrAddr;
    if (b && typeof b.block === 'string' && Number.isInteger(b.x) && Number.isInteger(b.y) && b.type === undefined) {
      b = dss.build.get(bOrAddr);
    }
    if (!b || typeof b.type !== 'string' || !dss.build.known(b.type)) {
      return null;
    }
    const type = b.type;
    if (dss.build.field(type, 'researchStation')) {
      const r = R2.base._researchRecipeFor(b);
      return r ? { key: r.key, recipe: r } : null;
    }
    const selected = b.obj && typeof b.obj.r2Recipe === 'string' ? b.obj.r2Recipe : '';
    const picked = R2.base._recipeByKey(selected, type);
    if (picked) {
      return picked;
    }
    const pref = R2.base.recipePref[type] || [];
    for (const key of pref) {
      const hit = R2.base._recipeByKey(key, type);
      if (hit) {
        return hit;
      }
    }
    for (const foreign of R2.base._foreignRecipes(type)) {
      const hit = R2.base._recipeByKey(foreign.key, type);
      if (hit) {
        return hit;
      }
    }
    return null;
  };

  /**
   * 建筑当前生效的配方对象（R1 的 dss.job.startOn 能直接吃）；没有为 null。
   * 对 R1 机器（金属冶炼炉等没有 R2 配方表的类型）回退到 dss.recipe.of(type)。
   * @param {any} bOrAddr 建筑记录或地址
   * @returns {any | null}
   */
  R2.base.recipeOf = function (bOrAddr) {
    let b = bOrAddr;
    if (b && typeof b.block === 'string' && Number.isInteger(b.x) && Number.isInteger(b.y) && b.type === undefined) {
      b = dss.build.get(bOrAddr);
    }
    if (!b || typeof b.type !== 'string' || !dss.build.known(b.type)) {
      return null;
    }
    if (dss.build.field(b.type, 'researchStation')) {
      const r = R2.base._researchRecipeFor(b);
      return r;
    }
    const hit = R2.base.resolveRecipe(b);
    if (hit) {
      return hit.recipe;
    }
    if ((R2.base.recipePref[b.type] || []).length === 0) {
      const foreign = R2.base._foreignRecipes(b.type);
      if (foreign.length === 0) {
        const r1 = dss.recipe.of(b.type);
        return r1 || null;
      }
    }
    return null;
  };

  /**
   * 建筑当前选用的配方键（显式选择优先；没有显式选择回退到解析结果）。
   * @param {any} bOrAddr
   * @returns {string}
   */
  R2.base.selectedRecipeKey = function (bOrAddr) {
    let b = bOrAddr;
    if (b && typeof b.block === 'string' && Number.isInteger(b.x) && Number.isInteger(b.y) && b.type === undefined) {
      b = dss.build.get(bOrAddr);
    }
    if (!b || typeof b.type !== 'string') {
      return '';
    }
    if (dss.build.field(b.type, 'researchStation')) {
      const hit = R2.base.resolveRecipe(b);
      return hit ? hit.key : '';
    }
    if (b.obj && typeof b.obj.r2Recipe === 'string' && b.obj.r2Recipe) {
      return b.obj.r2Recipe;
    }
    const hit = R2.base.resolveRecipe(b);
    return hit ? hit.key : '';
  };

  /**
   * 给某座建筑选定配方。研究站类型例外：选择研究数据配方＝切换科技的研究数据等级（tech 的 setter 为权威）。
   * @param {{ block: string, x: number, y: number }} addr
   * @param {string | null} key 配方 ID；null/'' 清掉显式选择，回退到默认顺序
   * @returns {{ ok: true, key: string|null, level?: number } | { ok: false, reason: string }}
   */
  R2.base.selectRecipe = function (addr, key) {
    const b = dss.build.get(addr);
    if (!b || !dss.build.known(b.type)) {
      return { ok: false, reason: 'no_building' };
    }
    const type = b.type;
    if (key === null || key === undefined || key === '') {
      if (b.obj.r2Recipe !== undefined) {
        delete b.obj.r2Recipe;
      }
      return { ok: true, key: null };
    }
    if (dss.build.field(type, 'researchStation')) {
      const r = R2.base.recipeTable[key];
      if (!r || !r.buildings.includes(type)) {
        return { ok: false, reason: 'not_for_building' };
      }
      if (!(r.researchLevel >= 1 && r.researchLevel <= 5)) {
        return { ok: false, reason: 'not_research_data' };
      }
      if (!R2.base.isRecipeUnlocked(r)) {
        return { ok: false, reason: 'locked' };
      }
      R2.base.setResearchDataLevel(r.researchLevel);
      return { ok: true, key, level: r.researchLevel };
    }
    const tableRecipe = R2.base.recipeTable[key];
    if (tableRecipe) {
      if (!tableRecipe.buildings.includes(type)) {
        return { ok: false, reason: 'not_for_building' };
      }
      if (!R2.base.isRecipeUnlocked(tableRecipe)) {
        return { ok: false, reason: 'locked' };
      }
    } else {
      const def = dss.recipe.get(key);
      if (!def) {
        return { ok: false, reason: 'unknown_recipe' };
      }
      const foreign = R2.base._foreignRecipes(type);
      if (!foreign.some((f) => f.key === key)) {
        return { ok: false, reason: 'not_for_building' };
      }
      if (!R2.base._recipeUnlockedDef(def)) {
        return { ok: false, reason: 'locked' };
      }
    }
    b.obj.r2Recipe = key;
    return { ok: true, key };
  };

  /**
   * 给某建筑类型已建成的全部建筑设置同一配方（UI 批量切换用）。
   * @param {string} type 建筑类型
   * @param {string | null} key 配方 ID；null 清掉显式选择
   * @returns {{ ok: boolean, changed: Array<{ block: string, x: number, y: number }>, failed: Array<{ block: string, x: number, y: number, reason: string }> }}
   */
  R2.base.setAllRecipe = function (type, key) {
    const changed = [];
    const failed = [];
    for (const e of dss.build.list()) {
      if (e.type !== type) {
        continue;
      }
      const here = { block: e.block, x: e.x, y: e.y };
      if (!dss.build.isBuilt(here)) {
        continue;
      }
      const res = R2.base.selectRecipe(here, key);
      if (res.ok) {
        changed.push(here);
      } else {
        failed.push({ block: e.block, x: e.x, y: e.y, reason: res.reason });
      }
    }
    return { ok: failed.length === 0, changed, failed };
  };

  /**
   * 给全部已建成的研究站设置研究数据等级（等价于切换科技的研究数据选择）。
   * @param {number} level 1..5
   * @returns {{ ok: boolean, level: number, changed: Array<{ block: string, x: number, y: number }>, failed: Array<{ block: string, x: number, y: number, reason: string }> }}
   */
  R2.base.setResearchRecipe = function (level) {
    if (!Number.isInteger(level) || level < 1 || level > 5) {
      throw new RangeError('[R2.base] 研究数据等级须为 1..5：' + String(level));
    }
    R2.base.setResearchDataLevel(level);
    const changed = [];
    const failed = [];
    for (const e of dss.build.list()) {
      if (!dss.build.known(e.type) || !dss.build.field(e.type, 'researchStation')) {
        continue;
      }
      const here = { block: e.block, x: e.x, y: e.y };
      if (!dss.build.isBuilt(here)) {
        continue;
      }
      const keys = R2.base.recipeOrder.filter((k) => {
        const r = R2.base.recipeTable[k];
        return r && r.researchLevel === level && r.buildings.includes(e.type);
      });
      if (keys.length === 0) {
        failed.push({ block: e.block, x: e.x, y: e.y, reason: 'level_not_supported' });
      } else {
        changed.push(here);
      }
    }
    return { ok: failed.length === 0, level, changed, failed };
  };

  // ===================== 研究数据等级（委派 tech） =====================

  /**
   * 当前选中的研究数据等级（1..5）。有 R2.tech.getSelectedResearchDataLevel 时以它为准，缺失/不合法默认 1。
   * @returns {number}
   */
  R2.base.researchLevel = function () {
    try {
      if (typeof R2.tech !== 'undefined' && R2.tech && typeof R2.tech.getSelectedResearchDataLevel === 'function') {
        const n = Number(R2.tech.getSelectedResearchDataLevel());
        if (Number.isInteger(n) && n >= 1 && n <= 5) {
          return n;
        }
      }
    } catch (err) {
      console.error('[R2.base] 读取 R2.tech 的研究数据等级失败', err);
    }
    const s = R2.base.state && R2.base.state.researchLevel;
    return Number.isInteger(s) && s >= 1 && s <= 5 ? s : 1;
  };

  /**
   * 切换研究数据等级（1..5）。有 R2.tech.setResearchDataLevel 时委派给 tech，否则存 R2.base.state.researchLevel。
   * @param {number} n 1..5
   * @returns {number} 切换后读到的等级
   */
  R2.base.setResearchDataLevel = function (n) {
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      throw new RangeError('[R2.base] 研究数据等级须为 1..5：' + String(n));
    }
    try {
      if (typeof R2.tech !== 'undefined' && R2.tech && typeof R2.tech.setResearchDataLevel === 'function') {
        R2.tech.setResearchDataLevel(n);
        return R2.base.researchLevel();
      }
    } catch (err) {
      console.error('[R2.base] 调用 R2.tech.setResearchDataLevel 失败', err);
    }
    if (R2.base.state) {
      R2.base.state.researchLevel = n;
    }
    return n;
  };

  // ===================== 解锁 / 前置 / 查询 =====================

  /**
   * 某科技节点是否已掌握：有 R2.tech.isUnlocked 时以它为准；否则只有 t1_ 前缀视为已掌握。
   * @param {string} nodeId
   * @returns {boolean}
   */
  R2.base.nodeUnlocked = function (nodeId) {
    if (typeof nodeId !== 'string' || nodeId === '') {
      return false;
    }
    try {
      if (typeof R2.tech !== 'undefined' && R2.tech && typeof R2.tech.isUnlocked === 'function') {
        return !!R2.tech.isUnlocked(nodeId);
      }
    } catch (err) {
      console.error('[R2.base] 调用 R2.tech.isUnlocked 失败：' + nodeId, err);
    }
    return nodeId.indexOf('t1_') === 0;
  };

  /**
   * 运行时改写某建筑类型的解锁判定（tech 节点 ID 与 base 不一致时由 lead/tech 映射）。
   * @param {string} type 建筑类型
   * @param {string | string[] | true | false | null} nodes 节点 ID/数组；true＝强制已解锁，false＝强制未解锁，null/''＝删除覆盖
   * @returns {void}
   */
  R2.base.setUnlockOverride = function (type, nodes) {
    if (typeof type !== 'string' || type === '') {
      throw new TypeError('[R2.base] setUnlockOverride 的建筑类型须为非空字符串');
    }
    if (nodes === null || nodes === undefined || nodes === '') {
      delete R2.base.unlockOverrides[type];
      return;
    }
    if (nodes === true) {
      R2.base.unlockOverrides[type] = ['t1_forced_unlocked'];
      return;
    }
    if (nodes === false) {
      R2.base.unlockOverrides[type] = ['locked_by_override'];
      return;
    }
    if (Array.isArray(nodes)) {
      R2.base.unlockOverrides[type] = nodes.filter((x) => typeof x === 'string');
      return;
    }
    if (typeof nodes === 'string') {
      R2.base.unlockOverrides[type] = [nodes];
      return;
    }
    throw new TypeError('[R2.base] setUnlockOverride 的 nodes 须为节点 ID、节点数组、true/false 或 null');
  };

  /**
   * 批量设置解锁覆盖。
   * @param {Record<string, any>} map 建筑类型 → 节点 ID/数组/true/false/null
   * @returns {void}
   */
  R2.base.setUnlockOverrides = function (map) {
    if (map === null || typeof map !== 'object') {
      throw new TypeError('[R2.base] setUnlockOverrides 的参数须为对象');
    }
    for (const type of Object.keys(map)) {
      R2.base.setUnlockOverride(type, map[type]);
    }
  };

  /**
   * 建筑定义的解锁节点列表（含覆盖）。
   * @param {string} type
   * @returns {string[]}
   */
  R2.base._unlockNodesFor = function (type) {
    if (Array.isArray(R2.base.unlockOverrides[type])) {
      return R2.base.unlockOverrides[type].slice();
    }
    const nodes = [];
    const one = dss.build.field(type, 'unlock');
    if (typeof one === 'string' && one !== '') {
      nodes.push(one);
    }
    const any = dss.build.field(type, 'unlockAny');
    if (Array.isArray(any)) {
      for (const n of any) {
        nodes.push(n);
      }
    }
    return nodes;
  };

  /**
   * 建筑类型是否已解锁（节点判定；没有 unlock/unlockAny 字段的建筑默认已解锁）。
   * @param {string} type
   * @returns {boolean}
   */
  R2.base.isUnlocked = function (type) {
    if (!dss.build.known(type)) {
      return false;
    }
    const nodes = R2.base._unlockNodesFor(type);
    if (nodes.length === 0) {
      return true;
    }
    return nodes.some((n) => R2.base.nodeUnlocked(n));
  };

  /**
   * 某建筑类型的升级是否已解锁（看 upgrade.unlock / upgrade.unlockAny；没写＝已解锁）。
   * @param {string} type
   * @returns {boolean}
   */
  R2.base.isUpgradeUnlocked = function (type) {
    if (!dss.build.known(type) || dss.build.field(type, 'upgrade') === null) {
      return false;
    }
    const one = dss.build.field(type, 'upgrade.unlock');
    const any = dss.build.field(type, 'upgrade.unlockAny');
    const hasAny = Array.isArray(any) && any.length > 0;
    if ((typeof one !== 'string' || one === '') && !hasAny) {
      return true;
    }
    if (typeof one === 'string' && one !== '' && R2.base.nodeUnlocked(one)) {
      return true;
    }
    return hasAny && any.some((n) => R2.base.nodeUnlocked(n));
  };

  /**
   * 已建成建筑的类型集合（前置检查用；可传入复用）。
   * @returns {Record<string, boolean>}
   */
  R2.base._builtTypes = function () {
    const have = {};
    // 升级后的建筑（research_station_2..5、assembler_2/3、shipyard_2/3 等）仍应满足基础类型的前置；
    // 同层升级链的父类型由 upgrade.to 反查。
    const parentOf = {};
    for (const id of dss.build.ids()) {
      const to = dss.build.field(id, 'upgrade.to');
      if (typeof to === 'string' && to) {
        parentOf[to] = id;
      }
    }
    for (const e of dss.build.list()) {
      if (dss.build.isBuilt({ block: e.block, x: e.x, y: e.y })) {
        have[e.type] = true;
        let cur = e.type;
        let guard = 0;
        while (parentOf[cur] && guard < 20) {
          cur = parentOf[cur];
          have[cur] = true;
          guard += 1;
        }
      }
    }
    return have;
  };

  /**
   * 缺少的前置建筑：all＝prereq 里还没建成的；any＝prereqAny 一个都没建成时的整组。
   * @param {string} type
   * @param {Record<string, boolean>} [have] 已建成类型集合（省略则现算）
   * @returns {{ all: string[], any: string[] }}
   */
  R2.base.missingPrereq = function (type, have) {
    if (!dss.build.known(type)) {
      return { all: [], any: [] };
    }
    const built = have || R2.base._builtTypes();
    const all = dss.build.field(type, 'prereq').filter((t) => !built[t]);
    const anyList = dss.build.field(type, 'prereqAny');
    const any = anyList.length > 0 && !anyList.some((t) => built[t]) ? anyList.slice() : [];
    return { all, any };
  };

  /**
   * 前置建筑是否满足。
   * @param {string} type
   * @param {Record<string, boolean>} [have]
   * @returns {boolean}
   */
  R2.base.prereqMet = function (type, have) {
    const m = R2.base.missingPrereq(type, have);
    return m.all.length === 0 && m.any.length === 0;
  };

  /**
   * 建筑信息（UI 读取建筑卡用）。
   * @param {string} type
   * @param {Record<string, boolean>} [have] 已建成类型集合（批量查询时复用）
   * @returns {any | null}
   */
  R2.base.buildingInfo = function (type, have) {
    if (!dss.build.known(type)) {
      return null;
    }
    const f = (k) => dss.build.field(type, k);
    const missing = R2.base.missingPrereq(type, have);
    const template = !!f('template');
    const buildHidden = !!f('buildHidden');
    const unlocked = R2.base.isUnlocked(type);
    const prereqMet = missing.all.length === 0 && missing.any.length === 0;
    const reasons = [];
    if (template) {
      reasons.push('template');
    }
    if (buildHidden) {
      reasons.push('hidden');
    }
    if (!unlocked) {
      reasons.push('locked');
    }
    if (!prereqMet) {
      reasons.push('prereq');
    }
    const up = f('upgrade');
    let upgrade = null;
    if (up !== null && typeof up === 'object') {
      upgrade = {
        cost: dss.item.demand(f('upgrade.cost')),
        tokens: f('upgrade.tokens'),
        days: f('upgrade.days'),
        to: f('upgrade.to'),
        unlock: f('upgrade.unlock'),
        unlockAny: f('upgrade.unlockAny').slice(),
        allowResize: !!f('upgrade.allowResize'),
        unlocked: R2.base.isUpgradeUnlocked(type),
      };
    }
    return {
      id: type,
      name: f('name'),
      desc: f('desc'),
      cat: f('cat'),
      w: f('w'),
      h: f('h'),
      sprite: f('sprite'),
      cost: dss.item.demand(f('cost')),
      buildDays: f('buildDays'),
      tokens: f('tokens'),
      hp: f('hp'),
      wear: f('wear'),
      slots: f('slots'),
      powerUse: f('powerUse'),
      powerGen: f('powerGen'),
      powerCap: f('powerCap'),
      powerRange: f('powerRange'),
      powerAlways: !!f('powerAlways'),
      unlock: f('unlock'),
      unlockAny: f('unlockAny').slice(),
      unlockNodes: R2.base._unlockNodesFor(type),
      unlocked,
      prereq: f('prereq').slice(),
      prereqAny: f('prereqAny').slice(),
      prereqMet,
      missingPrereq: missing,
      template,
      buildHidden,
      buildable: reasons.length === 0,
      reasons,
      upgrade,
      storage: f('storage'),
      shield: f('shield'),
      armor: f('armor'),
      sharedShield: f('sharedShield'),
      weaponSlots: f('weaponSlots'),
      defenseSlots: f('defenseSlots'),
      shipyard: !!f('shipyard'),
      comm: !!f('comm'),
      databaseTerminal: !!f('databaseTerminal'),
      databaseSlots: f('databaseSlots'),
      turret: !!f('turret'),
      barrier: !!f('barrier'),
      scan: !!f('scan'),
      core: !!f('core'),
      researchStation: !!f('researchStation'),
    };
  };

  /**
   * 全部已登记建筑（默认不含 building_template；含升级目标型与未修舱段，供 UI/科技查询）。
   * @param {{ includeTemplate?: boolean }} [opts]
   * @returns {any[]}
   */
  R2.base.buildings = function (opts) {
    const o = opts || {};
    const have = R2.base._builtTypes();
    const out = [];
    for (const type of dss.build.ids()) {
      if (type === 'building_template' && !o.includeTemplate) {
        continue;
      }
      const info = R2.base.buildingInfo(type, have);
      if (info) {
        out.push(info);
      }
    }
    return out;
  };

  /**
   * 单个建筑信息。
   * @param {string} type
   * @returns {any | null}
   */
  R2.base.building = function (type) {
    return R2.base.buildingInfo(type);
  };

  /**
   * 建造菜单入口：默认只回可建的（非模板、非隐藏、已解锁、前置满足）。
   * @param {{ includeLocked?: boolean, includeTemplates?: boolean, includeHidden?: boolean }} [opts]
   * @returns {any[]}
   */
  R2.base.listBuildable = function (opts) {
    const o = opts || {};
    const have = R2.base._builtTypes();
    const out = [];
    for (const type of dss.build.ids()) {
      if (type === 'building_template') {
        if (!o.includeTemplates) {
          continue;
        }
      }
      const info = R2.base.buildingInfo(type, have);
      if (!info) {
        continue;
      }
      if (info.template && !o.includeTemplates) {
        continue;
      }
      if (info.buildHidden && !o.includeHidden) {
        continue;
      }
      if (!o.includeLocked && !info.buildable) {
        continue;
      }
      out.push(info);
    }
    return out;
  };

  /**
   * 某建筑的放置阻塞原因列表（空＝可建）。
   * @param {string} type
   * @returns {string[]}
   */
  R2.base.blockedReasons = function (type) {
    const info = R2.base.buildingInfo(type);
    return info ? info.reasons.slice() : ['unknown'];
  };

  /**
   * 便捷放置：只检查模板/隐藏/前置建筑（不重复科技门禁；tech 包裹的 dss.build.place 会做科技门禁）。
   * 其余检查与返回值同 dss.build.place。
   * @param {string} block
   * @param {string} type
   * @param {number} x
   * @param {number} y
   * @param {{ from?: { block: string, x: number, y: number }, free?: boolean, ignorePrereq?: boolean }} [opts]
   * @returns {any}
   */
  R2.base.place = function (block, type, x, y, opts) {
    const o = opts || {};
    if (!dss.build.known(type)) {
      return { ok: false, reason: 'unknown_type' };
    }
    if (dss.build.field(type, 'template')) {
      return dss.build.place(block, type, x, y, o);
    }
    if (dss.build.field(type, 'buildHidden')) {
      return { ok: false, reason: 'hidden' };
    }
    if (!o.ignorePrereq && !R2.base.prereqMet(type)) {
      return { ok: false, reason: 'prereq', prereq: R2.base.missingPrereq(type) };
    }
    const pass = {};
    for (const k of Object.keys(o)) {
      if (k !== 'ignorePrereq') {
        pass[k] = o[k];
      }
    }
    return dss.build.place(block, type, x, y, pass);
  };

  /**
   * 便捷升级：先查科技解锁（isUpgradeUnlocked），再调 dss.drone.upgrade。
   * 直接调 dss.drone.upgrade 仍保持 R1 原行为（不看科技解锁）。
   * @param {{ block: string, x: number, y: number }} addr
   * @param {{ block: string, x: number, y: number }} [from]
   * @returns {any}
   */
  R2.base.upgrade = function (addr, from) {
    const b = dss.drone.site(addr);
    if (!b) {
      return dss.drone.refusal('no_building');
    }
    if (dss.build.field(b.type, 'upgrade') !== null && !R2.base.isUpgradeUnlocked(b.type)) {
      return dss.drone.refusal('locked');
    }
    return dss.drone.upgrade(addr, from);
  };

  /**
   * 物品登记查询：全部物品信息。
   * @returns {Array<{ id: string, name: string, sprite: string, stack: number }>}
   */
  R2.base.items = function () {
    return dss.item.ids().map((id) => {
      const def = dss.item.get(id);
      return {
        id,
        name: def && typeof def.name === 'string' ? def.name : id,
        sprite: def && typeof def.sprite === 'string' ? def.sprite : '',
        stack: def ? def.stack : dss.cfg.stackMax,
      };
    });
  };

  /**
   * 单个物品信息。
   * @param {string} id
   * @returns {{ id: string, name: string, sprite: string, stack: number } | null}
   */
  R2.base.item = function (id) {
    const def = dss.item.get(id);
    if (!def) {
      return null;
    }
    return {
      id,
      name: typeof def.name === 'string' ? def.name : id,
      sprite: typeof def.sprite === 'string' ? def.sprite : '',
      stack: def.stack,
    };
  };

  // ===================== 仓库扩容型升级（R1 的 finishUpgrade / upgradeDays 要求 slots 不变，这里只对 allowResize 的升级放开） =====================
  (function () {
    const oldFinish = dss.build.finishUpgrade;
    dss.build.finishUpgrade = function (addr) {
      const g = dss.build.get(addr);
      if (!g || !dss.build.known(g.type) || dss.build.field(g.type, 'upgrade') === null || !dss.build.isBuilt(addr)) {
        return oldFinish.call(this, addr);
      }
      if (!dss.build.field(g.type, 'upgrade.allowResize')) {
        return oldFinish.call(this, addr);
      }
      const to = dss.build.field(g.type, 'upgrade.to');
      if (to === null) {
        return oldFinish.call(this, addr);
      }
      if (!dss.build.known(to)) {
        console.error('[R2.base] 升级的目标类型未登记：' + g.type + ' → ' + String(to));
        return false;
      }
      const dims = ['w', 'h'].every((k) => dss.build.field(to, k) === dss.build.field(g.type, k));
      if (!dims) {
        console.error('[R2.base] 升级的目标类型宽高不同：' + g.type + ' → ' + to);
        return false;
      }
      const from = g.type;
      const want = dss.build.field(to, 'slots');
      let nextInv = g.obj.inv;
      if (want > 0 && (!g.obj.inv || g.obj.inv.slots !== want)) {
        nextInv = dss.item.container(want);
        if (g.obj.inv) {
          const left = dss.item.addMany(nextInv, dss.item.contents(g.obj.inv));
          if (Object.keys(left).length > 0) {
            console.error('[R2.base] 升级扩容放不下原有物品：' + from + ' → ' + to);
            return false;
          }
        }
      }
      g.obj.type = to;
      g.obj.hp = dss.build.field(to, 'hp');
      dss.build.setStop(g, 'wear', false);
      if (nextInv !== g.obj.inv) {
        g.obj.inv = nextInv;
      }
      dss.emit('buildupgrade', { block: g.block, x: g.x, y: g.y, type: from, to });
      return true;
    };

    const oldUpgradeDays = dss.drone.upgradeDays;
    dss.drone.upgradeDays = function (type) {
      if (dss.build.field(type, 'upgrade') !== null && dss.build.field(type, 'upgrade.allowResize')) {
        const to = dss.build.field(type, 'upgrade.to');
        if (to) {
          const dims = ['w', 'h'].every((k) => dss.build.field(to, k) === dss.build.field(type, k));
          if (!dss.build.known(to) || !dims) {
            throw new Error('[dss.drone] 升级目标未登记或宽高与原建筑不同：' + type + ' → ' + String(to));
          }
        }
        const days = dss.build.field(type, 'upgrade.days');
        if (!Number.isInteger(days) || days < 1) {
          throw new RangeError('[dss.drone] upgrade.days 须为正整数：' + type);
        }
        return days;
      }
      return oldUpgradeDays.call(this, type);
    };
  })();

  // ===================== 配方登记 =====================
  // 装配厂通用配方（结构件/电子件/阵营中间品）
  R2.base.registerRecipe({ id: 'structure', name: '结构件', building: 'assembler', mode: 'timer', days: 1, tokens: 0, in: { metal: 2 }, out: { structure: 1 }, prereq: ['assembler'] });
  R2.base.registerRecipe({ id: 'electronics', name: '电子件', building: 'assembler', mode: 'timer', days: 1, tokens: 0, in: { metal: 1, energy_block: 1 }, out: { electronics: 1 }, unlock: 't2_energy_storage', prereq: ['assembler'] });
  R2.base.registerRecipe({ id: 'hive_core', name: '蜂群核心', building: 'assembler', mode: 'timer', days: 2, tokens: 0, in: { structure: 1, electronics: 1, energy_block: 1 }, out: { hive_core: 1 }, unlock: 'east_t3_mass_production', prereq: ['assembler'] });
  R2.base.registerRecipe({ id: 'hive_matrix', name: '蜂巢矩阵', building: 'assembler', mode: 'timer', days: 3, tokens: 0, in: { structure: 2, electronics: 2, hive_core: 1, energy_block: 1 }, out: { hive_matrix: 1 }, unlock: 'east_t4_smart_swarm', prereq: ['assembler'] });
  R2.base.registerRecipe({ id: 'hive_singularity', name: '蜂群奇点', building: 'assembler', mode: 'timer', days: 4, tokens: 0, in: { structure: 2, electronics: 3, hive_matrix: 1, hive_core: 1 }, out: { hive_singularity: 1 }, unlock: 'east_t5_ultimate_mass_production', prereq: ['assembler'] });
  R2.base.registerRecipe({ id: 'precision_component', name: '精密元件', building: 'assembler', mode: 'timer', days: 2, tokens: 0, in: { structure: 1, electronics: 1, rare_metal: 1 }, out: { precision_component: 1 }, unlock: 'west_t3_modular_design', prereq: ['assembler'] });
  R2.base.registerRecipe({ id: 'quantum_processor', name: '量子处理器', building: 'assembler', mode: 'timer', days: 3, tokens: 0, in: { structure: 2, electronics: 2, precision_component: 1, rare_metal: 1 }, out: { quantum_processor: 1 }, unlock: 'west_t4_adaptive_modules', prereq: ['assembler'] });
  R2.base.registerRecipe({ id: 'adaptive_shield_core', name: '自适应护盾核心', building: 'assembler', mode: 'timer', days: 4, tokens: 0, in: { structure: 2, electronics: 3, quantum_processor: 1, rare_metal: 2 }, out: { adaptive_shield_core: 1 }, unlock: 'west_t5_quantum_modules', prereq: ['assembler'] });
  // 精炼炉升级型共用配方（与 R1 精炼炉配方同值）
  R2.base.registerRecipe({ id: 'refinery_metal', name: '稀有金属精炼', building: ['refinery', 'refinery_2', 'refinery_3'], mode: 'timer', days: 3, tokens: 10000, in: { rare_ore: 4 }, out: { rare_metal: 1 } });

  // 研究数据 V → I：自高向低登记，使各研究站等级的默认优先顺序先高后低；等级由 tech 的选中研究数据决定，此处不设解锁门槛（门槛在建筑等级与中间品）
  R2.base.registerRecipe({ id: 'research_data_5_east', name: '研究数据 V（东陆）', building: ['research_station_5'], mode: 'seconds', seconds: 60, power: 1600, researchLevel: 5, in: { metal: 5, rare_metal: 4, hive_singularity: 1 }, out: { research_data_5: 1 }, prereq: ['research_station_5'] });
  R2.base.registerRecipe({ id: 'research_data_5_west', name: '研究数据 V（西环）', building: ['research_station_5'], mode: 'seconds', seconds: 60, power: 1600, researchLevel: 5, in: { metal: 5, rare_metal: 4, adaptive_shield_core: 1 }, out: { research_data_5: 1 }, prereq: ['research_station_5'] });
  R2.base.registerRecipe({ id: 'research_data_4_east', name: '研究数据 IV（东陆）', building: ['research_station_4', 'research_station_5'], mode: 'seconds', seconds: 30, power: 800, researchLevel: 4, in: { metal: 4, rare_metal: 3, hive_matrix: 1 }, out: { research_data_4: 1 }, prereq: ['research_station_4'] });
  R2.base.registerRecipe({ id: 'research_data_4_west', name: '研究数据 IV（西环）', building: ['research_station_4', 'research_station_5'], mode: 'seconds', seconds: 30, power: 800, researchLevel: 4, in: { metal: 4, rare_metal: 3, quantum_processor: 1 }, out: { research_data_4: 1 }, prereq: ['research_station_4'] });
  R2.base.registerRecipe({ id: 'research_data_3_east', name: '研究数据 III（东陆）', building: ['research_station_3', 'research_station_4', 'research_station_5'], mode: 'seconds', seconds: 20, power: 400, researchLevel: 3, in: { metal: 3, rare_metal: 2, hive_core: 1 }, out: { research_data_3: 1 }, prereq: ['research_station_3'] });
  R2.base.registerRecipe({ id: 'research_data_3_west', name: '研究数据 III（西环）', building: ['research_station_3', 'research_station_4', 'research_station_5'], mode: 'seconds', seconds: 20, power: 400, researchLevel: 3, in: { metal: 3, rare_metal: 2, precision_component: 1 }, out: { research_data_3: 1 }, prereq: ['research_station_3'] });
  R2.base.registerRecipe({ id: 'research_data_2', name: '研究数据 II', building: ['research_station_2', 'research_station_3', 'research_station_4', 'research_station_5'], mode: 'seconds', seconds: 15, power: 200, researchLevel: 2, in: { metal: 2 }, out: { research_data_2: 1 }, prereq: ['research_station_2'] });
  R2.base.registerRecipe({ id: 'research_data_1', name: '研究数据 I', building: ['research_station', 'research_station_2', 'research_station_3', 'research_station_4', 'research_station_5'], mode: 'seconds', seconds: 10, power: 100, researchLevel: 1, in: { metal: 1 }, out: { research_data_1: 1 }, prereq: ['research_station'] });

  // ===================== 包裹 dss.recipe.register：接收 tech 运行时/载入期注册的多配方 =====================
  /**
   * 把一条走 dss.recipe.register 的注册并入 R2 多配方表（能识别建筑归属时）。
   * @param {string} id
   * @param {any} def
   * @returns {void}
   */
  R2.base._adoptDssRecipe = function (id, def) {
    if (def === null || typeof def !== 'object' || Array.isArray(def)) {
      return;
    }
    let buildings = null;
    if (Array.isArray(def.buildings)) {
      buildings = def.buildings.filter((b) => typeof b === 'string');
    } else if (Array.isArray(def.building)) {
      buildings = def.building.filter((b) => typeof b === 'string');
    } else if (typeof def.building === 'string') {
      buildings = [def.building];
    } else if (typeof def.machine === 'string') {
      buildings = [def.machine];
    } else if (dss.build.known(id)) {
      buildings = [id];
    }
    if (!buildings || buildings.length === 0) {
      return;
    }
    R2.base.registerRecipe({
      id,
      name: typeof def.name === 'string' && def.name ? def.name : id,
      building: buildings,
      in: def.in || {},
      out: def.out || {},
      mode: def.mode === 'month' ? 'month' : 'timer',
      days: def.days === undefined || def.days <= 0 ? 1 : def.days,
      tokens: Number.isInteger(def.tokens) && def.tokens >= 0 ? def.tokens : 0,
      power: typeof def.power === 'number' && def.power >= 0 ? def.power : 0,
      unlock: typeof def.unlock === 'string' ? def.unlock : '',
      unlockAny: Array.isArray(def.unlockAny) ? def.unlockAny : [],
      prereq: Array.isArray(def.prereq) ? def.prereq : [],
    });
  };
  dss.recipe.register = function (id, def) {
    const out = r1RecipeRegister.call(this, id, def);
    try {
      R2.base._adoptDssRecipe(id, def);
    } catch (err) {
      console.error('[R2.base] 接收 dss.recipe 注册失败：' + String(id), err);
    }
    return out;
  };
  // R2 平衡（用户选 A）：R1 的 4 矿石/月捕获速度在“核心-only 新局 + AI 早期胜利”下过慢，
  // 只提高小行星捕获器的单次产量（不改建筑造价/其他配方），让首艘船进入可玩的时间窗。
  // 关掉此项旧经济可把 out.ore 改回 4。
  dss.recipe.set('asteroid_catcher', 'out.ore', 20);
}
