// @ts-check
// [模块职责] R2 深空 2D 场景（探索 + 战斗同一空间）的纯模拟与 API；不碰 document，可在 Node 里直接加载自测。
// [公开接口]
//   R2.space.open(arg) / openAsync(arg) / close()
//     open({systemId})：从 R2.world 读取星系/POI/殖民地/舰船/神龛/核心并建立场景（需要 world 已开局且玩家舰在该星系）。
//     open({sandbox:true, hullId?, modules?, leaderId?})：不依赖 world/tech 的沙盒演练。
//     open 同步返回场景 state（或 null）；若 world 的星系查询返回 Promise，则 open 返回 Promise（openAsync 总是返回 Promise）。
//   R2.space.step(dt秒)、getState()、getPlayerShip()、getPlayerShips()、setPrimaryShip(id)
//   R2.space.setWaypoint(x,y[,shipId])、setFocus(targetId)、clearFocus()、setFocusTarget(targetId)、setBoost(on)
//   R2.space.getTargetInfo(id)、getTargets()、entityAt(x,y,{tolerance})、isVisible(id)、getBattleState()
//   R2.space.landOn(id)（行星登陆 / 满足条件后登陆接管殖民地）、spawnShip(spec)、addLoot(spec)、respawnPlayer()（仅沙盒）
//   R2.space.getResults()、drainResults()、flushResults()、syncPlayerState(force)、refreshRelations()、getHistory()
//   R2.space.isPaused()、getTime()、drainFx()
//   R2.space.selfTest()：核心伤害/护盾/点防/惯性/自动刹停/索敌/射界/共享盾/接管 的自测。
//   R2.space.cfg、HULLS、MODULES、TOWER_TYPES、SLOTS 等定义与只读查询 getHull/getModule/getTowerType。
// [数据来源]
//   船体/模块：优先 R2.tech.getHull/getModule（或 hullDefs/moduleDefs），其次 dss.item；都缺失时用本文件内建的同 ID 缺省。
//   tech 模块 ID（module_*）经别名映射到内建定义；领域字段（attackType/damage/shots/range/cooldown/arc/pd/tracking/slots/baseShield 等）会被合并覆盖。
//   world：ship()/shipCargo()/system()/poi()/relations()/visibleTargets()/hostileContacts()/colonies()/colony()/cores()
//          reportBattle()/destroyCore()/takeOverColony()/pickupCore()/scan()/land()/syncShip() 以及可选 getColonyLayout/applySpaceResult。
//   tech：getShip(shipId)/getShips()（玩家舰的 hullId/moduleIds/shield/armor 记录；本模块把实时护盾/装甲写回该记录）。
// [结果事件]（queueResult；world-bound 时自动映射到 world，失败或 world 缺失则留在 state.results）
//   ship_destroyed / tower_destroyed / core_destroyed / colony_captured / loot_picked / core_taken / ship_state / planet_landed
// [约定]
//   距离单位：内部“单位”，无燃料消耗；只有跨星系跃迁由 world 扣燃料与天数。护盾回充：5 秒未受伤后每秒 5% 最大盾。
//   能量对盾 ×1.5 对甲 ×0.75；动能对盾 ×0.75 对甲 ×1.5；先盾后甲、溢出按层重新换算；核心无个人盾，靠殖民地共享盾。
// [未完成/风险] 见交付报告：world 不存逐塔状态，塔毁只在本场景生效并在离场后重置；通用货物拾取 world 无 API，只进本地货舱并广播事件。
(function () {
  'use strict';
  const R2 = globalThis.R2 = globalThis.R2 || {};
  const SP = R2.space = R2.space || {};
  SP.__module = 'r2-space';
  SP.version = 1;

  const TAU = Math.PI * 2;
  const DEG = Math.PI / 180;
  const warned = Object.create(null);

  function warnOnce(key, msg) {
    if (warned[key]) return;
    warned[key] = true;
    console.warn(msg);
  }
  function finite(v) { return typeof v === 'number' && isFinite(v); }
  function numOr(v, fb) { return finite(v) ? v : fb; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function wrapAngle(a) {
    let x = (a + Math.PI) % TAU;
    if (x < 0) x += TAU;
    return x - Math.PI;
  }
  function hypot(x, y) { return Math.sqrt(x * x + y * y); }
  function distXY(ax, ay, bx, by) { return hypot(bx - ax, by - ay); }
  function hashStr(s) {
    let h = 2166136261;
    const str = String(s);
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0);
  }
  function hash01(s) { return hashStr(s) / 4294967296; }
  function ownerIdOf(v) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'object') {
      if (v.id !== undefined && v.id !== null) return String(v.id);
      if (v.leaderId !== undefined && v.leaderId !== null) return String(v.leaderId);
      return null;
    }
    return String(v);
  }
  function normRelation(v) {
    if (v === undefined || v === null) return null;
    const s = String(typeof v === 'object' ? (v.relation || v.status || v.value || '') : v).toLowerCase();
    if (!s) return null;
    if (s === 'self' || s === 'own' || s === 'player' || s === 'me') return 'self';
    if (s.indexOf('ally') >= 0 || s.indexOf('allied') >= 0 || s === 'friendly' || s === 'friend' || s === 'alliance' || s.indexOf('同盟') >= 0) return 'ally';
    if (s.indexOf('hostile') >= 0 || s.indexOf('enemy') >= 0 || s === 'war' || s === 'at_war' || s.indexOf('敌对') >= 0 || s.indexOf('敌人') >= 0) return 'hostile';
    if (s.indexOf('neutral') >= 0 || s === 'none' || s.indexOf('中立') >= 0) return 'neutral';
    return null;
  }
  function normSprite(s) {
    if (!s) return '';
    let x = String(s).replace(/\\/g, '/');
    x = x.replace(/^assets\/r2\//, '').replace(/^\/+/, '');
    return x;
  }

  // ———————————————————————————— 配置 ————————————————————————————
  SP.cfg = {
    scanBase: 52,             // 基础扫描半径（单位）；乘以船体/模块的扫描倍率
    scanDetectFactor: 1.5,    // 探测半径 = 扫描半径 × 该系数（更远只显示“未知信号”）
    shieldRegenDelay: 5,      // 秒
    shieldRegenRate: 0.05,    // 每秒回充最大盾的 5%
    viewUnits: 120,           // UI 视口高度（单位）——仅 UI 用
    artNose: 'up',            // 手绘船头朝向：up/left/right/down（当前素材清单约定船头朝上）
    maxSubstep: 1 / 30,
    boostThrustMul: 1.5,
    boostSpeedMul: 1.35,
    pickupRange: 2.4,
    arrivalRadius: 1.0,
    aggroRange: 46,
    aggroPersist: 10,
    shipStateInterval: 0.25,
    coreArmorDefault: 800,
    laserFxTtl: 0.14,
    hitFxTtl: 0.25,
    explosionFxTtl: 0.6,
    textFxTtl: 1.6,
    baseEngine: { thrust: 7, brake: 9, maxSpeed: 12, turnAccel: 11, turnMax: 2.4 }
  };

  SP.SLOT_KEYS = ['engine', 'weapon', 'defense', 'utility'];
  SP.SLOT_NAMES = { engine: '引擎', weapon: '武器', defense: '防御', utility: '功能' };

  // ———————————————————————————— 船体定义（与 tech 同 ID 的缺省） ————————————————————————————
  // 字段：slots{engine,weapon,defense,utility}、shield 基础盾、armor 基础甲、cargo 基础货舱格、scan 扫描倍率、
  //       speed 速度倍率、fuel 基础燃料、display 画面显示尺寸（单位）、defaultModules 缺省模块、sprite 手绘图片（相对 assets/r2）。
  SP.HULLS = {
    hull_t2_explorer: {
      id: 'hull_t2_explorer', name: 'T2 探索艇', slots: { engine: 1, weapon: 0, defense: 0, utility: 1 },
      shield: 40, armor: 100, cargo: 20, scan: 1.0, speed: 1.0, fuel: 100, display: 7.5,
      defaultModules: ['engine_basic', 'survey_pod'], sprite: 'ships/hull_t2_explorer.png', tier: 2, culture: 'shared'
    },
    hull_t3_cn: {
      id: 'hull_t3_cn', name: 'T3 东陆蜂群护卫舰', slots: { engine: 1, weapon: 1, defense: 0, utility: 1 },
      shield: 70, armor: 160, cargo: 20, scan: 1.0, speed: 1.1, fuel: 140, display: 8.5,
      defaultModules: ['engine_basic', 'pulse_cannon', 'drone_bay_swarm'], sprite: 'ships/hull_t3_cn.png', tier: 3, culture: 'east'
    },
    hull_t3_us: {
      id: 'hull_t3_us', name: 'T3 西环模块护卫舰', slots: { engine: 1, weapon: 1, defense: 1, utility: 0 },
      shield: 120, armor: 170, cargo: 15, scan: 1.1, speed: 1.05, fuel: 140, display: 8.5,
      defaultModules: ['engine_basic', 'railgun_accurate', 'shield_deflector'], sprite: 'ships/hull_t3_us.png', tier: 3, culture: 'west'
    },
    hull_t4_cn: {
      id: 'hull_t4_cn', name: 'T4 东陆蜂群巡洋舰', slots: { engine: 1, weapon: 1, defense: 1, utility: 1 },
      shield: 110, armor: 280, cargo: 35, scan: 1.1, speed: 1.0, fuel: 200, display: 10,
      defaultModules: ['engine_basic', 'heavy_pulse_cannon', 'shield_swarm', 'drone_bay_hive'], sprite: 'ships/hull_t4_cn.png', tier: 4, culture: 'east'
    },
    hull_t4_us: {
      id: 'hull_t4_us', name: 'T4 西环精英巡洋舰', slots: { engine: 1, weapon: 1, defense: 1, utility: 1 },
      shield: 200, armor: 300, cargo: 30, scan: 1.2, speed: 1.05, fuel: 200, display: 10,
      defaultModules: ['engine_basic', 'high_energy_cannon', 'shield_composite', 'survey_pod'], sprite: 'ships/hull_t4_us.png', tier: 4, culture: 'west'
    },
    hull_t5_cn: {
      id: 'hull_t5_cn', name: 'T5 东陆蜂群旗舰', slots: { engine: 1, weapon: 2, defense: 1, utility: 1 },
      shield: 180, armor: 420, cargo: 45, scan: 1.2, speed: 0.95, fuel: 260, display: 11.5,
      defaultModules: ['engine_basic', 'heavy_swarm_cannon', 'heavy_pulse_cannon', 'shield_swarm_heavy', 'drone_bay_ultimate'], sprite: 'ships/hull_t5_cn.png', tier: 5, culture: 'east'
    },
    hull_t5_us: {
      id: 'hull_t5_us', name: 'T5 西环精英旗舰', slots: { engine: 1, weapon: 2, defense: 1, utility: 1 },
      shield: 320, armor: 460, cargo: 40, scan: 1.25, speed: 1.0, fuel: 260, display: 11.5,
      defaultModules: ['engine_basic', 'railgun_ultimate', 'high_energy_cannon', 'shield_quantum', 'cargo_hold'], sprite: 'ships/hull_t5_us.png', tier: 5, culture: 'west'
    },
    hostile_raider: {
      id: 'hostile_raider', name: '敌对袭击者', slots: { engine: 1, weapon: 1, defense: 0, utility: 0 },
      shield: 60, armor: 140, cargo: 2, scan: 0.8, speed: 1.0, fuel: 60, display: 8,
      defaultModules: ['engine_basic', 'basic_autocannon'], sprite: 'ships/hostile_raider.png', tier: 2, culture: 'hostile'
    }
  };

  // ———————————————————————————— 模块定义（与 tech 同内容缺省；ID 用本文件规范名，tech 的 module_* 经别名解析） ————————————————————————————
  // 字段：slot（engine/weapon/defense/utility）；武器：fire/kind(energy|kinetic)/damage/shots/cooldown/range/arc(度)/pd/
  //       speed（动能弹速）/turnRate（追踪转向，rad/s）/projectileKind（drone|missile|slug）/life（秒）；点防：pd=true。
  //       功能：engine 字段 / shieldBonus / scanBonus（扫描倍率加成）/ cargoBonus / fuelBonus。
  SP.MODULES = {
    engine_basic: { id: 'engine_basic', name: '基础引擎', slot: 'engine', engine: true, speedMultiplier: 1.0, fuelBonus: 0, thrust: 7, brake: 9, maxSpeed: 12, turnAccel: 11, turnMax: 2.4 },
    engine_advanced: { id: 'engine_advanced', name: '先进引擎', slot: 'engine', engine: true, speedMultiplier: 1.5, fuelBonus: 20, thrust: 9, brake: 11.5, maxSpeed: 15, turnAccel: 12, turnMax: 2.6 },
    survey_pod: { id: 'survey_pod', name: '勘测舱', slot: 'utility', scanBonus: 0.5 },
    cargo_hold: { id: 'cargo_hold', name: '货舱', slot: 'utility', cargoBonus: 20 },
    fuel_tank: { id: 'fuel_tank', name: '燃料舱', slot: 'utility', fuelBonus: 50 },
    basic_autocannon: { id: 'basic_autocannon', name: '基础自动炮', slot: 'weapon', ship: false, fire: true, kind: 'kinetic', damage: 12, shots: 1, cooldown: 1.5, range: 14, arc: 360, speed: 34, turnRate: 0.6, projectileKind: 'slug', tracking: 'weak' },
    pulse_cannon: { id: 'pulse_cannon', name: '脉冲炮', slot: 'weapon', fire: true, kind: 'energy', damage: 24, shots: 1, cooldown: 1.0, range: 18, arc: 90, tracking: 'none' },
    drone_bay_swarm: { id: 'drone_bay_swarm', name: '蜂群无人机舱', slot: 'utility', fire: true, kind: 'kinetic', damage: 8, shots: 3, cooldown: 2.5, range: 22, arc: 180, speed: 15, turnRate: 3.0, projectileKind: 'drone', tracking: 'guided' },
    point_defense_pulse: { id: 'point_defense_pulse', name: '近防脉冲', slot: 'weapon', fire: true, pd: true, kind: 'energy', damage: 4, shots: 1, cooldown: 0.30, range: 8, arc: 360, tracking: 'none' },
    railgun_accurate: { id: 'railgun_accurate', name: '精准轨道炮', slot: 'weapon', fire: true, kind: 'kinetic', damage: 30, shots: 1, cooldown: 2.0, range: 28, arc: 60, speed: 72, turnRate: 0.3, projectileKind: 'slug', tracking: 'weak' },
    point_defense_laser: { id: 'point_defense_laser', name: '点防激光', slot: 'weapon', fire: true, pd: true, kind: 'energy', damage: 4, shots: 1, cooldown: 0.25, range: 9, arc: 360, tracking: 'none' },
    shield_deflector: { id: 'shield_deflector', name: '偏导护盾', slot: 'defense', shieldBonus: 60 },
    heavy_pulse_cannon: { id: 'heavy_pulse_cannon', name: '重型脉冲炮', slot: 'weapon', fire: true, kind: 'energy', damage: 42, shots: 1, cooldown: 1.2, range: 20, arc: 90, tracking: 'none' },
    drone_bay_hive: { id: 'drone_bay_hive', name: '母巢无人机舱', slot: 'utility', fire: true, kind: 'kinetic', damage: 11, shots: 4, cooldown: 3.0, range: 24, arc: 180, speed: 15, turnRate: 3.0, projectileKind: 'drone', tracking: 'guided' },
    shield_swarm: { id: 'shield_swarm', name: '蜂群护盾', slot: 'defense', shieldBonus: 70 },
    high_energy_cannon: { id: 'high_energy_cannon', name: '高能精准炮', slot: 'weapon', fire: true, kind: 'energy', damage: 52, shots: 1, cooldown: 1.5, range: 26, arc: 90, tracking: 'none' },
    shield_composite: { id: 'shield_composite', name: '复合护盾', slot: 'defense', shieldBonus: 100 },
    heavy_swarm_cannon: { id: 'heavy_swarm_cannon', name: '重型蜂群炮', slot: 'weapon', fire: true, kind: 'kinetic', damage: 62, shots: 1, cooldown: 2.5, range: 28, arc: 120, speed: 20, turnRate: 1.6, projectileKind: 'missile', tracking: 'guided' },
    drone_bay_ultimate: { id: 'drone_bay_ultimate', name: '终极蜂群舱', slot: 'utility', fire: true, kind: 'kinetic', damage: 16, shots: 6, cooldown: 3.5, range: 26, arc: 180, speed: 16, turnRate: 3.2, projectileKind: 'drone', tracking: 'guided' },
    shield_swarm_heavy: { id: 'shield_swarm_heavy', name: '蜂群重盾', slot: 'defense', shieldBonus: 120 },
    railgun_ultimate: { id: 'railgun_ultimate', name: '终极轨道炮', slot: 'weapon', fire: true, kind: 'kinetic', damage: 88, shots: 1, cooldown: 2.2, range: 34, arc: 60, speed: 84, turnRate: 0.25, projectileKind: 'slug', tracking: 'weak' },
    shield_quantum: { id: 'shield_quantum', name: '量子护盾', slot: 'defense', shieldBonus: 160 }
  };

  // tech 模块 ID / 别名 → 本文件规范 ID
  SP.MODULE_ALIASES = {
    module_engine_basic: 'engine_basic', basic_engine: 'engine_basic', engine: 'engine_basic', engine_t2: 'engine_basic',
    module_engine_advanced: 'engine_advanced', advanced_engine: 'engine_advanced', improved_engine: 'engine_advanced',
    module_survey_pod: 'survey_pod', survey_pod_module: 'survey_pod', survey: 'survey_pod',
    module_cargo_bay: 'cargo_hold', cargo_bay: 'cargo_hold', cargo: 'cargo_hold',
    module_fuel_tank: 'fuel_tank', fuel_tank_module: 'fuel_tank', fuel: 'fuel_tank',
    module_auto_cannon_basic: 'basic_autocannon', autocannon: 'basic_autocannon', auto_cannon: 'basic_autocannon', basic_turret_weapon: 'basic_autocannon',
    module_pulse_cannon: 'pulse_cannon', pulse_cannon_t3: 'pulse_cannon', pulse: 'pulse_cannon',
    module_swarm_drone_bay: 'drone_bay_swarm', swarm_drone_bay: 'drone_bay_swarm', swarm_bay: 'drone_bay_swarm', drone_bay: 'drone_bay_swarm',
    module_point_defense_pulse: 'point_defense_pulse', point_defense_pulse: 'point_defense_pulse', pd_pulse: 'point_defense_pulse', point_defense: 'point_defense_pulse',
    module_railgun_precision: 'railgun_accurate', railgun_precision: 'railgun_accurate', railgun: 'railgun_accurate', accurate_railgun: 'railgun_accurate',
    module_point_defense_laser: 'point_defense_laser', point_defense_laser: 'point_defense_laser', pd_laser: 'point_defense_laser',
    module_shield_deflector: 'shield_deflector', deflector_shield: 'shield_deflector',
    module_pulse_cannon_heavy: 'heavy_pulse_cannon', pulse_cannon_heavy: 'heavy_pulse_cannon',
    module_drone_bay_hive: 'drone_bay_hive', drone_bay_hive: 'drone_bay_hive', hive_drone_bay: 'drone_bay_hive', hive_bay: 'drone_bay_hive',
    module_shield_swarm: 'shield_swarm', swarm_shield: 'shield_swarm',
    module_high_energy_cannon: 'high_energy_cannon', high_energy_precision_cannon: 'high_energy_cannon',
    module_composite_shield: 'shield_composite', composite_shield: 'shield_composite',
    module_heavy_swarm_cannon: 'heavy_swarm_cannon', heavy_swarm_gun: 'heavy_swarm_cannon',
    module_ultimate_swarm_bay: 'drone_bay_ultimate', ultimate_swarm_bay: 'drone_bay_ultimate', ultimate_drone_bay: 'drone_bay_ultimate',
    module_swarm_heavy_shield: 'shield_swarm_heavy', swarm_heavy_shield: 'shield_swarm_heavy', heavy_swarm_shield: 'shield_swarm_heavy',
    module_railgun_ultimate: 'railgun_ultimate', ultimate_railgun: 'railgun_ultimate',
    module_quantum_shield: 'shield_quantum', quantum_shield: 'shield_quantum'
  };
  SP.HULL_ALIASES = {
    explorer: 'hull_t2_explorer', hull_explorer: 'hull_t2_explorer', hull_t2: 'hull_t2_explorer', t2_explorer: 'hull_t2_explorer',
    swarm_frigate: 'hull_t3_cn', cn_t3: 'hull_t3_cn', hull_cn_frigate: 'hull_t3_cn', frigate_cn: 'hull_t3_cn',
    module_frigate: 'hull_t3_us', us_t3: 'hull_t3_us', hull_us_frigate: 'hull_t3_us', frigate_us: 'hull_t3_us',
    swarm_cruiser: 'hull_t4_cn', cn_t4: 'hull_t4_cn', cruiser_cn: 'hull_t4_cn',
    elite_cruiser: 'hull_t4_us', us_t4: 'hull_t4_us', cruiser_us: 'hull_t4_us',
    swarm_flagship: 'hull_t5_cn', cn_t5: 'hull_t5_cn', flagship_cn: 'hull_t5_cn',
    elite_flagship: 'hull_t5_us', us_t5: 'hull_t5_us', flagship_us: 'hull_t5_us',
    raider: 'hostile_raider', raider_ship: 'hostile_raider', pirate: 'hostile_raider'
  };
  // 名称 → 规范 ID（tech 名称与缺省略有差异）
  SP.MODULE_NAMES = {
    '基础引擎': 'engine_basic', '先进引擎': 'engine_advanced', '改良引擎': 'engine_advanced', '勘测舱': 'survey_pod', '货舱': 'cargo_hold', '燃料舱': 'fuel_tank',
    '基础自动炮': 'basic_autocannon', '基础自动炮塔': 'basic_autocannon', '自动炮': 'basic_autocannon',
    '脉冲炮': 'pulse_cannon', '蜂群无人机舱': 'drone_bay_swarm', '近防脉冲': 'point_defense_pulse',
    '精准轨道炮': 'railgun_accurate', '点防激光': 'point_defense_laser', '偏导护盾': 'shield_deflector',
    '重型脉冲炮': 'heavy_pulse_cannon', '母巢无人机舱': 'drone_bay_hive', '蜂群护盾': 'shield_swarm',
    '高能精准炮': 'high_energy_cannon', '复合护盾': 'shield_composite', '重型蜂群炮': 'heavy_swarm_cannon',
    '终极蜂群舱': 'drone_bay_ultimate', '蜂群重盾': 'shield_swarm_heavy', '终极轨道炮': 'railgun_ultimate', '量子护盾': 'shield_quantum'
  };
  SP.HULL_NAMES = {
    '探索艇': 'hull_t2_explorer', 'T2 探索艇': 'hull_t2_explorer',
    '蜂群护卫舰': 'hull_t3_cn', 'T3 东陆蜂群护卫舰': 'hull_t3_cn',
    '模块护卫舰': 'hull_t3_us', 'T3 西环模块护卫舰': 'hull_t3_us',
    '蜂群巡洋舰': 'hull_t4_cn', 'T4 东陆蜂群巡洋舰': 'hull_t4_cn',
    '精英巡洋舰': 'hull_t4_us', 'T4 西环精英巡洋舰': 'hull_t4_us',
    '蜂群旗舰': 'hull_t5_cn', 'T5 东陆蜂群旗舰': 'hull_t5_cn',
    '精英旗舰': 'hull_t5_us', 'T5 西环精英旗舰': 'hull_t5_us',
    '敌对袭击者': 'hostile_raider', '袭击者': 'hostile_raider'
  };
  SP.TOWER_TYPES = {
    auto_turret: {
      id: 'auto_turret', name: '自动炮塔', slot: 'weapon', defaultModule: 'basic_autocannon', sprite: 'buildings/basic_turret.png',
      levels: [
        { shield: 50, armor: 120, shared: 20 }, { shield: 80, armor: 180, shared: 30 },
        { shield: 110, armor: 260, shared: 45 }, { shield: 150, armor: 360, shared: 60 }
      ]
    },
    barrier_tower: {
      id: 'barrier_tower', name: '屏障塔', slot: 'defense', defaultModule: null, sprite: 'buildings/barrier_tower.png',
      levels: [
        { shield: 120, armor: 140, shared: 80 }, { shield: 180, armor: 210, shared: 120 },
        { shield: 250, armor: 300, shared: 170 }, { shield: 340, armor: 420, shared: 230 }
      ]
    }
  };
  SP.TOWER_LEVEL_NAMES = ['I', 'II', 'III', 'IV'];
  SP.ITEM_NAMES = {
    db_core: '数据库核心', database_core: '数据库核心', metal: '金属', ore: '矿石', rare_ore: '稀有矿石', rare_metal: '稀有金属',
    energy_block: '能量块', structure: '结构件', electronics: '电子件', research_data_1: '研究数据 I', research_data_2: '研究数据 II',
    research_data_3: '研究数据 III', research_data_4: '研究数据 IV', research_data_5: '研究数据 V', cargo_drone: '货运无人机', work_drone: '工程无人机',
    hive_core: '蜂群核心', hive_matrix: '蜂巢矩阵', hive_singularity: '蜂群奇点', precision_component: '精密元件', quantum_processor: '量子处理器', adaptive_shield_core: '自适应护盾核心'
  };
  const ITEM_SPRITES = {
    db_core: 'space/db_core.png', database_core: 'space/db_core.png', metal: 'items/metal.png', ore: 'items/ore.png', rare_ore: 'items/rare_ore.png',
    rare_metal: 'items/rare_metal.png', energy_block: 'items/energy_block.png', structure: 'items/structure.png', electronics: 'items/electronics.png',
    research_data_1: 'items/research_data.png', research_data_2: 'items/research_data.png', research_data_3: 'items/research_data.png',
    research_data_4: 'items/research_data.png', research_data_5: 'items/research_data.png', cargo_drone: 'items/cargo_drone.png', work_drone: 'items/work_drone.png',
    hive_core: 'items/hive_core.png', hive_matrix: 'items/hive_matrix.png', hive_singularity: 'items/hive_singularity.png',
    precision_component: 'items/precision_component.png', quantum_processor: 'items/quantum_processor.png', adaptive_shield_core: 'items/adaptive_shield_core.png'
  };

  // ———————————————————————————— tech / world 适配 ————————————————————————————
  function dssRef() {
    return typeof dss !== 'undefined' && dss ? dss : null;
  }
  function resolveAlias(kind, id) {
    const map = kind === 'hull' ? SP.HULL_ALIASES : SP.MODULE_ALIASES;
    return map[id] || id;
  }
  function baseDef(kind, id) {
    const table = kind === 'hull' ? SP.HULLS : SP.MODULES;
    if (table[id]) return table[id];
    const c = resolveAlias(kind, id);
    if (table[c]) return table[c];
    const names = kind === 'hull' ? SP.HULL_NAMES : SP.MODULE_NAMES;
    if (names[id] && table[names[id]]) return table[names[id]];
    return null;
  }
  function tableGet(table, id) {
    if (!table) return null;
    try {
      if (Array.isArray(table)) {
        for (const x of table) {
          if (!x || typeof x !== 'object') continue;
          if (x.id === id || x.itemId === id || x.moduleId === id || x.hullId === id) return x;
        }
        return null;
      }
      if (typeof table.get === 'function') {
        const v = table.get(id);
        if (v !== undefined && v !== null) return v;
      }
      if (typeof table === 'object') {
        if (Object.prototype.hasOwnProperty.call(table, id)) {
          const v = table[id];
          if (v && typeof v === 'object') return v;
        }
      }
    } catch (err) { /* 忽略 */ }
    return null;
  }
  function techLookup(kind, id) {
    const t = R2.tech;
    if (!t) return null;
    const fns = kind === 'hull'
      ? ['getHull', 'getHullDef', 'getShipHull', 'hullDef', 'hull']
      : ['getModule', 'getModuleDef', 'getShipModule', 'moduleDef', 'module'];
    for (const n of fns) {
      if (typeof t[n] !== 'function') continue;
      try {
        const v = t[n](id);
        if (v && typeof v === 'object' && typeof v.then !== 'function') return v;
      } catch (err) { /* 继续 */ }
    }
    const tables = kind === 'hull' ? [t.hullDefs, t.hulls, t.shipHulls, t.hullTable] : [t.moduleDefs, t.modules, t.shipModules, t.moduleTable];
    for (const tb of tables) {
      if (!tb) continue;
      if (typeof tb === 'function') {
        try {
          const v1 = tb(id);
          if (v1 && typeof v1 === 'object') return v1;
          const v2 = tb();
          const v3 = v2 ? tableGet(v2, id) : null;
          if (v3) return v3;
        } catch (err) { /* 继续 */ }
        continue;
      }
      const v = tableGet(tb, id);
      if (v) return v;
    }
    return null;
  }
  function itemLookup(id) {
    const d = dssRef();
    if (!d || !d.item || typeof d.item.get !== 'function') return null;
    try { return d.item.get(id) || null; } catch (err) { return null; }
  }
  function normSlots(v) {
    const out = { engine: 0, weapon: 0, defense: 0, utility: 0 };
    const keyOf = function (k) {
      const s = String(k || '').toLowerCase();
      if (s === 'engine' || s === '引擎') return 'engine';
      if (s === 'weapon' || s === '武器') return 'weapon';
      if (s === 'defense' || s === 'defence' || s === '防御') return 'defense';
      if (s === 'function' || s === 'utility' || s === '功能') return 'utility';
      return null;
    };
    let any = false;
    if (Array.isArray(v)) {
      for (const k of v) {
        const kk = keyOf(k);
        if (kk) { out[kk] += 1; any = true; }
      }
    } else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        const kk = keyOf(k);
        if (!kk) continue;
        const n = Math.round(numOr(v[k], 0));
        if (n > 0) { out[kk] += n; any = true; }
      }
    }
    return any ? out : null;
  }
  function firstNum(obj, names) {
    if (!obj || typeof obj !== 'object') return null;
    for (const n of names) {
      if (finite(obj[n])) return obj[n];
    }
    return null;
  }
  function mergeHullDef(out, td) {
    if (!td || typeof td !== 'object') return out;
    if (typeof td.name === 'string' && td.name) out.name = td.name;
    const sh = firstNum(td, ['baseShield', 'shield', 'shieldMax', 'baseShieldMax', 'energyShield']);
    if (sh !== null) out.shield = sh;
    const ar = firstNum(td, ['baseArmor', 'armor', 'armorMax', 'baseArmorMax']);
    if (ar !== null) out.armor = ar;
    const slots = normSlots(td.slots) || normSlots(td.slotLayout);
    if (slots) out.slots = slots;
    const cargo = firstNum(td, ['cargo', 'cargoCapacity']);
    if (cargo !== null) out.cargo = cargo;
    const scan = firstNum(td, ['scan', 'scanMultiplier']);
    if (scan !== null) out.scan = scan;
    const speed = firstNum(td, ['speed', 'speedMultiplier']);
    if (speed !== null) out.speed = speed;
    const fuel = firstNum(td, ['fuel', 'fuelCapacity']);
    if (fuel !== null) out.fuel = fuel;
    const tier = firstNum(td, ['tier']);
    if (tier !== null) out.tier = tier;
    if (typeof td.culture === 'string') out.culture = td.culture;
    if (typeof td.sprite === 'string' && td.sprite && !out.sprite) out.sprite = 'ships/' + normSprite(td.sprite).replace(/^ships\//, '') + (normSprite(td.sprite).endsWith('.png') ? '' : '.png');
    return out;
  }
  function mergeModuleDef(out, td) {
    if (!td || typeof td !== 'object') return out;
    if (typeof td.name === 'string' && td.name) out.name = td.name;
    const slotRaw = td.slot || td.slotType;
    const slot = normSlots([slotRaw]);
    if (slot) {
      const k = Object.keys(slot).filter(function (x) { return slot[x] > 0; })[0];
      if (k) out.slot = k;
    }
    const kindRaw = String(td.attackType || td.kind || td.damageType || '').toLowerCase();
    if (kindRaw === 'energy' || kindRaw === '能量') out.kind = 'energy';
    else if (kindRaw === 'kinetic' || kindRaw === '动能') out.kind = 'kinetic';
    if (out.kind && kindRaw) { /* 已设置 */ }
    const dmg = firstNum(td, ['damage', 'baseDamage', 'dmg']);
    if (dmg !== null) out.damage = dmg;
    const shots = firstNum(td, ['shots', 'salvo', 'projectiles']);
    if (shots !== null) out.shots = Math.max(1, Math.round(shots));
    const cd = firstNum(td, ['cooldown', 'fireInterval', 'cd']);
    if (cd !== null) out.cooldown = cd;
    const rng = firstNum(td, ['range', 'weaponRange']);
    if (rng !== null) out.range = rng;
    const arc = firstNum(td, ['arc', 'firingArc']);
    if (arc !== null) out.arc = arc > 0 && arc <= TAU + 0.01 ? Math.round(arc / DEG * 100) / 100 : arc;
    if (td.pd === true || td.pdIntercept === true || String(td.category || '') === 'point_defense' || String(td.role || '') === 'point_defense') {
      out.fire = true; out.pd = true;
      if (!out.kind) out.kind = 'energy';
    }
    if (td.ship === false) out.ship = false;
    if (td.ship === true) out.ship = true;
    const tracking = String(td.tracking || '').toLowerCase();
    if (tracking === 'guided') { out.tracking = 'guided'; if (!(out.turnRate >= 2)) out.turnRate = out.fire && out.kind === 'kinetic' ? 3.0 : out.turnRate; }
    else if (tracking === 'weak') { out.tracking = 'weak'; if (!(out.turnRate > 0) || out.turnRate > 1) out.turnRate = 0.3; }
    else if (tracking === 'none') { out.tracking = 'none'; if (out.kind === 'kinetic') out.turnRate = 0; }
    const speedM = firstNum(td, ['speedMultiplier']);
    if (out.slot === 'engine' && speedM !== null) {
      out.speedMultiplier = speedM;
      out.maxSpeed = SP.cfg.baseEngine.maxSpeed * speedM;
      out.thrust = SP.cfg.baseEngine.thrust * (0.5 + 0.5 * speedM);
      out.brake = SP.cfg.baseEngine.brake * (0.5 + 0.5 * speedM);
      out.turnAccel = SP.cfg.baseEngine.turnAccel;
      out.turnMax = SP.cfg.baseEngine.turnMax;
    }
    if (out.slot === 'engine') {
      const fb = firstNum(td, ['fuelBonus']);
      if (fb !== null) out.fuelBonus = fb;
    }
    if (out.slot === 'defense' || out.shieldBonus !== undefined) {
      const sb = firstNum(td, ['shieldBonus', 'shieldAdd', 'shieldValue']);
      if (sb !== null) { out.shieldBonus = sb; out.fire = false; out.kind = null; }
    }
    if (out.slot === 'utility') {
      const scanB = firstNum(td, ['scanBonus']);
      if (scanB !== null) out.scanBonus = scanB;
      const cargoB = firstNum(td, ['cargoBonus']);
      if (cargoB !== null) out.cargoBonus = cargoB;
      const fuelB = firstNum(td, ['fuelBonus']);
      if (fuelB !== null) out.fuelBonus = fuelB;
      if (out.scanBonus === undefined && out.cargoBonus === undefined && out.fuelBonus === undefined && out.damage === undefined) {
        // 可能是纯功能模块但字段名不同，保留 tech 字段名兜底
        if (firstNum(td, ['scanBonus']) === null && typeof td.scanBonus === 'number') out.scanBonus = td.scanBonus;
      }
    }
    const fireFromTech = (td.fire === true) || (td.damage !== undefined && td.range !== undefined && td.cooldown !== undefined);
    if (fireFromTech && out.slot !== 'defense' && out.slot !== 'engine') out.fire = true;
    if (out.fire && out.slot !== 'defense' && out.slot !== 'engine' && !out.kind) out.kind = 'energy';
    if (typeof td.sprite === 'string') out.sprite = normSprite(td.sprite);
    return out;
  }
  function resolveHull(id) {
    if (id === undefined || id === null) return null;
    const raw = String(id);
    let base = baseDef('hull', raw);
    let td = null;
    try { td = techLookup('hull', raw); } catch (err) { td = null; }
    if (!base && td && td.name) {
      if (SP.HULL_NAMES[td.name]) base = SP.HULLS[SP.HULL_NAMES[td.name]];
      else if (SP.HULL_NAMES[String(td.name).replace(/^T\d\s+/, '')]) base = SP.HULLS[SP.HULL_NAMES[String(td.name).replace(/^T\d\s+/, '')]];
    }
    if (!base && !td) {
      const it = itemLookup(raw);
      if (it) td = it;
    }
    if (!base && !td) {
      warnOnce('hull:' + raw, '[R2.space] 未知船体：' + raw);
      return null;
    }
    let out;
    if (base) out = Object.assign({}, base);
    else {
      out = { id: raw, name: raw, slots: { engine: 1, weapon: 0, defense: 0, utility: 0 }, shield: 0, armor: 100, cargo: 4, scan: 1, speed: 1, fuel: 100, display: 8.5, defaultModules: ['engine_basic'], sprite: 'ships/' + raw + '.png' };
    }
    if (td) mergeHullDef(out, td);
    if (base && td && typeof td.id === 'string') out.sourceId = td.id;
    if (!out.sprite) out.sprite = 'ships/' + out.id + '.png';
    return out;
  }
  function resolveModule(id) {
    if (id === undefined || id === null) return null;
    const raw = String(id);
    let base = baseDef('module', raw);
    let td = null;
    try { td = techLookup('module', raw); } catch (err) { td = null; }
    if (!td && !base) {
      const it = itemLookup(raw);
      if (it) td = it;
    }
    if (!base && td && typeof td.name === 'string') {
      if (SP.MODULE_NAMES[td.name]) base = SP.MODULES[SP.MODULE_NAMES[td.name]];
    }
    if (!base && !td) {
      warnOnce('module:' + raw, '[R2.space] 未知模块：' + raw);
      return null;
    }
    const out = base ? Object.assign({}, base) : { id: raw, name: raw, slot: 'weapon', fire: false };
    if (td) mergeModuleDef(out, td);
    if (!out.slot) out.slot = 'weapon';
    if (out.fire && out.kind !== 'kinetic' && out.kind !== 'energy') out.kind = 'energy';
    if (out.fire) {
      if (!(out.cooldown > 0)) out.cooldown = 1;
      if (!(out.range > 0)) out.range = 10;
      if (!(out.arc > 0)) out.arc = out.pd ? 360 : 360;
      if (!(out.damage >= 0)) out.damage = 0;
      if (!(out.shots >= 1)) out.shots = 1;
      if (out.kind === 'kinetic') {
        if (!(out.speed > 0)) out.speed = 40;
        if (!(out.turnRate >= 0)) out.turnRate = (out.tracking === 'guided' ? 3.0 : 0.4);
        if (!out.projectileKind) out.projectileKind = out.turnRate >= 2 ? 'drone' : 'slug';
        if (!(out.life > 0)) out.life = (out.range / out.speed) * 2 + 0.1;
      }
    } else {
      out.kind = null;
    }
    if (out.slot === 'engine') {
      if (!(out.thrust > 0)) out.thrust = SP.cfg.baseEngine.thrust;
      if (!(out.brake > 0)) out.brake = SP.cfg.baseEngine.brake;
      if (!(out.maxSpeed > 0)) out.maxSpeed = SP.cfg.baseEngine.maxSpeed;
      if (!(out.turnAccel > 0)) out.turnAccel = SP.cfg.baseEngine.turnAccel;
      if (!(out.turnMax > 0)) out.turnMax = SP.cfg.baseEngine.turnMax;
      out.engine = true;
    }
    return out;
  }
  SP.getHull = resolveHull;
  SP.getModule = resolveModule;
  SP.getModuleAlias = function (id) { return resolveModule(id); };
  SP.getTowerType = function (type) {
    const t = String(type || '').toLowerCase();
    if (t.indexOf('barrier') >= 0 || t.indexOf('屏障') >= 0) return SP.TOWER_TYPES.barrier_tower;
    return SP.TOWER_TYPES.auto_turret;
  };
  SP.hullIds = function () { return Object.keys(SP.HULLS); };
  SP.moduleIds = function () { return Object.keys(SP.MODULES); };

  // 兼容世界：确保 tech 的 module_* ID 也可用；resolveModule('module_x') 已处理别名。
  function towerTypeKey(type) {
    const t = String(type || '').toLowerCase();
    if (t.indexOf('barrier') >= 0 || t.indexOf('屏障') >= 0) return 'barrier_tower';
    return 'auto_turret';
  }
  function towerLevelName(level) { return SP.TOWER_LEVEL_NAMES[clamp(Math.round(level), 1, 4) - 1]; }

  // ———————————————————————————— 状态 ————————————————————————————
  SP.state = null;
  SP.lastError = '';
  SP._seq = 0;

  function newState(opts) {
    SP._seq += 1;
    const st = {
      id: 'space_' + SP._seq,
      systemId: opts.systemId || 'sandbox_system',
      systemName: opts.systemName || '沙盒星域',
      sandbox: !!opts.sandbox,
      worldBound: !!opts.worldBound,
      time: 0,
      scene: { width: numOr(opts.width, 760), height: numOr(opts.height, 460) },
      player: { leaderId: opts.leaderId || 'player', primaryShipId: null, dead: false, boost: false },
      entities: [], colonies: [], projectiles: [], fx: [], logs: [], results: [], history: [],
      _byId: new Map(), _seq: 0, _nextFlushAt: 0, _nextStateAt: 0, _logThrottle: {},
      flags: { degraded: false, layoutSynthesized: false }
    };
    st._addLog = function (text) { pushLog(st, text); };
    return st;
  }
  function uidOf(state, prefix) {
    state._seq += 1;
    return prefix + '_' + state._seq;
  }
  function uniqueId(state, base) {
    let id = String(base);
    if (!state._byId.has(id)) return id;
    let n = 2;
    while (state._byId.has(id + '_' + n)) n += 1;
    return id + '_' + n;
  }
  function pushLog(state, text) {
    state.logs.push({ t: Math.round(state.time * 100) / 100, text: String(text) });
    if (state.logs.length > 80) state.logs.splice(0, state.logs.length - 80);
  }
  function logOnce(state, key, text, interval) {
    const now = state.time;
    const last = state._logThrottle[key];
    if (last !== undefined && now - last < (interval === undefined ? 3 : interval)) return;
    state._logThrottle[key] = now;
    pushLog(state, text);
  }
  function fx(state, obj) {
    obj.born = state.time;
    if (!finite(obj.ttl)) obj.ttl = 0.4;
    state.fx.push(obj);
    if (state.fx.length > 400) state.fx.splice(0, state.fx.length - 300);
  }
  SP.drainFx = function () {
    const st = SP.state;
    if (!st) return [];
    const out = st.fx.slice();
    st.fx.length = 0;
    return out;
  };
  SP._drainFx = function (state) {
    const out = state.fx.slice();
    state.fx.length = 0;
    return out;
  };

  function makeEntity(state, data) {
    const e = Object.assign({
      id: '', kind: 'poi', name: '', x: 0, y: 0, vx: 0, vy: 0, angle: 0, angVel: 0,
      size: 4, radius: 1, sprite: '', ownerId: null, relation: 'neutral',
      alive: true, detected: false, scanned: false, signal: false, visible: false
    }, data);
    e.id = uniqueId(state, data.id || uidOf(state, data.kind || 'e'));
    state.entities.push(e);
    state._byId.set(e.id, e);
    return e;
  }
  function byId(state, id) { return state._byId.get(id) || null; }

  // ———————————————————————————— 星系内位置（world 不给 2D 坐标时按 ID 确定性摊开） ————————————————————————————
  function layoutPos(state, key, salt) {
    const w = state.scene.width;
    const h = state.scene.height;
    const a = hash01((salt || '') + ':' + key + ':x');
    const b = hash01((salt || '') + ':' + key + ':y');
    return { x: 80 + a * (w - 160), y: 80 + b * (h - 160) };
  }

  // ———————————————————————————— 天体 / POI / 神龛 / 掉落 ————————————————————————————
  const PLANET_SPRITES = { home: 'space/planet_home.png', rock: 'space/planet_rock.png', ice: 'space/planet_ice.png', gas: 'space/planet_gas.png' };
  const POI_SPRITES = { asteroid: 'space/poi_asteroid.png', derelict: 'space/poi_derelict.png', ruin: 'space/poi_ruin.png', station: 'space/poi_station.png', anomaly: 'space/poi_anomaly.png', nest: 'space/poi_nest.png' };
  SP.POI_KIND_NAMES = { asteroid: '小行星', derelict: '残骸', wreck: '残骸', ruin: '远古遗迹', station: '空间站', cache: '资源缓存', anomaly: '异常信号', nest: '敌对巢穴', shrine: '深空神龛' };

  function addStar(state, o) {
    o = o || {};
    const size = numOr(o.size, 90);
    return makeEntity(state, {
      id: o.id || uidOf(state, 'star'), kind: 'star', name: o.name || '恒星', x: numOr(o.x, state.scene.width * 0.8), y: numOr(o.y, state.scene.height * 0.75),
      size: size, radius: size * 0.42, sprite: normSprite(o.sprite) || 'space/star.png', signal: false, visible: true,
      detected: true, scanned: !!o.scanned, starColor: o.starColor || 'white', ownerId: null, relation: 'neutral'
    });
  }
  function planetSpriteType(o) {
    let t = String(o.planetType || o.variant || '').toLowerCase();
    if (!t) {
      const s = String(o.sprite || '');
      if (s.indexOf('home') >= 0) t = 'home';
      else if (s.indexOf('ice') >= 0) t = 'ice';
      else if (s.indexOf('gas') >= 0) t = 'gas';
      else if (s.indexOf('rock') >= 0) t = 'rock';
    }
    if (t === 'habitable' || t === 'ocean' || t === 'home') return 'home';
    if (t === 'ice' || t === 'frozen') return 'ice';
    if (t === 'gas') return 'gas';
    if (t === 'lava' || t === 'desert' || t === 'barren' || t === 'rock') return 'rock';
    return 'rock';
  }
  function addPlanet(state, o) {
    o = o || {};
    const size = numOr(o.size, 42);
    const ptype = planetSpriteType(o);
    const resources = Array.isArray(o.resources) ? o.resources.slice() : (o.resources && typeof o.resources === 'object' ? Object.keys(o.resources) : []);
    return makeEntity(state, {
      id: o.id || uidOf(state, 'planet'), kind: 'planet', name: o.name || '行星', x: numOr(o.x, state.scene.width * 0.5), y: numOr(o.y, state.scene.height * 0.5),
      size: size, radius: size * 0.4, sprite: normSprite(o.sprite) || PLANET_SPRITES[ptype] || PLANET_SPRITES.rock,
      planetType: ptype, resources: resources, visible: true, signal: false, detected: true, scanned: !!o.scanned,
      homeLeaderId: o.homeLeaderId || null, landable: o.landable !== false, ownerId: o.ownerId || null, relation: 'neutral', poiId: o.poiId || null
    });
  }
  function addPoi(state, o) {
    o = o || {};
    let k = String(o.poiKind || o.kind || o.type || 'anomaly').toLowerCase();
    if (k === 'wreck') k = 'derelict';
    if (k === 'cache') k = 'station';
    if (k === 'signal' || k === 'unknown') k = 'anomaly';
    if (!POI_SPRITES[k]) k = 'anomaly';
    const size = numOr(o.size, k === 'station' ? 22 : (k === 'derelict' ? 20 : 18));
    return makeEntity(state, {
      id: o.id || uidOf(state, 'poi'), kind: 'poi', name: o.name || SP.POI_KIND_NAMES[k] || '未知信号',
      poiKind: k, x: numOr(o.x, state.scene.width * 0.5), y: numOr(o.y, state.scene.height * 0.5), size: size, radius: size * 0.35,
      sprite: normSprite(o.sprite) || POI_SPRITES[k], resources: Array.isArray(o.resources) ? o.resources.slice() : [],
      signal: o.visible !== true && o.signal !== false, visible: o.visible === true, detected: false, scanned: !!o.scanned, ownerId: null, relation: 'neutral', rawKind: o.rawKind || k
    });
  }
  function addShrine(state, o) {
    o = o || {};
    const size = numOr(o.size, 26);
    return makeEntity(state, {
      id: o.id || uidOf(state, 'shrine'), kind: 'shrine', name: o.name || '深空神龛', x: numOr(o.x, state.scene.width * 0.5), y: numOr(o.y, state.scene.height * 0.5),
      size: size, radius: size * 0.35, sprite: normSprite(o.sprite) || 'space/poi_shrine.png',
      hasCore: o.hasCore !== false, coreId: o.coreId || null, coreTaken: o.hasCore === false,
      signal: true, visible: false, detected: false, scanned: !!o.scanned, ownerId: null, relation: 'neutral'
    });
  }
  function itemName(id) {
    const d = dssRef();
    if (d && d.item && typeof d.item.get === 'function') {
      try { const it = d.item.get(id); if (it && it.name) return it.name; } catch (err) { /* 忽略 */ }
    }
    return SP.ITEM_NAMES[id] || String(id);
  }
  function itemSprite(id) { return ITEM_SPRITES[id] || ''; }
  SP.itemName = itemName;
  function addLootEntity(state, o) {
    o = o || {};
    const count = Math.max(1, Math.round(numOr(o.count, 1)));
    const itemId = String(o.itemId || 'db_core');
    return makeEntity(state, {
      id: o.id || uidOf(state, 'loot'), kind: 'loot', itemId: itemId, count: count, coreId: o.coreId || null, name: itemName(itemId) + ' ×' + count,
      x: numOr(o.x, state.scene.width * 0.5), y: numOr(o.y, state.scene.height * 0.5), size: numOr(o.size, 3.8), radius: 1.3,
      sprite: normSprite(o.sprite) || itemSprite(itemId), signal: o.signal !== false, visible: o.visible === true,
      detected: o.detected === true || o.visible === true, scanned: o.scanned === true || o.visible === true, ownerId: null, relation: 'neutral',
      pickupDelay: o.pickupDelay, pickupHandledByWorld: false, fromId: o.fromId || null, dropped: !!o.dropped
    });
  }
  SP.addLoot = function (spec) {
    const st = SP.state;
    if (!st) return null;
    return addLootEntity(st, spec || {});
  };

  // ———————————————————————————— 舰船 ————————————————————————————
  function normalizeCargo(spec, cap) {
    let capacity = numOr(cap, 4);
    let items = {};
    let used = null;
    const c = spec.cargo;
    if (typeof c === 'number') used = Math.max(0, c);
    else if (Array.isArray(c)) {
      for (const it of c) {
        if (it == null) continue;
        if (typeof it === 'string') items[it] = (items[it] || 0) + 1;
        else if (typeof it === 'object') {
          const id = it.itemId || it.id; const n = Math.max(0, Math.round(numOr(it.count, numOr(it.n, 1))));
          if (id && n > 0) items[id] = (items[id] || 0) + n;
        }
      }
    } else if (c && typeof c === 'object') {
      if (finite(c.capacity)) capacity = c.capacity;
      const src = c.items !== undefined ? c.items : (c.contents !== undefined ? c.contents : null);
      if (Array.isArray(src)) {
        for (const it of src) {
          if (!it || typeof it !== 'object') continue;
          const id = it.itemId || it.id; const n = Math.max(0, Math.round(numOr(it.count, numOr(it.n, 1))));
          if (id && n > 0) items[id] = (items[id] || 0) + n;
        }
      } else if (src && typeof src === 'object') {
        for (const k of Object.keys(src)) {
          const n = Math.max(0, Math.round(numOr(src[k], 0)));
          if (n > 0) items[k] = (items[k] || 0) + n;
        }
      }
      if (finite(c.used)) used = c.used;
    }
    if (finite(spec.cargoUsed)) used = spec.cargoUsed;
    if (finite(spec.cargoCapacity)) capacity = spec.cargoCapacity;
    let sum = 0;
    for (const k of Object.keys(items)) sum += items[k];
    if (used === null) used = sum;
    capacity = Math.max(capacity || 0, used || 0);
    return { capacity: capacity, used: used, items: items };
  }
  function cargoAdd(ship, itemId, count) {
    const n = Math.max(0, Math.round(numOr(count, 1)));
    ship.cargo.items[itemId] = (ship.cargo.items[itemId] || 0) + n;
    ship.cargo.used += n;
  }
  function cargoFree(ship) { return Math.max(0, ship.cargo.capacity - ship.cargo.used); }
  function cargoSnapshot(ship) {
    return { capacity: ship.cargo.capacity, used: ship.cargo.used, items: Object.assign({}, ship.cargo.items) };
  }

  function relationFromOwner(state, ownerId) {
    if (ownerId === null || ownerId === undefined) return 'neutral';
    if (ownerId === state.player.leaderId) return 'self';
    if (!state.worldBound) return 'neutral';
    const w = R2.world;
    if (!w) return 'neutral';
    const pid = state.player.leaderId;
    const fns = ['relation', 'relationStatus', 'getRelation', 'relationBetween', 'getRelationBetween', 'diplomacyRelation'];
    for (const n of fns) {
      if (typeof w[n] !== 'function') continue;
      try {
        const r = normRelation(w[n](pid, ownerId));
        if (r) return r;
      } catch (err) { /* 继续 */ }
    }
    return 'neutral';
  }
  function setPrimaryShip(state, ship, silent) {
    if (!ship || !ship.alive) return;
    const old = state.player.primaryShipId ? byId(state, state.player.primaryShipId) : null;
    if (old && old !== ship) {
      old.isPrimary = false;
      old.aiMode = 'escort';
      old.boost = false;
      old.waypoint = null;
    }
    ship.isPrimary = true;
    ship.aiMode = 'player';
    state.player.primaryShipId = ship.id;
    state.player.dead = false;
    SP.state && state === SP.state && (void silent);
  }
  function addShip(state, spec, opts) {
    spec = spec || {};
    const hull = resolveHull(spec.hullId || spec.hull || spec.template || spec.designHullId || 'hull_t3_cn');
    if (!hull) return null;
    const ownerId = ownerIdOf(spec.ownerId !== undefined ? spec.ownerId : (spec.owner !== undefined ? spec.owner : (spec.leaderId !== undefined ? spec.leaderId : spec.leader)));
    const myLeader = state.player.leaderId;
    const ownedByPlayer = ownerId !== null && ownerId === myLeader;
    const rawModules = [];
    const mm = spec.modules !== undefined ? spec.modules : (spec.moduleIds !== undefined ? spec.moduleIds : (spec.loadout !== undefined ? spec.loadout : (spec.module !== undefined ? [spec.module] : [])));
    if (Array.isArray(mm)) {
      for (const it of mm) {
        if (it == null) continue;
        if (typeof it === 'object') {
          if (it.id !== undefined) rawModules.push(String(it.id));
          else if (it.moduleId !== undefined) rawModules.push(String(it.moduleId));
        } else rawModules.push(String(it));
      }
    } else if (typeof mm === 'string') rawModules.push(mm);
    const moduleList = rawModules.length ? rawModules : (Array.isArray(hull.defaultModules) ? hull.defaultModules.slice() : []);
    const resolved = [];
    for (const mid of moduleList) {
      const def = resolveModule(mid);
      if (!def) continue;
      if (def.ship === false && hull.id !== 'hostile_raider') { warnOnce('modship:' + mid, '[R2.space] 模块不是舰载模块，已忽略：' + mid); continue; }
      resolved.push({ rawId: mid, def: def });
    }
    const slotLimits = { engine: 0, weapon: 0, defense: 0, utility: 0 };
    for (const k of SP.SLOT_KEYS) slotLimits[k] = Math.max(0, Math.round(numOr(hull.slots && hull.slots[k], 0)));
    const used = { engine: 0, weapon: 0, defense: 0, utility: 0 };
    const accepted = [];
    for (const r of resolved) {
      const slot = r.def.slot && slotLimits[r.def.slot] !== undefined ? r.def.slot : 'utility';
      if ((used[slot] || 0) < (slotLimits[slot] || 0)) {
        used[slot] += 1;
        accepted.push(r);
      } else {
        warnOnce('slot:' + hull.id + ':' + r.rawId, '[R2.space] 槽位不足，忽略模块 ' + r.rawId + '（' + hull.id + '）');
      }
    }
    if (used.engine === 0 && slotLimits.engine > 0) {
      const eng = resolveModule('engine_basic');
      if (eng) { accepted.unshift({ rawId: 'engine_basic', def: eng, auto: true }); used.engine += 1; }
    }
    let maxShield = numOr(hull.shield, 0);
    let maxArmor = numOr(hull.armor, 100);
    let cargoCap = numOr(hull.cargo, 4);
    let scanMul = numOr(hull.scan, 1);
    let fuelCap = numOr(hull.fuel, 100);
    let engine = null;
    const weapons = [];
    const moduleInfo = [];
    for (const r of accepted) {
      const d = r.def;
      if (d.engine || d.slot === 'engine') { if (!engine) engine = d; }
      if (d.shieldBonus) maxShield += d.shieldBonus;
      if (d.scanBonus) scanMul += d.scanBonus;
      if (d.cargoBonus) cargoCap += d.cargoBonus;
      if (d.fuelBonus) fuelCap += d.fuelBonus;
      if (d.fire) weapons.push({ moduleId: r.rawId, def: d, cd: 0 });
      moduleInfo.push({ id: r.rawId, canonicalId: d.id, name: d.name, slot: d.slot });
    }
    if (!engine) engine = resolveModule('engine_basic') || { thrust: 7, brake: 9, maxSpeed: 12, turnAccel: 11, turnMax: 2.4 };
    const speedMul = numOr(engine.speedMultiplier, numOr(engine.maxSpeed / SP.cfg.baseEngine.maxSpeed, 1));
    const hullSpeedMul = numOr(hull.speed, 1);
    const ship = makeEntity(state, {
      id: spec.id !== undefined ? String(spec.id) : uidOf(state, 'ship'),
      kind: 'ship', name: spec.name || hull.name || hull.id,
      ownerId: ownerId, relation: ownedByPlayer ? 'self' : (normRelation(spec.relation) || relationFromOwner(state, ownerId)),
      x: numOr(spec.x, numOr(spec.pos && spec.pos.x, state.scene.width * 0.2)),
      y: numOr(spec.y, numOr(spec.pos && spec.pos.y, state.scene.height * 0.55)),
      angle: numOr(spec.angle, 0), angVel: 0, size: numOr(hull.display, numOr(spec.display, 8.5)), radius: numOr(spec.radius, 2.2),
      sprite: normSprite(spec.sprite) || hull.sprite || ('ships/' + hull.id + '.png'),
      signal: !ownedByPlayer, visible: false, detected: ownedByPlayer, scanned: ownedByPlayer,
      hullId: hull.id, hullName: hull.name, hullTier: hull.tier || 2, hullCulture: hull.culture || '',
      modules: moduleInfo.map(function (m) { return m.id; }), moduleInfo: moduleInfo,
      maxShield: maxShield, shield: clamp(numOr(spec.shield, numOr(spec.shieldHp, maxShield)), 0, maxShield),
      maxArmor: maxArmor, armor: clamp(numOr(spec.armor, numOr(spec.armorHp, numOr(spec.hp, maxArmor))), 0, maxArmor),
      cargo: normalizeCargo(spec, spec.cargoCapacity !== undefined ? Math.max(cargoCap, numOr(spec.cargoCapacity, cargoCap)) : cargoCap),
      cargoBase: cargoCap, fuelCap: fuelCap + numOr(spec.fuelBonus, 0), fuelBonus: numOr(spec.fuelBonus, 0),
      scanRange: SP.cfg.scanBase * scanMul, scanMul: scanMul, fuelBase: numOr(hull.fuel, 100),
      thrust: numOr(engine.thrust, 7), brake: numOr(engine.brake, 9), maxSpeed: numOr(engine.maxSpeed, 12) * hullSpeedMul,
      turnAccel: numOr(engine.turnAccel, 11), turnMax: numOr(engine.turnMax, 2.4),
      engineId: engine.id, weapons: weapons, boost: false, waypoint: null, focusTargetId: null,
      lastDamageAt: -9999, dead: false, isPrimary: false, aiMode: 'escort', aiTargetId: null, aiNextThink: 0,
      aggroUntil: -1, aggroOwnerId: null, aggroRange: numOr(spec.aggroRange, SP.cfg.aggroRange),
      techShipId: spec.techShipId || null, localOnly: !!spec.localOnly,
      _dirty: false, _orbitDir: (hashStr(String(spec.id || 'ship')) & 1) ? 1 : -1, _orbitAngle: hash01('orbit:' + String(spec.id || 'ship')) * TAU
    });
    if (ownedByPlayer) {
      if (spec.primary === true || spec.isPrimary === true || !state.player.primaryShipId) setPrimaryShip(state, ship, true);
    } else {
      ship.aiMode = 'hostile';
    }
    if (!state.player.primaryShipId && ownedByPlayer) setPrimaryShip(state, ship, true);
    return ship;
  }
  SP.spawnShip = function (spec) {
    const st = SP.state;
    if (!st) return null;
    return addShip(st, spec || {});
  };

  // ———————————————————————————— 殖民地 / 防御塔 / 核心 ————————————————————————————
  function recomputeShared(state, colony, opts) {
    let max = 0;
    let alive = 0;
    for (const tid of colony.towerIds) {
      const t = byId(state, tid);
      if (t && t.alive) { max += numOr(t.sharedContribution, 0); alive += 1; }
    }
    colony.shared.max = max;
    colony.towersAlive = alive;
    if (max <= 0) {
      colony.shared.value = 0;
    } else if (opts && opts.initial) {
      colony.shared.value = opts.value !== undefined && opts.value !== null ? clamp(numOr(opts.value, max), 0, max) : max;
    } else {
      colony.shared.value = Math.min(numOr(colony.shared.value, 0), max);
    }
    if (alive <= 0) colony.shared.value = 0;
  }
  function addTower(state, colony, t, index, total, ringR) {
    t = t || {};
    const typeKey = towerTypeKey(t.towerType || t.type || t.kind || (t.shieldBonus !== undefined && t.fire !== true ? 'barrier_tower' : 'auto_turret'));
    const def = SP.TOWER_TYPES[typeKey];
    const level = clamp(Math.round(numOr(t.level !== undefined ? t.level : (t.tier !== undefined ? t.tier : t.rank), 1)), 1, 4);
    const lv = def.levels[level - 1];
    let moduleId = t.moduleId !== undefined ? t.moduleId : (t.module !== undefined ? t.module : (t.weapon !== undefined ? t.weapon : (t.shieldModule !== undefined ? t.shieldModule : (Array.isArray(t.modules) ? t.modules[0] : undefined))));
    let mod = moduleId !== undefined && moduleId !== null ? resolveModule(moduleId) : null;
    if (typeKey === 'auto_turret') {
      if (!mod || !mod.fire) {
        if (mod) warnOnce('tower-mod:' + moduleId, '[R2.space] 自动炮塔武器模块不适用，回退为基础自动炮：' + moduleId);
        mod = resolveModule('basic_autocannon'); moduleId = 'basic_autocannon';
      }
    } else {
      if (mod && !(mod.shieldBonus > 0)) { warnOnce('tower-shield:' + moduleId, '[R2.space] 屏障塔护盾模块不适用，已忽略：' + moduleId); mod = null; moduleId = null; }
    }
    const personalShield = lv.shield + (typeKey === 'barrier_tower' && mod ? (mod.shieldBonus || 0) : 0);
    const shared = lv.shared + (typeKey === 'barrier_tower' && mod ? (mod.shieldBonus || 0) : 0);
    if (t.alive === false || t.destroyed === true) return null;
    let x = finite(t.x) ? t.x : null;
    let y = finite(t.y) ? t.y : null;
    if (x === null || y === null) {
      const ang = -Math.PI / 2 + (index / Math.max(1, total)) * TAU;
      x = colony.x + Math.cos(ang) * ringR;
      y = colony.y + Math.sin(ang) * ringR;
    }
    const tower = makeEntity(state, {
      id: t.id !== undefined ? String(t.id) : uidOf(state, 'tower'), kind: 'tower',
      name: def.name + ' ' + towerLevelName(level), towerType: typeKey, level: level,
      colonyId: colony.id, ownerId: colony.ownerId, relation: colony.relation, x: x, y: y, angle: numOr(t.angle, 0),
      size: 6.5, radius: 2.3, sprite: def.sprite, signal: true, visible: false,
      detected: colony.relation === 'self', scanned: colony.relation === 'self',
      moduleId: moduleId !== undefined && moduleId !== null ? String(moduleId) : null, moduleName: mod ? mod.name : '',
      sharedContribution: shared, maxShield: personalShield, shield: clamp(numOr(t.shield, numOr(t.shieldHp, personalShield)), 0, personalShield),
      maxArmor: lv.armor, armor: clamp(numOr(t.armor, numOr(t.armorHp, numOr(t.hp, lv.armor))), 0, lv.armor),
      weapons: mod && mod.fire ? [{ moduleId: String(moduleId), def: mod, cd: 0 }] : [], turret360: true, lastDamageAt: -9999
    });
    if (tower.armor <= 0) { tower.alive = false; return null; }
    return tower;
  }
  function addColony(state, spec) {
    spec = spec || {};
    const ownerId = ownerIdOf(spec.ownerId !== undefined ? spec.ownerId : (spec.leaderId !== undefined ? spec.leaderId : spec.owner));
    const relation = ownerId !== null && ownerId === state.player.leaderId ? 'self' : (normRelation(spec.relation) || relationFromOwner(state, ownerId));
    const x = numOr(spec.x, state.scene.width * 0.5);
    const y = numOr(spec.y, state.scene.height * 0.5);
    const radius = numOr(spec.radius, 15);
    const colony = {
      id: spec.id !== undefined ? String(spec.id) : uidOf(state, 'colony'), name: spec.name || '殖民地', ownerId: ownerId, relation: relation,
      x: x, y: y, radius: radius, shared: { value: 0, max: 0, lastDamageAt: -9999 }, coreId: null, towerIds: [], towersAlive: 0,
      coreDestroyed: false, capturable: false, capturedBy: null, initialOwnerId: ownerId, localOnly: !!spec.localOnly, worldColonyId: spec.worldColonyId || null,
      layoutSynthesized: !!spec.layoutSynthesized
    };
    state.colonies.push(colony);
    // 殖民地地标（可点击、可接管；核心与塔叠在上面）
    makeEntity(state, {
      id: colony.id, kind: 'colony', name: colony.name, colonyId: colony.id, ownerId: ownerId, relation: relation,
      x: x, y: y, size: radius * 2, radius: radius * 0.8, sprite: normSprite(spec.markerSprite) || 'space/poi_station.png',
      signal: true, visible: false, detected: relation === 'self', scanned: relation === 'self'
    });
    // 核心
    const coreSpecRaw = spec.core;
    const wantsCore = spec.hasCore !== false && coreSpecRaw !== false && spec.coreLost !== true && spec.coreDestroyed !== true;
    let coreSpec = (coreSpecRaw && typeof coreSpecRaw === 'object') ? coreSpecRaw : {};
    if (wantsCore) {
      const coreId = coreSpec.id || spec.coreId || (colony.id + '_core');
      const coreMax = firstNum(coreSpec, ['maxArmor', 'armorMax', 'maxHp']) || firstNum(spec, ['coreMaxArmor']) || SP.cfg.coreArmorDefault;
      const coreArmor = firstNum(coreSpec, ['armor', 'hp', 'currentArmor', 'armorHp']);
      const armorNow = coreArmor === null ? (firstNum(spec, ['coreArmor', 'coreHp']) === null ? coreMax : firstNum(spec, ['coreArmor', 'coreHp'])) : coreArmor;
      colony.coreId = coreId;
      if (coreArmor === 0 || spec.coreArmor === 0) {
        colony.coreDestroyed = true;
      } else {
        makeEntity(state, {
          id: coreId, kind: 'core', name: '虫洞核心', colonyId: colony.id, ownerId: ownerId, relation: relation,
          x: x, y: y, size: 12, radius: 4.2, sprite: 'buildings/wormhole_core.png', signal: true, visible: false,
          detected: relation === 'self', scanned: relation === 'self',
          shield: 0, maxShield: 0, armor: Math.max(0, Math.min(armorNow, coreMax)), maxArmor: coreMax, lastDamageAt: -9999, core: true
        });
      }
    } else {
      colony.coreDestroyed = true;
    }
    // 防御塔
    const towers = Array.isArray(spec.towers) ? spec.towers : [];
    const activeTowerSpecs = [];
    for (const t of towers) {
      if (!t || t.alive === false || t.destroyed === true) continue;
      activeTowerSpecs.push(t);
    }
    const ringR = Math.max(10, radius * 0.78);
    for (let i = 0; i < activeTowerSpecs.length; i += 1) {
      const tower = addTower(state, colony, activeTowerSpecs[i], i, activeTowerSpecs.length, ringR);
      if (tower) colony.towerIds.push(tower.id);
    }
    const ss = spec.sharedShield;
    let initVal;
    if (typeof ss === 'number') initVal = ss;
    else if (ss && typeof ss === 'object') initVal = firstNum(ss, ['value', 'hp', 'current', 'shield', 'currentShield']);
    recomputeShared(state, colony, { initial: true, value: initVal });
    updateCapturable(state, colony);
    return colony;
  }
  function updateCapturable(state, colony) {
    const was = colony.capturable;
    colony.capturable = colony.towersAlive === 0 && colony.coreDestroyed;
    if (colony.capturable && !was) pushLog(state, '殖民地「' + colony.name + '」防御已清空，可登陆接管');
    return colony.capturable;
  }
  function colonyOf(state, colonyId) {
    for (const c of state.colonies) if (c.id === colonyId) return c;
    return null;
  }
  function findColonyEntity(state, entity) {
    if (!entity) return null;
    if (entity.colonyId) return colonyOf(state, entity.colonyId);
    if (entity.kind === 'colony') return colonyOf(state, entity.id);
    return null;
  }

  // ———————————————————————————— 世界适配：读取星系 ————————————————————————————
  function callWorld(names, args) {
    const w = R2.world;
    if (!w) return { found: false, value: undefined };
    for (const n of names) {
      if (typeof w[n] !== 'function') continue;
      try {
        return { found: true, value: w[n].apply(w, args || []) };
      } catch (err) {
        warnOnce('worldfn:' + n, '[R2.space] R2.world.' + n + ' 调用失败：' + (err && err.message ? err.message : err));
        return { found: true, value: undefined };
      }
    }
    return { found: false, value: undefined };
  }
  function worldPlayerLeader() {
    let v = null;
    try {
      // world 已开局的玩家领袖优先（权威）；world 未开局/未加载时才退回 shell 的选择状态
      if (R2.world && typeof R2.world.playerLeader === 'function') v = R2.world.playerLeader();
      else if (R2.world && typeof R2.world.getPlayerLeader === 'function') v = R2.world.getPlayerLeader();
      if (!v && R2.state && R2.state.leader) v = R2.state.leader;
      if (v && typeof v === 'object') v = v.id || v.leaderId || null;
    } catch (err) { v = null; }
    return v ? String(v) : null;
  }
  function readWorldSystem(systemId) {
    const w = R2.world;
    if (!w) return undefined;
    if (systemId !== undefined && systemId !== null) {
      const fns = ['system', 'getSystem', 'getSystemData', 'starSystem'];
      for (const n of fns) {
        if (typeof w[n] !== 'function') continue;
        try {
          const v = w[n](systemId);
          if (v && typeof v.then === 'function') return v;
          if (v && typeof v === 'object') return v;
        } catch (err) { /* 继续 */ }
      }
      try {
        const v = tableGet(w.systems, String(systemId));
        if (v) return v;
      } catch (err) { /* 忽略 */ }
      return undefined;
    }
    // 当前星系
    try {
      if (typeof w.currentSystem === 'function') {
        const cid = w.currentSystem();
        if (cid) { const v = readWorldSystem(cid); if (v) return v; }
      }
    } catch (err) { /* 继续 */ }
    return undefined;
  }
  function readWorldLeaderInfo(leaderId) {
    const w = R2.world;
    if (!w || !leaderId) return null;
    if (typeof w.leader === 'function') {
      try { return w.leader(leaderId); } catch (err) { /* 忽略 */ }
    }
    return null;
  }
  function readWorldShip(leaderId) {
    const w = R2.world;
    if (!w || typeof w.ship !== 'function') return null;
    try { return w.ship(leaderId); } catch (err) { return null; }
  }
  function readTechShipDesign(leaderId, worldShip) {
    const t = R2.tech;
    if (!t) return null;
    let rec = null;
    try {
      if (worldShip && worldShip.id && typeof t.getShip === 'function') rec = t.getShip(worldShip.id);
    } catch (err) { rec = null; }
    if (!rec && typeof t.getShips === 'function') {
      try {
        const list = t.getShips() || [];
        for (let i = list.length - 1; i >= 0; i -= 1) {
          const r = list[i];
          if (r && r.hullId && r.built !== false && (r.owner === leaderId || r.leaderId === leaderId)) { rec = r; break; }
        }
      } catch (err) { rec = null; }
    }
    // 船坞脚本尚未加载时，直接读 tech 的存档状态里的 ships 列表（tech 自己的数据，不另存一份）
    if (!rec && t.state && Array.isArray(t.state.ships)) {
      const list = t.state.ships;
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const r = list[i];
        if (r && r.hullId && r.built !== false && (r.owner === leaderId || r.leaderId === leaderId)) { rec = r; break; }
      }
    }
    return rec;
  }
  function addWorldShip(state, leaderId, shipData, opts) {
    opts = opts || {};
    const design = readTechShipDesign(leaderId, shipData) || null;
    if (design && design.hullId) {
      return addShip(state, {
        id: opts.id || (shipData && shipData.id) || undefined, ownerId: leaderId, hullId: design.hullId,
        modules: design.moduleIds || design.modules || [], name: opts.name || design.hullName || undefined,
        shield: opts.current !== false ? (finite(design.shield) ? design.shield : undefined) : undefined,
        armor: opts.current !== false ? (finite(design.armor) ? design.armor : undefined) : undefined,
        cargoCapacity: shipData && finite(shipData.cargoCap) ? shipData.cargoCap : undefined,
        cargo: shipData && shipData.cargo, primary: opts.primary === true, relation: opts.relation,
        x: opts.x, y: opts.y, angle: opts.angle, techShipId: design.id || null, localOnly: opts.localOnly === true
      });
    }
    if (opts.hullId) {
      return addShip(state, {
        id: opts.id, ownerId: leaderId, hullId: opts.hullId, modules: opts.modules, name: opts.name,
        cargoCapacity: shipData && finite(shipData.cargoCap) ? shipData.cargoCap : undefined,
        cargo: shipData && shipData.cargo, primary: opts.primary === true, relation: opts.relation,
        x: opts.x, y: opts.y, angle: opts.angle, techShipId: opts.techShipId || null, localOnly: opts.localOnly === true
      });
    }
    return null;
  }
  function defaultAiHullFor(leaderId) {
    let culture = null;
    let tier = 3;
    const info = readWorldLeaderInfo(leaderId);
    if (info) {
      culture = info.culture || info.cultureName || null;
      if (info.tech && finite(info.tech.tier)) tier = info.tech.tier;
    }
    if (!culture) {
      const t = R2.tech;
      if (t && t.leaderCultures) culture = t.leaderCultures[leaderId] || null;
    }
    const c = String(culture || '').toLowerCase();
    const western = c === 'west' || c === 'us' || c === 'western' || c.indexOf('西环') >= 0;
    const lvl = clamp(Math.round(numOr(tier, 3)), 3, 5);
    return 'hull_t' + lvl + (western ? '_us' : '_cn');
  }
  function addWorldPoi(state, poi, seen, posSalt) {
    if (!poi || !poi.id || seen[poi.id]) return null;
    seen[poi.id] = true;
    const kind = String(poi.kind || 'anomaly').toLowerCase();
    const pos = layoutPos(state, poi.id, posSalt);
    const base = { id: poi.id, name: poi.name || undefined, x: pos.x, y: pos.y, resources: poi.resources, scanned: false, poiId: poi.id };
    if (kind === 'planet') {
      return addPlanet(state, Object.assign(base, {
        planetType: poi.planetType, sprite: null, homeLeaderId: poi.homeLeaderId || null,
        landable: poi.planetType !== 'gas', resources: poi.resources || []
      }));
    }
    if (kind === 'shrine' || kind === 'ruin' && poi.coreId) {
      // 神龛/遗迹：coreId 是否存在以核心实际位置为准
      let hasCore = !!poi.coreId;
      if (hasCore) {
        const core = readWorldCore(poi.coreId);
        if (core && core.location !== 'site') hasCore = false;
      }
      return addShrine(state, Object.assign(base, {
        hasCore: hasCore, coreId: poi.coreId || null,
        sprite: poi.variant === 'ruin' || String(poi.spriteId || '').indexOf('ruin') >= 0 ? 'space/poi_ruin.png' : 'space/poi_shrine.png'
      }));
    }
    return addPoi(state, Object.assign(base, {
      poiKind: kind, rawKind: kind, signal: poi.signal !== false, visible: false,
      sprite: kind === 'wreck' ? 'space/poi_derelict.png' : undefined
    }));
  }
  function readWorldCore(coreId) {
    const w = R2.world;
    if (!w || !coreId) return null;
    try {
      if (typeof w.core === 'function') {
        const c = w.core(coreId);
        if (c) return c;
      }
    } catch (err) { /* 继续 */ }
    return null;
  }
  function readWorldCores() {
    const w = R2.world;
    if (!w) return [];
    try {
      if (typeof w.cores === 'function') {
        const list = w.cores();
        if (Array.isArray(list)) return list;
      }
    } catch (err) { /* 忽略 */ }
    return [];
  }
  function worldColonyVisible(state) {
    const w = R2.world;
    const out = [];
    const seen = Object.create(null);
    function add(c) {
      if (!c || !c.id || seen[c.id]) return;
      if (c.systemId !== state.systemId) return;
      seen[c.id] = true;
      out.push(c);
    }
    if (!w) return out;
    try {
      if (typeof w.visibleTargets === 'function') {
        const vt = w.visibleTargets(state.player.leaderId);
        if (vt && Array.isArray(vt.colonies)) {
          for (const c of vt.colonies) add(c);
        }
      }
    } catch (err) { /* 忽略 */ }
    // 当前星系内的全部殖民地：包括无主/废弃殖民地（visibleTargets 只列有主的），以及中立/未结盟的殖民地
    try {
      if (typeof w.colonies === 'function') {
        const list = w.colonies();
        if (Array.isArray(list)) {
          for (const c of list) add(c);
        }
      }
    } catch (err) { /* 忽略 */ }
    return out;
  }
  function worldColonyLayout(state, col) {
    const w = R2.world;
    const fns = ['getColonyLayout', 'colonyLayout', 'colonyDefenseLayout', 'getColonyDefense'];
    for (const n of fns) {
      if (typeof w[n] !== 'function') continue;
      try {
        const v = w[n](col.id);
        if (v && typeof v === 'object' && (v.core !== undefined || Array.isArray(v.towers))) return v;
      } catch (err) { /* 继续 */ }
    }
    return null;
  }
  function addWorldColony(state, col, poiPos) {
    if (!col || !col.id) return null;
    const ownerId = ownerIdOf(col.owner !== undefined ? col.owner : col.ownerId);
    const relation = ownerId === state.player.leaderId ? 'self' : relationFromOwner(state, ownerId);
    const pos = poiPos || layoutPos(state, 'colony:' + col.id, 'col');
    const layout = worldColonyLayout(state, col);
    let towers;
    let coreSpec;
    let hasCore;
    let synthesized = false;
    if (layout) {
      towers = Array.isArray(layout.towers) ? layout.towers : [];
      coreSpec = layout.core && typeof layout.core === 'object' ? layout.core : {};
      hasCore = layout.hasCore !== undefined ? !!layout.hasCore : (col.hasCore !== false && col.coreLost !== true);
    } else {
      synthesized = true;
      const level = clamp(Math.round(numOr((function () { const info = readWorldLeaderInfo(ownerId); return info && info.tech ? info.tech.tier : 2; })(), 2)) - 1, 1, 4);
      towers = [];
      const turretCount = col.kind === 'home' ? 2 : 1;
      for (let i = 0; i < turretCount; i += 1) towers.push({ id: col.id + '_turret_' + (i + 1), type: 'auto_turret', level: level, moduleId: 'basic_autocannon' });
      towers.push({ id: col.id + '_barrier_1', type: 'barrier_tower', level: level, moduleId: 'shield_deflector' });
      coreSpec = {};
      hasCore = col.hasCore !== false && col.coreLost !== true;
      state.flags.layoutSynthesized = true;
    }
    return addColony(state, {
      id: col.id, name: col.name || '殖民地', ownerId: ownerId, relation: relation, x: pos.x, y: pos.y, radius: 15,
      core: hasCore ? coreSpec : false, hasCore: hasCore, towers: towers,
      sharedShield: layout && layout.sharedShield, markerSprite: 'space/poi_station.png',
      worldColonyId: col.id, layoutSynthesized: synthesized
    });
  }
  function buildWorldScene(arg, sys) {
    const w = R2.world;
    const leaderId = arg.leaderId || worldPlayerLeader() || 'player';
    const worldShip = readWorldShip(leaderId);
    if (!worldShip) {
      SP.lastError = 'R2.world 尚未开局或没有玩家舰';
      return null;
    }
    if (worldShip.active === false || worldShip.destroyed === true) {
      SP.lastError = '玩家舰不存在或已被击毁；请回船坞重建';
      return null;
    }
    if (worldShip.jumping) {
      SP.lastError = '玩家舰正在跃迁中';
      return null;
    }
    const systemId = String(sys.id || sys.systemId || arg.systemId || '');
    if (!systemId) { SP.lastError = '星系缺少 ID'; return null; }
    if (worldShip.system && worldShip.system !== systemId) {
      SP.lastError = '玩家舰不在该星系（在 ' + worldShip.system + '，目标 ' + systemId + '）';
      return null;
    }
    const state = newState({ systemId: systemId, systemName: sys.name || systemId, sandbox: false, worldBound: true, width: 820, height: 480, leaderId: leaderId });
    state.worldShipId = worldShip.id || null;
    const salt = 'sys:' + systemId;
    // 恒星（world 星系只有 star 颜色，不存 2D 坐标：展示用背景天体）
    addStar(state, { id: 'star_' + systemId, name: (sys.name || systemId) + ' 恒星', x: state.scene.width * 0.82, y: state.scene.height * 0.72, size: 96, starColor: sys.star || 'white' });
    // POI（行星/神龛/残骸/遗迹/缓存/巢穴/异常信号）
    const seen = Object.create(null);
    let pois = [];
    try { pois = Array.isArray(sys.pois) ? sys.pois : []; } catch (err) { pois = []; }
    if (!pois.length && w && typeof w.poi === 'function' && Array.isArray(sys.poiIds)) {
      for (const pid of sys.poiIds) {
        try { const p = w.poi(pid); if (p) pois.push(p); } catch (err) { /* 忽略 */ }
      }
    }
    const poiPos = Object.create(null);
    for (const poi of pois) {
      const e = addWorldPoi(state, poi, seen, salt);
      if (e && e.kind !== 'shrine') poiPos[poi.id] = { x: e.x, y: e.y };
    }
    // 神龛核心（核心实际位置以 world 为准）
    const cores = readWorldCores();
    for (const core of cores) {
      if (!core) continue;
      if (core.systemId !== systemId) continue;
      if (core.location === 'site' && core.poiId) {
        const sh = state.entities.find(function (e) { return e.kind === 'shrine' && e.coreId === core.id; });
        if (sh) sh.hasCore = true;
        else {
          // 遗址 POI 没有 coreId 字段时补一个神龛
          const poi = (function () { try { return w && typeof w.poi === 'function' ? w.poi(core.poiId) : null; } catch (err) { return null; } })();
          if (poi) {
            const e = addWorldPoi(state, Object.assign({}, poi, { kind: 'shrine', coreId: core.id }), seen, salt);
            if (e && e.kind === 'shrine') { e.hasCore = true; e.coreId = core.id; }
          }
        }
      } else if (core.location === 'loose') {
        const pos = core.colonyId && poiPos[core.colonyId] ? poiPos[core.colonyId] : layoutPos(state, 'loose:' + core.id, salt);
        addLootEntity(state, { id: 'loot_' + core.id, itemId: (w.cfg && w.cfg.coreItemId) || 'db_core', count: 1, x: pos.x + 6, y: pos.y + 4, coreId: core.id, signal: true, detected: false, scanned: false, dropped: true, pickupDelay: 1 });
      }
    }
    // 殖民地（己方 + 可见的其它领袖）
    for (const col of worldColonyVisible(state)) {
      let detail = col;
      try { if (typeof w.colony === 'function') { const c2 = w.colony(col.id); if (c2) detail = c2; } } catch (err) { /* 用可见版本 */ }
      addWorldColony(state, detail, detail.poiId && poiPos[detail.poiId] ? poiPos[detail.poiId] : null);
    }
    // 玩家舰
    const playerShip = addWorldShip(state, leaderId, worldShip, { primary: true, current: true, x: state.scene.width * 0.16, y: state.scene.height * 0.55, angle: 0 });
    if (!playerShip) {
      if (arg.hullId) {
        addShip(state, { id: worldShip.id || 'ship_player', ownerId: leaderId, hullId: arg.hullId, modules: arg.modules, primary: true, current: false, x: state.scene.width * 0.16, y: state.scene.height * 0.55 });
      } else {
        SP.lastError = '找不到玩家舰的船体/模块设计（R2.tech.getShip(shipId) 或 getShips() 里没有可用记录）';
        return null;
      }
    }
    // 同星系敌对领袖舰（world.hostileContacts）
    try {
      if (typeof w.hostileContacts === 'function') {
        const hc = w.hostileContacts(leaderId);
        if (hc && Array.isArray(hc.ships)) {
          let i = 0;
          for (const hs of hc.ships) {
            if (!hs) continue;
            const oid = ownerIdOf(hs.owner !== undefined ? hs.owner : hs.ownerId);
            if (!oid || oid === leaderId) continue;
            if (hs.active === false || hs.jumping) continue;
            const pos = layoutPos(state, 'enemy:' + oid, salt);
            addWorldShip(state, oid, hs, {
              id: 'enemy_ship_' + oid, current: false, relation: 'hostile', hullId: defaultAiHullFor(oid),
              x: clamp(pos.x, 160, state.scene.width - 80), y: clamp(pos.y, 80, state.scene.height - 80), angle: Math.PI, localOnly: false
            });
            i += 1;
          }
        }
        // 敌对 AI 殖民地若不在 visibleTargets 里则补上
      }
    } catch (err) { warnOnce('hostileContacts', '[R2.space] hostileContacts 失败：' + (err && err.message ? err.message : err)); }
    // 敌对巢穴守卫（PvE，本地内容，不回写 world）
    for (const e of state.entities) {
      if (e.kind !== 'poi' || e.poiKind !== 'nest') continue;
      const idx = state.entities.filter(function (x) { return x.kind === 'ship' && x.ownerId === 'raiders'; }).length;
      addShip(state, {
        id: 'raider_' + e.id + '_' + (idx + 1), ownerId: 'raiders', relation: 'hostile', hullId: 'hostile_raider', name: '巢穴守卫',
        x: e.x + 16, y: e.y + 10, angle: Math.PI, localOnly: true
      });
    }
    // 扫描提示
    pushLog(state, '进入 ' + (sys.name || systemId) + '；进入扫描范围将自动扫描');
    if (state.flags.layoutSynthesized) pushLog(state, '殖民地防御布局为按规则生成的默认布局（world 未提供逐塔数据）');
    return state;
  }

  // ———————————————————————————— 沙盒场景 ————————————————————————————
  function buildSandbox(arg) {
    arg = arg || {};
    const leaderId = arg.leaderId || worldPlayerLeader() || (R2.state && R2.state.leader) || 'deepseek';
    const state = newState({ systemId: arg.systemId || 'sandbox_system', systemName: arg.systemName || '沙盒星域', sandbox: true, worldBound: false, width: 760, height: 460, leaderId: leaderId });
    const S = state.scene;
    addStar(state, { id: 'star_sandbox', name: '沙盒恒星', x: S.width * 0.88, y: S.height * 0.82, size: 92 });
    addPlanet(state, { id: 'planet_home', name: '新伊甸', planetType: 'home', x: 520, y: 380, size: 46, resources: ['ore', 'rare_metal'] });
    addPlanet(state, { id: 'planet_rock', name: '赤岩', planetType: 'rock', x: 300, y: 200, size: 36, resources: ['ore', 'rare_ore'] });
    addPlanet(state, { id: 'planet_ice', name: '霜环', planetType: 'ice', x: 80, y: 200, size: 34, resources: ['ore'] });
    addPlanet(state, { id: 'planet_gas', name: '气海', planetType: 'gas', x: 730, y: 140, size: 46, resources: ['rare_ore'], landable: false });
    addPoi(state, { id: 'poi_asteroid', name: '富矿小行星', poiKind: 'asteroid', x: 220, y: 340, size: 18 });
    addPoi(state, { id: 'poi_station', name: '废弃空间站', poiKind: 'station', x: 300, y: 60, size: 24 });
    addPoi(state, { id: 'poi_derelict', name: '残骸', poiKind: 'derelict', x: 360, y: 420, size: 20 });
    addPoi(state, { id: 'poi_ruin', name: '远古遗迹', poiKind: 'ruin', x: 430, y: 120, size: 20 });
    addPoi(state, { id: 'poi_anomaly', name: '异常信号', poiKind: 'anomaly', x: 560, y: 200, size: 18 });
    addPoi(state, { id: 'poi_nest', name: '敌对巢穴', poiKind: 'nest', x: 660, y: 280, size: 20 });
    addShrine(state, { id: 'shrine_sandbox', name: '深空神龛', x: 700, y: 60, hasCore: true, coreId: 'db_core_sandbox_1' });
    // 己方殖民地（前哨）与敌对殖民地
    addColony(state, {
      id: 'colony_home', name: '前哨殖民地', ownerId: leaderId, relation: 'self', x: 140, y: 100, radius: 15, core: { id: 'colony_home_core' },
      towers: [{ id: 'colony_home_turret_1', type: 'auto_turret', level: 1, moduleId: 'basic_autocannon' }, { id: 'colony_home_barrier_1', type: 'barrier_tower', level: 1, moduleId: 'shield_deflector' }]
    });
    addColony(state, {
      id: 'colony_raiders', name: '掠夺者据点', ownerId: 'raiders', relation: 'hostile', x: 400, y: 60, radius: 15, core: { id: 'colony_raiders_core' }, localOnly: true,
      towers: [{ id: 'colony_raiders_turret_1', type: 'auto_turret', level: 1, moduleId: 'basic_autocannon' }, { id: 'colony_raiders_turret_2', type: 'auto_turret', level: 1, moduleId: 'basic_autocannon' }, { id: 'colony_raiders_barrier_1', type: 'barrier_tower', level: 1, moduleId: 'shield_deflector' }]
    });
    addLootEntity(state, { id: 'loot_ore', itemId: 'ore', count: 2, x: 250, y: 352, signal: true, detected: false, scanned: false });
    // 玩家舰（默认 T3 东陆：脉冲炮 + 蜂群无人机舱）
    const hullId = arg.hullId || arg.playerHullId || 'hull_t3_cn';
    const player = addShip(state, {
      id: arg.shipId || 'ship_player', ownerId: leaderId, hullId: hullId, modules: arg.modules, primary: true,
      x: 110, y: 360, angle: 0, cargo: arg.cargo
    });
    if (!player) {
      SP.lastError = '沙盒舰船船体无法解析：' + hullId;
      return null;
    }
    // 敌对舰船
    addShip(state, { id: 'raider_1', ownerId: 'raiders', relation: 'hostile', hullId: 'hostile_raider', name: '掠夺者 1', x: 500, y: 250, angle: Math.PI, localOnly: true });
    addShip(state, { id: 'raider_2', ownerId: 'raiders', relation: 'hostile', hullId: 'hostile_raider', name: '掠夺者 2', x: 560, y: 310, angle: Math.PI, localOnly: true });
    addShip(state, {
      id: 'raider_us_1', ownerId: 'raiders', relation: 'hostile', hullId: 'hull_t3_us', modules: ['engine_basic', 'railgun_accurate', 'shield_deflector'],
      name: '西环雇佣舰', x: 610, y: 230, angle: Math.PI, localOnly: true
    });
    pushLog(state, '沙盒演练：左键移动，右键标记优先目标，Shift 加速；进入扫描范围自动扫描');
    return state;
  }

  // ———————————————————————————— 战斗数学 ————————————————————————————
  function multipliers(type) {
    if (type === 'energy') return { shield: 1.5, armor: 0.75 };
    if (type === 'kinetic') return { shield: 0.75, armor: 1.5 };
    return { shield: 1, armor: 1 };
  }
  function applyLayerDamage(target, raw, type) {
    const mul = multipliers(type);
    let shieldDmg = 0;
    let armorDmg = 0;
    let remainingRaw = raw;
    const shield = numOr(target.shield, 0);
    const maxShield = numOr(target.maxShield, 0);
    if (shield > 0 && maxShield > 0) {
      const eff = raw * mul.shield;
      if (eff <= shield) {
        target.shield = shield - eff;
        shieldDmg = eff;
        remainingRaw = 0;
      } else {
        shieldDmg = shield;
        remainingRaw = raw - shield / mul.shield;
        target.shield = 0;
      }
    } else if (shield > 0) {
      // 没有 maxShield 的临时目标按普通盾处理
      const eff = raw * mul.shield;
      if (eff <= shield) { target.shield = shield - eff; shieldDmg = eff; remainingRaw = 0; }
      else { shieldDmg = shield; remainingRaw = raw - shield / mul.shield; target.shield = 0; }
    }
    if (remainingRaw > 0) {
      const before = numOr(target.armor, 0);
      const dmg = remainingRaw * mul.armor;
      target.armor = Math.max(0, before - dmg);
      armorDmg = Math.min(before, dmg);
    }
    return { shieldDmg: shieldDmg, armorDmg: armorDmg, destroyed: numOr(target.armor, 0) <= 0 };
  }
  function areHostile(state, attackerOwnerId, attackerRelation, target) {
    if (!target || !target.alive) return false;
    if (target.ownerId !== null && target.ownerId !== undefined && target.ownerId === attackerOwnerId) return false;
    if (target.kind === 'colony') return false;
    const atkSelf = attackerOwnerId !== null && attackerOwnerId === state.player.leaderId;
    const tgtSelf = target.ownerId !== null && target.ownerId !== undefined && target.ownerId === state.player.leaderId;
    if (atkSelf) return target.relation === 'hostile';
    if (attackerRelation === 'hostile' && (tgtSelf || target.relation === 'self')) return true;
    if (attackerRelation === 'hostile' && target.relation === 'player') return true;
    return false;
  }

  // ———————————————————————————— 渲染事件 / 战斗事件 ————————————————————————————
  function revealEntity(state, e) {
    if (!e) return;
    if (!e.detected || !e.scanned) {
      e.detected = true;
      e.scanned = true;
    }
  }
  function stateShipSummary(ship) {
    return {
      shipId: ship.id, entityId: ship.id, ownerId: ship.ownerId, hullId: ship.hullId, modules: ship.modules.slice(),
      shield: Math.round(ship.shield * 1000) / 1000, maxShield: ship.maxShield, armor: Math.round(ship.armor * 1000) / 1000, maxArmor: ship.maxArmor,
      x: Math.round(ship.x * 100) / 100, y: Math.round(ship.y * 100) / 100, cargo: cargoSnapshot(ship), dead: !ship.alive
    };
  }
  SP._stateShipSummary = stateShipSummary;

  // ———————————————————————————— 结果 / world 回写 ————————————————————————————
  function isWorldLeaderId(id) {
    if (id === null || id === undefined) return false;
    const w = R2.world;
    if (!w) return false;
    try {
      if (typeof w.ship === 'function') { const s = w.ship(id); return !!s; }
    } catch (err) { /* 不是领袖 */ }
    return false;
  }
  function applyShipStateToTech(ev) {
    const t = R2.tech;
    if (!t || !ev || !Array.isArray(ev.ships)) return false;
    let touched = false;
    for (const s of ev.ships) {
      if (!s) continue;
      let rec = null;
      if (s.techShipId && typeof t.getShip === 'function') rec = t.getShip(s.techShipId);
      if (!rec && typeof t.getShips === 'function') {
        try {
          const list = t.getShips() || [];
          for (let i = list.length - 1; i >= 0; i -= 1) {
            const r = list[i];
            if (r && (r.owner === s.ownerId || r.leaderId === s.ownerId) && r.hullId) { rec = r; break; }
          }
        } catch (err) { rec = null; }
      }
      if (rec) {
        if (finite(s.shield)) rec.shield = s.shield;
        if (finite(s.maxShield)) rec.maxShield = s.maxShield;
        if (finite(s.armor)) rec.armor = s.armor;
        if (finite(s.maxArmor)) rec.maxArmor = s.maxArmor;
        if (rec.stats && typeof rec.stats === 'object') {
          if (finite(s.maxShield)) rec.stats.maxShield = s.maxShield;
          if (finite(s.maxArmor)) rec.stats.maxArmor = s.maxArmor;
        }
        touched = true;
      }
    }
    return touched;
  }
  function deliverResult(state, ev) {
    if (!state.worldBound) return false;
    if (ev.localOnly) return true;
    // 拾取核心 / 登陆 / 接管在动作发生时已直接调用 world 的权威 API，这里不再重复写
    if (ev.type === 'colony_captured' && ev.pickupHandledByWorld) return true;
    if (ev.type === 'planet_landed' && ev.handledByWorld) return true;
    if ((ev.type === 'core_taken' || ev.type === 'loot_picked') && ev.pickupHandledByWorld) return true;
    const w = R2.world;
    if (!w) return false;
    // 1) 首选通用的 applySpaceResult（若世界提供）
    for (const n of ['applySpaceResult', 'spaceResult', 'onSpaceResult']) {
      if (typeof w[n] !== 'function') continue;
      try {
        const res = w[n](ev);
        if (res && typeof res.then === 'function') return true;
        if (res === false || (res && typeof res === 'object' && res.ok === false)) return false;
        return true;
      } catch (err) {
        warnOnce('apply:' + n, '[R2.space] ' + n + ' 失败：' + (err && err.message ? err.message : err));
        return false;
      }
    }
    // 2) 映射到 world 现有 API
    try {
      switch (ev.type) {
        case 'ship_state':
          applyShipStateToTech(ev);
          return true; // 已写回 tech 的舰船记录；无记录也算已处理（只广播）
        case 'ship_destroyed': {
          if (!isWorldLeaderId(ev.ownerId)) return true; // 本地 PvE/掠夺者，不回写
          const r = w.reportBattle({ kind: 'ship_destroyed', leaderId: ev.ownerId, systemId: state.systemId });
          if (r && r.ok === false) warnOnce('deliver:ship_destroyed', '[R2.space] world 未接受 ship_destroyed：' + r.reason);
          return true;
        }
        case 'core_destroyed': {
          const r = w.reportBattle({ kind: 'core_destroyed', colonyId: ev.colonyId, byLeaderId: ev.byOwnerId || null });
          if (r && r.ok === false) warnOnce('deliver:core', '[R2.space] world 未接受 core_destroyed：' + r.reason);
          return true;
        }
        case 'tower_destroyed':
          return true; // world 不存逐塔状态：本场景内生效，离场后按 world 的殖民地数据重建
        case 'colony_captured': {
          let r;
          if (typeof w.takeOverColony === 'function') r = w.takeOverColony(ev.newOwnerId, ev.colonyId);
          else if (typeof w.reportBattle === 'function') r = w.reportBattle({ kind: 'colony_capture', leaderId: ev.newOwnerId, colonyId: ev.colonyId });
          if (r && r.ok === false) warnOnce('deliver:capture', '[R2.space] world 未接受殖民地接管：' + r.reason);
          return true;
        }
        case 'core_taken':
          return true; // pickupCore 已在拾取时调用
        case 'loot_picked':
          if (ev.pickupHandledByWorld) return true;
          // 通用货物 world 暂无入舱 API：尝试常见名字，否则本地生效并广播
          for (const n of ['pickupLoot', 'addCargo', 'addShipCargo']) {
            if (typeof w[n] !== 'function') continue;
            const r = w[n](state.player.leaderId, ev.itemId, ev.count, ev);
            if (r && typeof r.then === 'function') return true;
            if (r === false || (r && r.ok === false)) return false;
            return true;
          }
          return true;
        case 'planet_landed':
          if (typeof w.land === 'function') {
            const r = w.land(state.player.leaderId, ev.poiId || ev.entityId);
            if (r && r.ok === false) {
              pushLog(state, '登陆失败：' + (r.reason || '未知原因'));
            } else if (r && r.ok) {
              pushLog(state, '已登陆 ' + (ev.name || ev.entityId) + '（本地前哨由 world 建立）');
            }
            return true;
          }
          return false;
        default:
          return false;
      }
    } catch (err) {
      warnOnce('deliver:' + ev.type, '[R2.space] 回写 world 失败：' + (err && err.message ? err.message : err));
      return false;
    }
  }
  function queueResult(state, ev) {
    ev.systemId = ev.systemId || state.systemId;
    ev.sandbox = !!state.sandbox;
    if (ev.time === undefined) ev.time = Math.round(state.time * 1000) / 1000;
    if (ev.localOnly === undefined) {
      // 本地 PvE 来源的事件标注为 localOnly，world 回写跳过
      ev.localOnly = false;
    }
    const d = dssRef();
    if (d && typeof d.emit === 'function') {
      try { d.emit('r2_space_result', ev); } catch (err) { console.warn('[R2.space] r2_space_result 处理失败', err); }
    }
    if (state.worldBound && deliverResult(state, ev)) {
      state.history.push(ev);
      if (state.history.length > 300) state.history.splice(0, state.history.length - 200);
      return ev;
    }
    state.results.push(ev);
    if (state.results.length > 4000) state.results.splice(0, state.results.length - 3000);
    return ev;
  }
  SP.getResults = function () { return SP.state ? SP.state.results.slice() : []; };
  SP.drainResults = function () {
    const st = SP.state;
    if (!st) return [];
    const out = st.results.slice();
    st.results.length = 0;
    return out;
  };
  SP.getHistory = function () { return SP.state ? SP.state.history.slice() : []; };
  SP.flushResults = function () {
    const st = SP.state;
    if (!st) return { delivered: 0, pending: 0 };
    let delivered = 0;
    const keep = [];
    for (const ev of st.results) {
      if (deliverResult(st, ev)) { delivered += 1; st.history.push(ev); }
      else keep.push(ev);
    }
    st.results = keep;
    if (st.history.length > 300) st.history.splice(0, st.history.length - 200);
    return { delivered: delivered, pending: keep.length };
  };

  // ———————————————————————————— 伤害与摧毁 ————————————————————————————
  function damageColonyCore(state, core, raw, type, opts) {
    const colony = colonyOf(state, core.colonyId);
    const mul = multipliers(type);
    let remainingRaw = raw;
    let shieldDmg = 0;
    let armorDmg = 0;
    if (colony) {
      const before = colony.shared.value;
      if (before > 0) {
        const eff = raw * mul.shield;
        if (eff <= before) {
          colony.shared.value = before - eff;
          shieldDmg = eff;
          remainingRaw = 0;
        } else {
          shieldDmg = before;
          remainingRaw = raw - before / mul.shield;
          colony.shared.value = 0;
        }
        colony.shared.lastDamageAt = state.time;
      }
      if (remainingRaw > 0) {
        const beforeArmor = core.armor;
        const dmg = remainingRaw * mul.armor;
        core.armor = Math.max(0, beforeArmor - dmg);
        armorDmg = Math.min(beforeArmor, dmg);
        colony.shared.lastDamageAt = state.time;
      }
    } else {
      const rep = applyLayerDamage(core, raw, type);
      shieldDmg = rep.shieldDmg; armorDmg = rep.armorDmg;
    }
    core.lastDamageAt = state.time;
    const destroyed = core.armor <= 0;
    if (destroyed) destroyEntity(state, core, opts);
    return { shieldDmg: shieldDmg, armorDmg: armorDmg, destroyed: destroyed };
  }
  function applyDamageToEntity(state, target, raw, type, opts) {
    opts = opts || {};
    if (!target || !target.alive || !(raw > 0)) return null;
    if (target.kind === 'core') return damageColonyCore(state, target, raw, type, opts);
    const rep = applyLayerDamage(target, raw, type);
    target.lastDamageAt = state.time;
    if (target.kind === 'ship') {
      target._dirty = target.ownerId === state.player.leaderId;
      if (target.ownerId !== state.player.leaderId) {
        target.aggroUntil = state.time + SP.cfg.aggroPersist;
        if (opts && opts.source && opts.source.ownerId) target.aggroOwnerId = opts.source.ownerId;
      }
    }
    if (rep.destroyed) destroyEntity(state, target, opts);
    return rep;
  }
  function dropShipCargo(state, ship, byIdText) {
    const drops = [];
    const items = ship.cargo ? ship.cargo.items : {};
    const coreItemId = (R2.world && R2.world.cfg && R2.world.cfg.coreItemId) || 'db_core';
    let idx = 0;
    for (const itemId of Object.keys(items)) {
      const count = Math.max(0, Math.round(numOr(items[itemId], 0)));
      if (count <= 0) continue;
      // world 模式：数据库核心由 world.reportBattle/destroyShip 权威地掉成 loose 核心并在重新进入星系时出现；
      // 这里不再生成同名的本地核心掉落，避免与 world 的 loose 核心重复。
      if (state.worldBound && (itemId === coreItemId || itemId === 'db_core' || itemId === 'database_core')) continue;
      const ang = hash01(byIdText + ':' + itemId) * TAU;
      const off = 3 + idx * 1.4;
      const loot = addLootEntity(state, {
        itemId: itemId, count: count, x: ship.x + Math.cos(ang) * off, y: ship.y + Math.sin(ang) * off,
        signal: true, visible: true, detected: true, scanned: true, dropped: true, fromId: ship.id
      });
      loot.pickupDelay = state.time + 0.6;
      drops.push({ lootId: loot.id, itemId: itemId, count: count });
      idx += 1;
    }
    if (ship.cargo) { ship.cargo.items = {}; ship.cargo.used = 0; }
    return drops;
  }
  function destroyEntity(state, entity, opts) {
    if (!entity || !entity.alive) return;
    entity.alive = false;
    entity._dirty = false;
    const src = opts && opts.source ? opts.source : null;
    const byOwnerId = src && src.ownerId !== undefined ? src.ownerId : null;
    if (entity.kind === 'ship') {
      const drops = dropShipCargo(state, entity, entity.id);
      fx(state, { type: 'explosion', x: entity.x, y: entity.y, scale: entity.hullTier >= 4 ? 1.6 : 1, ttl: SP.cfg.explosionFxTtl });
      pushLog(state, (entity.ownerId === state.player.leaderId ? '己方舰船 ' : '') + entity.name + ' 被击毁');
      queueResult(state, {
        type: 'ship_destroyed', entityId: entity.id, shipId: entity.id, ownerId: entity.ownerId, leaderId: entity.ownerId, hullId: entity.hullId,
        name: entity.name, x: Math.round(entity.x * 100) / 100, y: Math.round(entity.y * 100) / 100, byOwnerId: byOwnerId, sourceId: src ? src.id : null,
        drops: drops, localOnly: !!entity.localOnly, cargo: drops.map(function (d) { return { itemId: d.itemId, count: d.count }; })
      });
      if (src) revealEntity(state, src);
      if (state.player.primaryShipId === entity.id) {
        let next = null;
        for (const e of state.entities) {
          if (e.kind === 'ship' && e.alive && e.ownerId === state.player.leaderId) { next = e; break; }
        }
        if (next) setPrimaryShip(state, next);
        else {
          state.player.primaryShipId = null;
          state.player.dead = true;
          pushLog(state, '玩家舰已毁：货物与数据库核心已掉落。回母港/船坞用资源与时间重建。');
        }
      }
      return;
    }
    if (entity.kind === 'tower') {
      const colony = colonyOf(state, entity.colonyId);
      fx(state, { type: 'explosion', x: entity.x, y: entity.y, scale: 0.8, ttl: SP.cfg.explosionFxTtl });
      pushLog(state, '防御塔被摧毁：' + entity.name);
      if (colony) {
        recomputeShared(state, colony);
        updateCapturable(state, colony);
      }
      queueResult(state, {
        type: 'tower_destroyed', entityId: entity.id, towerId: entity.id, colonyId: entity.colonyId, ownerId: entity.ownerId, towerType: entity.towerType,
        level: entity.level, name: entity.name, x: Math.round(entity.x * 100) / 100, y: Math.round(entity.y * 100) / 100, byOwnerId: byOwnerId, localOnly: !!entity.localOnly
      });
      return;
    }
    if (entity.kind === 'core') {
      const colony = colonyOf(state, entity.colonyId);
      fx(state, { type: 'explosion', x: entity.x, y: entity.y, scale: 1.5, ttl: SP.cfg.explosionFxTtl });
      if (colony) {
        colony.coreDestroyed = true;
        updateCapturable(state, colony);
      }
      pushLog(state, '虫洞核心被摧毁！');
      queueResult(state, {
        type: 'core_destroyed', entityId: entity.id, colonyId: entity.colonyId, ownerId: entity.ownerId,
        byOwnerId: byOwnerId, x: Math.round(entity.x * 100) / 100, y: Math.round(entity.y * 100) / 100, localOnly: !!entity.localOnly
      });
      return;
    }
  }

  // ———————————————————————————— 物理 ————————————————————————————
  function autopilot(state, ship, wp, dt, boost) {
    const boostT = boost ? SP.cfg.boostThrustMul : 1;
    const boostS = boost ? SP.cfg.boostSpeedMul : 1;
    const maxSpeed = ship.maxSpeed * boostS;
    let tx = 0;
    let ty = 0;
    let targetSpeed = 0;
    if (wp && finite(wp.x) && finite(wp.y)) {
      const dx = wp.x - ship.x;
      const dy = wp.y - ship.y;
      const d = hypot(dx, dy);
      if (d > 1e-6) {
        const arrive = SP.cfg.arrivalRadius;
        targetSpeed = Math.min(maxSpeed, Math.sqrt(2 * ship.brake * Math.max(0, d - arrive)));
        tx = dx / d * targetSpeed;
        ty = dy / d * targetSpeed;
      }
      if (d <= SP.cfg.arrivalRadius && hypot(ship.vx, ship.vy) <= 0.6) {
        ship.vx = 0; ship.vy = 0;
        if (ship.isPrimary) {
          ship.waypoint = null;
          if (ship._hadWaypoint) pushLog(state, '到达航点');
          ship._hadWaypoint = false;
        }
        return;
      }
      if (d > SP.cfg.arrivalRadius) ship._hadWaypoint = true;
    } else {
      ship._hadWaypoint = false;
    }
    const dvx = tx - ship.vx;
    const dvy = ty - ship.vy;
    const speedNow = hypot(ship.vx, ship.vy);
    const accelCap = (targetSpeed < speedNow ? ship.brake : ship.thrust) * boostT;
    const gain = 3.5;
    let ax = dvx * gain;
    let ay = dvy * gain;
    const am = hypot(ax, ay);
    if (am > accelCap && am > 1e-9) { ax = ax / am * accelCap; ay = ay / am * accelCap; }
    ship.vx += ax * dt;
    ship.vy += ay * dt;
    const sp = hypot(ship.vx, ship.vy);
    if (sp > maxSpeed && sp > 1e-9) { ship.vx = ship.vx / sp * maxSpeed; ship.vy = ship.vy / sp * maxSpeed; }
    ship.x += ship.vx * dt;
    ship.y += ship.vy * dt;
    const margin = 2;
    const W = state.scene.width;
    const H = state.scene.height;
    if (ship.x < margin) { ship.x = margin; if (ship.vx < 0) ship.vx = 0; }
    if (ship.x > W - margin) { ship.x = W - margin; if (ship.vx > 0) ship.vx = 0; }
    if (ship.y < margin) { ship.y = margin; if (ship.vy < 0) ship.vy = 0; }
    if (ship.y > H - margin) { ship.y = H - margin; if (ship.vy > 0) ship.vy = 0; }
  }
  function turnShip(ship, desiredAngle, dt) {
    const err = desiredAngle === null || desiredAngle === undefined ? 0 : wrapAngle(desiredAngle - ship.angle);
    const desiredVel = clamp(err * 5, -ship.turnMax, ship.turnMax);
    const dv = clamp(desiredVel - ship.angVel, -ship.turnAccel * dt, ship.turnAccel * dt);
    ship.angVel += dv;
    ship.angle = wrapAngle(ship.angle + ship.angVel * dt);
  }
  function nearestHostileEntity(state, ownerId, ownerRelation, x, y, maxDist, requireScanned) {
    let best = null;
    let bestD = maxDist === undefined ? Infinity : maxDist;
    for (const e of state.entities) {
      if (!e.alive) continue;
      if (e.kind !== 'ship' && e.kind !== 'tower' && e.kind !== 'core') continue;
      if (!areHostile(state, ownerId, ownerRelation, e)) continue;
      if (requireScanned && ownerId === state.player.leaderId && !e.scanned) continue;
      const d = distXY(x, y, e.x, e.y);
      if (d < bestD) { best = e; bestD = d; }
    }
    return best;
  }
  function aiControl(state, ship, dt) {
    if (ship.relation !== 'hostile') return { wp: null, desiredAngle: null };
    let target = ship.aiTargetId ? byId(state, ship.aiTargetId) : null;
    if (target && (!target.alive || !areHostile(state, ship.ownerId, ship.relation, target))) { target = null; ship.aiTargetId = null; }
    const aggroActive = ship.aggroUntil > state.time;
    if (target && !aggroActive) {
      const d0 = distXY(ship.x, ship.y, target.x, target.y);
      if (d0 > ship.aggroRange * 2.5) { target = null; ship.aiTargetId = null; }
    }
    if (!target && state.time >= (ship.aiNextThink || 0)) {
      ship.aiNextThink = state.time + 0.4;
      let best = null;
      let bestScore = Infinity;
      for (const e of state.entities) {
        if (!e.alive) continue;
        if (e.kind !== 'ship' && e.kind !== 'core') continue;
        if (!areHostile(state, ship.ownerId, ship.relation, e)) continue;
        const d = distXY(ship.x, ship.y, e.x, e.y);
        const inAggro = d <= ship.aggroRange;
        const aggroTarget = aggroActive && ship.aggroOwnerId !== null && e.ownerId === ship.aggroOwnerId;
        if (!inAggro && !aggroTarget) continue;
        const score = d + (e.kind === 'core' ? 8 : 0);
        if (score < bestScore) { best = e; bestScore = score; }
      }
      if (best) { target = best; ship.aiTargetId = best.id; }
    }
    if (!target) {
      if (ship.relation === 'hostile' && ship.aggroOwnerId) {
        const ag = nearestHostileEntity(state, ship.ownerId, ship.relation, ship.x, ship.y, Infinity, false) ;
        if (ag && ag.ownerId === ship.aggroOwnerId) { target = ag; ship.aiTargetId = ag.id; }
      }
    }
    if (!target) return { wp: null, desiredAngle: null };
    const d = distXY(ship.x, ship.y, target.x, target.y);
    let maxRange = 0;
    for (const wpn of ship.weapons) if (!wpn.def.pd && wpn.def.range > maxRange) maxRange = wpn.def.range;
    if (maxRange <= 0) maxRange = 8;
    const desired = Math.max(maxRange * 0.8, 6);
    let wp = null;
    if (d > desired * 1.15) {
      const lead = 0.5;
      wp = { x: target.x + (target.vx || 0) * lead, y: target.y + (target.vy || 0) * lead };
    } else {
      ship._orbitAngle += dt * (Math.max(6, ship.maxSpeed * 0.7) / Math.max(6, desired)) * ship._orbitDir;
      wp = { x: target.x + Math.cos(ship._orbitAngle) * desired, y: target.y + Math.sin(ship._orbitAngle) * desired };
    }
    return { wp: wp, desiredAngle: Math.atan2(target.y - ship.y, target.x - ship.x) };
  }
  function updateFleet(state, dt) {
    const primaryId = state.player.primaryShipId;
    for (const ship of state.entities) {
      if (ship.kind !== 'ship' || !ship.alive) continue;
      if (ship.id === primaryId) {
        let desiredAngle = null;
        if (ship.focusTargetId) {
          const ft = byId(state, ship.focusTargetId);
          if (ft && ft.alive) desiredAngle = Math.atan2(ft.y - ship.y, ft.x - ship.x);
          else ship.focusTargetId = null;
        }
        if (desiredAngle === null) {
          const sp = hypot(ship.vx, ship.vy);
          if (ship.waypoint) desiredAngle = Math.atan2(ship.waypoint.y - ship.y, ship.waypoint.x - ship.x);
          else if (sp > 0.6) desiredAngle = Math.atan2(ship.vy, ship.vx);
          else {
            const foe = nearestHostileEntity(state, ship.ownerId, ship.relation, ship.x, ship.y, ship.scanRange * 1.5, true);
            desiredAngle = foe ? Math.atan2(foe.y - ship.y, foe.x - ship.x) : null;
          }
        }
        autopilot(state, ship, ship.waypoint, dt, !!ship.boost);
        turnShip(ship, desiredAngle, dt);
      } else {
        const ai = ship.relation === 'hostile' && ship.aiMode !== 'escort' ? aiControl(state, ship, dt) : escortControl(state, ship, dt);
        autopilot(state, ship, ai.wp, dt, false);
        turnShip(ship, ai.desiredAngle, dt);
      }
    }
  }
  function escortControl(state, ship, dt) {
    // 玩家僚舰/盟友不自动攻击中立；这里只做护航：若附近有敌对目标则靠近并面向它，否则跟随主舰
    const primary = state.player.primaryShipId ? byId(state, state.player.primaryShipId) : null;
    if (ship.relation !== 'self' && ship.relation !== 'ally') return { wp: null, desiredAngle: null };
    let target = ship.aiTargetId ? byId(state, ship.aiTargetId) : null;
    if (target && (!target.alive || !areHostile(state, ship.ownerId, ship.relation, target))) { target = null; ship.aiTargetId = null; }
    if (!target && state.time >= (ship.aiNextThink || 0)) {
      ship.aiNextThink = state.time + 0.6;
      let best = null;
      let bestD = 70;
      for (const e of state.entities) {
        if (!e.alive) continue;
        if (e.kind !== 'ship' && e.kind !== 'tower' && e.kind !== 'core') continue;
        if (!areHostile(state, ship.ownerId, ship.relation, e)) continue;
        const d = distXY(ship.x, ship.y, e.x, e.y);
        // 只攻击主舰扫描/可见的敌对目标
        if (!e.scanned && e.relation !== 'hostile') continue;
        if (d < bestD) { best = e; bestD = d; }
      }
      if (best) { target = best; ship.aiTargetId = best.id; }
    }
    if (target) {
      const d = distXY(ship.x, ship.y, target.x, target.y);
      const wp = d > 24 ? { x: target.x, y: target.y } : ((ship.waypoint && ship.waypoint.follow) ? ship.waypoint : null);
      return { wp: wp, desiredAngle: Math.atan2(target.y - ship.y, target.x - ship.x) };
    }
    if (primary && primary !== ship) {
      const d = distXY(ship.x, ship.y, primary.x, primary.y);
      if (d > 34) return { wp: { x: primary.x, y: primary.y, follow: true }, desiredAngle: Math.atan2(primary.y - ship.y, primary.x - ship.x) };
      // 环绕主舰
      ship._orbitAngle += dt * 0.35 * ship._orbitDir;
      return { wp: { x: primary.x + Math.cos(ship._orbitAngle) * 22, y: primary.y + Math.sin(ship._orbitAngle) * 22, follow: true }, desiredAngle: ship.angle };
    }
    return { wp: null, desiredAngle: null };
  }
  function updateRegen(state, dt) {
    for (const e of state.entities) {
      if (!e.alive) continue;
      if ((e.kind === 'ship' || e.kind === 'tower') && numOr(e.maxShield, 0) > 0 && e.shield < e.maxShield) {
        if (state.time - numOr(e.lastDamageAt, -9999) >= SP.cfg.shieldRegenDelay) {
          e.shield = Math.min(e.maxShield, e.shield + e.maxShield * SP.cfg.shieldRegenRate * dt);
        }
      }
    }
    for (const colony of state.colonies) {
      if (colony.towersAlive > 0 && colony.shared.max > 0 && colony.shared.value < colony.shared.max) {
        if (state.time - colony.shared.lastDamageAt >= SP.cfg.shieldRegenDelay) {
          colony.shared.value = Math.min(colony.shared.max, colony.shared.value + colony.shared.max * SP.cfg.shieldRegenRate * dt);
        }
      }
    }
  }

  // ———————————————————————————— 武器 / 弹道 ————————————————————————————
  function inArc(owner, target, arcDeg) {
    const arc = numOr(arcDeg, 360);
    if (arc >= 359.9) return true;
    const ang = Math.atan2(target.y - owner.y, target.x - owner.x);
    return Math.abs(wrapAngle(ang - owner.angle)) <= arc * 0.5 * DEG + 0.02;
  }
  function pickTarget(state, owner, wpn) {
    const def = wpn.def;
    if (!def || !def.fire) return null;
    const range = numOr(def.range, 0);
    const arc = owner.turret360 ? 360 : numOr(def.arc, 360);
    const selfScan = owner.turret360 && !owner.isPrimary;
    let focused = null;
    if (owner.focusTargetId) {
      const f = byId(state, owner.focusTargetId);
      if (f && f.alive && areHostile(state, owner.ownerId, owner.relation, f) && distXY(owner.x, owner.y, f.x, f.y) <= range && (owner.kind === 'tower' || inArc(owner, f, arc))) {
        if (!(owner.ownerId === state.player.leaderId && !owner.turret360 && !f.scanned)) focused = f;
      }
    }
    if (focused) return focused;
    let best = null;
    let bestD = Infinity;
    for (const e of state.entities) {
      if (!e.alive) continue;
      if (e.kind !== 'ship' && e.kind !== 'tower' && e.kind !== 'core') continue;
      if (!areHostile(state, owner.ownerId, owner.relation, e)) continue;
      if (owner.ownerId === state.player.leaderId && !e.scanned) continue;
      const d = distXY(owner.x, owner.y, e.x, e.y);
      if (d > range) continue;
      if (!inArc(owner, e, arc)) continue;
      if (d < bestD) { best = e; bestD = d; }
    }
    void selfScan;
    return best;
  }
  function findInterceptProjectile(state, owner, range) {
    let best = null;
    let bestD = Infinity;
    for (const p of state.projectiles) {
      if (!p.alive || p.kind !== 'kinetic') continue;
      if (p.ownerId !== null && p.ownerId === owner.ownerId) continue;
      const hostile = (owner.relation === 'self' && p.ownerRelation === 'hostile') || (owner.relation === 'hostile' && p.ownerRelation === 'self' && p.ownerId === state.player.leaderId);
      if (!hostile) continue;
      const d = distXY(owner.x, owner.y, p.x, p.y);
      if (d <= range && d < bestD) { best = p; bestD = d; }
    }
    return best;
  }
  function spawnProjectile(state, owner, def, wpn, target, launchAngle) {
    const speed = def.speed;
    const life = numOr(def.life, (def.range / speed) * 2 + 0.1);
    const p = {
      id: uidOf(state, 'proj'), kind: 'kinetic', sub: def.projectileKind || 'slug', weaponId: def.id || def.moduleId || 'kinetic',
      x: owner.x, y: owner.y, px: owner.x, py: owner.y, vx: Math.cos(launchAngle) * speed, vy: Math.sin(launchAngle) * speed,
      speed: speed, turnRate: numOr(def.turnRate, 0.5), damage: numOr(def.damage, 0), hitRadius: numOr(def.hitRadius, 0.7),
      targetId: target ? target.id : null, ownerId: owner.ownerId, ownerEntityId: owner.id, ownerRelation: owner.relation,
      age: 0, life: life, alive: true
    };
    state.projectiles.push(p);
    return p;
  }
  function fireWeapon(state, owner, wpn, target) {
    const def = wpn.def;
    wpn.cd = numOr(def.cooldown, 1);
    if (owner.ownerId !== state.player.leaderId) revealEntity(state, owner);
    if (def.pd) {
      // 点防对舰：能量即时低伤
      const rep = applyDamageToEntity(state, target, numOr(def.damage, 0), 'energy', { source: owner, weapon: def });
      fx(state, { type: 'beam', x1: owner.x, y1: owner.y, x2: target.x, y2: target.y, kind: 'energy', pd: true, weaponId: def.id, ttl: SP.cfg.laserFxTtl });
      fx(state, { type: 'hit', x: target.x, y: target.y, ttl: SP.cfg.hitFxTtl });
      return rep;
    }
    if (def.kind === 'energy') {
      const rep = applyDamageToEntity(state, target, numOr(def.damage, 0), 'energy', { source: owner, weapon: def });
      fx(state, { type: 'beam', x1: owner.x, y1: owner.y, x2: target.x, y2: target.y, kind: 'energy', weaponId: def.id, ttl: SP.cfg.laserFxTtl });
      fx(state, { type: 'hit', x: target.x, y: target.y, ttl: SP.cfg.hitFxTtl });
      return rep;
    }
    const shots = Math.max(1, Math.round(numOr(def.shots, 1)));
    const tPos = target ? target : null;
    let baseAng = owner.angle;
    if (tPos) {
      // 预测提前量：高速弹用更高的提前量；制导无人机少预判
      const d = distXY(owner.x, owner.y, tPos.x, tPos.y);
      const tt = Math.max(0, d / Math.max(1, numOr(def.speed, 40)));
      const leadF = def.tracking === 'guided' ? 0.35 : 0.85;
      baseAng = Math.atan2((tPos.y + (tPos.vy || 0) * tt * leadF) - owner.y, (tPos.x + (tPos.vx || 0) * tt * leadF) - owner.x);
    }
    let made = 0;
    for (let i = 0; i < shots; i += 1) {
      let spread = 0;
      if (shots > 1) spread = ((i - (shots - 1) / 2) / Math.max(1, shots - 1)) * 0.9;
      const p = spawnProjectile(state, owner, def, wpn, target, baseAng + spread);
      if (p) made += 1;
    }
    fx(state, { type: 'launch', x: owner.x, y: owner.y, count: made, weaponId: def.id, ttl: 0.2 });
    return { launched: made };
  }
  function updateWeapons(state, dt) {
    for (const owner of state.entities) {
      if (!owner.alive || !Array.isArray(owner.weapons) || owner.weapons.length === 0) continue;
      if (owner.kind !== 'ship' && owner.kind !== 'tower') continue;
      for (const wpn of owner.weapons) {
        if (wpn.cd > 0) wpn.cd = Math.max(0, wpn.cd - dt);
      }
      const canFire = owner.relation === 'self' || owner.relation === 'hostile';
      if (!canFire) continue;
      for (const wpn of owner.weapons) {
        if (wpn.cd > 0) continue;
        const def = wpn.def;
        if (!def || !def.fire) continue;
        if (def.pd) {
          const proj = findInterceptProjectile(state, owner, numOr(def.range, 8));
          if (proj) {
            proj.alive = false;
            wpn.cd = numOr(def.cooldown, 0.3);
            if (owner.ownerId !== state.player.leaderId) revealEntity(state, owner);
            owner.angle = Math.atan2(proj.y - owner.y, proj.x - owner.x);
            if (owner.turret360) owner.angle = Math.atan2(proj.y - owner.y, proj.x - owner.x);
            fx(state, { type: 'beam', x1: owner.x, y1: owner.y, x2: proj.x, y2: proj.y, kind: 'energy', pd: true, weaponId: def.id, ttl: SP.cfg.laserFxTtl });
            fx(state, { type: 'intercept', x: proj.x, y: proj.y, ttl: SP.cfg.hitFxTtl });
            pushLogThrottled(state, 'pd:' + owner.id, '点防拦截：' + (def.name || def.id));
            continue;
          }
        }
        const target = pickTarget(state, owner, wpn);
        if (!target) continue;
        if (owner.kind === 'tower' && owner.turret360) owner.angle = Math.atan2(target.y - owner.y, target.x - owner.x);
        fireWeapon(state, owner, wpn, target);
      }
    }
  }
  function pushLogThrottled(state, key, text) { logOnce(state, 'log:' + key, text, 2); }
  function segParam(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = clamp(t, 0, 1);
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    const ddx = px - cx;
    const ddy = py - cy;
    return { t: t, d2: ddx * ddx + ddy * ddy };
  }
  function projectileHostileTo(state, p, e) {
    if (!e || !e.alive) return false;
    if (e.kind !== 'ship' && e.kind !== 'tower' && e.kind !== 'core') return false;
    if (e.ownerId !== null && e.ownerId !== undefined && e.ownerId === p.ownerId) return false;
    if (p.ownerRelation === 'self' && e.ownerId === state.player.leaderId) return false;
    if (p.ownerRelation === 'hostile' && e.relation === 'self') return true;
    if (p.ownerRelation === 'self' && e.relation === 'hostile') return true;
    return false;
  }
  function findProjectileHit(state, p, ax, ay, bx, by) {
    let best = null;
    let bestT = Infinity;
    for (const e of state.entities) {
      if (!e.alive) continue;
      if (!projectileHostileTo(state, p, e)) continue;
      const r = numOr(e.radius, 1.5) + p.hitRadius;
      const s = segParam(e.x, e.y, ax, ay, bx, by);
      if (s.d2 <= r * r && s.t < bestT) { best = e; bestT = s.t; }
    }
    return { entity: best, t: bestT };
  }
  function updateProjectiles(state, dt) {
    for (const p of state.projectiles) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age > p.life) { p.alive = false; continue; }
      let target = p.targetId !== null ? byId(state, p.targetId) : null;
      if (target && !target.alive) target = null;
      if (!target) {
        p.targetId = null;
        if (p.turnRate >= 1) {
          const nt = nearestHostileEntity(state, p.ownerId, p.ownerRelation, p.x, p.y, 40, false);
          if (nt && projectileHostileTo(state, p, nt)) { target = nt; p.targetId = nt.id; }
        }
      }
      if (target && p.turnRate > 0) {
        const desired = Math.atan2(target.y - p.y, target.x - p.x);
        const cur = Math.atan2(p.vy, p.vx);
        const diff = wrapAngle(desired - cur);
        const turn = clamp(diff, -p.turnRate * dt, p.turnRate * dt);
        const ang = cur + turn;
        p.vx = Math.cos(ang) * p.speed;
        p.vy = Math.sin(ang) * p.speed;
      }
      const nx = p.x + p.vx * dt;
      const ny = p.y + p.vy * dt;
      const hit = findProjectileHit(state, p, p.x, p.y, nx, ny);
      if (hit.entity) {
        p.alive = false;
        applyDamageToEntity(state, hit.entity, p.damage, 'kinetic', { source: { id: p.ownerEntityId, ownerId: p.ownerId, relation: p.ownerRelation }, weapon: { id: p.weaponId }, projectile: p });
        fx(state, { type: 'hit', x: nx, y: ny, ttl: SP.cfg.hitFxTtl });
        continue;
      }
      p.px = p.x; p.py = p.y;
      p.x = nx; p.y = ny;
      if (p.x < -50 || p.x > state.scene.width + 50 || p.y < -50 || p.y > state.scene.height + 50) p.alive = false;
    }
    if (state.projectiles.some(function (p) { return !p.alive; })) {
      state.projectiles = state.projectiles.filter(function (p) { return p.alive; });
    }
  }

  // ———————————————————————————— 扫描 / 拾取 ————————————————————————————
  function scanningRange(state) {
    let range = 0;
    for (const e of state.entities) {
      if (e.kind === 'ship' && e.alive && e.ownerId === state.player.leaderId) range = Math.max(range, e.scanRange);
    }
    return range;
  }
  function nearestPlayerDist(state, e) {
    let best = Infinity;
    for (const s of state.entities) {
      if (s.kind !== 'ship' || !s.alive || s.ownerId !== state.player.leaderId) continue;
      const d = distXY(s.x, s.y, e.x, e.y);
      if (d < best) best = d;
    }
    return best;
  }
  function updateScan(state) {
    const range = scanningRange(state);
    const detectRange = range * SP.cfg.scanDetectFactor;
    for (const e of state.entities) {
      if (!e.alive) continue;
      if (e.ownerId !== null && e.ownerId === state.player.leaderId) { e.detected = true; e.scanned = true; continue; }
      if (e.kind === 'star' || e.kind === 'planet') {
        e.visible = true;
        e.detected = true;
        if (!e.scanned && range > 0 && nearestPlayerDist(state, e) <= range) {
          e.scanned = true;
          pushLog(state, '扫描完成：' + e.name + (e.kind === 'planet' && e.resources && e.resources.length ? '（资源：' + e.resources.map(itemName).join('、') + '）' : ''));
        }
        continue;
      }
      if (e.kind === 'colony' || e.kind === 'core' || e.kind === 'tower') {
        if (!e.detected && e.signal && range > 0 && nearestPlayerDist(state, e) <= detectRange) e.detected = true;
        if (!e.scanned && e.signal && range > 0 && nearestPlayerDist(state, e) <= range) {
          e.scanned = true; e.detected = true;
          if (e.kind === 'colony') pushLog(state, '扫描确认：' + e.name + '（' + (e.relation === 'hostile' ? '敌对' : e.relation === 'ally' ? '同盟' : e.relation === 'self' ? '己方' : '中立') + '）');
        }
        continue;
      }
      if (!e.signal) continue; // 可见天体/己方已在上面处理
      const d = nearestPlayerDist(state, e);
      if (!e.detected && d <= detectRange) e.detected = true;
      if (!e.scanned && d <= range) {
        e.scanned = true;
        e.detected = true;
        if (e.kind === 'shrine') pushLog(state, '扫描完成：' + e.name + (e.hasCore ? '（检测到数据库核心）' : '（核心已被取走）'));
        else if (e.kind === 'poi') pushLog(state, '扫描完成：' + e.name + (e.resources && e.resources.length ? '（资源：' + e.resources.map(itemName).join('、') + '）' : ''));
        else if (e.kind === 'loot') pushLog(state, '扫描完成：' + e.name);
        else if (e.kind === 'ship') pushLog(state, '扫描确认：' + e.name + '（' + (e.relation === 'hostile' ? '敌对' : e.relation === 'ally' ? '同盟' : '中立') + '）');
      }
    }
  }
  function worldCanPickup(state, ship, itemId, count, source) {
    if (!state.worldBound) return null;
    const w = R2.world;
    if (!w) return null;
    const info = { leaderId: state.player.leaderId, shipId: ship.id, itemId: itemId, count: count, cargoUsed: ship.cargo.used, cargoCapacity: ship.cargo.capacity, systemId: state.systemId, source: source };
    for (const n of ['canPickupLoot', 'canAcceptLoot', 'canPickup']) {
      if (typeof w[n] !== 'function') continue;
      try {
        const r = w[n](info);
        if (r && typeof r.then === 'function') return null;
        if (typeof r === 'boolean') return { ok: r };
        if (r && typeof r === 'object') return { ok: r.ok !== false, reason: r.reason };
        return null;
      } catch (err) { return null; }
    }
    return null;
  }
  function worldPickupCore(state, ship, coreId) {
    const w = R2.world;
    if (!state.worldBound || !w || typeof w.pickupCore !== 'function') return null;
    let r;
    try { r = w.pickupCore(state.player.leaderId, coreId); } catch (err) { return { ok: false, reason: 'exception' }; }
    if (r && typeof r.then === 'function') return null;
    if (r && r.ok === false && r.reason === 'not_detected') {
      // 本地扫描已确认但 world 知识尚未揭示：请求 world 扫描一次再重试（不消耗燃料/天数），避免重复进入
      try {
        if (typeof w.scan === 'function') w.scan(state.player.leaderId, state.systemId);
        else if (typeof w.playerScan === 'function') w.playerScan(state.systemId);
      } catch (err) { /* 忽略 */ }
      try { r = w.pickupCore(state.player.leaderId, coreId); } catch (err2) { return { ok: false, reason: 'exception' }; }
    }
    return r || { ok: false, reason: 'no_result' };
  }
  function pickupReasonText(reason) {
    const map = {
      cargo_full: '货舱已满', not_here: '玩家舰不在该星系', no_ship: '没有可用舰船', no_core: '核心不存在', not_pickable: '核心不可拾取',
      not_detected: '尚未被 world 标记为已发现', not_carried: '未携带该核心', eliminated: '已被淘汰', no_leader: '未知领袖'
    };
    return map[reason] || String(reason || '未知原因');
  }
  function updatePickups(state, dt) {
    const coresItemId = (R2.world && R2.world.cfg && R2.world.cfg.coreItemId) || 'db_core';
    for (const loot of state.entities) {
      if (loot.kind !== 'loot' || !loot.alive) continue;
      if (loot.pickupDelay !== undefined && state.time < loot.pickupDelay) continue;
      for (const ship of state.entities) {
        if (ship.kind !== 'ship' || !ship.alive || ship.ownerId !== state.player.leaderId) continue;
        if (distXY(ship.x, ship.y, loot.x, loot.y) > SP.cfg.pickupRange + ship.radius * 0.3) continue;
        const isCore = !!loot.coreId && (loot.itemId === coresItemId || loot.itemId === 'db_core' || loot.itemId === 'database_core');
        let handledByWorld = false;
        if (isCore && state.worldBound) {
          const r = worldPickupCore(state, ship, loot.coreId);
          if (r && r.ok === false) {
            if (r.reason === 'not_pickable' || r.reason === 'no_core') { loot.alive = false; }
            else logOnce(state, 'loot:' + loot.id + ':' + r.reason, '无法拾取核心：' + pickupReasonText(r.reason), 2);
            continue;
          }
          handledByWorld = true;
        } else {
          const count = loot.count;
          if (!ship.cargo || cargoFree(ship) < count) { logOnce(state, 'cargo:' + ship.id, '货舱已满（' + ship.cargo.used + '/' + ship.cargo.capacity + '）', 2); continue; }
          const chk = worldCanPickup(state, ship, loot.itemId, count, { kind: 'loot', id: loot.id });
          if (chk && !chk.ok) { logOnce(state, 'lootdeny:' + loot.id + ':' + (chk.reason || ''), '无法拾取：' + pickupReasonText(chk.reason), 2); continue; }
        }
        const itemId = loot.itemId;
        cargoAdd(ship, itemId, loot.count);
        loot.pickupHandledByWorld = handledByWorld;
        loot.alive = false;
        const name = itemName(itemId);
        pushLog(state, '拾取 ' + name + ' ×' + loot.count + '（货舱 ' + ship.cargo.used + '/' + ship.cargo.capacity + '）');
        fx(state, { type: 'text', x: loot.x, y: loot.y, text: '+ ' + name + ' ×' + loot.count, ttl: SP.cfg.textFxTtl });
        queueResult(state, {
          type: 'loot_picked', colonyId: null, lootId: loot.id, itemId: itemId, count: loot.count, coreId: loot.coreId || null,
          leaderId: state.player.leaderId, shipId: ship.id, x: Math.round(loot.x * 100) / 100, y: Math.round(loot.y * 100) / 100,
          source: loot.coreId ? 'core' : 'cargo', pickupHandledByWorld: handledByWorld, localOnly: false
        });
        break;
      }
    }
    // 神龛核心：靠近自动取走（占 1 格；world 校验与写入）
    for (const shrine of state.entities) {
      if (shrine.kind !== 'shrine' || !shrine.alive || !shrine.hasCore || !shrine.coreId) continue;
      if (!shrine.scanned) continue;
      for (const ship of state.entities) {
        if (ship.kind !== 'ship' || !ship.alive || ship.ownerId !== state.player.leaderId) continue;
        if (distXY(ship.x, ship.y, shrine.x, shrine.y) > shrine.radius + SP.cfg.pickupRange) continue;
        let handledByWorld = false;
        if (state.worldBound) {
          const r = worldPickupCore(state, ship, shrine.coreId);
          if (r && r.ok === false) {
            if (r.reason === 'not_pickable' || r.reason === 'no_core') { shrine.hasCore = false; shrine.coreTaken = true; }
            else logOnce(state, 'shrine:' + shrine.id + ':' + r.reason, '无法取走数据库核心：' + pickupReasonText(r.reason), 2);
            continue;
          }
          handledByWorld = true;
        } else {
          if (!ship.cargo || cargoFree(ship) < 1) { logOnce(state, 'cargo:' + ship.id, '货舱已满（' + ship.cargo.used + '/' + ship.cargo.capacity + '）', 2); continue; }
        }
        shrine.hasCore = false;
        shrine.coreTaken = true;
        cargoAdd(ship, coresItemId, 1);
        pushLog(state, '取得数据库核心（' + shrine.name + '）');
        fx(state, { type: 'text', x: shrine.x, y: shrine.y, text: '+ 数据库核心', ttl: SP.cfg.textFxTtl });
        queueResult(state, {
          type: 'core_taken', leaderId: state.player.leaderId, shipId: ship.id, shrineId: shrine.id, coreId: shrine.coreId,
          itemId: coresItemId, count: 1, x: Math.round(shrine.x * 100) / 100, y: Math.round(shrine.y * 100) / 100,
          pickupHandledByWorld: handledByWorld, localOnly: false
        });
        break;
      }
    }
    void dt;
  }

  // ———————————————————————————— 每步模拟 ————————————————————————————
  function flushDirtyShips(state) {
    const due = state.time >= (state._nextStateAt || 0);
    let any = false;
    for (const e of state.entities) {
      if (e.kind === 'ship' && e.alive && e.ownerId === state.player.leaderId && e._dirty) { any = true; break; }
    }
    if (!any) {
      if (due && state.time >= (state._nextStateAt || 0)) state._nextStateAt = state.time + 0.25;
      return;
    }
    if (!due) return;
    const ships = [];
    for (const e of state.entities) {
      if (e.kind === 'ship' && e.alive && e.ownerId === state.player.leaderId && e._dirty) {
        e._dirty = false;
        const s = stateShipSummary(e); s.techShipId = e.techShipId;
        ships.push(s);
      }
    }
    if (ships.length) queueResult(state, { type: 'ship_state', reason: 'damaged', leaderId: state.player.leaderId, ships: ships });
    state._nextStateAt = state.time + SP.cfg.shipStateInterval;
  }
  function simulate(state, dt) {
    state.time += dt;
    updateFleet(state, dt);
    updateRegen(state, dt);
    updateWeapons(state, dt);
    updateProjectiles(state, dt);
    updateScan(state);
    updatePickups(state, dt);
  }
  function advance(state, dtRaw) {
    if (!state || !(dtRaw > 0) || !isFinite(dtRaw)) return;
    let remaining = Math.min(dtRaw, 5);
    while (remaining > 1e-9) {
      const h = Math.min(SP.cfg.maxSubstep, remaining);
      simulate(state, h);
      remaining -= h;
    }
    state.time = Math.round(state.time * 1e6) / 1e6;
    if (state.fx.length) {
      for (let i = state.fx.length - 1; i >= 0; i -= 1) {
        const f = state.fx[i];
        if (state.time - (f.born || 0) > (f.ttl || 0)) state.fx.splice(i, 1);
      }
    }
    // 周期尝试把积压结果交给 world（world 可能后加载）
    if (state.results.length && state.time >= (state._nextFlushAt || 0)) {
      state._nextFlushAt = state.time + 1;
      if (state.worldBound) SP.flushResults();
    }
    flushDirtyShips(state);
  }

  // ———————————————————————————— 公开操作 API ————————————————————————————
  SP.isPaused = function () {
    const d = dssRef();
    return !!(d && d.time && d.time.paused);
  };
  SP.getTime = function () { return SP.state ? SP.state.time : 0; };
  SP.getState = function () { return SP.state; };
  SP.isOpen = function () { return !!SP.state; };
  SP.getPlayerShip = function () {
    const st = SP.state;
    if (!st || !st.player.primaryShipId) return null;
    return byId(st, st.player.primaryShipId);
  };
  SP.getPlayerShips = function () {
    const st = SP.state;
    if (!st) return [];
    return st.entities.filter(function (e) { return e.kind === 'ship' && e.alive && e.ownerId === st.player.leaderId; });
  };
  SP.step = function (dt) {
    const st = SP.state;
    if (!st) return;
    advance(st, Number(dt));
  };
  function normWaypoint(st, x, y) {
    if (!finite(x) || !finite(y)) return null;
    return { x: clamp(x, 0, st.scene.width), y: clamp(y, 0, st.scene.height) };
  }
  SP.setWaypoint = function (x, y, shipId) {
    const st = SP.state;
    if (!st) return false;
    const ship = shipId ? byId(st, shipId) : (st.player.primaryShipId ? byId(st, st.player.primaryShipId) : null);
    if (!ship || ship.kind !== 'ship' || !ship.alive) return false;
    if (ship.ownerId !== st.player.leaderId) return false;
    const wp = normWaypoint(st, Number(x), Number(y));
    if (!wp) return false;
    ship.waypoint = wp;
    ship._hadWaypoint = false;
    ship.focusTargetId = ship.focusTargetId || null;
    return true;
  };
  SP.setFocus = function (targetId) {
    const st = SP.state;
    if (!st) return false;
    const ship = st.player.primaryShipId ? byId(st, st.player.primaryShipId) : null;
    if (!ship || !ship.alive) return false;
    if (targetId === null || targetId === undefined) { ship.focusTargetId = null; return true; }
    const e = byId(st, targetId);
    if (!e || !e.alive) return false;
    ship.focusTargetId = e.id;
    return true;
  };
  SP.clearFocus = function () {
    const st = SP.state;
    if (!st) return false;
    const ship = st.player.primaryShipId ? byId(st, st.player.primaryShipId) : null;
    if (!ship) return false;
    ship.focusTargetId = null;
    return true;
  };
  SP.setFocusTarget = SP.setFocus;
  SP.getFocusId = function () {
    const ship = SP.getPlayerShip();
    return ship ? ship.focusTargetId : null;
  };
  SP.setBoost = function (on) {
    const ship = SP.getPlayerShip();
    if (!ship) return false;
    ship.boost = !!on;
    if (SP.state) SP.state.player.boost = !!on;
    return true;
  };
  SP.setPrimaryShip = function (shipId) {
    const st = SP.state;
    if (!st) return false;
    const ship = byId(st, shipId);
    if (!ship || ship.kind !== 'ship' || !ship.alive || ship.ownerId !== st.player.leaderId) return false;
    setPrimaryShip(st, ship);
    return true;
  };
  function isVisibleEntity(state, e) {
    if (!e || !e.alive) return false;
    if (e.ownerId !== null && e.ownerId === state.player.leaderId) return true;
    if (e.kind === 'star' || e.kind === 'planet') return true;
    if (e.visible === true) return true;
    return !!(e.detected || e.scanned);
  }
  SP.isVisible = function (id) {
    const st = SP.state;
    if (!st) return false;
    return isVisibleEntity(st, byId(st, id));
  };
  SP.entityAt = function (x, y, opts) {
    const st = SP.state;
    if (!st || !finite(x) || !finite(y)) return null;
    opts = opts || {};
    const tol = numOr(opts.tolerance, 1.0);
    const priority = ['loot', 'ship', 'core', 'tower', 'shrine', 'poi', 'planet', 'star', 'colony'];
    for (const kind of priority) {
      let best = null;
      let bestD = Infinity;
      for (const e of st.entities) {
        if (e.kind !== kind || !isVisibleEntity(st, e)) continue;
        const clickR = Math.max(numOr(e.radius, 1), numOr(e.size, 4) * 0.35) + tol;
        const d = distXY(e.x, e.y, x, y);
        if (d <= clickR && d < bestD) { best = e; bestD = d; }
      }
      if (best) return best;
    }
    return null;
  };
  function kindLabel(e) {
    switch (e.kind) {
      case 'star': return '恒星';
      case 'planet': return '行星';
      case 'poi': return '探索点';
      case 'shrine': return '神龛/遗迹';
      case 'ship': return '舰船';
      case 'tower': return '防御塔';
      case 'core': return '虫洞核心';
      case 'colony': return '殖民地';
      case 'loot': return '掉落物';
      default: return String(e.kind || '目标');
    }
  }
  function relationLabel(rel, scanned) {
    if (!scanned) return '未知';
    if (rel === 'self') return '己方';
    if (rel === 'hostile') return '敌对';
    if (rel === 'ally') return '同盟';
    return '中立';
  }
  SP.relationLabel = relationLabel;
  SP.kindLabel = kindLabel;
  function weaponInfo(w) {
    const d = w.def;
    return {
      id: d.id, moduleId: w.moduleId, name: d.name, kind: d.kind, pd: !!d.pd, damage: d.damage, shots: numOr(d.shots, 1),
      range: d.range, cooldown: d.cooldown, arc: d.arc, speed: d.speed || 0, tracking: d.tracking || (d.kind === 'kinetic' ? (numOr(d.turnRate, 0) >= 2 ? 'guided' : 'weak') : 'none'),
      cd: Math.round(numOr(w.cd, 0) * 100) / 100
    };
  }
  function colonyInfo(st, colony) {
    const core = colony.coreId ? byId(st, colony.coreId) : null;
    return {
      id: colony.id, name: colony.name, ownerId: colony.ownerId, relation: colony.relation,
      x: colony.x, y: colony.y, radius: colony.radius,
      coreId: colony.coreId, coreAlive: !!(core && core.alive), coreArmor: core ? Math.round(core.armor * 10) / 10 : 0, coreMaxArmor: core ? core.maxArmor : 0,
      towersTotal: colony.towerIds.length, towersAlive: colony.towersAlive,
      sharedShield: { value: Math.round(colony.shared.value * 10) / 10, max: Math.round(colony.shared.max * 10) / 10 },
      coreDestroyed: colony.coreDestroyed, capturable: colony.capturable,
      captureReady: colony.towersAlive === 0 && colony.coreDestroyed, capturedBy: colony.capturedBy,
      layoutSynthesized: !!colony.layoutSynthesized, worldColonyId: colony.worldColonyId,
      canCaptureByShip: colony.towersAlive === 0 && colony.coreDestroyed && colony.ownerId !== st.player.leaderId
    };
  }
  function targetInfoFull(st, e) {
    const ship = st.player.primaryShipId ? byId(st, st.player.primaryShipId) : null;
    const info = {
      id: e.id, kind: e.kind, kindLabel: kindLabel(e), name: e.name, relation: e.relation, relationLabel: relationLabel(e.relation, e.scanned),
      ownerId: e.ownerId, alive: e.alive, detected: !!e.detected, scanned: !!e.scanned, signal: !!e.signal,
      x: e.x, y: e.y, distance: ship ? Math.round(distXY(ship.x, ship.y, e.x, e.y) * 10) / 10 : null,
      actions: { land: false, capture: false, clearFocus: false }, healthText: ''
    };
    if (e.kind === 'ship') {
      Object.assign(info, {
        hullId: e.hullId, hullName: e.hullName, tier: e.hullTier, shield: Math.round(e.shield * 10) / 10, maxShield: e.maxShield,
        armor: Math.round(e.armor * 10) / 10, maxArmor: e.maxArmor, speed: Math.round(hypot(e.vx, e.vy) * 100) / 100, maxSpeed: Math.round(e.maxSpeed * 100) / 100,
        weapons: e.weapons.map(weaponInfo), modules: e.moduleInfo.map(function (m) { return { id: m.id, canonicalId: m.canonicalId, name: m.name, slot: m.slot }; }),
        scanRange: e.scanRange, fuelCap: e.fuelCap, cargo: (e.ownerId === st.player.leaderId) ? cargoSnapshot(e) : null,
        isPrimary: e.id === st.player.primaryShipId, dead: !e.alive, techShipId: e.techShipId || null, localOnly: !!e.localOnly,
        facing: '固定射界：武器只打舰首射界内目标'
      });
    } else if (e.kind === 'tower') {
      const col = colonyOf(st, e.colonyId);
      Object.assign(info, {
        colonyId: e.colonyId, colonyName: col ? col.name : '', towerType: e.towerType, level: e.level, moduleId: e.moduleId, moduleName: e.moduleName,
        shield: Math.round(e.shield * 10) / 10, maxShield: e.maxShield, armor: Math.round(e.armor * 10) / 10, maxArmor: e.maxArmor,
        sharedContribution: e.sharedContribution, weapons: e.weapons.map(weaponInfo), colony: col ? colonyInfo(st, col) : null
      });
      info.layoutSynthesized = !!(col && col.layoutSynthesized);
      info.actions.capture = !!(col && col.towersAlive === 0 && col.coreDestroyed && col.ownerId !== st.player.leaderId && ship && distXY(ship.x, ship.y, col.x, col.y) <= col.radius + 10);
    } else if (e.kind === 'core' || e.kind === 'colony') {
      const col = e.kind === 'colony' ? colonyOf(st, e.id) : colonyOf(st, e.colonyId);
      if (e.kind === 'core') {
        Object.assign(info, {
          colonyId: e.colonyId, colonyName: col ? col.name : '', shield: 0, maxShield: 0, armor: Math.round(e.armor * 10) / 10, maxArmor: e.maxArmor,
          sharedShield: col ? { value: Math.round(col.shared.value * 10) / 10, max: Math.round(col.shared.max * 10) / 10 } : null, colony: col ? colonyInfo(st, col) : null
        });
      } else {
        info.colony = col ? colonyInfo(st, col) : null;
      }
      if (col) {
        info.colonyId = col.id;
        info.layoutSynthesized = !!col.layoutSynthesized;
        info.actions.land = false;
        info.actions.capture = !!(col.towersAlive === 0 && col.coreDestroyed && col.ownerId !== st.player.leaderId && ship && distXY(ship.x, ship.y, col.x, col.y) <= col.radius + 10);
      }
    } else if (e.kind === 'planet') {
      Object.assign(info, {
        planetType: e.planetType, resources: (e.resources || []).slice(), landable: e.landable !== false, homeLeaderId: e.homeLeaderId,
        scanned: e.scanned, reachable: !!(ship && distXY(ship.x, ship.y, e.x, e.y) <= e.radius + 6)
      });
      info.actions.land = !!(e.landable !== false && e.scanned && ship && distXY(ship.x, ship.y, e.x, e.y) <= e.radius + 6);
    } else if (e.kind === 'star') {
      Object.assign(info, { starColor: e.starColor });
    } else if (e.kind === 'shrine') {
      Object.assign(info, { hasCore: !!e.hasCore, coreId: e.coreId || null, coreTaken: !e.hasCore, poiId: e.id });
    } else if (e.kind === 'poi') {
      Object.assign(info, { poiKind: e.poiKind || 'anomaly', poiName: SP.POI_KIND_NAMES[e.poiKind] || '探索点', resources: (e.resources || []).slice(), reachable: !!(ship && e.scanned && distXY(ship.x, ship.y, e.x, e.y) <= e.radius + 8) });
    } else if (e.kind === 'loot') {
      Object.assign(info, { itemId: e.itemId, count: e.count, itemName: itemName(e.itemId), coreId: e.coreId || null });
    }
    return info;
  }
  SP.getTargetInfo = function (id) {
    const st = SP.state;
    if (!st) return null;
    const e = byId(st, id);
    if (!e) return null;
    return targetInfoFull(st, e);
  };
  SP.getTargets = function () {
    const st = SP.state;
    if (!st) return [];
    const out = [];
    for (const e of st.entities) {
      if (!isVisibleEntity(st, e)) continue;
      out.push(targetInfoFull(st, e));
    }
    return out;
  };
  // 外部（world/脚本/测试）对场景实体造成伤害：type 为 'energy'|'kinetic'；sourceId 可选（用于归属/击毁事件）。
  // 返回 {shieldDmg, armorDmg, destroyed}；目标不存在或已毁返回 null。注意：这是通用伤害入口，正常战斗由武器系统调用同一内部函数。
  SP.damage = function (targetId, amount, type, opts) {
    const st = SP.state;
    if (!st) return null;
    const e = byId(st, targetId);
    if (!e || !e.alive) return null;
    const raw = Number(amount);
    if (!(raw > 0)) return null;
    const dmgType = type === 'kinetic' || type === 'energy' ? type : 'energy';
    const source = opts && opts.sourceId ? byId(st, opts.sourceId) : null;
    return applyDamageToEntity(st, e, raw, dmgType, source ? { source: source } : {});
  };
  SP.getBattleState = function () {
    const st = SP.state;
    if (!st) return null;
    const ships = [];
    for (const e of st.entities) {
      if (e.kind !== 'ship' || !e.alive) continue;
      ships.push({
        id: e.id, name: e.name, ownerId: e.ownerId, relation: e.relation, hullId: e.hullId, modules: e.modules.slice(),
        shield: Math.round(e.shield * 10) / 10, maxShield: e.maxShield, armor: Math.round(e.armor * 10) / 10, maxArmor: e.maxArmor,
        x: Math.round(e.x * 100) / 100, y: Math.round(e.y * 100) / 100, speed: Math.round(hypot(e.vx, e.vy) * 100) / 100, primary: e.id === st.player.primaryShipId
      });
    }
    const colonies = st.colonies.map(function (c) { return colonyInfo(st, c); });
    return {
      open: true, systemId: st.systemId, systemName: st.systemName, sandbox: st.sandbox, worldBound: st.worldBound, time: st.time, paused: SP.isPaused(),
      player: { leaderId: st.player.leaderId, primaryShipId: st.player.primaryShipId, dead: !!st.player.dead },
      ships: ships, colonies: colonies, projectiles: st.projectiles.length, pendingResults: st.results.length, flags: Object.assign({}, st.flags)
    };
  };
  function tryCapture(state, colony, ship) {
    if (!colony || !ship || !ship.alive) return { ok: false, reason: 'no_ship' };
    if (colony.towersAlive > 0) return { ok: false, reason: 'towers_alive' };
    if (!colony.coreDestroyed) return { ok: false, reason: 'core_alive' };
    if (colony.ownerId === state.player.leaderId) return { ok: false, reason: 'already_owner' };
    if (distXY(ship.x, ship.y, colony.x, colony.y) > colony.radius + 10) return { ok: false, reason: 'too_far' };
    if (state.worldBound) {
      const w = R2.world;
      // world 侧先接管（若失败则不改变本地状态）
      if (w && typeof w.takeOverColony === 'function') {
        let r;
        try { r = w.takeOverColony(state.player.leaderId, colony.worldColonyId || colony.id); } catch (err) { r = { ok: false, reason: 'exception' }; }
        if (r && r.ok === false) return { ok: false, reason: r.reason || 'world_refused' };
      }
    }
    const previousOwnerId = colony.ownerId;
    colony.ownerId = state.player.leaderId;
    colony.relation = 'self';
    colony.capturedBy = state.player.leaderId;
    colony.capturable = false;
    for (const e of state.entities) {
      if (e.colonyId === colony.id || (e.kind === 'colony' && e.id === colony.id)) {
        e.ownerId = state.player.leaderId;
        e.relation = 'self';
        e.detected = true;
        e.scanned = true;
      }
    }
    pushLog(state, '登陆接管殖民地「' + colony.name + '」');
    queueResult(state, {
      type: 'colony_captured', colonyId: colony.id, worldColonyId: colony.worldColonyId || null, previousOwnerId: previousOwnerId,
      newOwnerId: state.player.leaderId, leaderId: state.player.leaderId, shipId: ship.id, x: Math.round(colony.x * 100) / 100, y: Math.round(colony.y * 100) / 100,
      localOnly: !!colony.localOnly, pickupHandledByWorld: state.worldBound
    });
    return { ok: true, colonyId: colony.id, previousOwnerId: previousOwnerId };
  }
  SP.landOn = function (id) {
    const st = SP.state;
    if (!st) return { ok: false, reason: 'no_state' };
    const ship = st.player.primaryShipId ? byId(st, st.player.primaryShipId) : null;
    if (!ship || !ship.alive) return { ok: false, reason: 'no_ship' };
    const e = byId(st, id);
    if (!e || !e.alive) return { ok: false, reason: 'no_target' };
    if (e.kind === 'planet') {
      if (!e.scanned) return { ok: false, reason: 'not_scanned' };
      if (e.landable === false) return { ok: false, reason: 'not_landable' };
      if (distXY(ship.x, ship.y, e.x, e.y) > e.radius + 6) return { ok: false, reason: 'too_far' };
      if (st.worldBound) {
        const w = R2.world;
        if (w && typeof w.land === 'function') {
          let r;
          try { r = w.land(st.player.leaderId, e.id); } catch (err) { r = { ok: false, reason: 'exception' }; }
          if (r && r.ok === false) {
            if (r.reason === 'unknown') {
              try { if (typeof w.scan === 'function') w.scan(st.player.leaderId, st.systemId); } catch (err) { /* 忽略 */ }
              try { r = w.land(st.player.leaderId, e.id); } catch (err2) { /* 保持失败 */ }
            }
          }
          if (r && r.ok === false) return { ok: false, reason: r.reason || 'world_refused' };
          if (r && r.ok) {
            pushLog(st, '登陆 ' + e.name + '：已在 world 建立本地前哨');
            queueResult(st, { type: 'planet_landed', entityId: e.id, poiId: e.id, name: e.name, leaderId: st.player.leaderId, shipId: ship.id, x: e.x, y: e.y, handledByWorld: true });
            return { ok: true, entityId: e.id, colony: r.colony || null };
          }
        }
      }
      // 无 world 或 world 未提供 land：只发事件，由外部处理
      pushLog(st, '登陆 ' + e.name + (st.worldBound ? '（world 未提供 land，已广播事件）' : '（沙盒）'));
      queueResult(st, { type: 'planet_landed', entityId: e.id, poiId: e.id, name: e.name, leaderId: st.player.leaderId, shipId: ship.id, x: e.x, y: e.y, localOnly: !st.worldBound });
      return { ok: true, entityId: e.id };
    }
    if (e.kind === 'poi') {
      if (!e.scanned) return { ok: false, reason: 'not_scanned' };
      if (distXY(ship.x, ship.y, e.x, e.y) > e.radius + 8) return { ok: false, reason: 'too_far' };
      pushLog(st, '接触 ' + e.name + '（当前仅探索点信息；登陆/交互由 world 另行实现）');
      queueResult(st, { type: 'poi_contacted', entityId: e.id, poiId: e.id, name: e.name, poiKind: e.poiKind, leaderId: st.player.leaderId, shipId: ship.id, x: e.x, y: e.y, localOnly: !st.worldBound });
      return { ok: true, entityId: e.id };
    }
    const colony = findColonyEntity(st, e);
    if (colony) return tryCapture(st, colony, ship);
    return { ok: false, reason: 'not_landable' };
  };
  SP.respawnPlayer = function (opts) {
    const st = SP.state;
    if (!st) return null;
    if (!st.sandbox) return { ok: false, reason: 'world_managed' };
    const old = st._lastPlayerBlueprint || null;
    const spec = Object.assign({ id: 'ship_player_' + (st._seq + 1), ownerId: st.player.leaderId, primary: true, x: st.scene.width * 0.15, y: st.scene.height * 0.55, angle: 0 }, opts || {});
    if (!spec.hullId) spec.hullId = old ? old.hullId : 'hull_t3_cn';
    if (!spec.modules) spec.modules = old ? old.modules : undefined;
    st.player.dead = false;
    const ship = addShip(st, spec);
    if (ship) { pushLog(st, '沙盒：已重建舰船'); return ship; }
    return null;
  };
  SP.refreshRelations = function () {
    const st = SP.state;
    if (!st || !st.worldBound) return 0;
    let changed = 0;
    const relCache = Object.create(null);
    for (const e of st.entities) {
      if (e.ownerId === null || e.ownerId === undefined || e.ownerId === st.player.leaderId) continue;
      if (e.localOnly || !isWorldLeaderId(e.ownerId)) continue; // 本地 PvE（掠夺者/巢穴守卫）与未知势力不参与外交刷新
      if (relCache[e.ownerId] === undefined) relCache[e.ownerId] = relationFromOwner(st, e.ownerId);
      const r = relCache[e.ownerId];
      if (r && e.relation !== r) { e.relation = r; changed += 1; e.aiTargetId = null; }
    }
    for (const c of st.colonies) {
      if (c.ownerId === null || c.ownerId === undefined || c.ownerId === st.player.leaderId) continue;
      if (c.localOnly || !isWorldLeaderId(c.ownerId)) continue;
      const r = relCache[c.ownerId] !== undefined ? relCache[c.ownerId] : relationFromOwner(st, c.ownerId);
      if (r && c.relation !== r) { c.relation = r; changed += 1; }
    }
    return changed;
  };
  SP.syncPlayerState = function (opts) {
    const st = SP.state;
    if (!st) return null;
    const ships = [];
    for (const e of st.entities) {
      if (e.kind === 'ship' && e.ownerId === st.player.leaderId && e.alive) {
        e._dirty = false;
        const s = stateShipSummary(e); s.techShipId = e.techShipId;
        ships.push(s);
      }
    }
    st._nextStateAt = st.time + SP.cfg.shipStateInterval;
    const ev = { type: 'ship_state', reason: (opts && opts.reason) || 'sync', systemId: st.systemId, time: Math.round(st.time * 1000) / 1000, leaderId: st.player.leaderId, ships: ships };
    if (st.worldBound) {
      // 避免重复：直接交付
      queueResult(st, ev);
    }
    return ev;
  };
  SP.close = function () {
    const st = SP.state;
    if (!st) return;
    try { if (st.worldBound) { SP.syncPlayerState({ reason: 'close' }); SP.flushResults(); } } catch (err) { /* 忽略 */ }
    SP.state = null;
  };

  // ———————————————————————————— 打开 / 进入 ————————————————————————————
  function finalizeOpen(state) {
    SP.state = state;
    const ship = state.player.primaryShipId ? byId(state, state.player.primaryShipId) : null;
    if (ship) {
      state._lastPlayerBlueprint = { hullId: ship.hullId, modules: ship.modules.slice() };
    }
    return state;
  }
  function openWithSystem(arg, sys) {
    const st = buildWorldScene(arg, sys);
    if (!st) return null;
    return finalizeOpen(st);
  }
  SP.open = function (arg) {
    arg = arg || {};
    SP.lastError = '';
    try {
      if (SP.state) SP.close();
      if (arg.sandbox) {
        const st = buildSandbox(arg);
        if (!st) return null;
        return finalizeOpen(st);
      }
      // 显式传入星系对象
      if (arg.system && typeof arg.system === 'object') {
        return openWithSystem(arg, arg.system);
      }
      if (!R2.world) {
        SP.lastError = 'R2.world 尚未加载：无法从星图进入；可先进入沙盒演练';
        return null;
      }
      const systemId = arg.systemId !== undefined ? arg.systemId : (arg.system !== undefined && arg.system !== null ? arg.system : undefined);
      const sysRaw = readWorldSystem(systemId);
      if (sysRaw && typeof sysRaw.then === 'function') {
        const wantedId = systemId;
        return sysRaw.then(function (resolved) {
          if (!resolved) { SP.lastError = '未找到星系数据：' + String(wantedId); return null; }
          if (SP.state) SP.close();
          return openWithSystem(Object.assign({}, arg, { systemId: resolved.id || wantedId }), resolved);
        }).catch(function (err) {
          SP.lastError = '读取星系失败：' + (err && err.message ? err.message : err);
          console.error('[R2.space] 读取星系失败', err);
          return null;
        });
      }
      if (!sysRaw || typeof sysRaw !== 'object') {
        SP.lastError = systemId !== undefined
          ? '未找到星系数据：' + String(systemId) + '（或玩家舰不在该星系）'
          : '没有可进入的星系：请从星图选择目标星系，或进入沙盒';
        return null;
      }
      return openWithSystem(Object.assign({}, arg, { systemId: sysRaw.id || systemId }), sysRaw);
    } catch (err) {
      SP.lastError = '打开场景失败：' + (err && err.message ? err.message : err);
      console.error('[R2.space] open 失败', err);
      return null;
    }
  };
  SP.openAsync = function (arg) {
    try {
      const r = SP.open(arg || {});
      if (r && typeof r.then === 'function') return r;
      return Promise.resolve(r);
    } catch (err) {
      SP.lastError = '打开场景失败：' + (err && err.message ? err.message : err);
      return Promise.resolve(null);
    }
  };
  // 从星图/外部进入时显式调用：只转发 world.playerEnterSystem，不重复扣燃料（跃迁燃料只由 playerJump 处理）
  SP.enterSystem = function (systemId) {
    const w = R2.world;
    if (!w || typeof w.playerEnterSystem !== 'function') return null;
    try { return w.playerEnterSystem(systemId); } catch (err) { return null; }
  };
  SP.rebuildHint = function () {
    return '舰船被毁后：货物/数据库核心原地掉落；回母港或己方船坞，在船坞重新组装（消耗资源与时间，shell 的船坞界面），world.rebuildShip/enableShip 由船坞/科技调用。';
  };

  // ———————————————————————————— 自测（纯逻辑，Node 可跑） ————————————————————————————
  SP.selfTest = function () {
    const results = [];
    function check(name, cond, detail) { results.push({ name: name, pass: !!cond, detail: detail === undefined ? '' : String(detail) }); }
    function near(a, b, eps) { return Math.abs(a - b) <= (eps === undefined ? 1e-6 : eps); }
    function mkState() {
      return newState({ systemId: 'selftest', systemName: '自测', sandbox: true, worldBound: false, width: 600, height: 400, leaderId: 'tester' });
    }
    // 1 伤害倍率与溢出
    try {
      const e = { shield: 100, maxShield: 100, armor: 100, maxArmor: 100 };
      applyLayerDamage(e, 10, 'energy');
      check('energy vs shield ×1.5', near(e.shield, 85), 'shield=' + e.shield);
      check('shield absorbs, armor untouched', near(e.armor, 100), 'armor=' + e.armor);
      applyLayerDamage(e, 10, 'kinetic');
      check('kinetic vs shield ×0.75', near(e.shield, 77.5), 'shield=' + e.shield);
      const e2 = { shield: 3, maxShield: 100, armor: 100, maxArmor: 100 };
      applyLayerDamage(e2, 10, 'energy');
      check('energy overflow: shield 3 breaks, overflow raw 8 → armor 6', near(e2.shield, 0) && near(e2.armor, 94), 'shield=' + e2.shield + ' armor=' + e2.armor);
      const e3 = { shield: 0, maxShield: 100, armor: 100, maxArmor: 100 };
      applyLayerDamage(e3, 10, 'kinetic');
      check('kinetic vs armor ×1.5', near(e3.armor, 85), 'armor=' + e3.armor);
      const e4 = { shield: 0, maxShield: 0, armor: 100, maxArmor: 100 };
      applyLayerDamage(e4, 10, 'energy');
      check('energy vs armor ×0.75', near(e4.armor, 92.5), 'armor=' + e4.armor);
    } catch (err) { check('damage tests', false, err && err.message); }
    // 2 护盾回充：5 秒未受伤后 5%/秒；装甲不回
    try {
      const st = mkState();
      const ship = addShip(st, { id: 'p', ownerId: 'tester', hullId: 'hull_t3_cn', modules: ['engine_basic', 'pulse_cannon', 'drone_bay_swarm'], x: 100, y: 100, primary: true });
      ship.maxShield = 100; ship.shield = 0; ship.maxArmor = 160; ship.armor = 120; ship.lastDamageAt = 0; st.time = 0;
      updateRegen(st, 0.1);
      check('no shield regen before 5s', ship.shield === 0, 'shield=' + ship.shield);
      st.time = 4.9; updateRegen(st, 0.1);
      check('no shield regen at 4.9s', ship.shield === 0, 'shield=' + ship.shield);
      st.time = 6; updateRegen(st, 1);
      check('shield regen 5%/s after delay', near(ship.shield, 5, 1e-9), 'shield=' + ship.shield);
      check('armor never regenerates', ship.armor === 120, 'armor=' + ship.armor);
    } catch (err) { check('regen tests', false, err && err.message); }
    // 3 点防拦截（动能可拦、能量即时不可拦）
    try {
      const st = mkState();
      const a = addShip(st, { id: 'a', ownerId: 'tester', hullId: 'hull_t3_us', modules: ['engine_basic', 'point_defense_laser', 'shield_deflector'], x: 100, y: 200, primary: true, angle: 0 });
      const b = addShip(st, { id: 'b', ownerId: 'raiders', relation: 'hostile', hullId: 'hostile_raider', x: 300, y: 200, angle: Math.PI });
      b.weapons = [];
      const def = resolveModule('basic_autocannon');
      const p = spawnProjectile(st, b, def, {}, a, Math.PI);
      p.x = a.x + 5; p.y = a.y; p.vx = -def.speed; p.vy = 0;
      updateWeapons(st, 0.01);
      check('PD intercepts kinetic projectile in range', p.alive === false, 'alive=' + p.alive);
      check('PD fires on its cooldown', a.weapons[0].cd > 0, 'cd=' + a.weapons[0].cd);
      const p2 = spawnProjectile(st, b, def, {}, a, Math.PI);
      p2.x = a.x + 30; p2.y = a.y; p2.vx = -def.speed; p2.vy = 0;
      a.weapons[0].cd = 0;
      updateWeapons(st, 0.01);
      check('PD cannot intercept projectile beyond its range', p2.alive === true, 'alive=' + p2.alive);
      // 能量即时命中、无投射物
      const st2 = mkState();
      addShip(st2, { id: 'a2', ownerId: 'tester', hullId: 'hull_t3_us', modules: ['engine_basic', 'pulse_cannon', 'shield_deflector'], x: 100, y: 200, primary: true, angle: 0 });
      const b2 = addShip(st2, { id: 'b2', ownerId: 'raiders', relation: 'hostile', hullId: 'hostile_raider', x: 112, y: 200, angle: Math.PI });
      b2.weapons = []; b2.scanned = true; b2.detected = true; b2.shield = 60; b2.armor = 140;
      updateWeapons(st2, 0.01);
      check('energy weapon hits instantly (shield 60→24)', near(b2.shield, 24, 1e-6), 'shield=' + b2.shield);
      check('energy weapon creates no projectile', st2.projectiles.length === 0, 'projectiles=' + st2.projectiles.length);
      check('pulse_cannon is energy, not PD; point defense is PD energy', resolveModule('pulse_cannon').kind === 'energy' && !resolveModule('pulse_cannon').pd && resolveModule('point_defense_laser').pd === true && resolveModule('point_defense_laser').kind === 'energy');
    } catch (err) { check('PD tests', false, err && err.message); }
    // 4 惯性 + 自动刹停
    try {
      const st = mkState();
      const ship = addShip(st, { id: 'mover', ownerId: 'tester', hullId: 'hull_t3_cn', modules: ['engine_basic', 'pulse_cannon', 'drone_bay_swarm'], x: 50, y: 200, primary: true, angle: 0 });
      ship.waypoint = { x: 250, y: 200 };
      ship._hadWaypoint = false;
      let maxSpeed = 0;
      let speedAt005 = null;
      let arrived = false;
      let steps = 0;
      for (let i = 0; i < 60 * 30; i += 1) {
        advance(st, 1 / 60);
        steps += 1;
        const sp = hypot(ship.vx, ship.vy);
        if (sp > maxSpeed) maxSpeed = sp;
        if (speedAt005 === null && st.time >= 0.05) speedAt005 = sp;
        if (ship.waypoint === null) { arrived = true; break; }
      }
      check('accelerates with inertia (speed at 0.05s is small, not instant)', speedAt005 !== null && speedAt005 > 0 && speedAt005 < 1.5, 'speed@0.05s=' + speedAt005);
      check('reaches cruise speed (<= maxSpeed)', maxSpeed > 8 && maxSpeed <= ship.maxSpeed + 1e-6, 'maxSpeed=' + maxSpeed + ' cap=' + ship.maxSpeed);
      check('arrives and clears waypoint', arrived, 'arrived=' + arrived);
      check('auto-brakes to a stop at arrival', hypot(ship.vx, ship.vy) < 0.7, 'speed=' + hypot(ship.vx, ship.vy));
      check('final position is on the waypoint (inertial overshoot corrected)', distXY(ship.x, ship.y, 250, 200) < 3, 'pos=' + ship.x.toFixed(2) + ',' + ship.y.toFixed(2));
      // 无航点且仍有速度时平滑减速（不是瞬间归零）
      ship.waypoint = null; ship.vx = 6; ship.vy = 0; ship.x = 100; ship.y = 100;
      advance(st, 0.1);
      const v1 = hypot(ship.vx, ship.vy);
      check('brakes gradually without waypoint (not instant stop)', v1 > 2 && v1 < 6, 'speed after 0.1s=' + v1);
      void steps;
    } catch (err) { check('inertia tests', false, err && err.message); }
    // 5 自动开火只打敌对；中立/同盟不挨打；焦点中立不误伤
    try {
      const st = mkState();
      const a = addShip(st, { id: 'a', ownerId: 'tester', hullId: 'hull_t3_us', modules: ['engine_basic', 'pulse_cannon', 'shield_deflector'], x: 100, y: 200, primary: true, angle: 0 });
      const neut = addShip(st, { id: 'neut', ownerId: 'neutral_leader', relation: 'neutral', hullId: 'hostile_raider', x: 111, y: 200, angle: Math.PI });
      neut.weapons = []; neut.scanned = true; neut.detected = true; neut.shield = 60;
      const ally = addShip(st, { id: 'ally', ownerId: 'ally_leader', relation: 'ally', hullId: 'hostile_raider', x: 112, y: 200, angle: Math.PI });
      ally.weapons = []; ally.scanned = true; ally.detected = true; ally.shield = 60;
      const host = addShip(st, { id: 'host', ownerId: 'raiders', relation: 'hostile', hullId: 'hostile_raider', x: 114, y: 200, angle: Math.PI });
      host.weapons = []; host.scanned = true; host.detected = true; host.shield = 60;
      a.focusTargetId = neut.id;
      updateWeapons(st, 0.01);
      check('neutral is not auto-attacked', near(neut.shield, 60), 'shield=' + neut.shield);
      check('ally is not auto-attacked', near(ally.shield, 60), 'shield=' + ally.shield);
      check('hostile IS auto-attacked despite neutral focus', host.shield < 60, 'shield=' + host.shield);
      check('auto-target checks fixed arc (60° railgun cannot fire at 45° off-boresight)', (function () {
        const st3 = mkState();
        const a3 = addShip(st3, { id: 'a3', ownerId: 'tester', hullId: 'hull_t3_us', modules: ['engine_basic', 'railgun_accurate', 'shield_deflector'], x: 100, y: 200, primary: true, angle: 0 });
        addColony(st3, { id: 'col_ac', ownerId: 'raiders', relation: 'hostile', x: 115, y: 215, radius: 8, core: { id: 'col_ac_core' }, towers: [] });
        const core = byId(st3, 'col_ac_core'); core.scanned = true; core.detected = true;
        const w = a3.weapons[0];
        const before = pickTarget(st3, a3, w);
        a3.angle = Math.PI / 4;
        const after = pickTarget(st3, a3, w);
        return before === null && after === core;
      })(), 'arc check');
    } catch (err) { check('targeting tests', false, err && err.message); }
    // 6 动能飞行时间 + 核心纯装甲（动能×1.5）
    try {
      const st = mkState();
      addShip(st, { id: 'a', ownerId: 'tester', hullId: 'hull_t3_us', modules: ['engine_basic', 'railgun_accurate', 'shield_deflector'], x: 100, y: 200, primary: true, angle: 0 });
      addColony(st, { id: 'enemy_col', ownerId: 'raiders', relation: 'hostile', x: 122, y: 200, radius: 10, core: { id: 'enemy_core' }, towers: [] });
      const core = byId(st, 'enemy_core'); core.scanned = true; core.detected = true;
      updateWeapons(st, 0.01);
      check('kinetic weapon launches a projectile', st.projectiles.length === 1, 'projectiles=' + st.projectiles.length);
      check('no damage at launch (travel time)', core.armor === 800, 'armor=' + core.armor);
      for (let i = 0; i < 30; i += 1) advance(st, 1 / 60);
      check('kinetic projectile hits after flight: core 800 → 755 (×1.5)', near(core.armor, 755, 1e-6), 'armor=' + core.armor);
    } catch (err) { check('kinetic travel tests', false, err && err.message); }
    // 7 蜂群无人机一轮 shots 架，动能
    try {
      const st = mkState();
      const a = addShip(st, { id: 'a', ownerId: 'tester', hullId: 'hull_t3_cn', modules: ['engine_basic', 'pulse_cannon', 'drone_bay_swarm'], x: 100, y: 200, primary: true, angle: 0 });
      const b = addShip(st, { id: 'b', ownerId: 'raiders', relation: 'hostile', hullId: 'hostile_raider', x: 115, y: 200, angle: Math.PI });
      b.weapons = []; b.scanned = true; b.detected = true;
      const w = a.weapons.find(function (x) { return x.def.id === 'drone_bay_swarm'; });
      fireWeapon(st, a, w, b);
      const drones = st.projectiles.filter(function (p) { return p.sub === 'drone'; });
      check('drone bay fires 3 guided kinetic drones per salvo', !!w && drones.length === 3, 'drones=' + drones.length);
      check('drone damage is kinetic 8 each', drones.length === 3 && drones.every(function (p) { return p.damage === 8; }));
    } catch (err) { check('drone tests', false, err && err.message); }
    // 8 殖民地共享盾 / 核心 / 接管
    try {
      const st = mkState();
      addColony(st, {
        id: 'c1', ownerId: 'raiders', relation: 'hostile', x: 150, y: 200, radius: 12, core: { id: 'c1_core' },
        towers: [{ id: 't1', type: 'auto_turret', level: 1 }, { id: 't2', type: 'barrier_tower', level: 1, moduleId: 'shield_deflector' }]
      });
      const col = colonyOf(st, 'c1');
      const core = byId(st, 'c1_core');
      const t1 = byId(st, 't1');
      const t2 = byId(st, 't2');
      check('shared shield max = 20 + (80 + 60) = 160', col.shared.max === 160 && col.shared.value === 160, 'max=' + col.shared.max + ' value=' + col.shared.value);
      check('core has no personal shield', core.maxShield === 0 && core.shield === 0);
      check('barrier personal shield includes module: 120+60=180', t2.maxShield === 180, 'maxShield=' + t2.maxShield);
      applyDamageToEntity(st, core, 100, 'energy', {});
      check('energy vs shared shield ×1.5: 160 → 10, core armor untouched', near(col.shared.value, 10) && core.armor === 800, 'shared=' + col.shared.value + ' armor=' + core.armor);
      applyDamageToEntity(st, core, 100, 'energy', {});
      check('overflow from broken shared shield hits core armor: 800 → 730', near(col.shared.value, 0) && near(core.armor, 730, 1e-6), 'shared=' + col.shared.value + ' armor=' + core.armor);
      // 共享盾回充：还需至少 1 座塔；5 秒未受核心/共享盾伤害
      st.time = 7; // lastDamageAt=0 → 已过 5 秒
      updateRegen(st, 1);
      check('shared shield regens 5%/s after 5s while towers remain', near(col.shared.value, 8, 1e-6), 'shared=' + col.shared.value);
      // 登陆条件
      const p = addShip(st, { id: 'p', ownerId: 'tester', hullId: 'hull_t3_cn', modules: ['engine_basic', 'pulse_cannon', 'drone_bay_swarm'], x: 150, y: 200, primary: true, angle: 0 });
      let cap = tryCapture(st, col, p);
      check('capture blocked while towers + core alive', cap.ok === false);
      applyDamageToEntity(st, t1, 100000, 'energy', { source: { id: 'p', ownerId: 'tester' } });
      check('tower death removes its shared contribution: max 160 → 140', col.shared.max === 140 && col.towersAlive === 1, 'max=' + col.shared.max + ' alive=' + col.towersAlive);
      applyDamageToEntity(st, t2, 100000, 'energy', { source: { id: 'p', ownerId: 'tester' } });
      check('all towers destroyed ⇒ shared shield 0, max 0, no regen', col.shared.max === 0 && col.shared.value === 0 && col.towersAlive === 0);
      st.time = 100; updateRegen(st, 5);
      check('shared shield never regens without towers', col.shared.value === 0);
      cap = tryCapture(st, col, p);
      check('capture blocked while core alive (towers gone)', cap.ok === false && cap.reason === 'core_alive', JSON.stringify(cap));
      applyDamageToEntity(st, core, 100000, 'kinetic', { source: { id: 'p', ownerId: 'tester' } });
      check('core destroyed ⇒ capturable', col.coreDestroyed === true && col.capturable === true);
      cap = tryCapture(st, col, p);
      check('capture succeeds after towers + core destroyed', cap.ok === true && col.ownerId === 'tester' && col.relation === 'self', JSON.stringify(cap));
    } catch (err) { check('colony tests', false, err && err.message); }
    // 9 扫描：进入范围自动触发
    try {
      const st = mkState();
      addShip(st, { id: 'a', ownerId: 'tester', hullId: 'hull_t3_cn', modules: ['engine_basic', 'pulse_cannon', 'drone_bay_swarm'], x: 100, y: 200, primary: true, angle: 0 });
      addPoi(st, { id: 'poi1', poiKind: 'ruin', x: 130, y: 200 });
      advance(st, 0.1);
      const poi = byId(st, 'poi1');
      check('POI inside scan range is auto-scanned', poi.scanned === true && poi.detected === true, 'scanned=' + poi.scanned);
    } catch (err) { check('scan tests', false, err && err.message); }
    let failed = 0;
    for (const r of results) if (!r.pass) failed += 1;
    return { ok: failed === 0, total: results.length, failed: failed, results: results };
  };
})();
