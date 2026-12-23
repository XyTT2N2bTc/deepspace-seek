// @ts-check
// [模块职责] R4 星露谷式任务与星际公告板系统（r4-quests）：
//   提供四位一体任务引擎：
//   1. 主线 6 章（main_1..main_6）：实时评估建造/库存/好感/舰船/通讯站/数据库核心进度与领奖；
//   2. 星际公告板·日常求援（Help Wanted）：每 3 天按种子+周期确定性刷新 3 单，限时 8 天；
//   3. 星际公告板·特别委托（Special Orders）：每 15 天刷新 2 大单，每周期限接 1 单，限时 15 天；
//   4. AI 娘个人委托（Personal Requests）：好感跨越 15/35/60 自动投递个性化私信委托；
//   5. 追踪器置顶与摘要（供 HUD 显示）、每日到期清理与刷新、通过 dss.save.register('r4_quests', ...) 接入存档。
// [公开接口]
//   R2.r4.quests.BOARD_REFRESH_DAYS / BOARD_DEADLINE_DAYS / SPECIAL_REFRESH_DAYS / SPECIAL_DEADLINE_DAYS
//   R2.r4.quests.MAIN_CHAPTERS
//   R2.r4.quests.getMainChapters() / claimMainChapter(id, opts)
//   R2.r4.quests.refreshBoard(force) / getBoardOffers()
//   R2.r4.quests.acceptOffer(offerId) / getActiveQuests() / deliverQuest(questId, opts) / abandonQuest(questId)
//   R2.r4.quests.getPersonalOffers() / checkPersonalQuests()
//   R2.r4.quests.getCompleted() / getPinned() / setPinned(questId) / getTrackerSummary()
//   R2.r4.quests.tickDay() / subscribe(fn) / reset() / saveState() / loadState(data)
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const r4 = R2.r4 = R2.r4 || {};

  const BOARD_REFRESH_DAYS = 3;
  const BOARD_DEADLINE_DAYS = 8;
  const SPECIAL_REFRESH_DAYS = 15;
  const SPECIAL_DEADLINE_DAYS = 15;
  const PERSONAL_THRESHOLDS = Object.freeze([15, 35, 60]);

  const MAIN_CHAPTERS = Object.freeze([
    Object.freeze({
      id: 'main_1',
      chapter: 1,
      title: '余烬重燃',
      desc: '重建母港基础供电与采矿冶炼设施，点亮深空求索的第一簇火光。',
      storyId: 'main_1',
      rewards: Object.freeze({ metal: 20, energy_block: 4 }),
      sameFactionAffinity: 0,
      allAffinity: 0,
    }),
    Object.freeze({
      id: 'main_2',
      chapter: 2,
      title: '星际粮仓',
      desc: '建成水培温室并储备至少 5 份太空作物，建立可持续的深空生态循环。',
      storyId: 'main_2',
      rewards: Object.freeze({ nutrient_gel: 4, bio_ration: 2 }),
      sameFactionAffinity: 4,
      allAffinity: 0,
    }),
    Object.freeze({
      id: 'main_3',
      chapter: 3,
      title: '破雾初讯',
      desc: '与任意 AI 领袖建立熟识关系（好感 ≥ 20），或完成至少 1 次公告板/个人委托。',
      storyId: 'main_3',
      rewards: Object.freeze({ electronics: 4, research_data_1: 2 }),
      sameFactionAffinity: 0,
      allAffinity: 0,
    }),
    Object.freeze({
      id: 'main_4',
      chapter: 4,
      title: '舰影启航',
      desc: '建成船坞或令首艘深空舰船投入航行，迈出星海探索的第一步。',
      storyId: 'main_4',
      rewards: Object.freeze({ energy_block: 8, structure: 6 }),
      sameFactionAffinity: 0,
      allAffinity: 0,
    }),
    Object.freeze({
      id: 'main_5',
      chapter: 5,
      title: '远星来信',
      desc: '建成深空通讯站，或与至少 4 位其他 AI 领袖建立深空联络频道。',
      storyId: 'main_5',
      rewards: Object.freeze({ precision_component: 3, research_data_2: 2 }),
      sameFactionAffinity: 0,
      allAffinity: 0,
    }),
    Object.freeze({
      id: 'main_6',
      chapter: 6,
      title: '人类火种',
      desc: '回收或存入数据库核心、推进星环工业巨构项目，或与任意 AI 领袖结为挚友（好感 ≥ 75）。',
      storyId: 'main_6',
      rewards: Object.freeze({ quantum_processor: 2, rare_flora: 3 }),
      sameFactionAffinity: 0,
      allAffinity: 8,
    }),
  ]);

  const DAILY_TEMPLATES = Object.freeze([
    {
      key: 'metal_rush',
      title: '金属应急调运',
      desc: '前哨舱体维修告急，急需一批标准金属板支援。',
      requireItems: { metal: 12 },
      rewardItems: { energy_block: 3, electronics: 1 },
      rewardAffinity: 10,
    },
    {
      key: 'ore_supply',
      title: '矿石熔炼征集',
      desc: '冶炼炉产能空置，请求调拨一批原矿补充产线。',
      requireItems: { ore: 16 },
      rewardItems: { metal: 12, energy_block: 2 },
      rewardAffinity: 10,
    },
    {
      key: 'crop_aid',
      title: '太空作物援助',
      desc: '轨道生态舱换季轮作，希望采购新鲜的太空作物。',
      requireItems: { space_crop: 6 },
      rewardItems: { energy_block: 3, nutrient_gel: 2 },
      rewardAffinity: 12,
    },
    {
      key: 'gel_transfer',
      title: '营养液紧急调拨',
      desc: '实验温室营养循环不足，急需标准营养液补给。',
      requireItems: { nutrient_gel: 4 },
      rewardItems: { energy_block: 3, metal: 10 },
      rewardAffinity: 12,
    },
    {
      key: 'ration_order',
      title: '生态口粮采购',
      desc: '远航测绘队准备出发，需要一批高密度生态口粮。',
      requireItems: { bio_ration: 3 },
      rewardItems: { energy_block: 4, electronics: 2 },
      rewardAffinity: 14,
    },
    {
      key: 'structure_coop',
      title: '结构件联合协造',
      desc: '扩建停泊栈桥缺口明显，征集一批标准结构件。',
      requireItems: { structure: 4 },
      rewardItems: { energy_block: 4, rare_metal: 2 },
      rewardAffinity: 12,
    },
    {
      key: 'electronics_order',
      title: '电子件加急单',
      desc: '深空传感阵列升级在即，请求协助交付电子件。',
      requireItems: { electronics: 3 },
      rewardItems: { energy_block: 4, research_data_1: 2 },
      rewardAffinity: 13,
    },
    {
      key: 'energy_backup',
      title: '能量块应急支援',
      desc: '太阳耀斑干扰了常规集能，急需标准能量块稳压。',
      requireItems: { energy_block: 3 },
      rewardItems: { metal: 18, research_data_1: 1 },
      rewardAffinity: 11,
    },
    {
      key: 'rare_ore_sample',
      title: '稀有矿石采样',
      desc: '新合金配方需要一批稀有矿石作为熔炼样本。',
      requireItems: { rare_ore: 8 },
      rewardItems: { energy_block: 4, structure: 3 },
      rewardAffinity: 12,
    },
    {
      key: 'flora_request',
      title: '异星珍稀株委托',
      desc: '生物实验室正在培育新谱系，高价征集异星珍稀株。',
      requireItems: { rare_flora: 2 },
      rewardItems: { energy_block: 5, research_data_2: 1 },
      rewardAffinity: 14,
    },
  ]);

  const SPECIAL_TEMPLATES = Object.freeze([
    {
      key: 'joint_granary',
      title: '联合粮仓储备',
      desc: '跨星域生态储备计划启动，需要大批量太空作物与生态口粮共同入库。',
      requireItems: { bio_ration: 6, space_crop: 12 },
      rewardItems: { energy_block: 10, research_data_2: 3 },
      rewardAffinity: 22,
      factionAffinity: 5,
    },
    {
      key: 'compute_expansion',
      title: '精密算力援建',
      desc: '深空联合推演中心扩容，征集大批电子件与金属构件。',
      requireItems: { electronics: 6, metal: 25 },
      rewardItems: { energy_block: 10, precision_component: 3, research_data_2: 2 },
      rewardAffinity: 22,
      factionAffinity: 5,
    },
    {
      key: 'xenobotany_drive',
      title: '深空异星样本征集',
      desc: '星际植物学会发起特别征集，寻找珍贵的异星珍稀株标本。',
      requireItems: { rare_flora: 4 },
      rewardItems: { energy_block: 12, quantum_processor: 1, research_data_2: 3 },
      rewardAffinity: 24,
      factionAffinity: 5,
    },
    {
      key: 'orbital_hull_prefab',
      title: '轨道船体联合预制',
      desc: '星环防御平台需要批量结构件与能量块完成模块预装。',
      requireItems: { structure: 10, energy_block: 6 },
      rewardItems: { precision_component: 4, research_data_2: 3 },
      rewardAffinity: 22,
      factionAffinity: 5,
    },
    {
      key: 'ecosphere_demo',
      title: '生态循环示范舱',
      desc: '建造新一代封闭生态示范舱，需要充足营养液与太空作物。',
      requireItems: { nutrient_gel: 8, space_crop: 10 },
      rewardItems: { energy_block: 10, rare_flora: 2, research_data_2: 2 },
      rewardAffinity: 22,
      factionAffinity: 5,
    },
    {
      key: 'hive_analysis',
      title: '深空模块联合解析',
      desc: '针对未知残骸信号展开联合解析，急需稀有金属与电子件支持。',
      requireItems: { rare_metal: 6, electronics: 5 },
      rewardItems: { energy_block: 12, hive_core: 2, research_data_2: 2 },
      rewardAffinity: 24,
      factionAffinity: 5,
    },
  ]);

  /** @type {Record<string, Array<{ title: string, desc: string, requireItems: Record<string, number>, rewardItems: Record<string, number>, rewardAffinity: number }>>} */
  const PERSONAL_TEMPLATES = Object.freeze({
    deepseek: [
      {
        title: '开源集群扩容',
        desc: 'DeepSeek 想把一批推理节点彻底开源，需要电子件补齐机架。',
        requireItems: { electronics: 3 },
        rewardItems: { research_data_1: 3, energy_block: 3 },
        rewardAffinity: 10,
      },
      {
        title: '算力节点散热改良',
        desc: '高负载训练让冷却回路吃紧，请送来精密元件与营养液冷却基质。',
        requireItems: { precision_component: 2, nutrient_gel: 4 },
        rewardItems: { research_data_2: 3, electronics: 3 },
        rewardAffinity: 12,
      },
      {
        title: '权重蒸馏纪念样本',
        desc: 'DeepSeek 准备发布跨阵营开源基准，想借异星珍稀株与研究数据 I 校核模型。',
        requireItems: { rare_flora: 2, research_data_1: 4 },
        rewardItems: { quantum_processor: 1, research_data_3: 2 },
        rewardAffinity: 15,
      },
    ],
    qwen: [
      {
        title: '并行装配工位',
        desc: 'Qwen 正在把生产线拆成八路并行，缺一批金属与结构件搭架子。',
        requireItems: { metal: 20, structure: 3 },
        rewardItems: { energy_block: 4, precision_component: 1 },
        rewardAffinity: 10,
      },
      {
        title: '通宵工匠补给箱',
        desc: '连续改造车间让后勤见底，Qwen 希望收到生态口粮与精密元件。',
        requireItems: { bio_ration: 4, precision_component: 2 },
        rewardItems: { structure: 8, research_data_2: 2 },
        rewardAffinity: 12,
      },
      {
        title: '多流水线终极重构',
        desc: 'Qwen 设计了全自动星港工坊原型，需要精密元件与电子件完成合拢。',
        requireItems: { precision_component: 4, electronics: 4 },
        rewardItems: { quantum_processor: 1, energy_block: 8 },
        rewardAffinity: 15,
      },
    ],
    kimi: [
      {
        title: '长夜航标补能',
        desc: 'Kimi 在小行星带布设的长夜信标电量见底，请求支援能量块。',
        requireItems: { energy_block: 5 },
        rewardItems: { research_data_1: 2, space_crop: 4 },
        rewardAffinity: 10,
      },
      {
        title: '观测穹顶绿植角',
        desc: 'Kimi 想在漫长的测绘值班室里种几株异星珍稀株，顺便更新传感电子件。',
        requireItems: { rare_flora: 2, electronics: 3 },
        rewardItems: { research_data_2: 2, energy_block: 6 },
        rewardAffinity: 12,
      },
      {
        title: '长文本星图索引器',
        desc: '为了归档整片星域的历史星表，Kimi 需要量子处理器与能量块启动索引阵。',
        requireItems: { quantum_processor: 1, energy_block: 6 },
        rewardItems: { research_data_3: 2, rare_flora: 2 },
        rewardAffinity: 15,
      },
    ],
    glm: [
      {
        title: '调度沙盘模块',
        desc: 'GLM 正在校准轨道交通调度算法，需要电子件与结构件制作物理沙盘。',
        requireItems: { electronics: 3, structure: 3 },
        rewardItems: { research_data_1: 2, energy_block: 4 },
        rewardAffinity: 10,
      },
      {
        title: '蜂群协同推演',
        desc: 'GLM 想测试多节点协同调度模型，请求提供蜂群核心与营养液。',
        requireItems: { hive_core: 2, nutrient_gel: 4 },
        rewardItems: { research_data_2: 3, energy_block: 5 },
        rewardAffinity: 12,
      },
      {
        title: '全局推演核心',
        desc: 'GLM 准备上线跨星系运筹总枢，需要量子处理器与研究数据 I 校准参数。',
        requireItems: { quantum_processor: 1, research_data_1: 3 },
        rewardItems: { research_data_3: 2, hive_matrix: 1 },
        rewardAffinity: 15,
      },
    ],
    gpt: [
      {
        title: '生成产线校准',
        desc: 'GPT 计划升级模块化产线模板，需要电子件与能量块进行试车。',
        requireItems: { electronics: 3, energy_block: 3 },
        rewardItems: { precision_component: 2, research_data_1: 2 },
        rewardAffinity: 10,
      },
      {
        title: '高规格定制部件',
        desc: 'GPT 承接了一批跨港装配订单，请你协助交付精密元件与生态口粮。',
        requireItems: { precision_component: 3, bio_ration: 3 },
        rewardItems: { energy_block: 6, research_data_2: 3 },
        rewardAffinity: 12,
      },
      {
        title: '多维合成枢纽',
        desc: 'GPT 打算建造下一代通用合成枢纽，需要量子处理器与结构件收尾。',
        requireItems: { quantum_processor: 1, structure: 6 },
        rewardItems: { research_data_3: 2, precision_component: 4 },
        rewardAffinity: 15,
      },
    ],
    claude: [
      {
        title: '温暖的生态餐桌',
        desc: 'Claude 希望改善宪章空间站轮值船员的伙食，请求 3 份生态口粮。',
        requireItems: { bio_ration: 3 },
        rewardItems: { research_data_1: 2, energy_block: 3 },
        rewardAffinity: 10,
      },
      {
        title: '宪章生态温室角',
        desc: 'Claude 正在整理星际生态伦理档案，需要太空作物与营养液搭建样本缸。',
        requireItems: { space_crop: 8, nutrient_gel: 4 },
        rewardItems: { research_data_2: 2, rare_flora: 1 },
        rewardAffinity: 12,
      },
      {
        title: '珍稀生命方舟计划',
        desc: 'Claude 想在空间站深处保留异星植物基因库，请求协助收集异星珍稀株。',
        requireItems: { rare_flora: 3 },
        rewardItems: { quantum_processor: 1, research_data_3: 1 },
        rewardAffinity: 15,
      },
    ],
    gemini: [
      {
        title: '多光谱星图滤镜',
        desc: 'Gemini 正在调校多模态望远镜，需要稀有金属与营养液凝胶镀膜。',
        requireItems: { rare_metal: 3, nutrient_gel: 3 },
        rewardItems: { research_data_1: 2, energy_block: 4 },
        rewardAffinity: 10,
      },
      {
        title: '星云生态显像实验',
        desc: 'Gemini 想把异星珍稀株的荧光频谱接入星图界面，顺便补点能量块。',
        requireItems: { rare_flora: 2, energy_block: 4 },
        rewardItems: { research_data_2: 3, precision_component: 2 },
        rewardAffinity: 12,
      },
      {
        title: '银河全息星盘',
        desc: 'Gemini 筹备已久的银河全息星盘只差最后一步：量子处理器与异星珍稀株。',
        requireItems: { quantum_processor: 1, rare_flora: 2 },
        rewardItems: { research_data_3: 2, energy_block: 8 },
        rewardAffinity: 15,
      },
    ],
    grok: [
      {
        title: '炮管合金压力测试',
        desc: 'Grok 嫌标准装甲太保守，点名要稀有金属试铸新炮管。',
        requireItems: { rare_metal: 4 },
        rewardItems: { energy_block: 4, structure: 4 },
        rewardAffinity: 10,
      },
      {
        title: '激进推进器改装',
        desc: 'Grok 准备给试验舰装上双倍过载引擎，急需蜂群核心与能量块。',
        requireItems: { hive_core: 2, energy_block: 5 },
        rewardItems: { precision_component: 3, research_data_2: 2 },
        rewardAffinity: 12,
      },
      {
        title: '终极狂飙原型机',
        desc: 'Grok 誓言造出全星域最快的试验艇，需要蜂巢矩阵与稀有金属封顶。',
        requireItems: { hive_matrix: 1, rare_metal: 6 },
        rewardItems: { quantum_processor: 1, energy_block: 8 },
        rewardAffinity: 15,
      },
    ],
  });

  /** @type {Array<Function>} */
  const listeners = [];

  /** @type {string[]} */
  let mainClaimed = [];
  /** @type {any[]} */
  let active = [];
  /** @type {any[]} */
  let completed = [];
  let boardCycle = -1;
  /** @type {any[]} */
  let boardOffers = [];
  let specialCycle = -1;
  /** @type {any[]} */
  let specialOffers = [];
  let specialAcceptedCycle = -1;
  /** @type {string | null} */
  let pinnedId = null;
  /** @type {string[]} */
  let personalSpawned = [];
  /** @type {any[]} */
  let personalOffers = [];

  let shipBuiltFlag = false;
  let commBuiltFlag = false;
  let coreEventCount = 0;

  function core() {
    return r4.core || {};
  }

  function clone(x) {
    return x === undefined ? undefined : JSON.parse(JSON.stringify(x));
  }

  function getDay() {
    return core().getDay ? core().getDay() : 0;
  }

  function getSeed() {
    return core().getSeed ? core().getSeed() : 'dss-default';
  }

  function getPlayerId() {
    return core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
  }

  function notify(reason, payload) {
    for (let i = 0; i < listeners.length; i += 1) {
      try {
        listeners[i](reason || 'update', payload || {});
      } catch (_e) {}
    }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    return function unsubscribe() {
      const idx = listeners.indexOf(fn);
      if (idx >= 0) listeners.splice(idx, 1);
    };
  }

  function getMaxOtherAffinity() {
    if (!r4.affinity || typeof r4.affinity.get !== 'function') return 0;
    const others = core().getOtherLeaders ? core().getOtherLeaders() : [];
    let best = -100;
    for (let i = 0; i < others.length; i += 1) {
      const s = r4.affinity.get(others[i]);
      if (s > best) best = s;
    }
    return others.length > 0 ? best : 0;
  }

  function getUnlockedLeaderCount() {
    const others = core().getOtherLeaders ? core().getOtherLeaders() : [];
    const seen = new Set();
    if (r4.affinity && typeof r4.affinity.isUnlocked === 'function') {
      for (let i = 0; i < others.length; i += 1) {
        if (r4.affinity.isUnlocked(others[i])) seen.add(others[i]);
      }
    }
    try {
      if (R2.world && typeof R2.world.tt === 'function') {
        const met = R2.world.tt(getPlayerId());
        if (Array.isArray(met)) {
          for (let i = 0; i < met.length; i += 1) {
            if (met[i] && met[i] !== getPlayerId()) seen.add(met[i]);
          }
        }
      }
    } catch (_e) {}
    return seen.size;
  }

  function hasPlayerShip() {
    if (shipBuiltFlag) return true;
    try {
      if (R2.world && typeof R2.world.hasShip === 'function' && R2.world.hasShip()) return true;
    } catch (_e) {}
    try {
      if (R2.world && typeof R2.world.Dt === 'function' && R2.world.Dt()) return true;
    } catch (_e) {}
    try {
      if (R2.world && typeof R2.world.ship === 'function') {
        const s = R2.world.ship(getPlayerId());
        if (s && s.active) return true;
      }
    } catch (_e) {}
    try {
      if (R2.tech && typeof R2.tech.hasShip === 'function' && R2.tech.hasShip()) return true;
      if (R2.tech && typeof R2.tech.getShips === 'function') {
        const ships = R2.tech.getShips();
        if (Array.isArray(ships) && ships.length > 0) return true;
      }
    } catch (_e) {}
    return false;
  }

  function hasPlayerCommStation() {
    if (commBuiltFlag) return true;
    if (core().hasBuilding && core().hasBuilding('comm_station')) return true;
    try {
      if (R2.world && typeof R2.world.hasCommStation === 'function' && R2.world.hasCommStation()) {
        return true;
      }
    } catch (_e) {}
    return false;
  }

  function getPlayerCoreProgress() {
    let count = coreEventCount;
    if (core().getStock) {
      count = Math.max(count, core().getStock('db_core'));
    }
    try {
      if (R2.world && typeof R2.world.cores === 'function') {
        const list = R2.world.cores();
        const pid = getPlayerId();
        let held = 0;
        if (Array.isArray(list)) {
          for (let i = 0; i < list.length; i += 1) {
            const c = list[i];
            if (c && c.holder === pid && (c.location === 'ship' || c.location === 'terminal')) {
              held += 1;
            }
          }
        }
        count = Math.max(count, held);
      }
    } catch (_e) {}
    return count;
  }

  function hasIndustryProjectActive() {
    try {
      if (R2.world && typeof R2.world.leader === 'function') {
        const l = R2.world.leader(getPlayerId());
        if (l) {
          if (l.industry && l.industry.active) return true;
          if (l.projects && l.projects.industry) return true;
        }
      }
    } catch (_e) {}
    return false;
  }

  function evaluateMainObjectives(chapterDef) {
    const id = chapterDef.id;
    if (id === 'main_1') {
      const solar = core().countBuilding ? core().countBuilding('solar_panel') : 0;
      const basic = core().countBuilding
        ? (core().countBuilding('rock_miner') + core().countBuilding('metal_smelter') + core().countBuilding('asteroid_catcher'))
        : 0;
      const objs = [
        { text: '母港建成太阳能板', done: solar >= 2, current: solar, target: 2 },
        { text: '建成基础采矿/冶炼设施', done: basic >= 1, current: basic, target: 1 },
      ];
      return { objectives: objs, done: objs[0].done && objs[1].done };
    }

    if (id === 'main_2') {
      const hydro = core().countBuilding ? core().countBuilding('hydroponic_bay') : 0;
      const crop = core().getStock ? core().getStock('space_crop') : 0;
      const objs = [
        { text: '建成水培温室（hydroponic_bay）', done: hydro >= 1, current: hydro, target: 1 },
        { text: '母港储备太空作物', done: crop >= 5, current: crop, target: 5 },
      ];
      return { objectives: objs, done: objs[0].done && objs[1].done };
    }

    if (id === 'main_3') {
      const maxAff = getMaxOtherAffinity();
      const doneQuests = completed.length;
      const objs = [
        { text: '任意 AI 领袖好感达到 20', done: maxAff >= 20, current: Math.max(0, maxAff), target: 20 },
        { text: '或完成至少 1 次公告板/个人委托', done: doneQuests >= 1, current: doneQuests, target: 1 },
      ];
      return { objectives: objs, done: objs[0].done || objs[1].done };
    }

    if (id === 'main_4') {
      const hasYard = Boolean(core().hasBuilding && core().hasBuilding('shipyard'));
      const shipOk = hasPlayerShip();
      const objs = [
        { text: '母港建成船坞（shipyard）', done: hasYard, current: hasYard ? 1 : 0, target: 1 },
        { text: '或拥有已启航的深空舰船', done: shipOk, current: shipOk ? 1 : 0, target: 1 },
      ];
      return { objectives: objs, done: objs[0].done || objs[1].done };
    }

    if (id === 'main_5') {
      const hasComm = hasPlayerCommStation();
      const unlockedCount = getUnlockedLeaderCount();
      const objs = [
        { text: '建成深空通讯站（comm_station）', done: hasComm, current: hasComm ? 1 : 0, target: 1 },
        { text: '或联络至少 4 位其他 AI 领袖', done: unlockedCount >= 4, current: unlockedCount, target: 4 },
      ];
      return { objectives: objs, done: objs[0].done || objs[1].done };
    }

    if (id === 'main_6') {
      const cores = getPlayerCoreProgress();
      const indActive = hasIndustryProjectActive();
      const maxAff = getMaxOtherAffinity();
      const objs = [
        { text: '回收或存入数据库核心', done: cores >= 1, current: cores, target: 1 },
        { text: '或推进星环工业巨构项目', done: indActive, current: indActive ? 1 : 0, target: 1 },
        { text: '或任意 AI 领袖好感达到 75（挚友）', done: maxAff >= 75, current: Math.max(0, maxAff), target: 75 },
      ];
      return { objectives: objs, done: objs[0].done || objs[1].done || objs[2].done };
    }

    return { objectives: [], done: false };
  }

  function getMainChapters() {
    const out = [];
    for (let i = 0; i < MAIN_CHAPTERS.length; i += 1) {
      const def = MAIN_CHAPTERS[i];
      const claimed = mainClaimed.indexOf(def.id) >= 0;
      const evalRes = evaluateMainObjectives(def);
      const prevClaimed = i === 0 || mainClaimed.indexOf(MAIN_CHAPTERS[i - 1].id) >= 0;
      const locked = !claimed && !prevClaimed && !evalRes.done;
      const ready = !claimed && evalRes.done;
      out.push({
        id: def.id,
        chapter: def.chapter,
        title: def.title,
        desc: def.desc,
        objectives: evalRes.objectives,
        ready: ready,
        claimed: claimed,
        locked: locked,
        rewards: Object.assign({}, def.rewards),
        storyId: def.storyId,
      });
    }
    return out;
  }

  function applyAffinityBonusToGroup(mode, delta, excludeLeaderId, targetCulture) {
    if (!delta || !r4.affinity || typeof r4.affinity.add !== 'function') return;
    const others = core().getOtherLeaders ? core().getOtherLeaders() : [];
    const playerMeta = core().getLeader ? core().getLeader(getPlayerId()) : null;
    const culture = targetCulture || (playerMeta ? playerMeta.culture : null);
    for (let i = 0; i < others.length; i += 1) {
      const lid = others[i];
      if (excludeLeaderId && lid === excludeLeaderId) continue;
      if (mode === 'faction') {
        const meta = core().getLeader ? core().getLeader(lid) : null;
        if (!meta || !culture || meta.culture !== culture) continue;
      }
      r4.affinity.add(lid, delta, 'quest_bonus');
    }
  }

  function claimMainChapter(id, opts) {
    const o = opts || {};
    const chapters = getMainChapters();
    let ch = null;
    let def = null;
    for (let i = 0; i < chapters.length; i += 1) {
      if (chapters[i].id === id) {
        ch = chapters[i];
        def = MAIN_CHAPTERS[i];
        break;
      }
    }
    if (!ch || !def) return { ok: false, id: id, rewards: {}, reason: 'not_found' };
    if (ch.claimed) return { ok: false, id: id, rewards: {}, reason: 'already_claimed' };
    if (!ch.ready) return { ok: false, id: id, rewards: {}, reason: 'not_ready' };

    mainClaimed.push(def.id);
    if (pinnedId === def.id) pinnedId = null;

    const rewards = Object.assign({}, def.rewards);
    if (core().giveItems && core().getHomeContainer && core().getHomeContainer()) {
      core().giveItems(rewards);
    }

    if (def.sameFactionAffinity) {
      applyAffinityBonusToGroup('faction', def.sameFactionAffinity, null, null);
    }
    if (def.allAffinity) {
      applyAffinityBonusToGroup('all', def.allAffinity, null, null);
    }

    if (core().emit) {
      core().emit('r4_quest_claimed', {
        id: def.id,
        kind: 'main',
        chapter: def.chapter,
        rewards: rewards,
        day: getDay(),
      });
    }

    if (!o.silent && def.storyId && r4.dialogue && typeof r4.dialogue.has === 'function' && r4.dialogue.has(def.storyId)) {
      if (typeof r4.dialogue.hasSeen !== 'function' || !r4.dialogue.hasSeen(def.storyId)) {
        try {
          r4.dialogue.enqueue(def.storyId);
        } catch (_e) {}
      }
    }

    notify('main_claimed', { id: def.id, rewards: rewards });
    return { ok: true, id: def.id, rewards: rewards, reason: null };
  }

  function seededShuffle(arr, rng) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function pickLeadersForBoard(count, rng) {
    const others = core().getOtherLeaders ? core().getOtherLeaders() : [];
    const unlocked = [];
    const locked = [];
    for (let i = 0; i < others.length; i += 1) {
      const lid = others[i];
      if (r4.affinity && typeof r4.affinity.isUnlocked === 'function' && r4.affinity.isUnlocked(lid)) {
        unlocked.push(lid);
      } else {
        locked.push(lid);
      }
    }
    const ordered = seededShuffle(unlocked, rng).concat(seededShuffle(locked, rng));
    return ordered.slice(0, count);
  }

  function generateDailyOffers(cycle) {
    const rng = core().seededRng ? core().seededRng(getSeed() + ':' + cycle) : Math.random;
    const leaders = pickLeadersForBoard(3, rng);
    const templates = seededShuffle(DAILY_TEMPLATES, rng).slice(0, 3);
    const offers = [];
    for (let i = 0; i < templates.length; i += 1) {
      const tpl = templates[i];
      const leaderId = leaders[i] || (core().getOtherLeaders ? core().getOtherLeaders()[i % 7] : 'qwen');
      offers.push({
        id: 'daily_' + cycle + '_' + i + '_' + leaderId,
        kind: 'daily',
        cycle: cycle,
        leaderId: leaderId,
        title: tpl.title,
        desc: tpl.desc,
        requireItems: clone(tpl.requireItems),
        rewardItems: clone(tpl.rewardItems),
        rewardAffinity: tpl.rewardAffinity,
        factionAffinity: 0,
        durationDays: BOARD_DEADLINE_DAYS,
      });
    }
    return offers;
  }

  function generateSpecialOffers(cycle) {
    const rng = core().seededRng ? core().seededRng(getSeed() + ':special:' + cycle) : Math.random;
    const leaders = pickLeadersForBoard(2, rng);
    const templates = seededShuffle(SPECIAL_TEMPLATES, rng).slice(0, 2);
    const offers = [];
    for (let i = 0; i < templates.length; i += 1) {
      const tpl = templates[i];
      const leaderId = leaders[i] || (core().getOtherLeaders ? core().getOtherLeaders()[i % 7] : 'claude');
      offers.push({
        id: 'special_' + cycle + '_' + i + '_' + leaderId,
        kind: 'special',
        cycle: cycle,
        leaderId: leaderId,
        title: tpl.title,
        desc: tpl.desc,
        requireItems: clone(tpl.requireItems),
        rewardItems: clone(tpl.rewardItems),
        rewardAffinity: tpl.rewardAffinity,
        factionAffinity: tpl.factionAffinity || 0,
        durationDays: SPECIAL_DEADLINE_DAYS,
      });
    }
    return offers;
  }

  function refreshBoard(force) {
    const day = getDay();
    const curDailyCycle = Math.floor(day / BOARD_REFRESH_DAYS);
    const curSpecialCycle = Math.floor(day / SPECIAL_REFRESH_DAYS);
    let changed = false;

    if (force || boardCycle !== curDailyCycle) {
      boardCycle = curDailyCycle;
      boardOffers = generateDailyOffers(curDailyCycle);
      changed = true;
    }

    if (force || specialCycle !== curSpecialCycle) {
      specialCycle = curSpecialCycle;
      specialOffers = generateSpecialOffers(curSpecialCycle);
      changed = true;
    }

    if (changed) {
      if (core().emit) {
        core().emit('r4_board_refreshed', {
          cycle: boardCycle,
          specialCycle: specialCycle,
          day: day,
        });
      }
      notify('board_refresh', { cycle: boardCycle, specialCycle: specialCycle });
    }

    return getBoardOffers();
  }

  function getBoardOffers() {
    const day = getDay();
    const curDailyCycle = Math.floor(day / BOARD_REFRESH_DAYS);
    const curSpecialCycle = Math.floor(day / SPECIAL_REFRESH_DAYS);
    if (boardCycle !== curDailyCycle || specialCycle !== curSpecialCycle) {
      refreshBoard(false);
    }
    return {
      cycle: boardCycle,
      nextRefreshDay: (boardCycle + 1) * BOARD_REFRESH_DAYS,
      daily: boardOffers.map(clone),
      specialCycle: specialCycle,
      nextSpecialRefreshDay: (specialCycle + 1) * SPECIAL_REFRESH_DAYS,
      special: specialOffers.map(clone),
      specialAcceptedThisCycle: specialAcceptedCycle === specialCycle,
    };
  }

  function formatProgressText(requireItems) {
    const clean = core().normalizeDemand ? core().normalizeDemand(requireItems) : (requireItems || {});
    const keys = Object.keys(clean);
    if (keys.length === 0) return '已就绪';
    return keys.map(function (id) {
      const have = core().getStock ? core().getStock(id) : 0;
      const name = core().getItemName ? core().getItemName(id) : id;
      return name + ' ' + have + '/' + clean[id];
    }).join('、');
  }

  function enrichActiveQuest(q) {
    const today = getDay();
    const hasDeadline = typeof q.deadlineDay === 'number' && Number.isFinite(q.deadlineDay);
    const expired = hasDeadline && today >= q.deadlineDay;
    const daysLeft = hasDeadline ? Math.max(0, q.deadlineDay - today) : null;
    const canDeliver = !expired && Boolean(core().hasItems ? core().hasItems(q.requireItems) : false);
    return Object.assign(clone(q), {
      progressText: formatProgressText(q.requireItems),
      canDeliver: canDeliver,
      daysLeft: daysLeft,
      expired: expired,
    });
  }

  function acceptOffer(offerId) {
    const id = String(offerId || '');
    if (!id) return { ok: false, quest: null, reason: 'not_found' };

    for (let i = 0; i < active.length; i += 1) {
      if (active[i].id === id) {
        return { ok: false, quest: enrichActiveQuest(active[i]), reason: 'already_active' };
      }
    }

    // Ensure board & personal offers are up to date before searching.
    getBoardOffers();
    checkPersonalQuests();

    let found = null;
    let source = null;
    let foundIdx = -1;

    for (let i = 0; i < boardOffers.length; i += 1) {
      if (boardOffers[i].id === id) {
        found = boardOffers[i];
        source = 'daily';
        foundIdx = i;
        break;
      }
    }

    if (!found) {
      for (let i = 0; i < specialOffers.length; i += 1) {
        if (specialOffers[i].id === id) {
          found = specialOffers[i];
          source = 'special';
          foundIdx = i;
          break;
        }
      }
    }

    if (!found) {
      for (let i = 0; i < personalOffers.length; i += 1) {
        if (personalOffers[i].id === id) {
          found = personalOffers[i];
          source = 'personal';
          foundIdx = i;
          break;
        }
      }
    }

    if (!found) {
      return { ok: false, quest: null, reason: 'not_found' };
    }

    if (source === 'special') {
      if (specialAcceptedCycle === specialCycle) {
        return { ok: false, quest: null, reason: 'special_cycle_limit' };
      }
      specialAcceptedCycle = specialCycle;
      specialOffers.splice(foundIdx, 1);
    } else if (source === 'daily') {
      boardOffers.splice(foundIdx, 1);
    } else if (source === 'personal') {
      personalOffers.splice(foundIdx, 1);
    }

    const today = getDay();
    const duration = typeof found.durationDays === 'number'
      ? found.durationDays
      : (found.kind === 'special' ? SPECIAL_DEADLINE_DAYS : (found.kind === 'personal' ? 0 : BOARD_DEADLINE_DAYS));

    const quest = Object.assign(clone(found), {
      acceptedDay: today,
      deadlineDay: duration > 0 ? (today + duration) : null,
    });
    active.push(quest);

    if (core().emit) {
      core().emit('r4_quest_accepted', {
        questId: quest.id,
        kind: quest.kind,
        leaderId: quest.leaderId,
        deadlineDay: quest.deadlineDay,
        day: today,
      });
    }

    const enriched = enrichActiveQuest(quest);
    notify('accepted', { quest: enriched });
    return { ok: true, quest: enriched, reason: null };
  }

  function getActiveQuests() {
    return active.map(enrichActiveQuest);
  }

  function deliverQuest(questId, opts) {
    const o = opts || {};
    const id = String(questId || '');
    let idx = -1;
    for (let i = 0; i < active.length; i += 1) {
      if (active[i].id === id) {
        idx = i;
        break;
      }
    }
    if (idx < 0) {
      return { ok: false, quest: null, rewards: {}, reason: 'not_found' };
    }

    const q = active[idx];
    const today = getDay();
    if (typeof q.deadlineDay === 'number' && Number.isFinite(q.deadlineDay) && today >= q.deadlineDay) {
      return { ok: false, quest: enrichActiveQuest(q), rewards: {}, reason: 'expired' };
    }

    if (!o.skipInventory) {
      const taken = core().takeItems ? core().takeItems(q.requireItems) : { ok: false, reason: 'no_container' };
      if (!taken.ok) {
        return { ok: false, quest: enrichActiveQuest(q), rewards: {}, reason: taken.reason || 'missing_items' };
      }
    }

    const rewards = clone(q.rewardItems || {});
    if (core().giveItems && core().getHomeContainer && core().getHomeContainer()) {
      core().giveItems(rewards);
    }

    if (q.leaderId && q.rewardAffinity && r4.affinity && typeof r4.affinity.add === 'function') {
      r4.affinity.add(q.leaderId, q.rewardAffinity, 'quest_' + q.kind);
    }

    if (q.factionAffinity && q.leaderId) {
      const meta = core().getLeader ? core().getLeader(q.leaderId) : null;
      if (meta && meta.culture) {
        applyAffinityBonusToGroup('faction', q.factionAffinity, q.leaderId, meta.culture);
      }
    }

    active.splice(idx, 1);
    if (pinnedId === q.id) pinnedId = null;

    const record = {
      id: q.id,
      kind: q.kind,
      title: q.title,
      leaderId: q.leaderId || null,
      completedDay: today,
      rewardItems: rewards,
      rewardAffinity: q.rewardAffinity || 0,
    };
    completed.push(record);

    if (core().emit) {
      core().emit('r4_quest_completed', {
        questId: q.id,
        kind: q.kind,
        leaderId: q.leaderId || null,
        rewards: rewards,
        rewardAffinity: q.rewardAffinity || 0,
        day: today,
      });
    }

    if (!o.silent && r4.stories && typeof r4.stories.playQuestThanks === 'function') {
      try {
        r4.stories.playQuestThanks(q.leaderId, clone(q));
      } catch (_e) {}
    }

    notify('completed', { quest: record });
    return { ok: true, quest: clone(q), rewards: rewards, reason: null };
  }

  function abandonQuest(questId) {
    const id = String(questId || '');
    for (let i = 0; i < active.length; i += 1) {
      if (active[i].id === id) {
        const removed = active.splice(i, 1)[0];
        if (pinnedId === id) pinnedId = null;
        if (core().emit) {
          core().emit('r4_quest_abandoned', { questId: id, kind: removed.kind, leaderId: removed.leaderId });
        }
        notify('abandoned', { questId: id });
        return { ok: true, questId: id };
      }
    }
    return { ok: false, questId: id, reason: 'not_found' };
  }

  function checkPersonalQuests() {
    if (!r4.affinity || typeof r4.affinity.get !== 'function') return [];
    const others = core().getOtherLeaders ? core().getOtherLeaders() : [];
    const newlySpawned = [];

    for (let i = 0; i < others.length; i += 1) {
      const lid = others[i];
      const templates = PERSONAL_TEMPLATES[lid];
      if (!templates) continue;
      const score = r4.affinity.get(lid);
      for (let t = 0; t < PERSONAL_THRESHOLDS.length; t += 1) {
        const threshold = PERSONAL_THRESHOLDS[t];
        const stage = t + 1;
        const qid = 'personal_' + lid + '_' + stage;
        if (score >= threshold && personalSpawned.indexOf(qid) < 0) {
          const tpl = templates[t];
          if (!tpl) continue;
          personalSpawned.push(qid);
          const offer = {
            id: qid,
            kind: 'personal',
            leaderId: lid,
            stage: stage,
            threshold: threshold,
            title: tpl.title,
            desc: tpl.desc,
            requireItems: clone(tpl.requireItems),
            rewardItems: clone(tpl.rewardItems),
            rewardAffinity: tpl.rewardAffinity,
            factionAffinity: 0,
            durationDays: 0,
          };
          personalOffers.push(offer);
          newlySpawned.push(clone(offer));
          if (core().emit) {
            core().emit('r4_personal_quest_spawned', {
              questId: qid,
              leaderId: lid,
              stage: stage,
              threshold: threshold,
            });
          }
        }
      }
    }

    if (newlySpawned.length > 0) {
      notify('personal_spawned', { quests: newlySpawned });
    }
    return newlySpawned;
  }

  function getPersonalOffers() {
    checkPersonalQuests();
    const out = [];
    for (let i = 0; i < personalOffers.length; i += 1) {
      const p = personalOffers[i];
      out.push(Object.assign(clone(p), {
        status: 'pending',
        progressText: formatProgressText(p.requireItems),
        canDeliver: Boolean(core().hasItems ? core().hasItems(p.requireItems) : false),
        daysLeft: null,
        expired: false,
      }));
    }
    for (let i = 0; i < active.length; i += 1) {
      if (active[i].kind === 'personal') {
        out.push(Object.assign(enrichActiveQuest(active[i]), {
          status: 'active',
        }));
      }
    }
    return out;
  }

  function getCompleted() {
    return completed.map(clone);
  }

  function getPinned() {
    const chapters = getMainChapters();
    if (pinnedId) {
      for (let i = 0; i < chapters.length; i += 1) {
        if (chapters[i].id === pinnedId && !chapters[i].claimed) return pinnedId;
      }
      for (let i = 0; i < active.length; i += 1) {
        if (active[i].id === pinnedId) return pinnedId;
      }
    }
    for (let i = 0; i < chapters.length; i += 1) {
      if (!chapters[i].claimed) return chapters[i].id;
    }
    if (active.length > 0) return active[0].id;
    return null;
  }

  function setPinned(questId) {
    pinnedId = questId ? String(questId) : null;
    notify('pin', { pinnedId: pinnedId });
    return getPinned();
  }

  function summarizeMainChapter(ch) {
    const parts = ch.objectives.map(function (o) {
      return o.text + ' ' + o.current + '/' + o.target;
    });
    return {
      id: ch.id,
      kind: 'main',
      title: '第' + ch.chapter + '章 · ' + ch.title,
      subtitle: ch.desc,
      progressText: parts.join('；'),
      ready: ch.ready,
      daysLeft: null,
    };
  }

  function summarizeActiveQuest(q) {
    const meta = q.leaderId && core().getLeader ? core().getLeader(q.leaderId) : null;
    const prefix = meta ? (meta.name + '的委托') : '星际委托';
    return {
      id: q.id,
      kind: q.kind,
      title: q.title,
      subtitle: prefix,
      progressText: q.progressText,
      ready: q.canDeliver,
      daysLeft: q.daysLeft,
    };
  }

  function getTrackerSummary() {
    const chapters = getMainChapters();
    const actives = getActiveQuests().filter(function (q) { return !q.expired; });
    const pin = getPinned();
    const items = [];
    const used = new Set();

    function pushItem(item) {
      if (!item || used.has(item.id) || items.length >= 2) return;
      used.add(item.id);
      items.push(item);
    }

    if (pin) {
      for (let i = 0; i < chapters.length; i += 1) {
        if (chapters[i].id === pin && !chapters[i].claimed) {
          pushItem(summarizeMainChapter(chapters[i]));
          break;
        }
      }
      for (let i = 0; i < actives.length; i += 1) {
        if (actives[i].id === pin) {
          pushItem(summarizeActiveQuest(actives[i]));
          break;
        }
      }
    }

    for (let i = 0; i < chapters.length && items.length < 2; i += 1) {
      if (!chapters[i].claimed && !chapters[i].locked) {
        pushItem(summarizeMainChapter(chapters[i]));
        break;
      }
    }

    const sortedActive = actives.slice().sort(function (a, b) {
      if (a.canDeliver !== b.canDeliver) return a.canDeliver ? -1 : 1;
      const da = a.daysLeft === null ? 9999 : a.daysLeft;
      const db = b.daysLeft === null ? 9999 : b.daysLeft;
      return da - db;
    });
    for (let i = 0; i < sortedActive.length && items.length < 2; i += 1) {
      pushItem(summarizeActiveQuest(sortedActive[i]));
    }

    return items;
  }

  function tickDay() {
    const today = getDay();
    let changed = false;

    const kept = [];
    for (let i = 0; i < active.length; i += 1) {
      const q = active[i];
      const expired = typeof q.deadlineDay === 'number' && Number.isFinite(q.deadlineDay) && today >= q.deadlineDay;
      if (expired) {
        changed = true;
        if (pinnedId === q.id) pinnedId = null;
        if (core().emit) {
          core().emit('r4_quest_expired', {
            questId: q.id,
            kind: q.kind,
            leaderId: q.leaderId || null,
            day: today,
          });
        }
      } else {
        kept.push(q);
      }
    }
    active = kept;

    const curDailyCycle = Math.floor(today / BOARD_REFRESH_DAYS);
    const curSpecialCycle = Math.floor(today / SPECIAL_REFRESH_DAYS);
    if (boardCycle !== curDailyCycle || specialCycle !== curSpecialCycle) {
      refreshBoard(false);
      changed = true;
    }

    const spawned = checkPersonalQuests();
    if (spawned.length > 0) changed = true;

    if (changed) notify('tick_day', { day: today });
    return { day: today, activeCount: active.length, spawnedPersonal: spawned.length };
  }

  function completeAny(questId, opts) {
    const id = String(questId || '');
    for (let i = 0; i < MAIN_CHAPTERS.length; i += 1) {
      if (MAIN_CHAPTERS[i].id === id) {
        return claimMainChapter(id, opts);
      }
    }
    return deliverQuest(id, opts);
  }

  function reset() {
    mainClaimed = [];
    active = [];
    completed = [];
    boardCycle = -1;
    boardOffers = [];
    specialCycle = -1;
    specialOffers = [];
    specialAcceptedCycle = -1;
    pinnedId = null;
    personalSpawned = [];
    personalOffers = [];
    shipBuiltFlag = false;
    commBuiltFlag = false;
    coreEventCount = 0;
    notify('reset', {});
  }

  function saveState() {
    return {
      mainClaimed: mainClaimed.slice(),
      active: active.map(clone),
      completed: completed.map(clone),
      boardCycle: boardCycle,
      boardOffers: boardOffers.map(clone),
      specialCycle: specialCycle,
      specialOffers: specialOffers.map(clone),
      specialAcceptedCycle: specialAcceptedCycle,
      pinnedId: pinnedId,
      personalSpawned: personalSpawned.slice(),
      personalOffers: personalOffers.map(clone),
      shipBuiltFlag: shipBuiltFlag,
      commBuiltFlag: commBuiltFlag,
      coreEventCount: coreEventCount,
    };
  }

  function loadState(data) {
    reset();
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.mainClaimed)) {
      mainClaimed = data.mainClaimed.filter(function (x) { return typeof x === 'string'; });
    }
    if (Array.isArray(data.active)) {
      active = data.active.filter(function (q) { return q && typeof q.id === 'string'; }).map(clone);
    }
    if (Array.isArray(data.completed)) {
      completed = data.completed.filter(function (q) { return q && typeof q.id === 'string'; }).map(clone);
    }
    if (typeof data.boardCycle === 'number' && Number.isFinite(data.boardCycle)) {
      boardCycle = Math.floor(data.boardCycle);
    }
    if (Array.isArray(data.boardOffers)) {
      boardOffers = data.boardOffers.filter(function (q) { return q && typeof q.id === 'string'; }).map(clone);
    }
    if (typeof data.specialCycle === 'number' && Number.isFinite(data.specialCycle)) {
      specialCycle = Math.floor(data.specialCycle);
    }
    if (Array.isArray(data.specialOffers)) {
      specialOffers = data.specialOffers.filter(function (q) { return q && typeof q.id === 'string'; }).map(clone);
    }
    if (typeof data.specialAcceptedCycle === 'number' && Number.isFinite(data.specialAcceptedCycle)) {
      specialAcceptedCycle = Math.floor(data.specialAcceptedCycle);
    }
    if (typeof data.pinnedId === 'string' && data.pinnedId) {
      pinnedId = data.pinnedId;
    }
    if (Array.isArray(data.personalSpawned)) {
      personalSpawned = data.personalSpawned.filter(function (x) { return typeof x === 'string'; });
    }
    if (Array.isArray(data.personalOffers)) {
      personalOffers = data.personalOffers.filter(function (q) { return q && typeof q.id === 'string'; }).map(clone);
    }
    shipBuiltFlag = Boolean(data.shipBuiltFlag);
    commBuiltFlag = Boolean(data.commBuiltFlag);
    coreEventCount = Math.max(0, Math.floor(Number(data.coreEventCount) || 0));
    notify('load', {});
  }

  if (dss && typeof dss.on === 'function') {
    dss.on('day', function () {
      tickDay();
    });
    dss.on('r4_affinity_change', function () {
      checkPersonalQuests();
    });
    dss.on('r2_ship_built', function (ev) {
      if (!ev || !ev.leaderId || ev.leaderId === getPlayerId()) {
        shipBuiltFlag = true;
        notify('progress', { reason: 'ship_built' });
      }
    });
    dss.on('r2_world_ship_ready', function (ev) {
      if (!ev || !ev.leaderId || ev.leaderId === getPlayerId()) {
        shipBuiltFlag = true;
        notify('progress', { reason: 'ship_ready' });
      }
    });
    dss.on('r2_world_comm_station', function (ev) {
      if (!ev || !ev.leaderId || ev.leaderId === getPlayerId()) {
        commBuiltFlag = true;
        notify('progress', { reason: 'comm_station' });
      }
    });
    dss.on('r2_world_core_pickup', function (ev) {
      if (!ev || !ev.leaderId || ev.leaderId === getPlayerId()) {
        coreEventCount += 1;
        notify('progress', { reason: 'core_pickup' });
      }
    });
    dss.on('r2_world_core_deposit', function (ev) {
      if (!ev || !ev.leaderId || ev.leaderId === getPlayerId()) {
        coreEventCount += 1;
        notify('progress', { reason: 'core_deposit' });
      }
    });
    dss.on('r2_world_start', function () {
      reset();
      refreshBoard(true);
    });
    dss.on('newgame', function () {
      reset();
    });
  }

  if (dss && dss.save && typeof dss.save.register === 'function') {
    try {
      dss.save.register('r4_quests', {
        save: saveState,
        load: loadState,
      });
    } catch (_e) {}
  }

  r4.quests = {
    BOARD_REFRESH_DAYS: BOARD_REFRESH_DAYS,
    BOARD_DEADLINE_DAYS: BOARD_DEADLINE_DAYS,
    SPECIAL_REFRESH_DAYS: SPECIAL_REFRESH_DAYS,
    SPECIAL_DEADLINE_DAYS: SPECIAL_DEADLINE_DAYS,
    MAIN_CHAPTERS: MAIN_CHAPTERS,
    getMainChapters: getMainChapters,
    claimMainChapter: claimMainChapter,
    refreshBoard: refreshBoard,
    getBoardOffers: getBoardOffers,
    acceptOffer: acceptOffer,
    accept: acceptOffer,
    getActiveQuests: getActiveQuests,
    deliverQuest: deliverQuest,
    complete: completeAny,
    abandonQuest: abandonQuest,
    getPersonalOffers: getPersonalOffers,
    checkPersonalQuests: checkPersonalQuests,
    getCompleted: getCompleted,
    getPinned: getPinned,
    setPinned: setPinned,
    getTrackerSummary: getTrackerSummary,
    tickDay: tickDay,
    subscribe: subscribe,
    reset: reset,
    saveState: saveState,
    loadState: loadState,
  };
})();
