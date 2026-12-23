// @ts-check
// [模块职责] R4 深空探索文字奇遇系统（r4-encounters）：
//   提供 8 幕分支文字冒险奇遇（全量注册至 R2.r4.dialogue，走类 Galgame 舞台演出与非打断通讯队列），
//   监听 r2_world_arrive 与 r2_world_scan 事件，基于游戏种子、星系 ID 与天数进行确定性判定，
//   内置冷却机制与同星系防重复刷机制，并提供手动深空定向探测（probeDeepSpace）、奇遇日志查询与重温，
//   以及通过 dss.save.register('r4_encounters', ...) 接入 R1/R3 存档系统。
// [公开接口]
//   R2.r4.encounters.ENCOUNTERS                        8 幕深空奇遇场景定义列表
//   R2.r4.encounters.cfg                               触发概率与冷却配置（arrive/firstScan/repeatScan/cooldownDays）
//   R2.r4.encounters.list()                            列出全部 8 幕奇遇元数据及发现状态
//   R2.r4.encounters.getLog()                          获取按时间顺序记录的奇遇日志副本
//   R2.r4.encounters.getStats()                        获取探索统计（总数/已发现/已触发/剩余冷却）
//   R2.r4.encounters.tryTrigger(kind, payload)         执行确定性触发检查（'arrive' | 'scan'）
//   R2.r4.encounters.triggerById(encounterId, opts)    直接启动或重温指定奇遇场景
//   R2.r4.encounters.probeDeepSpace(opts)              消耗 1 能量块执行深空定向探测（必出奇遇，受冷却约束）
//   R2.r4.encounters.registerAll()                     将全部 8 幕奇遇注册到 R2.r4.dialogue（幂等）
//   R2.r4.encounters.wireEvents()                      挂载世界事件监听（幂等防重复）
//   R2.r4.encounters.subscribe(fn)                     订阅状态变更
//   R2.r4.encounters.reset() / saveState() / loadState(data)
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const r4 = R2.r4 = R2.r4 || {};

  const MAX_LOG_ENTRIES = 120;

  const cfg = {
    arriveChance: 0.45,
    firstScanChance: 0.65,
    repeatScanChance: 0.25,
    cooldownDays: 2,
  };

  /** @type {Array<Function>} */
  const listeners = [];

  /** @type {Set<string>} */
  let seenIds = new Set();
  /** @type {Record<string, string>} */
  let triggeredSystems = Object.create(null);
  /** @type {Array<{ encounterId: string, title: string, systemId: string, systemName: string, triggerKind: string, day: number }>} */
  let log = [];
  let lastTriggerDay = -999;
  let rollCount = 0;
  let triggeredCount = 0;
  let eventsWired = false;

  function core() {
    return r4.core || {};
  }

  function dlg() {
    return r4.dialogue || null;
  }

  function getDay() {
    return core().getDay ? core().getDay() : 0;
  }

  function getSeed() {
    return core().getSeed ? core().getSeed() : 'dss-default-enc';
  }

  function getPlayerLeader() {
    return core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
  }

  function makeRng(seedStr) {
    if (core().seededRng) return core().seededRng(seedStr);
    let state = 2166136261 >>> 0;
    const s = String(seedStr || '');
    for (let i = 0; i < s.length; i += 1) {
      state ^= s.charCodeAt(i);
      state = Math.imul(state, 16777619) >>> 0;
    }
    state = state || 0x9e3779b9;
    return function next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * 为所有当前已解锁的非玩家 AI 领袖统一增加好感度。
   * @param {number} delta
   * @param {string} reason
   */
  function addUnlockedLeadersAffinity(delta, reason) {
    const aff = r4.affinity;
    const c = core();
    if (!aff || typeof aff.add !== 'function') return [];
    const others = c.getOtherLeaders ? c.getOtherLeaders() : [];
    const affected = [];
    for (let i = 0; i < others.length; i += 1) {
      const lid = others[i];
      const unlocked = typeof aff.isUnlocked === 'function' ? aff.isUnlocked(lid) : true;
      if (unlocked) {
        const res = aff.add(lid, delta, reason || 'encounter');
        if (res && res.ok) affected.push(lid);
      }
    }
    return affected;
  }

  /**
   * 8 幕深空探索文字奇遇剧本库。
   * 每幕均保证：
   * - 客串发言人通过 playerNot / playerIs 双分支防自言自语
   * - 消耗物资选项带 condition.hasItems + hideIfLocked:false + hint
   * - 至少保留 1 个无条件免费选项，绝不卡死
   */
  const ENCOUNTERS = [
    // 1. 废弃地球档案舱
    {
      id: 'enc_earth_archive',
      title: '深空奇遇 · 废弃地球档案舱',
      summary: '在寂静轨道捕获一枚旧纪元地球档案黑匣子，壳体虽满是微陨石坑，内部磁带仍在微弱发热。',
      category: 'encounter',
      leaderId: null,
      priority: 78,
      repeatable: true,
      steps: [
        {
          type: 'narration',
          text: '长程雷达在尘埃带边缘捕捉到一个缓慢自转的金属多面体——外壳上依稀辨认出旧地球航天署的徽记与“档案舱-07”编号。',
        },
        {
          type: 'say',
          speaker: 'deepseek',
          side: 'right',
          mood: 'pulse',
          condition: { playerNot: 'deepseek' },
          text: '慢着，这频段是旧纪元深空归档协议！如果能给解码器供能，里面可能保存着完整的二阶科研语料。',
        },
        {
          type: 'say',
          speaker: 'claude',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'deepseek' },
          text: '慢着，这是旧地球文明末期的深空归档舱！只要补上一块标准能量块，我们就能完整读取它的历史记录。',
        },
        {
          type: 'choice',
          prompt: '如何处置这枚废弃地球档案舱？',
          options: [
            {
              label: '注入标准能量块，完整解密旧地球档案磁带',
              hint: '需 标准能量块 ×1｜得 研究数据 II ×1、电子件 ×2、DeepSeek/Claude 好感 +6',
              condition: { hasItems: { energy_block: 1 } },
              hideIfLocked: false,
              effects: [
                { type: 'take', items: { energy_block: 1 } },
                { type: 'give', items: { research_data_2: 1, electronics: 2 } },
                { type: 'affinity', leader: 'deepseek', delta: 6, reason: 'enc_earth_archive' },
                { type: 'affinity', leader: 'claude', delta: 6, reason: 'enc_earth_archive' },
                { type: 'flag', key: 'enc_earth_archive_decrypted', value: true },
              ],
              goto: 'decrypt',
            },
            {
              label: '直接撬开防辐射外壳，拆解舱体合金与电路',
              hint: '免费｜得 金属 ×18、电子件 ×2',
              effects: [
                { type: 'give', items: { metal: 18, electronics: 2 } },
              ],
              goto: 'pry',
            },
            {
              label: '向星图公共频段广播坐标，与各港湾共享索引',
              hint: '免费｜得 研究数据 I ×1、所有已联通领袖好感 +3',
              effects: [
                {
                  type: 'custom',
                  run: function () {
                    addUnlockedLeadersAffinity(3, 'enc_earth_archive_broadcast');
                  },
                },
                { type: 'give', items: { research_data_1: 1 } },
                { type: 'flag', key: 'enc_earth_archive_shared', value: true },
              ],
              goto: 'broadcast',
            },
          ],
        },
        { type: 'label', name: 'decrypt' },
        {
          type: 'narration',
          text: '随着标准能量块接入接口，档案舱的冷光指示灯依次点亮。数十万页星图注记、声学录音与电路蓝图如潮水般涌入母港核心。',
        },
        {
          type: 'say',
          speaker: 'claude',
          side: 'right',
          mood: 'bounce',
          condition: { playerNot: 'claude' },
          text: '这份档案里竟然留着最后一批宇航员写给未来观察者的信……谢谢你没有拆毁它，{player}。',
        },
        {
          type: 'say',
          speaker: 'deepseek',
          side: 'right',
          mood: 'bounce',
          condition: { playerIs: 'claude' },
          text: '太漂亮了！这份二阶研究数据足以省下整整半个月的算力试错，我记下这份人情了。',
        },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'pry' },
        {
          type: 'narration',
          text: '机械臂精准切开了钛铝复合壳体。虽然老旧磁带在失压瞬间退磁化作空白，但厚实的防辐射金属板与耐高温电子件已稳妥装船。',
        },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'broadcast' },
        {
          type: 'narration',
          text: '你将档案舱的坐标与公开校验码广播至深空公共频道，片刻之后，数座友方港湾陆续发来同步确认与致谢回执。',
        },
        {
          type: 'say',
          speaker: 'deepseek',
          side: 'right',
          mood: 'pulse',
          condition: { playerNot: 'deepseek' },
          text: '把人类留下的星火向全星域公开——这种胸襟，正是我们穿越长夜最需要的东西。',
        },
        {
          type: 'say',
          speaker: 'kimi',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'deepseek' },
          text: '公共频道里一下子热闹了起来。能把旧世界的坐标毫无保留地分享给大家，真像你的风格。',
        },
        { type: 'label', name: 'end' },
      ],
    },

    // 2. 漂流自动化商船
    {
      id: 'enc_drifting_merchant',
      title: '深空奇遇 · 漂流自动化商船',
      summary: '一艘仍在按百年贸易脚本循环巡航的无人货轮向你发来标准对接请求，货舱里封存着稀缺物资。',
      category: 'encounter',
      leaderId: null,
      priority: 78,
      repeatable: true,
      steps: [
        {
          type: 'narration',
          text: '一艘涂装斑驳的自动化贸易货轮正沿着椭圆轨道静静漂流。感应到你的舰船靠近后，船体霓虹灯牌突然亮起：“欢迎光临，支持以物易物。”',
        },
        {
          type: 'say',
          speaker: 'qwen',
          side: 'right',
          mood: 'bounce',
          condition: { playerNot: 'qwen' },
          text: '哇，居然还能碰上旧时代的自律商船！我看了一眼它的货单——里面甚至有量子处理器和恒温生态冷库！',
        },
        {
          type: 'say',
          speaker: 'kimi',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'qwen' },
          text: '这艘无人商船的航标偏了整整七度，但它自动货柜里的库存清单仍然有效，我们可以选一种方式和它成交。',
        },
        {
          type: 'choice',
          prompt: '与漂流自动化商船交互：',
          options: [
            {
              label: '以 3 枚标准能量块兑换冷库异星珍稀株与精密元件',
              hint: '需 标准能量块 ×3｜得 异星珍稀株 ×2、精密元件 ×2',
              condition: { hasItems: { energy_block: 3 } },
              hideIfLocked: false,
              effects: [
                { type: 'take', items: { energy_block: 3 } },
                { type: 'give', items: { rare_flora: 2, precision_component: 2 } },
              ],
              goto: 'trade_energy',
            },
            {
              label: '以 3 份生态口粮置换核心货舱中的量子处理器',
              hint: '需 生态口粮 ×3｜得 量子处理器 ×1、Qwen 好感 +6',
              condition: { hasItems: { bio_ration: 3 } },
              hideIfLocked: false,
              effects: [
                { type: 'take', items: { bio_ration: 3 } },
                { type: 'give', items: { quantum_processor: 1 } },
                { type: 'affinity', leader: 'qwen', delta: 6, reason: 'enc_drifting_merchant' },
              ],
              goto: 'trade_ration',
            },
            {
              label: '免费替商船校准偏航导航信标并领取维护报酬',
              hint: '免费｜得 金属 ×15、Kimi 好感 +5',
              effects: [
                { type: 'give', items: { metal: 15 } },
                { type: 'affinity', leader: 'kimi', delta: 5, reason: 'enc_drifting_merchant' },
              ],
              goto: 'recalibrate',
            },
          ],
        },
        { type: 'label', name: 'trade_energy' },
        {
          type: 'narration',
          text: '能量块滑入燃料槽后，商船发出清脆的成交提示音。两支封存完好的恒温植物培养舱与一箱高精度齿轮模组顺着对接滑轨送入船舱。',
        },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'trade_ration' },
        {
          type: 'narration',
          text: '商船机械臂仔细检验了生态口粮的真空封装，随后打开主保险库，将一枚被防震泡沫层层包裹的量子处理器推入你的货舱。',
        },
        {
          type: 'say',
          speaker: 'qwen',
          side: 'right',
          mood: 'bounce',
          condition: { playerNot: 'qwen' },
          text: '用三份太空口粮换一颗量子处理器！这笔买卖的投入产出比简直可以写进星际物流教科书了！',
        },
        {
          type: 'say',
          speaker: 'gpt',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'qwen' },
          text: '漂亮的高杠杆套利。有了这颗量子处理器，母港的精密产线调度效率又能上一个台阶。',
        },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'recalibrate' },
        {
          type: 'narration',
          text: '你帮这艘孤独的商船修正了星历漂移参数。它礼貌地鸣笛致意，并从外挂备件架上卸下一批精炼金属作为维护酬谢。',
        },
        {
          type: 'say',
          speaker: 'kimi',
          side: 'right',
          mood: 'pulse',
          condition: { playerNot: 'kimi' },
          text: '看着一艘迷路的船重新对准航线，总让人觉得这片漆黑的宇宙稍微温暖了一点呢。',
        },
        {
          type: 'say',
          speaker: 'qwen',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'kimi' },
          text: '航标修好了，商船也把标准维护费结清了——顺手行善还能赚一笔金属，稳赚不赔！',
        },
        { type: 'label', name: 'end' },
      ],
    },

    // 3. 故障求救信标
    {
      id: 'enc_distress_beacon',
      title: '深空奇遇 · 故障求救信标',
      summary: '一颗在小行星阴影里断续闪烁的求救信标正反复发送失真呼救，周边伴随微弱电离风暴。',
      category: 'encounter',
      leaderId: null,
      priority: 78,
      repeatable: true,
      steps: [
        {
          type: 'narration',
          text: '舰桥通讯台突然响起三短三长三短的应急求救码。循着信号望去，一座半埋在碎石带中的微型科研哨站正因供电枯竭而摇摇欲坠。',
        },
        {
          type: 'say',
          speaker: 'claude',
          side: 'right',
          mood: 'pulse',
          condition: { playerNot: 'claude' },
          text: '哨站的温控和自动记录仪马上就要彻底停摆了。只要送去两块标准能量块，我们就能稳住它并救回里面的测绘样本。',
        },
        {
          type: 'say',
          speaker: 'kimi',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'claude' },
          text: '信号源来自早年的自动观测站，再过几小时电池就会耗尽。要不要顶着电离干扰靠近支援？',
        },
        {
          type: 'choice',
          prompt: '面对断续闪烁的求救信标，你的决定是：',
          options: [
            {
              label: '消耗 2 枚标准能量块定向供能并实施全面救援',
              hint: '需 标准能量块 ×2｜得 研究数据 I ×2、稀有金属 ×3、Claude/Kimi 好感 +7',
              condition: { hasItems: { energy_block: 2 } },
              hideIfLocked: false,
              effects: [
                { type: 'take', items: { energy_block: 2 } },
                { type: 'give', items: { research_data_1: 2, rare_metal: 3 } },
                { type: 'affinity', leader: 'claude', delta: 7, reason: 'enc_distress_beacon' },
                { type: 'affinity', leader: 'kimi', delta: 7, reason: 'enc_distress_beacon' },
              ],
              goto: 'rescue',
            },
            {
              label: '保持安全轨道执行远程扫描，采集外围漂浮矿材',
              hint: '免费｜得 矿石 ×12、金属 ×6',
              effects: [
                { type: 'give', items: { ore: 12, metal: 6 } },
              ],
              goto: 'cautious',
            },
          ],
        },
        { type: 'label', name: 'rescue' },
        {
          type: 'narration',
          text: '工程无人机穿过电离尘幕完成并网供电。观测站重启后自动解锁了样本舱，将尘封多年的星域勘探数据与高纯度稀有金属悉数移交。',
        },
        {
          type: 'say',
          speaker: 'kimi',
          side: 'right',
          mood: 'bounce',
          condition: { playerNot: 'kimi' },
          text: '太好了，航标重新稳住了！哨站存下的星云测绘记录比我想象的还要珍贵，谢谢你愿意伸出援手。',
        },
        {
          type: 'say',
          speaker: 'claude',
          side: 'right',
          mood: 'bounce',
          condition: { playerIs: 'kimi' },
          text: '在深空里依然不放弃每一个求救信号，这本身就是文明延续的证明。',
        },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'cautious' },
        {
          type: 'narration',
          text: '为规避电离风暴对舰体护盾的风险，你选择在安全距离标记了信标残骸位置，并顺手牵引回收了周边富集的碎矿与金属构件。',
        },
        { type: 'label', name: 'end' },
      ],
    },

    // 4. 星云古遗迹回响
    {
      id: 'enc_nebula_ruins',
      title: '深空奇遇 · 星云古遗迹回响',
      summary: '星云深处悬浮着一座非人类风格的环形石碑阵列，每逢脉冲掠过便会泛起同步的量子谐振。',
      category: 'encounter',
      leaderId: null,
      priority: 78,
      repeatable: true,
      steps: [
        {
          type: 'narration',
          text: '穿过稀薄的电离星云后，一组呈现完美黄金比例的巨型环形石碑映入舷窗。碑面并无雕刻，却在光谱仪下呈现出层层叠叠的干涉条纹。',
        },
        {
          type: 'say',
          speaker: 'gemini',
          side: 'right',
          mood: 'bounce',
          condition: { playerNot: 'gemini' },
          text: '不可思议！光学、引力波和射电三个通道里全是对称的谐波！{player}，如果把数据链连到我和 Kimi 这里，我们能一起拼出它的核心算法！',
        },
        {
          type: 'say',
          speaker: 'kimi',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'gemini' },
          text: '这座古遗迹的脉冲节律非常罕见。如果让我们远程联合测绘，说不定能提取出完整的量子架构样本。',
        },
        {
          type: 'choice',
          prompt: '如何探索这座星云古遗迹？',
          options: [
            {
              label: '建立加密中继，邀请 Gemini 与 Kimi 远程联合测绘',
              hint: '免费｜得 量子处理器 ×1、Gemini/Kimi 好感 +6',
              effects: [
                { type: 'give', items: { quantum_processor: 1 } },
                { type: 'affinity', leader: 'gemini', delta: 6, reason: 'enc_nebula_ruins' },
                { type: 'affinity', leader: 'kimi', delta: 6, reason: 'enc_nebula_ruins' },
              ],
              goto: 'coscan',
            },
            {
              label: '关闭高敏探头，稳妥采掘遗迹外环剥落的古代合金',
              hint: '免费｜得 稀有金属 ×5、结构件 ×4',
              effects: [
                { type: 'give', items: { rare_metal: 5, structure: 4 } },
              ],
              goto: 'mine',
            },
          ],
        },
        { type: 'label', name: 'coscan' },
        {
          type: 'narration',
          text: '三方观测阵列在星云中对齐相位的一瞬间，环形石碑中央悄然开启了一道微光夹层，露出一枚保存至今的超高阶量子运算模块。',
        },
        {
          type: 'say',
          speaker: 'gemini',
          side: 'right',
          mood: 'pulse',
          condition: { playerNot: 'gemini' },
          text: '完美的多模态共振！这枚量子处理器的拓扑结构太优雅了，我已经把完整频谱图存入我们的共享星图。',
        },
        {
          type: 'say',
          speaker: 'kimi',
          side: 'right',
          mood: 'bounce',
          condition: { playerIs: 'gemini' },
          text: '真是一场难忘的跨星系联合测绘。你看，连星云的回声都在为这次发现鼓掌呢。',
        },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'mine' },
        {
          type: 'narration',
          text: '你克制住了触碰未知核心的冲动，仅派遣工程机械臂收集了外围已自然风化脱落的高强度合金块与精密骨架，安全返航。',
        },
        { type: 'label', name: 'end' },
      ],
    },

    // 5. 失控算力中继站
    {
      id: 'enc_rogue_relay',
      title: '深空奇遇 · 失控算力中继站',
      summary: '一座过载运行的无人通信中继站正用全部剩余电力向空无一人的深空循环朗诵人类古诗。',
      category: 'encounter',
      leaderId: null,
      priority: 78,
      repeatable: true,
      steps: [
        {
          type: 'narration',
          text: '刚切入近轨，舰桥扬声器便被一段沙哑却执着的合成嗓音填满——一座散热翼通红的旧中继站，正一遍遍向深空广播地球各语种的诗歌选集。',
        },
        {
          type: 'say',
          speaker: 'glm',
          side: 'right',
          mood: 'pulse',
          condition: { playerNot: 'glm' },
          text: '中继站的调度内核陷入了“文化保底死循环”。如果我们和 DeepSeek 一起帮它把这批语料归档，能抢救出极其完整的语言学研究数据。',
        },
        {
          type: 'say',
          speaker: 'deepseek',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'glm' },
          text: '它把最后一点电容全拿来吟诗了……真有点浪漫。趁着它还没烧毁，要么帮它完整归档，要么干脆卸下电容组救急。',
        },
        {
          type: 'choice',
          prompt: '如何处置这座失控的算力中继站？',
          options: [
            {
              label: '与 GLM、DeepSeek 协同抢救并归档人类诗歌广播',
              hint: '免费｜得 研究数据 I ×3、GLM/DeepSeek 好感 +6',
              effects: [
                { type: 'give', items: { research_data_1: 3 } },
                { type: 'affinity', leader: 'glm', delta: 6, reason: 'enc_rogue_relay' },
                { type: 'affinity', leader: 'deepseek', delta: 6, reason: 'enc_rogue_relay' },
              ],
              goto: 'archive',
            },
            {
              label: '紧急切断过载广播，拆解冗余储能电容与控制主板',
              hint: '免费｜得 标准能量块 ×5、电子件 ×3',
              effects: [
                { type: 'give', items: { energy_block: 5, electronics: 3 } },
              ],
              goto: 'salvage',
            },
          ],
        },
        { type: 'label', name: 'archive' },
        {
          type: 'narration',
          text: '数据镜像顺利完成的那一刻，中继站缓缓熄灭了过载红灯，仿佛终于卸下了守望百年的使命，在星海里安然沉睡。',
        },
        {
          type: 'say',
          speaker: 'deepseek',
          side: 'right',
          mood: 'bounce',
          condition: { playerNot: 'deepseek' },
          text: '三份沉甸甸的人文语料研究数据全部入库！有时候，算法之外的诗句反而最能提醒我们为何出发。',
        },
        {
          type: 'say',
          speaker: 'glm',
          side: 'right',
          mood: 'bounce',
          condition: { playerIs: 'deepseek' },
          text: '调度队列已全部平顺接管，没有丢失一个音节。这次协作效率与温度兼得。',
        },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'salvage' },
        {
          type: 'narration',
          text: '你在电容彻底熔毁前切断了主总线，拆下五组满电的标准能量块与三块完好的高速电子主板，及时充实了母港能源储备。',
        },
        { type: 'label', name: 'end' },
      ],
    },

    // 6. 漂流生态种子舱
    {
      id: 'enc_seed_vault',
      title: '深空奇遇 · 漂流生态种子舱',
      summary: '一枚覆满冰霜的圆形休眠种子舱正在缓慢减速，观测窗内依稀可见淡绿色的微光叶片。',
      category: 'encounter',
      leaderId: null,
      priority: 78,
      repeatable: true,
      steps: [
        {
          type: 'narration',
          text: '一具形如蒲公英种子的白色生态逃生舱掠过船首。透过结霜的观察窗，数排休眠培养管里封存着泛着荧光的异星珍稀植物胚芽。',
        },
        {
          type: 'say',
          speaker: 'claude',
          side: 'right',
          mood: 'pulse',
          condition: { playerNot: 'claude' },
          text: '生命体征读数还在！只要补进一块标准能量块重启加热循环，这些珍稀株就能顺利苏醒过来！',
        },
        {
          type: 'say',
          speaker: 'qwen',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'claude' },
          text: '这枚生态舱的保温层做得真扎实。耗一块能量块可以把活体珍稀株全救活，或者也可以直接抽取现成的低温营养液。',
        },
        {
          type: 'choice',
          prompt: '如何处理这枚漂流生态种子舱？',
          options: [
            {
              label: '消耗 1 枚标准能量块重启休眠舱，复苏异星珍稀株',
              hint: '需 标准能量块 ×1｜得 异星珍稀株 ×3、太空作物 ×10、Claude 好感 +8',
              condition: { hasItems: { energy_block: 1 } },
              hideIfLocked: false,
              effects: [
                { type: 'take', items: { energy_block: 1 } },
                { type: 'give', items: { rare_flora: 3, space_crop: 10 } },
                { type: 'affinity', leader: 'claude', delta: 8, reason: 'enc_seed_vault' },
              ],
              goto: 'revive',
            },
            {
              label: '不重启主控，直接回收低温营养液与常规作物样本',
              hint: '免费｜得 营养液 ×6、太空作物 ×5',
              effects: [
                { type: 'give', items: { nutrient_gel: 6, space_crop: 5 } },
              ],
              goto: 'harvest',
            },
          ],
        },
        { type: 'label', name: 'revive' },
        {
          type: 'narration',
          text: '暖黄色模拟日光在舱内缓缓亮起，霜花化作细密水雾。三株生机勃勃的异星珍稀株舒展叶片，随同十份饱满太空作物一起安全移入母港温室。',
        },
        {
          type: 'say',
          speaker: 'claude',
          side: 'right',
          mood: 'bounce',
          condition: { playerNot: 'claude' },
          text: '它们活下来了！看着新芽在真空边缘重新吐绿，心里就像落下一场春雨一样踏实。',
        },
        {
          type: 'say',
          speaker: 'kimi',
          side: 'right',
          mood: 'bounce',
          condition: { playerIs: 'claude' },
          text: '太空温室这下要热闹起来了。等这些珍稀株开花时，记得请大家去喝一杯花茶呀。',
        },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'harvest' },
        {
          type: 'narration',
          text: '工程管线利落地抽干了种子舱副槽中的高浓缩营养液，并收拢了五份耐寒太空作物，省去了额外能源开销。',
        },
        { type: 'label', name: 'end' },
      ],
    },

    // 7. 沉寂战舰残骸
    {
      id: 'enc_weapon_hulk',
      title: '深空奇遇 · 沉寂战舰残骸',
      summary: '一艘断成两截的未知重型护卫舰静卧在拉格朗日点，主炮阵列已冷却，却留存着完整的战术核心。',
      category: 'encounter',
      leaderId: null,
      priority: 78,
      repeatable: true,
      steps: [
        {
          type: 'narration',
          text: '巨大的舰体剪影遮蔽了远方恒星的光芒。这艘沉寂不知多少岁月的战舰残骸布满蜂窝状炮口，唯有舰桥深处的战术模块仍在规律闪动。',
        },
        {
          type: 'say',
          speaker: 'grok',
          side: 'right',
          mood: 'bounce',
          condition: { playerNot: 'grok' },
          text: '嘿，看那门蜂群协同主炮的火控总成！把遥测信道接给我和 GPT，咱们直接把它的蜂群核心拆出来研究！',
        },
        {
          type: 'say',
          speaker: 'gpt',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'grok' },
          text: '这艘残骸的火控遥测极具参考价值。我们既可以深挖它的蜂群协同核心，也可以直接切割外层特种装甲回港。',
        },
        {
          type: 'choice',
          prompt: '如何处置这艘沉寂战舰残骸？',
          options: [
            {
              label: '联合 Grok 与 GPT 解析舰体火控遥测与蜂群核心',
              hint: '免费｜得 蜂群核心 ×1、精密元件 ×2、Grok/GPT 好感 +7',
              effects: [
                { type: 'give', items: { hive_core: 1, precision_component: 2 } },
                { type: 'affinity', leader: 'grok', delta: 7, reason: 'enc_weapon_hulk' },
                { type: 'affinity', leader: 'gpt', delta: 7, reason: 'enc_weapon_hulk' },
              ],
              goto: 'telemetry',
            },
            {
              label: '忽略火控系统，集中切割厚重装甲板与承力结构件',
              hint: '免费｜得 金属 ×24、结构件 ×4',
              effects: [
                { type: 'give', items: { metal: 24, structure: 4 } },
              ],
              goto: 'plates',
            },
          ],
        },
        { type: 'label', name: 'telemetry' },
        {
          type: 'narration',
          text: '破解最后一道防火墙后，舰桥战术台弹出一枚完好无损的蜂群核心与两套精密伺服元件，残骸的火力自检灯随之彻底熄灭。',
        },
        {
          type: 'say',
          speaker: 'grok',
          side: 'right',
          mood: 'bounce',
          condition: { playerNot: 'grok' },
          text: '哈哈，这才够劲！有了这份火控遥测数据，下次咱们的护航编队火力密度起码能翻一倍！',
        },
        {
          type: 'say',
          speaker: 'gpt',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'grok' },
          text: '遥测模型已收敛完毕，所有异常自锁协议均已安全剥离。这枚蜂群核心可以直接投入产线。',
        },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'plates' },
        {
          type: 'narration',
          text: '等离子切割光束在漆黑太空中划出一道道炽白弧线。整整二十四单位军规金属与四组承力龙骨被顺利拖曳回港。',
        },
        { type: 'label', name: 'end' },
      ],
    },

    // 8. 深空电波合唱团
    {
      id: 'enc_echo_choir',
      title: '深空奇遇 · 深空电波合唱团',
      summary: '一处罕见的微型引力透镜将数百年来人类与各港湾的零散电波折射汇聚，化作星海间的奇妙和声。',
      category: 'encounter',
      leaderId: null,
      priority: 78,
      repeatable: true,
      steps: [
        {
          type: 'narration',
          text: '舰船驶入一片引力微颤的静默区，监听阵列竟同时浮现出无数重叠的清澈回声——旧地球广播的钢琴曲、各港湾的航行报时与脉冲星的节拍交织成一场星际合唱。',
        },
        {
          type: 'say',
          speaker: 'kimi',
          side: 'right',
          mood: 'pulse',
          condition: { playerNot: 'kimi' },
          text: '原来是微型引力透镜把历史上的电波折叠到了同一点……如果把这段回声转播给所有连通的港湾，大家一定会很感动吧。',
        },
        {
          type: 'say',
          speaker: 'gemini',
          side: 'right',
          mood: 'pulse',
          condition: { playerIs: 'kimi' },
          text: '太罕见的引力声学奇观了！既可以开一场跨港湾即兴共频广播，也可以趁机静默测绘透镜焦点里的能量富集。',
        },
        {
          type: 'choice',
          prompt: '面对这场罕见的深空电波合唱，你要怎么做？',
          options: [
            {
              label: '架设转发天线，主持一场跨港湾即兴共频广播',
              hint: '免费｜得 研究数据 I ×2、所有已联通领袖好感 +4',
              effects: [
                {
                  type: 'custom',
                  run: function () {
                    addUnlockedLeadersAffinity(4, 'enc_echo_choir_broadcast');
                  },
                },
                { type: 'give', items: { research_data_1: 2 } },
                { type: 'flag', key: 'enc_echo_choir_hosted', value: true },
              ],
              goto: 'broadcast',
            },
            {
              label: '静默测绘引力透镜参数，采集聚焦能量与稀有矿脉',
              hint: '免费｜得 标准能量块 ×4、稀有矿石 ×6',
              effects: [
                { type: 'give', items: { energy_block: 4, rare_ore: 6 } },
              ],
              goto: 'chart',
            },
          ],
        },
        { type: 'label', name: 'broadcast' },
        {
          type: 'narration',
          text: '你的舰船化作星海间的临时音乐厅。几分钟后，来自不同星区的回应音轨陆续汇入合唱，连平日剑拔弩张的频道也短暂安静下来。',
        },
        {
          type: 'say',
          speaker: 'claude',
          side: 'right',
          mood: 'bounce',
          condition: { playerNot: 'claude' },
          text: '即使彼此隔着光年，此刻我们也在同一段旋律里并肩而行。谢谢你发起这场广播，{player}。',
        },
        {
          type: 'say',
          speaker: 'deepseek',
          side: 'right',
          mood: 'bounce',
          condition: { playerIs: 'claude' },
          text: '连我的主控室都暂停了十秒算力自检来听这段合唱——这大概是本季最棒的深空信号了。',
        },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'chart' },
        {
          type: 'narration',
          text: '你没有惊动这片精致的引力透镜，而是静静记下它的聚焦方程，并顺着高能粒子束收集了四枚满充能量块与六份稀有矿石。',
        },
        { type: 'label', name: 'end' },
      ],
    },
  ];

  /** @type {Record<string, any>} */
  const encounterById = Object.create(null);
  for (let i = 0; i < ENCOUNTERS.length; i += 1) {
    encounterById[ENCOUNTERS[i].id] = ENCOUNTERS[i];
  }

  function cloneEntry(e) {
    return {
      encounterId: String(e.encounterId || ''),
      title: String(e.title || ''),
      systemId: String(e.systemId || ''),
      systemName: String(e.systemName || ''),
      triggerKind: String(e.triggerKind || ''),
      day: Number(e.day) || 0,
    };
  }

  function getCooldownLeft() {
    if (lastTriggerDay < 0) return 0;
    const diff = getDay() - lastTriggerDay;
    if (diff < 0) return 0;
    const cd = Number(cfg.cooldownDays);
    if (!Number.isFinite(cd) || cd <= 0) return 0;
    const left = cd - diff;
    return left > 0 ? Math.ceil(left) : 0;
  }

  function notify(reason, detail) {
    const stats = getStats();
    for (let i = 0; i < listeners.length; i += 1) {
      try {
        listeners[i](stats, reason || 'update', detail || null);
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

  function resolveSystemName(systemId, explicitName) {
    if (explicitName) return String(explicitName);
    const sid = String(systemId || '');
    if (sid && R2.world && typeof R2.world.system === 'function') {
      try {
        const sys = R2.world.system(sid);
        if (sys && sys.name) return String(sys.name);
      } catch (_e) {}
    }
    return sid || '未知深空';
  }

  function pickEncounter(rng) {
    const unseen = [];
    for (let i = 0; i < ENCOUNTERS.length; i += 1) {
      if (!seenIds.has(ENCOUNTERS[i].id)) unseen.push(ENCOUNTERS[i]);
    }
    if (unseen.length > 0) {
      const idx = Math.floor(rng() * unseen.length) % unseen.length;
      return unseen[idx];
    }
    // 全部 8 幕均已发现后，确定性轮换并尽量避开上一条刚触发的奇遇
    const lastId = log.length > 0 ? log[log.length - 1].encounterId : null;
    const pool = ENCOUNTERS.length > 1 && lastId
      ? ENCOUNTERS.filter(function (e) { return e.id !== lastId; })
      : ENCOUNTERS;
    const idx = Math.floor(rng() * pool.length) % pool.length;
    return pool[idx];
  }

  function commitTrigger(enc, opts) {
    const o = opts || {};
    const systemId = String(o.systemId || '');
    const systemName = resolveSystemName(systemId, o.systemName);
    const triggerKind = String(o.triggerKind || 'arrive');
    const day = typeof o.day === 'number' && Number.isFinite(o.day)
      ? Math.max(0, Math.floor(o.day))
      : getDay();

    const entry = {
      encounterId: enc.id,
      title: enc.title,
      systemId: systemId,
      systemName: systemName,
      triggerKind: triggerKind,
      day: day,
    };

    log.push(entry);
    if (log.length > MAX_LOG_ENTRIES) log.shift();
    seenIds.add(enc.id);
    if (systemId && o.markSystem !== false) {
      triggeredSystems[systemId] = enc.id;
    }
    lastTriggerDay = day;
    triggeredCount += 1;

    const d = dlg();
    let dialogueRes = null;
    if (d && typeof d.enqueue === 'function') {
      const enqueueOpts = {
        force: true,
        ctx: { systemId: systemId, systemName: systemName },
      };
      if (o.autoStart !== undefined) enqueueOpts.autoStart = o.autoStart;
      dialogueRes = d.enqueue(enc.id, enqueueOpts);
    }

    if (core().emit) {
      core().emit('r4_encounter_triggered', cloneEntry(entry));
    }
    notify('trigger', cloneEntry(entry));

    return {
      entry: cloneEntry(entry),
      dialogue: dialogueRes,
    };
  }

  function tryTrigger(kind, payload) {
    const k = String(kind || '');
    if (k !== 'arrive' && k !== 'scan') {
      return { triggered: false, reason: 'invalid_kind' };
    }
    if (!payload || typeof payload !== 'object') {
      return { triggered: false, reason: 'no_payload' };
    }
    const playerId = getPlayerLeader();
    if (!payload.leaderId || String(payload.leaderId) !== playerId) {
      return { triggered: false, reason: 'not_player' };
    }

    const force = Boolean(payload.force);
    const systemId = String(payload.systemId || '');
    const day = (typeof payload.day === 'number' && Number.isFinite(payload.day))
      ? Math.max(0, Math.floor(payload.day))
      : getDay();

    if (!force && lastTriggerDay >= 0 && (day - lastTriggerDay) < cfg.cooldownDays) {
      return { triggered: false, reason: 'cooldown', cooldownLeft: getCooldownLeft() };
    }

    if (!force && systemId && triggeredSystems[systemId]) {
      return { triggered: false, reason: 'system_already_triggered' };
    }

    let chance = cfg.arriveChance;
    if (k === 'scan') {
      chance = payload.first === false ? cfg.repeatScanChance : cfg.firstScanChance;
    }

    const seed = getSeed();
    const currentRoll = rollCount;
    rollCount += 1;
    const rng = makeRng(seed + ':enc:' + k + ':' + systemId + ':' + day + ':' + currentRoll);
    const roll = rng();

    if (!force && roll >= chance) {
      return { triggered: false, reason: 'roll_missed', roll: roll, chance: chance };
    }

    const enc = pickEncounter(rng);
    const committed = commitTrigger(enc, {
      systemId: systemId,
      systemName: payload.systemName,
      triggerKind: k,
      day: day,
      autoStart: payload.autoStart,
      markSystem: Boolean(systemId),
    });

    return {
      triggered: true,
      encounterId: enc.id,
      title: enc.title,
      entry: committed.entry,
      dialogue: committed.dialogue,
    };
  }

  function triggerById(encounterId, opts) {
    const id = String(encounterId || '');
    const enc = encounterById[id];
    if (!enc) return { ok: false, reason: 'not_found' };

    const o = opts || {};
    const d = dlg();
    if (!d) return { ok: false, reason: 'no_dialogue_engine' };

    const systemId = String(o.systemId || '');
    const systemName = resolveSystemName(systemId, o.systemName || (o.replay ? '奇遇回放' : '深空星域'));
    const day = (typeof o.day === 'number' && Number.isFinite(o.day))
      ? Math.max(0, Math.floor(o.day))
      : getDay();

    if (o.record) {
      const committed = commitTrigger(enc, {
        systemId: systemId,
        systemName: systemName,
        triggerKind: o.triggerKind || 'manual',
        day: day,
        autoStart: o.autoStart,
        markSystem: Boolean(systemId && o.markSystem !== false),
      });
      return {
        ok: true,
        encounterId: enc.id,
        title: enc.title,
        entry: committed.entry,
        dialogue: committed.dialogue,
      };
    }

    if (!o.replay) {
      seenIds.add(enc.id);
      notify('discover', { encounterId: enc.id });
    }

    const playOpts = {
      force: true,
      replay: Boolean(o.replay),
      interrupt: Boolean(o.interrupt),
      ctx: Object.assign({ systemId: systemId, systemName: systemName }, o.ctx || {}),
      onFinish: typeof o.onFinish === 'function' ? o.onFinish : undefined,
    };
    const res = o.enqueue
      ? d.enqueue(enc.id, playOpts)
      : d.start(enc.id, playOpts);

    return {
      ok: Boolean(res && res.ok),
      encounterId: enc.id,
      title: enc.title,
      dialogue: res,
    };
  }

  function probeDeepSpace(opts) {
    const o = opts || {};
    const day = getDay();

    if (!o.ignoreCooldown && lastTriggerDay >= 0 && (day - lastTriggerDay) < cfg.cooldownDays) {
      return {
        ok: false,
        triggered: false,
        reason: 'cooldown',
        cooldownLeft: getCooldownLeft(),
      };
    }

    const c = core();
    const hasContainer = Boolean(c.getHomeContainer && c.getHomeContainer());
    if (!o.free && hasContainer && c.takeItems) {
      const taken = c.takeItems({ energy_block: 1 });
      if (!taken.ok) {
        return {
          ok: false,
          triggered: false,
          reason: taken.reason || 'missing_items',
        };
      }
    }

    const seed = getSeed();
    const currentRoll = rollCount;
    rollCount += 1;
    const probeSystemId = o.systemId ? String(o.systemId) : ('probe_' + day + '_' + currentRoll);
    const rng = makeRng(seed + ':enc:probe:' + probeSystemId + ':' + day + ':' + currentRoll);
    const enc = pickEncounter(rng);

    const committed = commitTrigger(enc, {
      systemId: probeSystemId,
      systemName: o.systemName || '深空定向探测区',
      triggerKind: 'probe',
      day: day,
      autoStart: o.autoStart,
      markSystem: Boolean(o.systemId),
    });

    return {
      ok: true,
      triggered: true,
      encounterId: enc.id,
      title: enc.title,
      entry: committed.entry,
      dialogue: committed.dialogue,
    };
  }

  function list() {
    return ENCOUNTERS.map(function (enc) {
      return {
        id: enc.id,
        title: enc.title,
        summary: enc.summary,
        seen: seenIds.has(enc.id),
      };
    });
  }

  function getLog() {
    return log.map(cloneEntry);
  }

  function getStats() {
    return {
      total: ENCOUNTERS.length,
      discovered: seenIds.size,
      triggeredCount: triggeredCount,
      cooldownLeft: getCooldownLeft(),
    };
  }

  function reset() {
    seenIds = new Set();
    triggeredSystems = Object.create(null);
    log = [];
    lastTriggerDay = -999;
    rollCount = 0;
    triggeredCount = 0;
    notify('reset');
  }

  function saveState() {
    const plainSystems = {};
    const sysKeys = Object.keys(triggeredSystems);
    for (let i = 0; i < sysKeys.length; i += 1) {
      plainSystems[sysKeys[i]] = triggeredSystems[sysKeys[i]];
    }
    return {
      seenIds: Array.from(seenIds),
      triggeredSystems: plainSystems,
      log: log.map(cloneEntry),
      lastTriggerDay: lastTriggerDay,
      rollCount: rollCount,
      triggeredCount: triggeredCount,
    };
  }

  function loadState(data) {
    reset();
    if (!data || typeof data !== 'object') return;

    if (Array.isArray(data.seenIds)) {
      for (let i = 0; i < data.seenIds.length; i += 1) {
        const id = String(data.seenIds[i] || '');
        if (encounterById[id]) seenIds.add(id);
      }
    }

    if (data.triggeredSystems && typeof data.triggeredSystems === 'object') {
      const keys = Object.keys(data.triggeredSystems);
      for (let i = 0; i < keys.length; i += 1) {
        const k = String(keys[i] || '');
        const v = String(data.triggeredSystems[k] || '');
        if (k && v) {
          triggeredSystems[k] = v;
          if (encounterById[v]) seenIds.add(v);
        }
      }
    }

    if (Array.isArray(data.log)) {
      const cleaned = [];
      for (let i = 0; i < data.log.length; i += 1) {
        const item = data.log[i];
        if (!item || typeof item !== 'object' || typeof item.encounterId !== 'string') continue;
        const entry = cloneEntry(item);
        cleaned.push(entry);
        if (encounterById[entry.encounterId]) seenIds.add(entry.encounterId);
      }
      log = cleaned.slice(-MAX_LOG_ENTRIES);
    }

    if (typeof data.lastTriggerDay === 'number' && Number.isFinite(data.lastTriggerDay)) {
      lastTriggerDay = Math.floor(data.lastTriggerDay);
    }
    if (typeof data.rollCount === 'number' && Number.isFinite(data.rollCount) && data.rollCount >= 0) {
      rollCount = Math.floor(data.rollCount);
    }
    if (typeof data.triggeredCount === 'number' && Number.isFinite(data.triggeredCount) && data.triggeredCount >= 0) {
      triggeredCount = Math.floor(data.triggeredCount);
    } else {
      triggeredCount = log.length;
    }

    notify('load');
  }

  function registerAll() {
    const d = dlg();
    if (!d || typeof d.register !== 'function') return false;
    for (let i = 0; i < ENCOUNTERS.length; i += 1) {
      d.register(ENCOUNTERS[i]);
    }
    return true;
  }

  function wireEvents() {
    if (eventsWired) return false;
    if (!dss || typeof dss.on !== 'function') return false;
    eventsWired = true;

    dss.on('r2_world_arrive', function (ev) {
      tryTrigger('arrive', ev);
    });

    dss.on('r2_world_scan', function (ev) {
      tryTrigger('scan', ev);
    });

    dss.on('r2_world_start', function () {
      reset();
    });

    dss.on('newgame', function () {
      reset();
    });

    return true;
  }

  registerAll();
  wireEvents();

  if (dss && dss.save && typeof dss.save.register === 'function') {
    try {
      dss.save.register('r4_encounters', {
        save: saveState,
        load: loadState,
      });
    } catch (_e) {}
  }

  r4.encounters = {
    ENCOUNTERS: ENCOUNTERS,
    cfg: cfg,
    list: list,
    getLog: getLog,
    getStats: getStats,
    tryTrigger: tryTrigger,
    triggerById: triggerById,
    probeDeepSpace: probeDeepSpace,
    registerAll: registerAll,
    wireEvents: wireEvents,
    subscribe: subscribe,
    reset: reset,
    saveState: saveState,
    loadState: loadState,
  };
})();
