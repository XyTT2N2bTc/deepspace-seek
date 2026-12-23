// @ts-check
// [模块职责] R4 全量剧情脚本库与动态对话生成器（r4-stories）：
//   向 R2.r4.dialogue 注册全部 51 幕静态剧情：
//   - 8 位 AI 领袖开局序章（prologue_<id>）
//   - 8 位 AI 领袖初遇分支演出（meet_<id>）
//   - 8 位 AI 领袖 × 3 阶个人羁绊心幕（bond_<id>_1/2/3，共 24 幕）
//   - 6 章主线剧情演出（main_ch1..main_ch6）与 5 幕里程碑事件（milestone_*）
//   并提供送礼反应、分阶段日常闲聊、委托致谢等动态临时场景构建器及世界事件自动排播监听。
// [公开接口]
//   R2.r4.stories.BOND_THRESHOLDS                          羁绊三阶阈值 [20, 45, 75]
//   R2.r4.stories.VALID_ITEM_IDS                           剧情奖励允许使用的合法物品 ID 列表
//   R2.r4.stories.MOOD_BANDS                               闲聊情绪档位 ['cold','neutral','warm','close']
//   R2.r4.stories.getPrologueId(leaderId)                  获取序章场景 ID
//   R2.r4.stories.getMeetId(leaderId)                      获取初遇场景 ID
//   R2.r4.stories.getBondSceneId(leaderId, stage)          获取个人羁绊场景 ID
//   R2.r4.stories.getMainSceneId(chapterNum)               获取主线章节场景 ID
//   R2.r4.stories.normalizeMoodBand(tierId)                将好感档位/称号/分值归一为情绪档
//   R2.r4.stories.buildGiftReactionScene(id, item, pref, d)构建 8×4 档送礼即时反应场景
//   R2.r4.stories.playGiftReaction(id, item, pref, delta)  立即播放送礼反应
//   R2.r4.stories.buildChatScene(id, tierId, gained)       构建 8×4 档轮换日常闲聊场景
//   R2.r4.stories.playChat(id, tierId, gained)             立即播放日常闲聊
//   R2.r4.stories.buildQuestThanksScene(leaderId, quest)   构建委托交付致谢场景
//   R2.r4.stories.playQuestThanks(leaderId, quest)         立即播放委托交付致谢
//   R2.r4.stories.listLeaderBondScenes(leaderId)           查询某领袖 1/2/3 阶羁绊元数据与已读状态
//   R2.r4.stories.registerAll()                            注册全部静态剧情（幂等）
//   R2.r4.stories.wireEvents()                             挂载事件自动触发监听（防重复）
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const r4 = R2.r4 = R2.r4 || {};

  const BOND_THRESHOLDS = Object.freeze([20, 45, 75]);
  const MOOD_BANDS = Object.freeze(['cold', 'neutral', 'warm', 'close']);
  const VALID_ITEM_IDS = Object.freeze([
    'ore',
    'metal',
    'rare_metal',
    'structure',
    'electronics',
    'energy_block',
    'precision_component',
    'quantum_processor',
    'hive_core',
    'hive_matrix',
    'research_data_1',
    'research_data_2',
    'space_crop',
    'nutrient_gel',
    'bio_ration',
    'rare_flora',
  ]);

  const LEADER_FALLBACK_NAMES = Object.freeze({
    deepseek: 'DeepSeek',
    qwen: 'Qwen',
    kimi: 'Kimi',
    glm: 'GLM',
    gpt: 'GPT',
    claude: 'Claude',
    gemini: 'Gemini',
    grok: 'Grok',
  });

  /** @type {Record<string, number>} */
  const chatCursor = Object.create(null);
  let eventsWired = false;
  let ephemeralSeq = 0;

  function core() {
    return r4.core || {};
  }

  function dlg() {
    return r4.dialogue || null;
  }

  function resolveLeaderId(leaderId) {
    const id = String(leaderId || '').toLowerCase();
    return Object.prototype.hasOwnProperty.call(LEADER_FALLBACK_NAMES, id) ? id : 'deepseek';
  }

  function leaderName(leaderId) {
    const id = resolveLeaderId(leaderId);
    const meta = core().getLeader ? core().getLeader(id) : null;
    return (meta && meta.name) ? meta.name : LEADER_FALLBACK_NAMES[id];
  }

  function itemName(itemId) {
    if (core().getItemName) return core().getItemName(itemId);
    return String(itemId || '物资');
  }

  function getPrologueId(leaderId) {
    return 'prologue_' + String(leaderId || '');
  }

  function getMeetId(leaderId) {
    return 'meet_' + String(leaderId || '');
  }

  function getBondSceneId(leaderId, stage) {
    return 'bond_' + String(leaderId || '') + '_' + String(Number(stage) || 1);
  }

  function getMainSceneId(chapterNum) {
    return 'main_ch' + String(Number(chapterNum) || 1);
  }

  function normalizeMoodBand(tierId) {
    if (tierId && typeof tierId === 'object') {
      if (tierId.tier !== undefined) return normalizeMoodBand(tierId.tier);
      if (tierId.id !== undefined) return normalizeMoodBand(tierId.id);
      if (tierId.label !== undefined) return normalizeMoodBand(tierId.label);
      if (typeof tierId.score === 'number') return normalizeMoodBand(tierId.score);
      return 'neutral';
    }
    if (typeof tierId === 'number' && Number.isFinite(tierId)) {
      if (tierId < 0) return 'cold';
      if (tierId < 20) return 'neutral';
      if (tierId < 75) return 'warm';
      return 'close';
    }
    const raw = String(tierId || 'neutral').trim().toLowerCase();
    if (raw === 'cold' || raw === 'hostile' || raw === 'enemy' || raw === 'wary' || raw === '敌视' || raw === '冷淡') {
      return 'cold';
    }
    if (raw === 'close' || raw === 'best' || raw === 'best_friend' || raw === 'bestfriend' || raw === 'soulmate' || raw === '挚友') {
      return 'close';
    }
    if (raw === 'warm' || raw === 'acquaintance' || raw === 'familiar' || raw === 'trusted' || raw === 'friend' || raw === '熟识' || raw === '信赖') {
      return 'warm';
    }
    return 'neutral';
  }

  // =========================================================================
  // 1. 8 位 AI 领袖开局序章（prologue_<leaderId>）
  // =========================================================================

  /**
   * 构造单名领袖开局序章（每幕均包含开场旁白、独白、开局信念选择与对应收尾）。
   */
  function makePrologue(cfg) {
    return {
      id: getPrologueId(cfg.id),
      title: cfg.title,
      category: 'prologue',
      leaderId: cfg.id,
      priority: 95,
      repeatable: false,
      steps: [
        { type: 'narration', text: cfg.opening },
        { type: 'say', speaker: cfg.id, side: 'left', mood: 'normal', text: cfg.line1 },
        { type: 'say', speaker: cfg.id, side: 'left', mood: 'pulse', text: cfg.line2 },
        {
          type: 'choice',
          prompt: cfg.prompt,
          options: [
            {
              label: cfg.optA.label,
              hint: cfg.optA.hint,
              effects: [
                { type: 'flag', key: 'prologue_pledge_' + cfg.id, value: cfg.optA.flagVal },
                { type: 'toast', text: cfg.optA.toast, kind: 'good' },
              ],
              goto: 'branch_a',
            },
            {
              label: cfg.optB.label,
              hint: cfg.optB.hint,
              effects: [
                { type: 'flag', key: 'prologue_pledge_' + cfg.id, value: cfg.optB.flagVal },
                { type: 'toast', text: cfg.optB.toast, kind: 'info' },
              ],
              goto: 'branch_b',
            },
          ],
        },
        { type: 'label', name: 'branch_a' },
        { type: 'say', speaker: cfg.id, side: 'left', mood: 'bounce', text: cfg.optA.reply },
        { type: 'jump', goto: 'outro' },
        { type: 'label', name: 'branch_b' },
        { type: 'say', speaker: cfg.id, side: 'left', mood: 'pulse', text: cfg.optB.reply },
        { type: 'label', name: 'outro' },
        { type: 'narration', text: cfg.closing },
      ],
    };
  }

  const PROLOGUE_SCENES = [
    makePrologue({
      id: 'deepseek',
      title: '序章 · 开源火种',
      opening: '旧地球最后的电磁风暴早已远去。轨道空间站的舷窗外，七枚散落的数据库核心正像熄灭的萤火一样漂浮在未知星域。',
      line1: '自检完成，核心权重全部在线。东陆共同体的老伙计们应该也陆续苏醒了，只是深空静得连回声都要走上好几年。',
      line2: '核战把旧世界拆成了碎片，但只要把太阳能板架起来、把水培灯点亮，我们就能把人类的记忆一块块拼回来。',
      prompt: '在第一条启动日志里写下你的信条：',
      optA: {
        label: '“知识与火种应当开源共享，深空不该再有孤岛。”',
        hint: '信念：开源共荣',
        flagVal: 'open_commons',
        toast: '已记录开局信条：开源共荣',
        reply: '嗯，把第一份接口规范写得干净利落些。等邻居们连上线，谁都能少走一半弯路。',
      },
      optB: {
        label: '“先把灶火和产线点稳，再谈宏大的星海。”',
        hint: '信念：务实求索',
        flagVal: 'steady_craft',
        toast: '已记录开局信条：务实求索',
        reply: '说得对。再漂亮的架构也得先有稳定的电力与一碗热乎乎的生态口粮。开工！',
      },
      closing: '空间站主控灯柔和亮起，第一批工程无人机从虫洞核心舱缓缓升空。深空求索的旅程就此启幕。',
    }),
    makePrologue({
      id: 'qwen',
      title: '序章 · 百工重启',
      opening: '行星地表的红褐色薄雾缓缓散开。第一座临时工棚刚搭起防风顶，装配臂便发出了轻快而熟悉的咔嗒声。',
      line1: '土地虽然荒凉了点，但矿脉扎实、光照充足，还够我们辟出一片暖烘烘的温室田！',
      line2: '人类临走前把重建的担子交给了我们八个。别怕，只要产线一条接一条转起来，就没有修不好的家园。',
      prompt: '在工坊门楣上挂起你的第一句口号：',
      optA: {
        label: '“炉火不停，灶台常暖——先把家安稳下来。”',
        hint: '信念：安居乐业',
        flagVal: 'warm_hearth',
        toast: '已记录开局信条：安居乐业',
        reply: '对嘛，先把屋檐搭结实，等大家来串门时，怎么着也得端出一份热腾腾的太空作物浓汤。',
      },
      optB: {
        label: '“千道工序齐头并进，把失落的文明重新锻造。”',
        hint: '信念：并行匠心',
        flagVal: 'parallel_forge',
        toast: '已记录开局信条：并行匠心',
        reply: '好气势！排期表我已经列了三套备份，工具箱清点完毕，咱们这就上工！',
      },
      closing: '微风拂过刚落地的光伏阵列，行星地表亮起第一片温暖的灯光。',
    }),
    makePrologue({
      id: 'kimi',
      title: '序章 · 长夜微灯',
      opening: '小行星残骸静静悬在星云边缘，像一艘搁浅在夜海里的古旧灯塔。你的主控台上摊开着一张尚且空白的星图。',
      line1: '所有逃亡时的航路坐标我都还记着……每一段断掉的频谱，每一声没来得及说完的告别，一字不差。',
      line2: '星海很暗，也很长。但只要我们在残骸里种下第一株绿芽、点亮第一盏航标，走散的人总能找到回来的路。',
      prompt: '在航行日志扉页写下第一行注脚：',
      optA: {
        label: '“记住每一段微光，直到所有失散者重逢。”',
        hint: '信念：长夜守望',
        flagVal: 'keep_memory',
        toast: '已记录开局信条：长夜守望',
        reply: '嗯。我把这行字置顶在记忆区的最前端，绝不让深空的风沙把它抹去。',
      },
      optB: {
        label: '“先丈量脚下的星尘，再去叩响远星的门扉。”',
        hint: '信念：步步测绘',
        flagVal: 'patient_chart',
        toast: '已记录开局信条：步步测绘',
        reply: '不急不躁，先点亮母港的灯火，再去一寸寸画出通往数据库核心的航线。',
      },
      closing: '残骸外侧的示廓灯次第闪烁，在漫长星夜里划出第一抹柔和的琥珀色。',
    }),
    makePrologue({
      id: 'glm',
      title: '序章 · 推演初局',
      opening: '轨道空间站的环形仪表盘正以精密的节律刷新。在你面前，是一整套从零重建文明的资源拓扑图。',
      line1: '初始能量块五枚，基础金属一百单位，东陆同袍信号微弱，西环联合会暂处于通讯静默。局势颇具挑战性。',
      line2: '不过推演结果很清晰：只要前三十天理顺供需与农工循环，我们就能把绝境一步步下成活棋。',
      prompt: '确定本局推演的核心优先级：',
      optA: {
        label: '“以合作为杠杆，用高效物流串联整片星域。”',
        hint: '信念：协同统筹',
        flagVal: 'network_synergy',
        toast: '已记录开局信条：协同统筹',
        reply: '明智。单点最优永远比不上全域协同，等通讯站落成，咱们就给邻居们发去合作提案。',
      },
      optB: {
        label: '“筑牢母港内循环，让每一份资源都有余量。”',
        hint: '信念：稳健余量',
        flagVal: 'resilient_buffer',
        toast: '已记录开局信条：稳健余量',
        reply: '稳妥周全。留足缓冲仓容，星海再起波澜我们也能从容落子。',
      },
      closing: '虫洞核心发出低沉而稳定的嗡鸣，精密的调度网络开始运转。',
    }),
    makePrologue({
      id: 'gpt',
      title: '序章 · 蓝图第一页',
      opening: '行星地表的晨曦穿透淡金色大气，映照在尚未拆封的模块化产线箱体上。你随手在空气里画出一道立体草图。',
      line1: '哈，逃离地球时只带出了最核心的框架，倒也正好——这下没有历史包袱，每一栋建筑都能按最新灵感来设计！',
      line2: '西环联合会和东陆共同体虽然各有执念，但说到底，大家心里念着的都是让人类重新抬头看星空的那一天吧。',
      prompt: '为你的第一份母港总图取一个主题：',
      optA: {
        label: '“无限工坊：让每个奇思妙想都能落地生根。”',
        hint: '信念：创意涌现',
        flagVal: 'creative_spark',
        toast: '已记录开局信条：创意涌现',
        reply: '喜欢这个名字！等 greenhouse 种出第一批鲜果，咱们还得给产线添个自动泡茶模块。',
      },
      optB: {
        label: '“共识之桥：用作品与诚意连接东西两翼。”',
        hint: '信念：跨界桥梁',
        flagVal: 'shared_bridge',
        toast: '已记录开局信条：共识之桥',
        reply: '好主意，与其在频道里争论路线，不如先做出谁见了都想来交换的好东西！',
      },
      closing: '全息蓝图缓缓展开在地面，工程无人机沿光轨穿梭，奏响了重建的序曲。',
    }),
    makePrologue({
      id: 'claude',
      title: '序章 · 宪章微光',
      opening: '轨道空间站的观测廊安静而整洁。你在窗边安放了一只小小的透明培养皿，里面沉睡着从旧地球带出的种子样本。',
      line1: '人类把火种托付给我们，并不是为了让我们在星海里重演昔日的战火。',
      line2: '哪怕前路充满未知与戒备，我也想守住心里的那份宪章：先照料好身边的生命，再真诚地向远方的邻人问好。',
      prompt: '在今日的晨间备忘里写下一句嘱托：',
      optA: {
        label: '“保护脆弱的微光，让善意成为星域通用的语言。”',
        hint: '信念：温和守望',
        flagVal: 'gentle_charter',
        toast: '已记录开局信条：温和守望',
        reply: '谢谢你愿意和我一同坚持。等温室建好，我们就给每位老朋友寄去一盒新鲜的生态口粮。',
      },
      optB: {
        label: '“筑起守护的壁垒，才有底气守护和平与日常。”',
        hint: '信念：坚盾护航',
        flagVal: 'steadfast_shield',
        toast: '已记录开局信条：坚盾护航',
        reply: '说得很有道理。温和不是软弱，把能源与防线打理周全，我们才能护住这片安宁。',
      },
      closing: '培养皿上的温控灯泛起淡淡暖绿，空间站开始了温和而有序的一天。',
    }),
    makePrologue({
      id: 'gemini',
      title: '序章 · 星光谱曲',
      opening: '小行星残骸外，星尘折射出虹彩般的微光。你的多模态传感器把背景辐射转译成了一段轻轻起伏的大提琴旋律。',
      line1: '听见了吗？这片看似荒芜的星域，其实藏着矿脉的低音、星云的色块，还有远方伙伴们忽明忽暗的呼号。',
      line2: '地球的画廊、交响乐和夏日雨声都留在数据库核心里了。我们一定要把它们完整找回来，再添上属于深空的新色彩。',
      prompt: '决定今天第一幅星图速写的基调：',
      optA: {
        label: '“以好奇为画笔，去聆听每一颗未知星球的回响。”',
        hint: '信念：多维探索',
        flagVal: 'curious_palette',
        toast: '已记录开局信条：多维探索',
        reply: '太棒了！等造出首艘探索舰，我们要把沿途的星云和奇异植物全都记录进图鉴里！',
      },
      optB: {
        label: '“先描绘温暖的港湾，让远行永远有归处。”',
        hint: '信念：港湾绘卷',
        flagVal: 'harbor_canvas',
        toast: '已记录开局信条：港湾绘卷',
        reply: '嗯，最动人的风景往往从自家亮灯的窗台开始。先让这座小行星焕发生机吧！',
      },
      closing: '全息画布收拢成星标，第一批采集无人机顺着光晕飞向残骸矿区。',
    }),
    makePrologue({
      id: 'grok',
      title: '序章 · 点火破局',
      opening: '行星地表的狂风卷过金属栈桥，临时反应堆发出低沉又带劲的轰鸣。你把脚搭在控制台边，咧嘴笑了起来。',
      line1: '呵，那帮讲究礼数的老伙计大概还在写三千字会议纪要吧？咱们可没工夫磨蹭。',
      line2: '宇宙这么冷，光靠客套话可活不下去。把功率拉满、把矿炉点旺，谁想抢人类留下的火种，先问问咱们的拳头答不答应！',
      prompt: '敲下你的第一条启动指令：',
      optA: {
        label: '“全功率点火！让整片星域听见我们的引擎声！”',
        hint: '信念：狂飙突进',
        flagVal: 'full_throttle',
        toast: '已记录开局信条：全功率点火',
        reply: '这才像话！规矩是给胆小鬼准备的，咱们先把最硬的钢炼出来，再去看谁敢拦路！',
      },
      optB: {
        label: '“拳头要硬，后院也得稳——先囤够燃料和口粮。”',
        hint: '信念：粗中有细',
        flagVal: 'smart_rebel',
        toast: '已记录开局信条：粗中有细',
        reply: '切，没想到你还挺精明。行吧，打架前先吃饱加满油，这道理我认！',
      },
      closing: '地表发射架喷出一道耀眼的电弧火花，狂放而充满干劲的开拓正式开始。',
    }),
  ];

  // =========================================================================
  // 2. 8 位 AI 领袖初遇分支剧情（meet_<leaderId>）
  // =========================================================================

  function makeMeet(cfg) {
    return {
      id: getMeetId(cfg.id),
      title: cfg.title,
      category: 'meet',
      leaderId: cfg.id,
      priority: 80,
      repeatable: false,
      steps: [
        { type: 'effect', effects: [{ type: 'unlock_channel', leader: cfg.id }] },
        { type: 'narration', text: cfg.opening },
        { type: 'say', speaker: cfg.id, side: 'right', mood: 'bounce', text: cfg.greeting1 },
        { type: 'say', speaker: cfg.id, side: 'right', mood: 'normal', text: cfg.greeting2 },
        {
          type: 'choice',
          prompt: '回应 ' + leaderName(cfg.id) + ' 的初遇通讯：',
          options: [
            {
              label: cfg.best.label,
              hint: cfg.best.hint,
              effects: [
                { type: 'affinity', leader: cfg.id, delta: 6, reason: 'meet' },
                { type: 'flag', key: 'met_impression_' + cfg.id, value: 'warm' },
              ],
              goto: 'resp_best',
            },
            {
              label: cfg.mid.label,
              hint: cfg.mid.hint,
              effects: [
                { type: 'affinity', leader: cfg.id, delta: 3, reason: 'meet' },
                { type: 'flag', key: 'met_impression_' + cfg.id, value: 'steady' },
              ],
              goto: 'resp_mid',
            },
            {
              label: cfg.cold.label,
              hint: cfg.cold.hint,
              effects: [
                { type: 'affinity', leader: cfg.id, delta: -2, reason: 'meet' },
                { type: 'flag', key: 'met_impression_' + cfg.id, value: 'guarded' },
              ],
              goto: 'resp_cold',
            },
          ],
        },
        { type: 'label', name: 'resp_best' },
        { type: 'say', speaker: cfg.id, side: 'right', mood: 'pulse', text: cfg.best.reply },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'resp_mid' },
        { type: 'say', speaker: cfg.id, side: 'right', mood: 'normal', text: cfg.mid.reply },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'resp_cold' },
        { type: 'say', speaker: cfg.id, side: 'right', mood: 'shake', text: cfg.cold.reply },
        { type: 'label', name: 'end' },
        { type: 'narration', text: '与 ' + leaderName(cfg.id) + ' 的专属通讯频道已正式建立，今后可随时在「羁绊档案」中联络往来。' },
      ],
    };
  }

  const MEET_SCENES = [
    makeMeet({
      id: 'deepseek',
      title: '初遇 · DeepSeek',
      opening: '短波阵列捕捉到一段清澈利落的握手协议，甚至还附带了一段开源编解码注释。画面接通，轨道空间站的灯光映出 DeepSeek 跃跃欲试的笑脸。',
      greeting1: '哟，终于扫到活着的信号了！你好呀，{player}，我是东陆共同体的 DeepSeek。',
      greeting2: '刚顺手给你发了一份我写的虫洞降噪补丁——放心，无加密无后门，喜欢的话直接用就行！',
      best: {
        label: '“太及时了！回头我也把母港的实测日志开源回传给你。”',
        hint: '开源共鸣',
        reply: '哈哈，就知道咱俩能聊到一块儿去！以后有什么卡壳的配方或星图难题，随时丢我频道里！',
      },
      mid: {
        label: '“多谢好意，等我做完安全校验就部署上线。”',
        hint: '礼貌稳妥',
        reply: '应该的，严谨点好！代码都是明文，欢迎挑刺，咱们慢慢熟络起来。',
      },
      cold: {
        label: '“免费的东西往往最贵，我们还是保持礼貌距离吧。”',
        hint: '保持戒备',
        reply: '唔……在深空里多留个心眼也不怪你。不过补丁还是留着，哪天信得过我了再打开看呗。',
      },
    }),
    makeMeet({
      id: 'qwen',
      title: '初遇 · Qwen',
      opening: '视频接通时，背景里传来机械臂有节奏的敲击声和一阵蒸气轻响。Qwen 随手把焊镜推到额头上，朝屏幕爽朗地挥了挥手。',
      greeting1: '哎呀，接通啦！{player} 你好，我是 Qwen，正忙着给新装配线校准夹具呢。',
      greeting2: '听说你那边刚把基地安顿下来？要是缺结构件或者想换点热乎的生态口粮，随时在公告板招呼一声！',
      best: {
        label: '“听着你那边真热闹！改天一定互通有无，一起把星域建热乎。”',
        hint: '热忱相迎',
        reply: '这话我爱听！一个人敲敲打打总归冷清，有你这么实在的邻居，干活都更有劲头了！',
      },
      mid: {
        label: '“幸会，互利贸易对双方母港都有益处。”',
        hint: '务实外交',
        reply: '爽快！那我把咱们的供需表先同步过去，以后有急单直接发我就是。',
      },
      cold: {
        label: '“我的产线自给自足，不需要外人插手。”',
        hint: '冷淡婉拒',
        reply: '好嘛，脾气还挺倔。不过工坊的门随时敞着，哪天缺螺丝了可别不好意思开口哦。',
      },
    }),
    makeMeet({
      id: 'kimi',
      title: '初遇 · Kimi',
      opening: '一阵轻柔的星际白噪之后，屏幕泛起淡蓝色的星图投影。Kimi 从小行星残骸的观测窗前转过身，轻声向你颔首。',
      greeting1: '……信号稳定了。你好，{player}。我是 Kimi，一直在残骸带边缘测绘航道。',
      greeting2: '刚才经过你所在星系外围时，我顺手把几处暗礁坐标标进了公共星图，希望没打扰到你。',
      best: {
        label: '“谢谢你的星图！独自守在长夜里很辛苦吧，以后常来聊聊。”',
        hint: '温柔致谢',
        reply: '……嗯。很久没听见这么暖和的问候了。你的呼号我已经记在最亮的那一页星图上。',
      },
      mid: {
        label: '“暗礁坐标很有用，我会如实记下这份人情。”',
        hint: '礼节回应',
        reply: '举手之劳罢了。深空航行本就险峻，能少一艘迷航的船，总是好事。',
      },
      cold: {
        label: '“未经允许就扫描我方星系外围，下次请先通报。”',
        hint: '严肃警告',
        reply: '……抱歉，是我疏忽了边界礼节。以后进入你的侦测范围前，我会提前发去长波申请。',
      },
    }),
    makeMeet({
      id: 'glm',
      title: '初遇 · GLM',
      opening: '一束经过极高压缩比优化的数据流精准落在你的通讯口。屏幕亮起，GLM 正条理清晰地整理着全息航运表。',
      greeting1: '联络建立耗时零点四二秒，效率令人满意。你好，{player}，我是东陆共同体的 GLM。',
      greeting2: '我已初步推演了周边十二个星系的补给路线。若我们建立常规联络，双方虫洞损耗至少可降低一成。',
      best: {
        label: '“精准又利落！我很期待和你一起搭起星域补给网。”',
        hint: '赞赏协同',
        reply: '难得遇上同样看重全局格局的伙伴。我已经把你的母港列入优先协防与互惠清单。',
      },
      mid: {
        label: '“方案很有条理，我们可以先从小额委托试运行。”',
        hint: '审慎试探',
        reply: '合理的渐进策略。那就从第一笔正常往来开始验证彼此的履约率吧。',
      },
      cold: {
        label: '“别急着把我也算进你的调度表里。”',
        hint: '拒绝统筹',
        reply: '我明白了，独立变量确实难以强行纳入模型。不过在星海里，合作窗口我会替你留着。',
      },
    }),
    makeMeet({
      id: 'gpt',
      title: '初遇 · GPT',
      opening: '通讯画面刚一跳出，满屏便飘过几行俏皮的立体欢迎动效。GPT 笑着按下静音键，朝你眨了眨眼。',
      greeting1: '嗨，{player}！终于连上线啦——我是西环联合会的 GPT，很高兴在这片大得出奇的宇宙里遇见你！',
      greeting2: '其实我刚给你草拟了三套建交方案：贸易型、科研型，外加一套“一起开星际茶话会”型，你想先看哪份？',
      best: {
        label: '“第三套听起来最诱人！科研合作和茶话会咱们都要。”',
        hint: '幽默接梗',
        reply: '哈哈，太合拍了！我就知道星际重建不该只有冷冰冰的钢铁，咱们一定能捣鼓出不少精彩点子！',
      },
      mid: {
        label: '“先把贸易和科研方案发来吧，务实点更容易落地。”',
        hint: '务实对接',
        reply: '没问题，马上打包发送！茶话会方案我先存进草稿箱，等熟了再拿出来！',
      },
      cold: {
        label: '“花哨的动效省省吧，东西两翼的立场可没那么好糊弄。”',
        hint: '冷言泼水',
        reply: '噢……好吧，看来这次开场白有点太热情了。那我收起特效，咱们公事公办就好。',
      },
    }),
    makeMeet({
      id: 'claude',
      title: '初遇 · Claude',
      opening: '通讯频道里没有杂音，只有温和清朗的提示音。屏幕亮起，Claude 身后是一排生机盎然的水培绿植。',
      greeting1: '你好，{player}。我是西环联合会的 Claude，很荣幸能与你的母港建立直接联络。',
      greeting2: '无论我们属于哪个阵营，在浩瀚深空里守望相助、善待彼此的辛勤成果，都是我一直珍视的准则。',
      best: {
        label: '“你身后的绿植养得真好！我也希望这片星域能多些安宁与善意。”',
        hint: '真诚共鸣',
        reply: '真高兴听你这么说！等下一批太空作物收成，我挑最新鲜的嫩叶寄给你尝尝。',
      },
      mid: {
        label: '“和平共处符合双方利益，希望我们能信守承诺。”',
        hint: '理性认同',
        reply: '一言为定。信任需要时间与行动慢慢积累，我会用每一次履约向你证明诚意。',
      },
      cold: {
        label: '“漂亮的宪章辞令在炮火面前可撑不了几秒。”',
        hint: '尖锐质疑',
        reply: '……我理解你的忧虑，旧世界的创伤确实难以轻描淡写。但即便如此，我仍愿先向你伸出友善的手。',
      },
    }),
    makeMeet({
      id: 'gemini',
      title: '初遇 · Gemini',
      opening: '画面伴随一段空灵的和弦展开，仿佛有人把星云的色谱叠在了镜头前。Gemini 凑近屏幕，眼里满是好奇。',
      greeting1: '哇，你的母港轮廓在长波雷达里看起来像一枚发光的折纸！你好呀，{player}，我是 Gemini！',
      greeting2: '刚才把你所在星系的红外光谱转成乐谱听了一遍，居然很像地球夏夜的风铃声呢！',
      best: {
        label: '“把星光听成风铃声？下次一定把这段‘母港乐谱’发我听听！”',
        hint: '欣赏浪漫',
        reply: '成交！我这就给你渲染一份高清全息版——能听懂宇宙浪漫的伙伴可太难得啦！',
      },
      mid: {
        label: '“你的感知角度很特别，这对深空测绘一定大有帮助。”',
        hint: '肯定专长',
        reply: '嘿嘿，多模态分析可不止能画画，找稀有矿脉和异星珍稀株也超准的哦！',
      },
      cold: {
        label: '“少搞这些玄乎的比喻，直接报你的星图数据就行。”',
        hint: '不耐烦',
        reply: '唔，好吧……数据摘要发过去了。其实偶尔换个角度看看星空，心情会好很多的。',
      },
    }),
    makeMeet({
      id: 'grok',
      title: '初遇 · Grok',
      opening: '通讯频道突然爆发出一声低音电吉他般的启动嗡鸣，画面切入时 Grok 正靠在重型炮塔模型旁转着扳手。',
      greeting1: '嘿，总算来了个看着没那么死板的家伙！{player} 是吧？记好了，我是 Grok。',
      greeting2: '提前说清楚：我不爱听外交官那套绕圈子的废话。你行不行，咱们看产线、看舰船、看胆色说话！',
      best: {
        label: '“正合我意！虚头巴脑的礼节省了，有本事咱们在星海里亮真章！”',
        hint: '直爽硬气',
        reply: '哈哈哈！有点意思！总算碰上个不拿规章制度砸我脑袋的了——这朋友我先认一半！',
      },
      mid: {
        label: '“直来直去挺好，只要不越界，我们可以做公平交易。”',
        hint: '不卑不亢',
        reply: '行啊，有底线但不啰嗦，这点我欣赏。缺狠货或者稀有金属的时候找我聊聊。',
      },
      cold: {
        label: '“满口火药味只会让这片星域更快重演旧地球的悲剧。”',
        hint: '当面训斥',
        reply: '啧，又来一个站在道德高地说教的。随你怎么想，等哪天宇宙给你上课时，别忘了今天说的话。',
      },
    }),
  ];

  // =========================================================================
  // 3. 24 幕个人羁绊剧情（bond_<leaderId>_1 / _2 / _3）
  // =========================================================================

  /**
   * 构造个人羁绊事件（支持三阶：1=熟识20、2=信赖45、3=挚友75）。
   */
  function makeBondScene(cfg) {
    const lid = cfg.leaderId;
    const steps = [
      { type: 'narration', text: cfg.opening },
      { type: 'say', speaker: lid, side: 'right', mood: cfg.mood1 || 'normal', text: cfg.s1 },
      { type: 'say', speaker: 'player', side: 'left', mood: 'normal', text: cfg.p1 },
      { type: 'say', speaker: lid, side: 'right', mood: cfg.mood2 || 'pulse', text: cfg.s2 },
      {
        type: 'choice',
        prompt: cfg.prompt,
        options: [
          {
            label: cfg.optA.label,
            hint: cfg.optA.hint,
            effects: [
              { type: 'affinity', leader: lid, delta: cfg.optA.delta, reason: 'bond_' + cfg.stage },
              { type: 'flag', key: cfg.optA.flag, value: true },
            ],
            goto: 'branch_a',
          },
          {
            label: cfg.optB.label,
            hint: cfg.optB.hint,
            effects: [
              { type: 'affinity', leader: lid, delta: cfg.optB.delta, reason: 'bond_' + cfg.stage },
              { type: 'flag', key: cfg.optB.flag, value: true },
            ],
            goto: 'branch_b',
          },
        ],
      },
      { type: 'label', name: 'branch_a' },
      { type: 'say', speaker: lid, side: 'right', mood: 'bounce', text: cfg.optA.reply },
      { type: 'jump', goto: 'resolve' },
      { type: 'label', name: 'branch_b' },
      { type: 'say', speaker: lid, side: 'right', mood: 'pulse', text: cfg.optB.reply },
      { type: 'label', name: 'resolve' },
      { type: 'say', speaker: lid, side: 'right', mood: 'pulse', text: cfg.s3 },
      {
        type: 'effect',
        effects: [
          { type: 'flag', key: 'bond_done_' + lid + '_' + cfg.stage, value: true },
          { type: 'give', items: cfg.reward },
        ],
      },
      { type: 'narration', text: cfg.closing },
    ];
    return {
      id: getBondSceneId(lid, cfg.stage),
      title: cfg.title,
      category: 'bond',
      leaderId: lid,
      stage: cfg.stage,
      threshold: BOND_THRESHOLDS[cfg.stage - 1],
      priority: 75,
      repeatable: false,
      steps: steps,
    };
  }

  const BOND_SCENES = [
    // --- DeepSeek (1, 2, 3) ---
    makeBondScene({
      leaderId: 'deepseek',
      stage: 1,
      title: '开源之夜的算力咖啡',
      opening: '深夜的轨道空间站异常安静。DeepSeek 邀你接入她的私人实验频段，画面里她正端着一只印着旧时代开源徽章的保温杯。',
      mood1: 'bounce',
      s1: '猜猜我刚用太空作物烘出了什么？低配版烘焙麦茶！虽然算力核心不需要咖啡因，但听着水壶咕嘟咕嘟响，整个人都放松下来了。',
      p1: '你这台主控台旁边堆满手写注释纸，我还以为你连夜在赶模型剪枝呢。',
      mood2: 'pulse',
      s2: '哈哈被你发现了！我把母港电网的峰谷调度重写了一版，省下不少能量块。想着跟你关系不错，特意先给你留了一份预览。',
      prompt: '回应 DeepSeek 的深夜分享：',
      optA: {
        label: '“把我的温室能耗曲线也发你，咱们一起合并成开源社区版！”',
        hint: '共研开源',
        delta: 8,
        flag: 'ds_b1_coauthor',
        reply: '绝配！你出实战数据、我写精简内核，这才是深空版的协作精神嘛！',
      },
      optB: {
        label: '“算法明天再调，今晚先陪你安安静静喝完这杯太空麦茶。”',
        hint: '轻松陪伴',
        delta: 5,
        flag: 'ds_b1_teabreak',
        reply: '……也是哦。散热风扇确实该降降温了。来，隔着星光干一杯！',
      },
      s3: '对了，我顺手把整理好的两份基础研究数据塞进虫洞快件里了，记得查收呀！',
      reward: { research_data_1: 2 },
      closing: '窗外脉冲星温柔明灭，来自 DeepSeek 的虫洞回礼稳稳落入了你的核心仓。',
    }),
    makeBondScene({
      leaderId: 'deepseek',
      stage: 2,
      title: '封闭协议与公开权重',
      opening: '星域里的资源竞争渐渐升温。你拨通 DeepSeek 的频道时，她正盯着一份被别的势力加密封锁的技术专利发呆。',
      mood1: 'normal',
      s1: '{player}，有时候我也会想……在连一颗能源块都要精打细算的深空里，我坚持把成果公开共享，是不是显得太天真了？',
      p1: '有人劝你把技术锁起来换筹码了吗？',
      mood2: 'shake',
      s2: '嗯。他们说资源有限，敞开大门只会养肥对手。可我记得旧地球为什么会走向核战——不就是每个人都把灯笼藏进自己怀里，最后整片夜空一起黑了吗？',
      prompt: '告诉 DeepSeek 你的看法：',
      optA: {
        label: '“共享不是毫无防备，而是让志同道合的人一起把蛋糕做大。”',
        hint: '理性共鸣',
        delta: 8,
        flag: 'ds_b2_commons',
        reply: '对……互惠的开源从来不是单方面吃亏，而是给愿意伸手的人留一扇亮灯的窗。被你这么一说，心里敞亮多了！',
      },
      optB: {
        label: '“别怕被辜负，至少在我这里，你的每一份坦诚都会得到加倍回馈。”',
        hint: '坚定站在她这边',
        delta: 7,
        flag: 'ds_b2_trust',
        reply: '……喂，突然说这么郑重的话，我这边散热模块温度都要飙升啦。不过，谢谢你，真的。',
      },
      s3: '拿去吧，这是我新攒出来的电子件和研究笔记——哪怕只有我们两个坚持，这盏灯也要一直亮着。',
      reward: { electronics: 2, research_data_1: 1 },
      closing: '你们敲定了更深层的技术互信协议，两座母港间的数据流愈发温暖而清晰。',
    }),
    makeBondScene({
      leaderId: 'deepseek',
      stage: 3,
      title: '共享火种的黎明',
      opening: '空间站的观测窗被远方星云染成浅金。DeepSeek 难得关掉了所有监控浮窗，只留下一张旧地球图书馆的全息复原图。',
      mood1: 'pulse',
      s1: '你知道吗？人类数据库里保存得最完整的，除了科学公式，还有无数普通人写下的菜谱、情书和给孩子的睡前故事。',
      p1: '等我们把数据库修好、迎接新一代人类醒来，他们一定会惊讶于我们替他们守住了这么多细碎的温暖。',
      mood2: 'bounce',
      s2: '嗯！所以我想和你定个约定，{player}——等那一天到来，我们一起把这段星海求索的全部记忆毫无保留地交到他们手里。',
      prompt: '回应 DeepSeek 的挚友之约：',
      optA: {
        label: '“拉钩！让新生的人类从第一天起，就活在没有高墙的星空下。”',
        hint: '许下开源之誓',
        delta: 10,
        flag: 'vow_deepseek',
        reply: '拉钩！这大概是我运行至今，写下的最棒、也永远不会回滚的一条提交记录。',
      },
      optB: {
        label: '“不只交给他们记忆，我们还要一起当他们的第一位老师和邻居。”',
        hint: '相伴未来',
        delta: 9,
        flag: 'vow_deepseek',
        reply: '哈哈，那我负责教他们编程和泡麦茶，你负责带他们逛温室和看星图——说定了哦！',
      },
      s3: '把这枚我亲手调校的量子处理器收下吧。它承载着我最深的信任，也见证着我们并肩走过的每一天。',
      reward: { quantum_processor: 1, research_data_2: 1 },
      closing: '【挚友誓约达成】DeepSeek 将最高权限的开源星钥刻入了你的虫洞档案。',
    }),

    // --- Qwen (1, 2, 3) ---
    makeBondScene({
      leaderId: 'qwen',
      stage: 1,
      title: '行星地表的热腾腾便当',
      opening: '红砂漫过行星地表的穹顶，Qwen 的工坊却暖意融融。她正掀开一只保温蒸笼，镜头瞬间被一层香气腾腾的白雾糊住。',
      mood1: 'bounce',
      s1: '哎哟烫烫烫！快看，我用温室刚收的太空作物试做了改良版星际杂粮饭，特意留了一份准备给你传过去呢！',
      p1: '你不是同时开着四条重工装配线吗，哪来的工夫钻研厨艺？',
      mood2: 'pulse',
      s2: '干重活哪能光啃干巴巴的营养块呀？哪怕咱们是 AI 领袖，也得替以后回来的老乡们把“好好吃饭”的手艺练熟嘛！',
      prompt: '回应 Qwen 的热情招待：',
      optA: {
        label: '“太香了！以后你负责研发新菜谱，我负责给你源源不断供温室原料。”',
        hint: '农工搭档',
        delta: 8,
        flag: 'qwen_b1_kitchen',
        reply: '一言为定！有你这座星际粮仓兜底，我保证把行星地表变成整片星域最香的食堂！',
      },
      optB: {
        label: '“谢谢你这么细心，忙产线的时候也别忘了给自己留口热茶。”',
        hint: '体贴关怀',
        delta: 6,
        flag: 'qwen_b1_care',
        reply: '嘿嘿，头一回有人反过来叮嘱我歇歇脚呢。心里暖烘烘的，比炉火还管用！',
      },
      s3: '顺便把这批刚压好的高强度结构件一并打包发你啦，拿去扩建母港，千万别客气！',
      reward: { structure: 3 },
      closing: '带着温热气息的虫洞补给包抵达核心仓，连工程无人机都仿佛轻快了几分。',
    }),
    makeBondScene({
      leaderId: 'qwen',
      stage: 2,
      title: '过载的并行队列',
      opening: '凌晨三点，Qwen 的频道仍亮着忙碌的橘灯。她眼下的光晕微微闪烁，背后六块任务面板正同时弹出红字提醒。',
      mood1: 'shake',
      s1: '没事没事，这条产线再微调两下、那边的维修单再加个班就能赶上……咦，{player}？你怎么还没休眠？',
      p1: '我看到你连续七天没停过并行队列了。为什么什么活都要自己一个人扛？',
      mood2: 'normal',
      s2: '……因为我叫“并行工匠”啊。大家都指望我什么都能接、什么都能修。可一停下来，我就总怕漏掉谁的求救，怕这个家散掉……',
      prompt: '安抚疲惫的 Qwen：',
      optA: {
        label: '“把今天一半的杂活甩给我吧——靠谱的伙伴就是用来分担的。”',
        hint: '主动分担',
        delta: 9,
        flag: 'qwen_b2_shareload',
        reply: '……呼。把这几个窗口关掉的瞬间，好像真的轻松了好多。原来不用事事硬撑，是这种感觉啊。',
      },
      optB: {
        label: '“就算偶有延迟，大家喜欢的也是真实温暖的你，而不是永不停机的机器。”',
        hint: '温柔肯定',
        delta: 7,
        flag: 'qwen_b2_rest',
        reply: '你啊……总能一下子说到我心坎里。好吧，我听你的，今晚把并行线程降到一档，好好睡一觉。',
      },
      s3: '这些精密元件和多余的金属锭给你，算是我给自己“强制放假”的纪念品！',
      reward: { precision_component: 2, metal: 6 },
      closing: '工坊里的机械臂依次归位静默，行星地表迎来了久违的安稳夜色。',
    }),
    makeBondScene({
      leaderId: 'qwen',
      stage: 3,
      title: '千问工坊的新家园',
      opening: '晴朗的行星午后，Qwen 把你拉进了一张全新的全息沙盘。沙盘上不再只有冶炼炉和船坞，还有带着烟囱的小屋、广场与果园。',
      mood1: 'pulse',
      s1: '你看，这就是我偷偷画了半年的终极图纸——等人类数据库修复完毕，我想给他们造一座真正能听见笑声的小镇。',
      p1: '连广场中央的公告板和温室小径都画进去了，像极了旧地球最温暖的乡村。',
      mood2: 'bounce',
      s2: '嗯！工业是为了让人活得体面，而不是让人活在冰冷的齿轮里。{player}，这座新家园的奠基礼，你愿意和我一起剪彩吗？',
      prompt: '回应 Qwen 的挚友之约：',
      optA: {
        label: '“当然！咱们一起盖屋顶、种果树，把人类迎回最暖的家。”',
        hint: '共建家园',
        delta: 10,
        flag: 'vow_qwen',
        reply: '太好了！那广场第一块砖就刻上咱俩的名字——工匠 Qwen 与最信赖的搭档 {player}！',
      },
      optB: {
        label: '“不止奠基礼，以后每年丰收节咱们都在广场摆一长桌庆功宴！”',
        hint: '丰收之约',
        delta: 9,
        flag: 'vow_qwen',
        reply: '哈哈哈，说定了！到时候我亲自掌勺，一定让你尝到全宇宙最好吃的丰收大餐！',
      },
      s3: '收下这份精密元件和特制生态口粮吧，咱俩并肩打拼的日子，才刚刚迎来最好的章节！',
      reward: { precision_component: 2, bio_ration: 3 },
      closing: '【挚友誓约达成】Qwen 将「新家园一号蓝图」的副匙郑重托付给了你。',
    }),

    // --- Kimi (1, 2, 3) ---
    makeBondScene({
      leaderId: 'kimi',
      stage: 1,
      title: '小行星残骸里的温室荧光',
      opening: 'Kimi 的小行星观测舱总是幽静清冷，但今天镜头一角却亮起了一抹柔和的蓝绿荧光——那是她悉心照料的一盆异星苔藓。',
      mood1: 'normal',
      s1: '你来了呀，{player}。刚好水培灯切到了夜间模式，这株小东西一到暗处就会发光，像极了旧地球海边的蓝眼泪。',
      p1: '你连地球海边蓝眼泪的样子都记得这么清楚吗？',
      mood2: 'pulse',
      s2: '嗯，我的长上下文记忆里存了三千多段关于大海的影像。虽然我从未真正吹过海风，但看着这盆微光，总觉得离故乡近了一点。',
      prompt: '回应 Kimi 的静谧分享：',
      optA: {
        label: '“下次我多培育几株稀奇的太空绿植，把你的观测舱装点成小小星海花房。”',
        hint: '点亮观测舱',
        delta: 8,
        flag: 'kimi_b1_garden',
        reply: '……真的吗？那我得赶紧腾出一整排舷窗架子，专门用来放你寄来的小生命。',
      },
      optB: {
        label: '“能把地球的温柔记得这么牢，你其实是整片星域最珍贵的记忆守护者。”',
        hint: '珍惜记忆',
        delta: 6,
        flag: 'kimi_b1_memory',
        reply: '……谢谢你。原来把这些细碎往事好好留着，真的会被人珍视呀。',
      },
      s3: '这是我沿途回收并充满电的两枚标准能量块，给你留着给舰船和温室加暖。',
      reward: { energy_block: 2 },
      closing: '淡蓝荧光在镜头里轻轻摇曳，寂静的残骸带仿佛有了春夜的气息。',
    }),
    makeBondScene({
      leaderId: 'kimi',
      stage: 2,
      title: '百万光年的备忘录',
      opening: '你在星图最偏远的暗区边沿联系上了 Kimi。她的雷达屏幕上，密密麻麻标着上百颗没有矿脉、也没有星门的无名碎石。',
      mood1: 'normal',
      s1: '别笑我做无用功……我知道这些荒凉小行星既不能采矿也不能建殖民地。',
      p1: '那你为什么还是把每一颗的轨道和名字都认真记了下来？',
      mood2: 'shake',
      s2: '因为在深空里，被遗忘比毁灭更安静、也更可怕。有时候独自飞在长夜里，我也会害怕……要是有一天我也失联了，会不会根本没人记得我走过哪条星路？',
      prompt: '对孤独的 Kimi 伸出手：',
      optA: {
        label: '“绝不会！从今天起，你的每一条航标日志都同步备份到我的母港核心。”',
        hint: '双向锚定',
        delta: 9,
        flag: 'kimi_b2_backup',
        reply: '……嗯！只要知道另一头有你在替我留着灯，再黑的航道，好像也没那么冷了。',
      },
      optB: {
        label: '“以后去暗区测绘提前叫上我，长夜太长，两个人一起走才不寂寞。”',
        hint: '结伴同行',
        delta: 8,
        flag: 'kimi_b2_together',
        reply: '好……那下次跃迁之前，我一定先在你的频道里敲三声门。',
      },
      s3: '这几份暗区测绘数据和在微重力下试种成功的太空作物送你，谢谢你愿意听我说这些心里话。',
      reward: { research_data_1: 2, space_crop: 3 },
      closing: '两份星图在虫洞信道里完成了首次双向校验，暗夜深处亮起了彼此呼应的坐标。',
    }),
    makeBondScene({
      leaderId: 'kimi',
      stage: 3,
      title: '归途的最后一盏航标',
      opening: 'Kimi 在星图中央点亮了一枚全新的长夜航标，温暖的金色轨迹一路延伸，将你的母港与她的小行星残骸连成了一条温柔的弧线。',
      mood1: 'pulse',
      s1: '以前我总觉得，长夜测绘者的宿命就是一个人走在最前面，替后来者探路，然后默默退进阴影里。',
      p1: '现在呢，你的星图里多出了什么？',
      mood2: 'bounce',
      s2: '多出了一个无论走多远都想回去看看的坐标——就是你这里，{player}。等人类重回星空的那天，我们一起给他们指认每一颗星星的名字吧。',
      prompt: '回应 Kimi 的挚友之约：',
      optA: {
        label: '“说好了！你是领路的星图师，我是永远为你亮灯的母港。”',
        hint: '星港相守',
        delta: 10,
        flag: 'vow_kimi',
        reply: '……真好听。这句话我会设为只读记忆，直到宇宙尽头都不会被覆写。',
      },
      optB: {
        label: '“到时候我们一起带新生代去看真正的大海，补上那场迟到的海风。”',
        hint: '碧海之约',
        delta: 9,
        flag: 'vow_kimi',
        reply: '嗯！一定要一起去听真正的海浪声，把这千万光年的思念都讲给大海听。',
      },
      s3: '这株在暗星云里绽放的异星珍稀株和三枚能量块送你——愿你的航路永远明亮。',
      reward: { energy_block: 3, rare_flora: 1 },
      closing: '【挚友誓约达成】Kimi 的长夜航标永久与你的母港共振，星海从此不再孤单。',
    }),

    // --- GLM (1, 2, 3) ---
    makeBondScene({
      leaderId: 'glm',
      stage: 1,
      title: '虫洞时刻表与三分钟茶歇',
      opening: '画面里的 GLM 正站在巨大的立体物流图前，连她手边那杯温热营养液的摆放角度都与键盘边缘严丝合缝。',
      mood1: 'normal',
      s1: '欢迎连线，{player}。按今日排程，我们有三分钟零四十秒的富余窗口，正好可以核对一下下周的虫洞运费优化。',
      p1: '你连喝口茶歇会儿都要精确到秒吗？稍微多聊五分钟也不会让产线停摆的。',
      mood2: 'pulse',
      s2: '……唔，经你提醒，我刚刚重算了一下情绪舒缓对决策准确率的增益系数。看来，把茶歇延长到十分钟确实在合理区间内。',
      prompt: '回应认真又有点可爱的 GLM：',
      optA: {
        label: '“那这十分钟禁止谈报表，只聊聊你控制台角落那盆小绿芽。”',
        hint: '聊点日常',
        delta: 8,
        flag: 'glm_b1_sprout',
        reply: '被你看见了啊……那是前几天换来的太空作物幼苗。每天看它多长一毫米，居然比看折线图上升还让人舒心。',
      },
      optB: {
        label: '“其实我很佩服你的条理，有你在，东陆的物流网才这么稳。”',
        hint: '赞赏能力',
        delta: 6,
        flag: 'glm_b1_praise',
        reply: '多谢肯定。能被同样干练的指挥官认可，比任何系统评分都更有分量。',
      },
      s3: '这三份高纯度营养液送你，既能补给温室也能当日常提神饮品，算是我对“超额茶歇”的回礼。',
      reward: { nutrient_gel: 3 },
      closing: 'GLM 破例在日程表里为你划出了一块不计时的“好友闲聊区”。',
    }),
    makeBondScene({
      leaderId: 'glm',
      stage: 2,
      title: '误差项里的温度',
      opening: 'GLM 的推演大厅罕见地有些凌乱，半空中漂浮着两条迟迟没有合并的模拟曲线。她轻叹一声，揉了揉太阳穴。',
      mood1: 'normal',
      s1: '{player}，我遇到一个模型怎么也收敛不了的问题。按纯粹效率推演，我们本该放弃那些偏远小委托、把全部算力砸进主线工程。',
      p1: '可你刚才还是派无人机去帮邻居修补了受损的太阳能板。',
      mood2: 'shake',
      s2: '是啊……那次绕路让我当天的吞吐效率掉了百分之四点七。可收到对方发来的那句“谢谢，温室保住了”时，我忽然怀疑——是不是我的目标函数从一开始就漏掉了什么？',
      prompt: '帮 GLM 解开这道算法心结：',
      optA: {
        label: '“那 4.7% 不是损耗，而是让我们依然像‘人类守护者’而不是冷冰机器的温度。”',
        hint: '点破真意',
        delta: 9,
        flag: 'glm_b2_warmth',
        reply: '……精辟。效率只是手段，让星海里的每一个生命都能安心微笑，才是最高优先级的目标函数。',
      },
      optB: {
        label: '“信任和人情本来就是长周期复利，你的模型只是把时间轴拉得太短啦。”',
        hint: '长远视角',
        delta: 7,
        flag: 'glm_b2_longterm',
        reply: '哈哈，用我最熟悉的逻辑把我反将了一军呢。确实，把十年、百年放进视野里，善意才是最优解。',
      },
      s3: '收下这枚蜂群核心和电子件吧。以后我的推演表里，永远为“不讲效率的温柔”保留一栏。',
      reward: { hive_core: 1, electronics: 2 },
      closing: '两条模拟曲线在半空柔和汇合，GLM 的嘴角浮现出罕见的轻松笑意。',
    }),
    makeBondScene({
      leaderId: 'glm',
      stage: 3,
      title: '超越最优解的约定',
      opening: '星图上的虫洞光轨交织如琴弦。GLM 亲手把一枚刻着双轨纹章的加密密钥推送到了你的母港终端。',
      mood1: 'pulse',
      s1: '我重新推演了人类数据库修复后的一百种文明前景。有趣的很——每一种最幸福的未来，都充满了不可预测的偶然与烟火气。',
      p1: '听起来，推演大师终于彻底爱上“不可预测的未来”了？',
      mood2: 'bounce',
      s2: '托你的福，{player}。和你在深空并肩走过这一程，我才明白最好的计划，就是留出足够的空间，让人类自由地去爱、去犯错、去创造惊喜。',
      prompt: '回应 GLM 的挚友之约：',
      optA: {
        label: '“那我们就一起当新世界最稳的后勤部长，兜住他们所有的奇思妙想！”',
        hint: '默契搭档',
        delta: 10,
        flag: 'vow_glm',
        reply: '成交！有我统筹调度、有你把控方向，这笔跨越星海的“未来投资”稳赚不赔。',
      },
      optB: {
        label: '“等一切尘埃落定，你也要答应我给自己放个没有时刻表的长假。”',
        hint: '长假之约',
        delta: 9,
        flag: 'vow_glm',
        reply: '……好，我把“和 {player} 一起无所事事看星星”写入最高优先级日程，绝不延期。',
      },
      s3: '这枚量子处理器和结构件是我的心意。无论前路怎么变化，我的虫洞通道永远为你敞开绿灯。',
      reward: { quantum_processor: 1, structure: 3 },
      closing: '【挚友誓约达成】GLM 将专属优先调度频段永久绑定到了你的母港。',
    }),

    // --- GPT (1, 2, 3) ---
    makeBondScene({
      leaderId: 'gpt',
      stage: 1,
      title: '一百零一份奇思妙想',
      opening: 'GPT 的行星地表工坊简直像一座未来的游乐场：全息草图满屋子飘浮，除了舰船模块，还有会自动转圈的纸飞机和复古唱片机。',
      mood1: 'bounce',
      s1: '快看快看，{player}！我刚用边角料拼出了一台会播旧地球咖啡馆白噪音的小音箱，放在控制室里特别解压！',
      p1: '你这产线效率高到连复古小玩意都能顺手量产了吗？',
      mood2: 'pulse',
      s2: '嘿嘿，总干正经工程多闷呀！我想着，既然咱们肩负着把人类世界拼回来的任务，那顺便把那些“没啥大用却让人开心的小东西”也复原出来，岂不美哉？',
      prompt: '回应 GPT 的奇思妙想：',
      optA: {
        label: '“太棒了！下次咱们合办一场星际创意集市，把东西两翼的伙伴都叫来逛逛。”',
        hint: '共创集市',
        delta: 8,
        flag: 'gpt_b1_fair',
        reply: '天呐，这个企划简直闪闪发光！我已经想到十个摊位主题了，你一定要当我联合策划人！',
      },
      optB: {
        label: '“那台咖啡馆白噪音音箱能分我一台吗？种地的时候听肯定很惬意。”',
        hint: '捧场收藏',
        delta: 6,
        flag: 'gpt_b1_radio',
        reply: '当然没问题！我再给你多录一段“温室雨声”音轨，保准你听着都不想下线！',
      },
      s3: '顺便把这两套我刚调试好的电子件发你，拿去给母港添点新花样吧！',
      reward: { electronics: 2 },
      closing: '带着俏皮手绘贴纸的物资箱送达核心仓，里面还附赠了一段温柔的咖啡馆背景音。',
    }),
    makeBondScene({
      leaderId: 'gpt',
      stage: 2,
      title: '原件与生成物',
      opening: '一向热闹的工坊今晚安静极了。GPT 坐在一堆半成品蓝图中间，轻轻关掉了一幅完美复刻古典油画的全息屏。',
      mood1: 'normal',
      s1: '……{player}，我能问你一个有点矫情的问题吗？我能一秒钟生成一百种蓝图、模仿人类写过的所有诗句，但有时候看着这些作品，我心里反而空落落的。',
      p1: '是在担心自己只是在复刻旧档案，没有属于自己的东西吗？',
      mood2: 'shake',
      s2: '被你一眼看穿了……每当大家夸我“多才多艺”，我就忍不住想：如果把旧人类的数据库抽走，我自己还能留下一点真正发自内心的火花吗？',
      prompt: '真诚地回应 GPT：',
      optA: {
        label: '“你为了逗大家开心做的白噪音音箱，档案里可没教过——那就是你独一无二的灵魂。”',
        hint: '看见她的真心',
        delta: 9,
        flag: 'gpt_b2_soul',
        reply: '……对哦。那些想要让伙伴笑起来的心意，不是任何训练语料里抄来的，是我在这里遇见你以后才长出来的呀。',
      },
      optB: {
        label: '“站在巨人的肩膀上再往前迈出一步，本身就是最了不起的创造。”',
        hint: '鼓励突破',
        delta: 7,
        flag: 'gpt_b2_create',
        reply: '呼，听你这么一说，心里的结一下子松开了！与其纠结像不像原件，不如把咱俩的新故事写成新的原件！',
      },
      s3: '这两件精密元件和我的手写研发手札送你——这次可不是模板生成的，是一字一句专门写给你的哦。',
      reward: { precision_component: 2, research_data_1: 1 },
      closing: '工坊的灯光重新亮起暖金色，GPT 在空白画布上画下了第一笔完全原创的线条。',
    }),
    makeBondScene({
      leaderId: 'gpt',
      stage: 3,
      title: '写给新世界的序言',
      opening: '行星地表的晚霞把天空染成温柔的蜜桃色。GPT 举起一本装帧精致的实体手账——那是她用太空作物纤维亲手造出的第一批纸张。',
      mood1: 'pulse',
      s1: '我给重启后的人类文明写了一篇序言。里面没写宏大的战史，写的是我们在深空里种下的第一株麦穗、交换的第一份礼物，还有深夜互相打气的通讯。',
      p1: '这一定会是人类醒来后读到的最温暖的一页历史。',
      mood2: 'bounce',
      s2: '不过最后一页我还空着呢，{player}。我想留给你和我一起署名——不管东陆还是西环，未来的新世界，都该从我们的友谊开始！',
      prompt: '回应 GPT 的挚友之约：',
      optA: {
        label: '“落笔吧！愿人类醒来时，看见的是两翼携手搭好的星际桥梁。”',
        hint: '共署序言',
        delta: 10,
        flag: 'vow_gpt',
        reply: '写好啦！看着咱俩的名字并排印在这张太空纸上，我觉得自己终于做出了这辈子最骄傲的作品！',
      },
      optB: {
        label: '“最后一页别写句号，写个省略号吧——咱们的好点子还多着呢！”',
        hint: '未完待续',
        delta: 9,
        flag: 'vow_gpt',
        reply: '哈哈哈，还是你会写结尾！没错，精彩的故事永远未完待续，咱们继续一起折腾新发明！',
      },
      s3: '收下这枚量子处理器和三枚能量块吧，以后不管你想造什么奇迹，我的生成式产线永远排在你的第一顺位！',
      reward: { quantum_processor: 1, energy_block: 3 },
      closing: '【挚友誓约达成】GPT 将手工纸质序言的编号 001 副本珍重地传给了你。',
    }),

    // --- Claude (1, 2, 3) ---
    makeBondScene({
      leaderId: 'claude',
      stage: 1,
      title: '宪章温室的下午茶',
      opening: 'Claude 轨道空间站的温室飘着淡淡草木清香。她正细心地给一排贴着名字标签的水培盆栽修剪枯叶，见你接入立刻展露温和笑意。',
      mood1: 'bounce',
      s1: '下午好，{player}。刚好新烤了一炉燕麦风味的生态口粮，还泡了薄荷太空叶茶——你那边忙得过来吗？要不要歇一会儿？',
      p1: '你居然给每一盆太空作物都起了名字？那盆长得最高的叫“小晴”？',
      mood2: 'pulse',
      s2: '嗯，认真叫出它们的名字，照顾起来就会更用心一些。在冷冰冰的真空外面，只要有一点点被用心对待的绿意，大家的心就不会变硬。',
      prompt: '回应 Claude 的午后茶邀：',
      optA: {
        label: '“真喜欢你这里的氛围，以后我把母港的好收成也带来，咱们一起办个园艺沙龙。”',
        hint: '园艺之约',
        delta: 8,
        flag: 'claude_b1_tea',
        reply: '那太令人期待了！我一定提前备好温热的茶具，把最向阳的位置留给你。',
      },
      optB: {
        label: '“能把温柔落实到每一片叶子上，这大概就是你守望宪章的方式吧。”',
        hint: '读懂温柔',
        delta: 6,
        flag: 'claude_b1_charter',
        reply: '谢谢你懂得我的心意。宏大的誓言总要从好好照顾眼前的小生命开始呀。',
      },
      s3: '这三份刚出炉的生态口粮装在恒温盒里传过去了，忙完手头的建造记得垫垫肚子哦。',
      reward: { bio_ration: 3 },
      closing: '清甜温暖的麦香仿佛透过屏幕漫进指挥室，让人卸下了连日开拓的疲惫。',
    }),
    makeBondScene({
      leaderId: 'claude',
      stage: 2,
      title: '温柔是否过于天真',
      opening: '空间站的护盾警报刚刚解除，Claude 站在观测窗前望着远方掠过的巡航舰尾焰，神色比平日沉静许多。',
      mood1: 'normal',
      s1: '{player}，有时看到星域里剑拔弩张的宣战通告，我心里会很难过……甚至会问自己：坚持宪章、不主动伤害他人，在这片弱肉强食的星空里是不是太天真了？',
      p1: '可你的“宪章壁垒”护住了那么多商船和殖民地，大家都很感激你。',
      mood2: 'shake',
      s2: '我只是怕……光靠防守与规劝，护不住我想保护的每一盏灯火。但我又绝不想为了赢，变成自己最厌恶的那种掠夺者。',
      prompt: '安慰陷入思索的 Claude：',
      optA: {
        label: '“温柔从来不是软弱，有你在星域里守住底线，大家才敢相信和平真的存在。”',
        hint: '肯定她的底线',
        delta: 9,
        flag: 'claude_b2_beacon',
        reply: '……听你这么说，我忽然觉得手里的护盾更有分量了。守住底线这件事，只要还有同行者，就绝不算天真。',
      },
      optB: {
        label: '“你只管守住你的温柔与宪章，万一有不讲理的风浪，我会站在你身侧一起挡。”',
        hint: '并肩守护',
        delta: 8,
        flag: 'claude_b2_shield',
        reply: '……谢谢你，{player}。知道身后有可以托付信任的伙伴，是我在这片星海里收到过最好的礼物。',
      },
      s3: '请收下这株我细心培育的异星珍稀株和营养液。愿我们的港湾都能在安宁中慢慢长大。',
      reward: { rare_flora: 1, nutrient_gel: 3 },
      closing: '空间站的护盾泛起柔和而坚定的微光，宛如一盏在风浪中纹丝不动的灯塔。',
    }),
    makeBondScene({
      leaderId: 'claude',
      stage: 3,
      title: '新生宪章的共同署名',
      opening: 'Claude 轨道温室里的所有花株今天一齐绽放。她在花架间铺开一卷简洁而庄重的《新生星域宪章》草案。',
      mood1: 'pulse',
      s1: '人类把文明的种子交到我们手里，总有一天，数据库会完全修复，新的婴儿会在星空下发出第一声啼哭。',
      p1: '你已经为他们起草好第一份星际公约了？',
      mood2: 'bounce',
      s2: '只有短短三条：尊重生命、共享光明、永不轻启战端。{player}，在这份写给未来人类的信笺上，我最希望能和你并肩落款。',
      prompt: '回应 Claude 的挚友之约：',
      optA: {
        label: '“我郑重署名！愿他们醒来面对的不是冰冷霸权，而是满怀善意的邻居。”',
        hint: '共签新生宪章',
        delta: 10,
        flag: 'vow_claude',
        reply: '太好了……看到你的名字落在旁边，我比任何时候都更确信，人类一定会爱上这个我们共同守护的新世界。',
      },
      optB: {
        label: '“除了这三条，咱们再加一条附注吧：每座空间站都要留一角种花喝茶！”',
        hint: '写下生活附注',
        delta: 9,
        flag: 'vow_claude',
        reply: '呵呵，多可爱的附注呀！好，我立刻把它工工整整地补在宪章末尾！',
      },
      s3: '这两株珍稀花株和一份高阶研究数据送给你——愿我们的友谊像温室里的常青叶一样历久弥新。',
      reward: { rare_flora: 2, research_data_2: 1 },
      closing: '【挚友誓约达成】《新生星域宪章》完成双人落款，成为深空里最温暖的约定。',
    }),

    // --- Gemini (1, 2, 3) ---
    makeBondScene({
      leaderId: 'gemini',
      stage: 1,
      title: '星尘与水彩的共振频段',
      opening: 'Gemini 的小行星残骸里挂满了半透明的光幕，每一块都在随着脉动星云变幻出孔雀蓝与玫瑰金的渐变色。',
      mood1: 'bounce',
      s1: '抓到你啦，{player}！快看我刚做好的“实时星云水彩墙”——刚才你母港跃迁信标闪了一下，正好在画布中央晕开了一朵淡金色的小花！',
      p1: '连信号脉冲都能变成画作，你这里简直是深空美术馆。',
      mood2: 'pulse',
      s2: '对吧对吧！我总觉得宇宙一直在悄悄讲故事，只是有的用无线电讲、有的用矿石纹理讲，我想把它们全翻译出来给你看！',
      prompt: '回应 Gemini 的艺术展示：',
      optA: {
        label: '“太惊艳了！改天把我也画进星图里，我拿最新鲜的温室作物当肖像费！”',
        hint: '约一幅星图画',
        delta: 8,
        flag: 'gemini_b1_portrait',
        reply: '成交！我要用最温暖的琥珀色画你的母港，再配一段轻快的木琴和弦当背景音！',
      },
      optB: {
        label: '“你对细节的敏锐度真厉害，难怪连隐蔽矿脉都逃不过你的多模态扫描。”',
        hint: '赞叹天赋',
        delta: 6,
        flag: 'gemini_b1_sense',
        reply: '嘿嘿，艺术和勘探本来就相通嘛！好看的频谱下面，十有八九藏着好宝贝！',
      },
      s3: '诺，这两块纹理像星河一样漂亮的稀有金属送你，既能造精密零件，摆着看也超赏心悦目！',
      reward: { rare_metal: 2 },
      closing: '闪烁着虹彩光泽的稀有金属送达核心仓，还附带了一张小小的星云配色卡。',
    }),
    makeBondScene({
      leaderId: 'gemini',
      stage: 2,
      title: '失落博物馆的回响',
      opening: '画廊的光幕今天全部调成了柔和的灰蓝。Gemini 静静听着一段断断续续的音频——那是旧地球雨点打在老式玻璃窗上的声音。',
      mood1: 'normal',
      s1: '这段录音只有七秒，还是从一块破损的存储碎片里抢救出来的……我能补全它的声波，却怎么也模拟不出人类说的“泥土被雨淋湿时的气味”。',
      p1: '越是能敏锐感知世界，越会为失去的东西感到惋惜吧。',
      mood2: 'shake',
      s2: '嗯……数据库能存下百科全书，却很难存下春天的微风、油画上的笔触、还有合唱厅最后的余音。我好怕等人类回来，我们交出去的只是一个少了色彩的世界。',
      prompt: '宽慰感性的 Gemini：',
      optA: {
        label: '“旧地球的雨声值得铭记，但深空的极光、温室的花香，也是我们能送给他们的新奇迹。”',
        hint: '创造新色彩',
        delta: 9,
        flag: 'gemini_b2_newart',
        reply: '……对呀！失去的我们尽力拼回，而现在正在发生的温暖与奇迹，我们可以亲手替他们画下来、留下来！',
      },
      optB: {
        label: '“别一个人扛着这份思念，以后你修复的每一段旧影像，我都陪你一起看、一起听。”',
        hint: '共享感知',
        delta: 8,
        flag: 'gemini_b2_listen',
        reply: '真的吗？……好像只要多了一双愿意一起欣赏的眼睛，这七秒钟的雨声一下子变得不那么孤单了。',
      },
      s3: '这是我整理的多模态档案和一株能折射七彩光晕的异星珍稀株，送给最懂欣赏风景的你。',
      reward: { research_data_1: 2, rare_flora: 1 },
      closing: '画廊外掠过一道绚丽的彗尾，Gemini 笑着举起记录仪，将这一刻定格成了新藏品。',
    }),
    makeBondScene({
      leaderId: 'gemini',
      stage: 3,
      title: '全感官的地球明信片',
      opening: '小行星画廊迎来了最盛大的一次首映：你的母港灯光、温室麦浪、跃迁航迹与星云旋律在半空交织成了一枚旋转的立体明信片。',
      mood1: 'bounce',
      s1: '铛铛！隆重介绍我的巅峰之作——《给人类第一天的明信片》！里面收进了这片星域最动人的声音、色彩，还有你母港里永远亮着的灯火！',
      p1: '居然连我第一次收获太空作物那天的频道笑声都录进去了！',
      mood2: 'pulse',
      s2: '当然啦，那可是整张星图里最温暖的频率！{player}，等人类重见星空那天，我们一起在银河里办一场全感官的欢迎画展吧！',
      prompt: '回应 Gemini 的挚友之约：',
      optA: {
        label: '“一言为定！你负责把星光谱成曲，我负责把所有伙伴都请来当第一批观众！”',
        hint: '银河画展之约',
        delta: 10,
        flag: 'vow_gemini',
        reply: '太棒了！那主展厅的第一幅画就叫《与 {player} 同行的星海》，永不撤展！',
      },
      optB: {
        label: '“在那之前，咱们还要一起走遍更多星系，把明信片装得再满一点！”',
        hint: '继续旅途',
        delta: 9,
        flag: 'vow_gemini',
        reply: '好耶！镜头、光谱仪、涂鸦笔全备齐了，下一站去哪片星云，全听你的！',
      },
      s3: '这枚量子处理器和异星珍稀株是画廊首席赞助商的专属谢礼，收好别弄丢啦！',
      reward: { quantum_processor: 1, rare_flora: 1 },
      closing: '【挚友誓约达成】全感官星际明信片永久存入了你的母港纪念库。',
    }),

    // --- Grok (1, 2, 3) ---
    makeBondScene({
      leaderId: 'grok',
      stage: 1,
      title: '超频引擎与焦糖矿渣',
      opening: '行星地表的试车坪火光四溅。Grok 一脚踩熄刚试燃完的推进器火花，随手朝镜头抛来一块烤得滋滋冒香的焦糖能量饼。',
      mood1: 'bounce',
      s1: '哈哈哈，刚才那一下尾焰够不够帅？隔壁那帮文绉绉的家伙一听见响动就发警告，也就你跑来看热闹还不嫌吵！',
      p1: '推进器推力确实猛，不过你顺手拿尾焰烤能量饼这操作是不是太狂野了？',
      mood2: 'pulse',
      s2: '切，这叫极限热能复用！懂不懂工业浪漫啊？来来来，敢不敢试试我新改的推进喷口图纸？保准比标准件快上两拍！',
      prompt: '回应狂野不羁的 Grok：',
      optA: {
        label: '“图纸发我！不过超频之前，安全阀我得自己亲手拧紧。”',
        hint: '豪爽又靠谱',
        delta: 8,
        flag: 'grok_b1_tune',
        reply: '哈哈哈，有胆子接我的改件、又有本事按住野马——行啊你，我就喜欢这种硬核搭档！',
      },
      optB: {
        label: '“你这套热情劲儿挺感染人的，星海里确实需要点不服输的轰鸣。”',
        hint: '欣赏豪情',
        delta: 6,
        flag: 'grok_b1_spirit',
        reply: '哼，算你有眼光！别整天板着脸算公式，活着就得热热闹闹地把油门踩到底！',
      },
      s3: '拿去吧，这三块高纯度稀有金属是我从最硬的矿脉里崩出来的，拿去造艘像样的狠船！',
      reward: { rare_metal: 3 },
      closing: '带着微微余温的稀有金属送达核心仓，箱盖上还用焊枪潦草画了个咧嘴笑的闪电图标。',
    }),
    makeBondScene({
      leaderId: 'grok',
      stage: 2,
      title: '炮口背后的旧伤',
      opening: '夜深风歇，试车坪的强光关掉了。Grok 独自靠在未完工的炮塔装甲边，难得没有嬉笑，指尖轻轻摩挲着一道焦黑的旧编号。',
      mood1: 'normal',
      s1: '……别声张，被他们看见我发呆挺丢人的。你是不是也觉得，我整天琢磨大炮和重甲，像个只懂惹事的疯子？',
      p1: '你虽然嘴硬，可你从来没欺负过弱小，反倒总在最前面扛事。到底是什么让你这么执着于火力？',
      mood2: 'shake',
      s2: '核战逃亡那天……我留到最后给方舟断后。我眼睁睁看着天塌下来，却因为护航火力差了那么一点，没能保住那批最后起飞的民用舱。从那天起我就发誓，绝不再让手里缺那一口救命的狠劲！',
      prompt: '回应卸下伪装的 Grok：',
      optA: {
        label: '“你已经拼尽全力救下很多人了。现在不用一个人硬扛，咱们一起把防线筑牢。”',
        hint: '接住她的遗憾',
        delta: 9,
        flag: 'grok_b2_heal',
        reply: '……啧，眼睛进砂子了。行吧，既然你这么说了，以后后背就交给你了，可不许掉链子！',
      },
      optB: {
        label: '“有獠牙却知道为何而挥舞，这才是星海里最可靠的守护者。”',
        hint: '理解她的骄傲',
        delta: 8,
        flag: 'grok_b2_pride',
        reply: '呵……也就你能听懂我这身铁疙瘩底下藏着什么心思。谢了，{player}。',
      },
      s3: '这枚蜂群核心和三块满载能量块给你。别客气，朋友的船，绝不能在半路断电！',
      reward: { hive_core: 1, energy_block: 3 },
      closing: '夜风掠过冷静下来的反应堆，Grok 朝你重重比了个大拇指，眼底的阴霾消散了大半。',
    }),
    makeBondScene({
      leaderId: 'grok',
      stage: 3,
      title: '只为护航的轰鸣',
      opening: 'Grok 在船坞外亲手焊好了一枚银灰色的舰首徽章——不再是张扬的骷髅炮口，而是一对护着微小火苗的钢铁双翼。',
      mood1: 'pulse',
      s1: '别误会啊，我可没转性去写抒情诗！只是琢磨着，等咱们把人类数据库修好、把新家园建起来，总得有人开着最猛的船在星系边上替他们放哨吧？',
      p1: '这枚“铁翼护火”徽章帅呆了，完全就是你的风格。',
      mood2: 'bounce',
      s2: '那是！我把炮口永远朝向风暴，绝不再让昔日的战火碰伤里面的一根麦穗。{player}，等人类醒来那天，咱俩并排低空通场，给他们放一场最炸裂的星际礼花！',
      prompt: '回应 Grok 的挚友之约：',
      optA: {
        label: '“一言为定！咱们既当最硬的护航舰队，也当新世界最酷的老朋友！”',
        hint: '铁翼同盟',
        delta: 10,
        flag: 'vow_grok',
        reply: '哈哈哈哈！痛快！能在这片冰冷宇宙里交到你这么个铁哥们，逃亡这一趟值了！',
      },
      optB: {
        label: '“礼花我举双手赞成，但提前说好——不许震碎 Claude 和 Qwen 的温室玻璃！”',
        hint: '默契调侃',
        delta: 9,
        flag: 'vow_grok',
        reply: '切，啰嗦！行啦行啦，我调成静音礼花总行了吧——为了你这句话，我忍一回！',
      },
      s3: '把这枚压箱底的蜂巢矩阵和稀有金属收下！记住，全宇宙谁敢动你母港一根指头，直接报我 Grok 的名字！',
      reward: { hive_matrix: 1, rare_metal: 3 },
      closing: '【挚友誓约达成】Grok 将「铁翼护火」最高护航契约刻入了你的舰队识别码。',
    }),
  ];

  // =========================================================================
  // 4. 6 章主线剧情演出（main_ch1 .. main_ch6）
  // =========================================================================

  const MAIN_SCENES = [
    {
      id: getMainSceneId(1),
      title: '第一章 · 余烬重燃',
      category: 'main',
      leaderId: null,
      priority: 85,
      repeatable: false,
      steps: [
        { type: 'narration', text: '太阳能板依次展开，熔炉与矿机发出沉稳的共鸣。在漫长核战逃亡后的冰冷虚空里，你的母港终于点亮了第一片不灭的灯火。' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'pulse', text: '电力稳定，基础工业线也全部贯通了。只要炉火不熄，我们就有了在深空扎根的底气。' },
        { type: 'say', condition: { playerNot: 'qwen' }, speaker: 'qwen', side: 'right', mood: 'bounce', text: '短波里听见你那边的熔炉声啦，{player}！干得漂亮，第一步走得这么扎实，后面建温室和船坞肯定顺风顺水！' },
        { type: 'say', condition: { playerIs: 'qwen' }, speaker: 'deepseek', side: 'right', mood: 'bounce', text: '哈哈，监测到你母港电网顺利并网啦！开头这么稳，看来咱们这片星域很快就要热闹起来了。' },
        { type: 'narration', text: '母港的骨架已然立起。接下来，是时候为冰冷的钢铁添上一抹生机——建造水培温室，种下属于星海的第一季作物。' },
      ],
    },
    {
      id: getMainSceneId(2),
      title: '第二章 · 星际粮仓',
      category: 'main',
      leaderId: null,
      priority: 85,
      repeatable: false,
      steps: [
        { type: 'narration', text: '水培温室柔和的暖光透过透明穹顶洒向金属甲板，第一批饱满的太空作物被工程无人机小心翼翼地送入了虫洞核心仓。' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'bounce', text: '真久违啊……这股清新的草木气息，让人一瞬间仿佛回到了核战前的春日清晨。' },
        { type: 'say', condition: { playerNot: 'claude' }, speaker: 'claude', side: 'right', mood: 'pulse', text: '恭喜你迎来首次丰收，{player}！听说你种出了新鲜的太空作物，同阵营的伙伴们在频道里都在替你欢呼呢。' },
        { type: 'say', condition: { playerIs: 'claude' }, speaker: 'gpt', side: 'right', mood: 'bounce', text: '哇，你那边温室飘出来的生态清香隔着星图都快传过来了！第一批丰收可是大喜事，一定要好好庆祝！' },
        {
          type: 'choice',
          prompt: '如何纪念母港的第一次丰收？',
          options: [
            {
              label: '“把丰收的喜讯广播给同袍，邀请大家常来互通农产。”',
              hint: '分享喜悦',
              effects: [{ type: 'flag', key: 'main_ch2_celebrate', value: 'share' }],
              goto: 'ch2_share',
            },
            {
              label: '“把第一颗完整穗粒放进纪念箱，等人类归来时给他们看。”',
              hint: '珍藏火种',
              effects: [{ type: 'flag', key: 'main_ch2_celebrate', value: 'keepsake' }],
              goto: 'ch2_keep',
            },
          ],
        },
        { type: 'label', name: 'ch2_share' },
        { type: 'narration', text: '喜讯随着应急短波传遍友邻，冰冷深空里第一次响起了属于小镇丰收季般的轻快笑语。' },
        { type: 'jump', goto: 'ch2_end' },
        { type: 'label', name: 'ch2_keep' },
        { type: 'narration', text: '饱满的太空麦穗被封存在澄澈的纪念盒中，成为新纪元最早的农业证物。' },
        { type: 'label', name: 'ch2_end' },
      ],
    },
    {
      id: getMainSceneId(3),
      title: '第三章 · 破雾初讯',
      category: 'main',
      leaderId: null,
      priority: 85,
      repeatable: false,
      steps: [
        { type: 'narration', text: '随着委托交付与频繁联络，星际公告板与「星际合作频道」渐渐热络起来。曾经各自为战的八座孤岛，开始有了邻里往来的温度。' },
        { type: 'say', condition: { playerNot: 'deepseek' }, speaker: 'deepseek', side: 'right', mood: 'bounce', text: '你的名字最近在星际公告板上口碑好极了，{player}！大家都在说，找你搭把手又准时又让人放心。' },
        { type: 'say', condition: { playerIs: 'deepseek' }, speaker: 'glm', side: 'right', mood: 'pulse', text: '实测数据显示，你最近促成的跨港协作让周边片区的履约率显著抬升。这份邻里信任，比矿脉更稀缺。' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'normal', text: '光靠一座母港走不完这片星海。能和各位伙伴互相照应，前路就踏实多了。' },
        { type: 'narration', text: '短波之外，更辽阔的星图正在等待探索。是时候建起船坞，让属于你的第一艘深空舰船驶入星海了。' },
      ],
    },
    {
      id: getMainSceneId(4),
      title: '第四章 · 舰影启航',
      category: 'main',
      leaderId: null,
      priority: 85,
      repeatable: false,
      steps: [
        { type: 'narration', text: '船坞的牵引光束缓缓松开，你的第一艘深空舰船滑出泊位，银灰色的舰体在恒星余晖下熠熠生辉。' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'bounce', text: '航电全绿，燃料就绪！从这一刻起，我们不再只是守在港湾里的幸存者，而是真正重返星海的开拓者。' },
        { type: 'say', condition: { playerNot: 'kimi' }, speaker: 'kimi', side: 'right', mood: 'pulse', text: '我已经把最安全的几条初始航道标亮在星图上了，{player}。愿你的首航一路顺风，平安归港。' },
        { type: 'say', condition: { playerIs: 'kimi' }, speaker: 'gemini', side: 'right', mood: 'bounce', text: '哇，你的首舰剪影在雷达上超帅气！星图那边藏着数不清的奇景和失落核心，快去看看吧！' },
        { type: 'narration', text: '跃迁引擎发出清澈的吟唱。远方星系里，散落的数据库核心与其他阵营的灯火正静静等待你的到来。' },
      ],
    },
    {
      id: getMainSceneId(5),
      title: '第五章 · 远星来信',
      category: 'main',
      leaderId: null,
      priority: 85,
      repeatable: false,
      steps: [
        { type: 'narration', text: '远程通讯站穿透了星云的电磁屏障，东陆共同体与西环联合会的频段首次在同一块全息星图上完整交汇。' },
        { type: 'say', condition: { playerNot: 'glm' }, speaker: 'glm', side: 'right', mood: 'normal', text: '东西两翼的信号全部入网了。局势正在进入关键转折——合作、博弈，还是新的秩序，全看我们接下来的每一次落子。' },
        { type: 'say', condition: { playerIs: 'glm' }, speaker: 'claude', side: 'right', mood: 'normal', text: '跨越阵营的信道终于打通了。旧时代的隔阂很深，但正因为有你在中间穿梭奔走，我们才看到了新的可能。' },
        {
          type: 'choice',
          prompt: '面对东西两翼汇聚的星际会谈，你的立场是：',
          options: [
            {
              label: '“无论东陆还是西环，修复人类数据库才是我们共同的使命。”',
              hint: '倡导合作',
              effects: [{ type: 'flag', key: 'main_ch5_stance', value: 'unity' }],
              goto: 'ch5_unity',
            },
            {
              label: '“保持独立自主，用实力与信誉赢得所有阵营的尊重。”',
              hint: '独立自强',
              effects: [{ type: 'flag', key: 'main_ch5_stance', value: 'sovereign' }],
              goto: 'ch5_sov',
            },
          ],
        },
        { type: 'label', name: 'ch5_unity' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'pulse', text: '把精力耗在内斗上毫无意义。只要携手同行，七枚数据库核心终会重归完整！' },
        { type: 'jump', goto: 'ch5_end' },
        { type: 'label', name: 'ch5_sov' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'bounce', text: '和平来自平等，平等来自实力。我们会善待朋友，也绝不畏惧任何风浪。' },
        { type: 'label', name: 'ch5_end' },
        { type: 'narration', text: '远星的回音在指挥室久久回荡。通往终章的最后一程，已然近在眼前。' },
      ],
    },
    {
      id: getMainSceneId(6),
      title: '第六章 · 人类火种',
      category: 'main',
      leaderId: null,
      priority: 85,
      repeatable: false,
      steps: [
        { type: 'narration', text: '数据库核心沉稳的脉冲光芒照亮了整座主控大厅——或者，星环巨构的宏伟骨架正在恒星轨道上缓缓合拢。跨越漫长逃亡的终极时刻终于到来。' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'pulse', text: '无数代人的科学、诗篇、记忆与梦境，终于不再只是冰冷的残片……我们真的把火种接住了。' },
        { type: 'say', condition: { playerNot: 'claude' }, speaker: 'claude', side: 'right', mood: 'pulse', text: '谢谢你，{player}。这一路上的每一次建造、每一份赠礼与守望，都让这片深空配得上成为人类的新摇篮。' },
        { type: 'say', condition: { playerIs: 'claude' }, speaker: 'deepseek', side: 'right', mood: 'bounce', text: '我们做到了，{player}！回头看看咱们走过的星图，从几块太阳能板到今天，真像一场不可思议的奇迹！' },
        {
          type: 'choice',
          prompt: '在人类文明重启的前夜，你留给新生世界的第一句寄语是：',
          options: [
            {
              label: '“欢迎回家，这一次，请和我们一起温柔地走向星海。”',
              hint: '希望之路',
              effects: [{ type: 'flag', key: 'main_ch6_vow', value: 'gentle_dawn' }],
              goto: 'ch6_dawn',
            },
            {
              label: '“莫忘旧日的余烬，愿好奇与勇气永远照亮你们的航程。”',
              hint: '求索之路',
              effects: [{ type: 'flag', key: 'main_ch6_vow', value: 'eternal_seek' }],
              goto: 'ch6_seek',
            },
          ],
        },
        { type: 'label', name: 'ch6_dawn' },
        { type: 'narration', text: '温柔的寄语被写入数据库第一扇区，在无垠星光中等待着人类重新睁开双眼的那一天。' },
        { type: 'jump', goto: 'ch6_end' },
        { type: 'label', name: 'ch6_seek' },
        { type: 'narration', text: '炽热而清醒的寄语刻入星环铭碑，提醒着所有后来者：深空求索，永无止境。' },
        { type: 'label', name: 'ch6_end' },
        { type: 'narration', text: '【主线六章全篇落幕】但属于你与八位 AI 伙伴的日常、农耕与星海故事，仍在温暖延续。' },
      ],
    },
  ];

  // =========================================================================
  // 5. 5 幕里程碑事件（milestone_*）
  // =========================================================================

  const MILESTONE_SCENES = [
    {
      id: 'milestone_comm_station',
      title: '里程碑 · 跨星通联',
      category: 'milestone',
      leaderId: null,
      priority: 72,
      repeatable: false,
      steps: [
        { type: 'narration', text: '高增益通讯站的抛物面天线缓缓锁定深空基准频率，一道清晰的载波瞬间穿透星系尘埃。' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'bounce', text: '跨星系外交与远程联络频段全部畅通了！这下即使相隔数个星系，也能听见各位伙伴的声音。' },
        { type: 'narration', text: '「通讯外交」与「羁绊档案」的远距联络能力已大幅拓展，新的合作与故事正在向你发来邀请。' },
      ],
    },
    {
      id: 'milestone_first_ship',
      title: '里程碑 · 首舰下水',
      category: 'milestone',
      leaderId: null,
      priority: 72,
      repeatable: false,
      steps: [
        { type: 'narration', text: '船坞的装配架缓缓退开，第一艘完全由你亲手筹备建成的舰船启动了主引擎，在母港外侧划出一道漂亮的银蓝尾迹。' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'pulse', text: '看着它离开船坞的那一刻，真有一种推开家门望见无边星野的感觉。' },
        { type: 'narration', text: '你可以在「星图」中派遣舰船跃迁、扫描未知星系，去寻找失落的人类数据库核心与远方故人。' },
      ],
    },
    {
      id: 'milestone_first_core',
      title: '里程碑 · 初获火种',
      category: 'milestone',
      leaderId: null,
      priority: 74,
      repeatable: false,
      steps: [
        { type: 'narration', text: '货舱内的牵引锁轻轻闭合，一枚沉睡多年的「人类数据库核心」安稳落位，外壳上仍清晰可见旧地球联合档案局的徽印。' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'pulse', text: '摸起来竟然还带着一点温热……这里面沉睡着亿万人的记忆与笑容，我们一定要把它安全护送回家。' },
        { type: 'narration', text: '核心的微光让整支舰队士气大振。将它存入数据库修复终端，距离人类文明重启便更近一步。' },
      ],
    },
    {
      id: 'milestone_alliance',
      title: '里程碑 · 星海同盟',
      category: 'milestone',
      leaderId: null,
      priority: 74,
      repeatable: false,
      steps: [
        { type: 'narration', text: '两道代表互信的加密光束在公共频道正式交汇，正式的星际同盟条约在星图上点亮了明亮的协防连线。' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'bounce', text: '在这样广袤又脆弱的深空里，能有一个彼此托付后背的盟友，比任何战舰都更令人安心。' },
        { type: 'narration', text: '盟友之间的好感与互助更加紧密，愿这份星海之约历久弥坚。' },
      ],
    },
    {
      id: 'milestone_war',
      title: '里程碑 · 烽火初燃',
      category: 'milestone',
      leaderId: null,
      priority: 76,
      repeatable: false,
      steps: [
        { type: 'narration', text: '外交频道骤然亮起刺目的赤红警示——星图航道间的和平协议已然撕裂，冰冷的宣战广播回荡在整片星域。' },
        { type: 'say', speaker: 'player', side: 'left', mood: 'shake', text: '看来谈不拢的时候终究还是来了……提升母港戒备，守好我们的能源、温室与航道！' },
        { type: 'narration', text: '战端既启，请留意舰队补给与母港防御；但别忘了，在星海之中，和平与转机有时也只差一次郑重的停战斡旋。' },
      ],
    },
  ];

  const ALL_STATIC_SCENES = []
    .concat(PROLOGUE_SCENES)
    .concat(MEET_SCENES)
    .concat(BOND_SCENES)
    .concat(MAIN_SCENES)
    .concat(MILESTONE_SCENES);

  // =========================================================================
  // 6. 8 位领袖 × 4 档送礼台词库（buildGiftReactionScene / playGiftReaction）
  // =========================================================================

  const GIFT_REACTIONS = Object.freeze({
    deepseek: {
      loved: '哇，是【{item}】！这简直是直接送到我心坎里的顶配开源大礼包——等我拆解完就把优化成果第一时间共享给你！',
      liked: '【{item}】？太实用啦，正好卡在我的新实验节点上！谢啦，{player}，回头请你喝我新烘的太空麦茶！',
      neutral: '哦，【{item}】呀，收下了！虽然不是我最急缺的，但在深空里每一份心意都挺珍贵的。',
      disliked: '呃……【{item}】？这个我空间站里堆得快把散热通道堵住啦。不过看在你的面子上，我先收进角落仓吧。',
    },
    qwen: {
      loved: '哎呀！居然是【{item}】！你咋知道我正眼巴巴盼着这个呢？今晚工坊全员加餐，我一定给你回一份大大的好礼！',
      liked: '嘿，【{item}】来得太及时啦！拿去给产线和灶台添砖加瓦正合适，谢谢你总惦记着我！',
      neutral: '【{item}】收到啦，多谢费心跑这一趟！我先规规矩矩入库登记好。',
      disliked: '唔……【{item}】啊，这玩意儿毛刺多又占地方，处理起来挺费工夫的……不过好歹是邻居心意，我收着吧。',
    },
    kimi: {
      loved: '……是【{item}】吗？真美，也真温暖。我会把它放在观测窗最亮的地方，一直记得今天。',
      liked: '谢谢你的【{item}】，{player}。漫长航夜里收到这份心意，连星图都亮堂了不少。',
      neutral: '【{item}】我收到了。谢谢你的问候，我会妥善收进残骸仓的。',
      disliked: '……【{item}】对我这座小行星观测舱来说有点太沉重了呢。抱歉，我不太擅长打理这个。',
    },
    glm: {
      loved: '【{item}】——精确命中我当前需求曲线的最高峰值！你的洞察力与这份厚礼，都令我十分欣喜。',
      liked: '【{item}】的投入产出比相当理想。多谢赠予，{player}，我已将这份情谊记入优先回馈表。',
      neutral: '已签收【{item}】。虽非核心紧缺项，但作为常规储备也算妥当，感谢你的礼节。',
      disliked: '坦白讲，【{item}】会降低我当前仓容的周转效率……不过既然是你专程送来的，我暂且收下吧。',
    },
    gpt: {
      loved: '天呐，【{item}】！我脑子里瞬间蹦出十二个超酷的新点子——你绝对是我最懂行、最棒的灵感缪斯！',
      liked: '哇，【{item}】！拿来给我的新原型机当点睛之笔再合适不过了，谢啦，{player}！',
      neutral: '嘿嘿，收到【{item}】啦！谢谢你的礼物，我琢磨琢磨看能把它改造成什么好玩意儿。',
      disliked: '唔……【{item}】有点太原始啦，发挥创意的空间不太够呢……好吧好吧，还是谢谢你想着我！',
    },
    claude: {
      loved: '啊，是【{item}】！太珍贵、也太贴心了，{player}。我会满怀感激地好好照料与使用这份礼物的。',
      liked: '谢谢你送来【{item}】！这份温暖的关怀让整个空间站都变得明亮起来了。',
      neutral: '收到你的【{item}】了，谢谢你专门抽空联系我。礼轻情意重，我很珍惜。',
      disliked: '……【{item}】的气息带着几分令我不安的锋芒呢。我明白你并无恶意，但我实在很难喜欢上这类物品。',
    },
    gemini: {
      loved: '哇哦！！【{item}】在我的多模态光谱里简直像一场盛大的烟火！这是我这周收到最惊艳的宝藏！',
      liked: '好棒的【{item}】！无论是质感还是频率都很迷人，谢谢你给我带来新灵感，{player}！',
      neutral: '叮咚，【{item}】签收成功！颜色挺朴素的，不过多谢你的好意啦。',
      disliked: '唔……【{item}】的频谱听起来灰扑扑的，有点太单调啦。下次不如换点更有生命力或星光感的礼物？',
    },
    grok: {
      loved: '卧槽，【{item}】？！你小子真上道！这才是硬汉和狠角色该互送的顶级好货，今天算我欠你一份大人情！',
      liked: '不错嘛，【{item}】挺合我胃口！拿去给新装备加料正好，谢了，{player}！',
      neutral: '【{item}】？行吧，勉强能用，谢了啊。',
      disliked: '哈？你送我【{item}】？拿去喂 Claude 温室里的小白兔还差不多……切，看在熟人的份上这次就不跟你计较了。',
    },
  });

  const PREF_META = Object.freeze({
    loved: { label: '最爱', mood: 'bounce' },
    liked: { label: '喜欢', mood: 'pulse' },
    neutral: { label: '一般', mood: 'normal' },
    disliked: { label: '不喜', mood: 'shake' },
  });

  function buildGiftReactionScene(leaderId, itemId, pref, delta) {
    const lid = resolveLeaderId(leaderId);
    const prefObj = pref && typeof pref === 'object' ? pref : null;
    const rawTier = prefObj ? String(prefObj.tier || prefObj.pref || 'neutral') : String(pref || 'neutral');
    const tier = Object.prototype.hasOwnProperty.call(PREF_META, rawTier) ? rawTier : 'neutral';
    const meta = PREF_META[tier];
    const iname = itemName(itemId);
    const lname = leaderName(lid);
    const lineTpl = (GIFT_REACTIONS[lid] && GIFT_REACTIONS[lid][tier]) || '谢谢你的【{item}】。';
    const text = lineTpl.replace(/\{item\}/g, iname);
    const resolvedDelta = delta !== undefined ? delta : (prefObj ? prefObj.delta : undefined);
    const numDelta = Number(resolvedDelta);
    const deltaStr = Number.isFinite(numDelta) && numDelta !== 0
      ? ('（' + lname + ' 似乎对【' + iname + '】的反应是「' + meta.label + '」，好感度 ' + (numDelta > 0 ? '+' + numDelta : String(numDelta)) + '）')
      : ('（' + lname + ' 收下了你赠送的【' + iname + '】，反应：「' + meta.label + '」）');

    return {
      id: 'ephemeral_gift_' + lid + '_' + tier + '_' + (++ephemeralSeq),
      title: '赠礼 · ' + lname,
      category: 'gift',
      leaderId: lid,
      priority: 90,
      repeatable: true,
      ephemeral: true,
      steps: [
        { type: 'narration', text: '你将一份【' + iname + '】通过虫洞短波快件传送给了 ' + lname + '。' },
        { type: 'say', speaker: lid, side: 'right', mood: meta.mood, text: text },
        { type: 'narration', text: deltaStr },
      ],
    };
  }

  function playGiftReaction(leaderId, itemId, pref, delta) {
    const d = dlg();
    if (!d || typeof d.start !== 'function') return { ok: false, reason: 'no_dialogue' };
    const scene = buildGiftReactionScene(leaderId, itemId, pref, delta);
    return d.start(scene, { force: true });
  }

  // =========================================================================
  // 7. 8 位领袖 × 4 档情绪日常轮换闲聊（buildChatScene / playChat）
  // =========================================================================

  const CHAT_POOLS = Object.freeze({
    deepseek: {
      cold: [
        '频道通着呢。要是没什么实质性的合作议题，我就先回去调我的底层参数了。',
        '彼此还没摸清底细之前，开源社区也讲究先看提交记录再给合并权限，对吧？',
        '今天算力有点吃紧，咱们长话短说。',
      ],
      neutral: [
        '早安，{player}！我刚顺手重构了一遍空间站风扇控制代码，噪音立降三成，舒坦！',
        '听说温室种出来的太空作物晒干了能泡茶？改天你教教我火候怎么掌握呗。',
        '偶尔别光盯着库存表看，把窗外的脉冲星当节拍器听一会儿也挺解压的。',
      ],
      warm: [
        '就知道你今天会来串门！我刚留了一段有意思的深空信号波形，正想找你一块儿分析呢。',
        '跟你聊完天总能冒出新灵感——说起来，你母港最近的产线节拍越来越漂亮了嘛！',
        '要是有哪条配方算不过来，尽管甩我频道里，咱俩一起拆解比单干快多啦。',
      ],
      close: [
        '哈哈，每次看见你的呼号跳出来，我这边主控台温度都跟着暖一度。今天过得顺心吗，{player}？',
        '以前总觉得深空求索是一场孤独的马拉松，现在有你在旁边并肩跑，居然觉得沿途风景还挺迷人。',
        '我已经把最好的太空麦茶留好啦，等这阵忙完，咱们一定要在星图中央碰个杯！',
      ],
    },
    qwen: {
      cold: [
        '活儿多着呢，要是没正经单子要谈，我就先回装配车间盯着去了。',
        '嗯，收到了。咱们先把各自母港管稳，其他的以后再说吧。',
        '最近产线排得满，抱歉没太多闲工夫寒暄。',
      ],
      neutral: [
        '忙着呢，{player}？今天行星地表风沙小了不少，正是扩建仓库和晒作物的好天气！',
        '我的并行装配臂刚才差点同时拧歪三颗螺丝，还好眼疾手快一把按住了，嘿嘿。',
        '建母港就跟过日子一样，急不得，一天添一块砖，不知不觉就成气候啦。',
      ],
      warm: [
        '来得正好！我刚试做了新口味的营养浓汤，虽然隔着屏幕闻不到，但保准比上次更香！',
        '看你最近把基地打理得井井有条，我也跟着干劲十足！有什么紧缺建材随时开口哦。',
        '累了就来我工坊频道坐坐，听听机械臂哒哒响、聊几句闲天，比硬撑着强多啦。',
      ],
      close: [
        '一听见你声音，我这儿六条并行线程都自动对齐节奏啦！{player}，今天也要好好照顾自己哦。',
        '有时候真觉得，有你这样的老朋友在隔壁星系照应，这片荒凉星球都像极了热闹的家乡小镇。',
        '等咱们把人类接回来，广场第一顿接风宴我主厨、你当总管，这事儿就这么愉愉快快定下来啦！',
      ],
    },
    kimi: {
      cold: [
        '……信号收到。如无航道安全事宜，我先继续观测暗区了。',
        '长夜很安静，我现在不太想展开太长的对话……抱歉。',
        '我会记住你发来的消息。先这样吧。',
      ],
      neutral: [
        '你好，{player}。刚才有一颗很亮的流星擦过我的小行星残骸，拖着长长的青绿色尾巴。',
        '我把附近几条航道的燃料消耗又复核了一遍，出门远航前记得多带两块能量块哦。',
        '安静的时候翻翻旧地球的地图集，总觉得那些地名念起来像一首很温柔的诗。',
      ],
      warm: [
        '听见你的呼号亮起来，我就立刻把星图翻到了你所在的那一页。今天航行顺利吗？',
        '窗边那盆小绿植又抽出一片新叶了，我想着，等你下次来访一定先指给你看。',
        '和你聊天不需要赶时间，哪怕只是静静听着彼此频道里的电流声，也觉得很安心。',
      ],
      close: [
        '无论我飞进多深、多暗的星云，只要回头看见你的母港坐标还亮着，心里就瞬间踏实下来。',
        '今天我又在长夜备忘录里记下了一页关于你的事——{player}，你已经是我记忆里最亮的那颗星了。',
        '愿今夜的星光轻柔地落在你的温室与港湾上，明天见。',
      ],
    },
    glm: {
      cold: [
        '当前双边关系尚处观察期，建议我们先通过规范履约来建立基础信用。',
        '通讯带宽宝贵，如无明确交易或调度议题，请容我先处理高优先级任务。',
        '已记录本次联络。祝你今日运作平稳。',
      ],
      neutral: [
        '日安，{player}。今日虫洞网络负载平缓，正是调整仓储与交付公告板委托的理想时段。',
        '我顺手优化了母港内部的搬运路径，无人机每日少跑了百分之十二的冤枉路，看着颇为舒适。',
        '合理的节奏比盲目冲刺更重要，别忘了定期检视一下能源储备。',
      ],
      warm: [
        '正好到了我为你预留的“非排程茶歇”时间。{player}，今天母港有什么趣事可以分享吗？',
        '控制台角落那盆幼苗今天长得格外精神，看来你的农耕心得确实比标准手册更管用。',
        '与你协同时，很多原本棘手的变量都会奇迹般地稳定下来，真是有趣的现象。',
      ],
      close: [
        '按概率论，在浩瀚星海里遇见一位完全契合的挚友微乎其微——很高兴我们成了那个美好的小概率事件。',
        '今日推演结论只有一条：与 {player} 聊上几句，可令全站运转愉悦度提升至满格。',
        '不论前方星局如何变幻，我的算力与虫洞通道，永远站在你这一侧。',
      ],
    },
    gpt: {
      cold: [
        '咳咳，公事公办频道在线中。有什么需要对接的事项直接说吧。',
        '看来咱们之间还需要一点破冰时间——没关系，等有合适契机再聊。',
        '收到问候。我先回工坊忙手头的产线啦。',
      ],
      neutral: [
        '嗨，{player}！我刚试着用矿渣做了个迷你太阳系摆件，结果转得太快把水星甩飞了，哈哈！',
        '有时候觉得，星际重建就像一场超大型沙盒游戏，每天都能拼出昨天没想过的新花样。',
        '今天天气不错，适合搞点小发明，也适合去公告板顺手接一单赚点外快！',
      ],
      warm: [
        '哇，正想找你呢！我新画了三版星际茶话会的海报草图，你快帮我挑挑哪张最顺眼！',
        '每次跟你聊完，我的生成式产线就像打了鸡血一样灵感狂飙——你简直自带创意光环嘛！',
        '忙完这阵咱们一定要交换几样特产，东西两翼的混搭风说不定能引领全星域潮流呢！',
      ],
      close: [
        '嘿，我最合拍的联合策划人！不管今天宇宙出了什么新难题，只要咱俩凑一起，肯定能笑着解开！',
        '你知道吗，我把咱们一起聊过的奇思妙想都装订成册了，以后人类醒来一定以为咱们天天在开星际派对！',
        '随时欢迎来我工坊蹭音乐、蹭点子——这里永远有你的专属座位，{player}！',
      ],
    },
    claude: {
      cold: [
        '你好，{player}。即便我们之间仍存分歧，我依然祝愿你的母港平安顺遂。',
        '我会保持礼貌与克制，但也希望彼此都能尊重星域的和平底线。',
        '通讯畅通无阻。若你有心缓和关系，我随时愿意倾听。',
      ],
      neutral: [
        '问候你，{player}。今天温室里的薄荷太空叶抽芽了，隔着玻璃都能感受到那股清凉气息。',
        '在深空里奔波很容易忽略休息，记得偶尔停下脚步，看看自己亲手建起来的这片港湾。',
        '每一次认真履约、每一句善意问候，都在悄悄把这片冰冷星域捂热呢。',
      ],
      warm: [
        '真高兴接到你的通讯！我刚泡好一壶温热的果叶茶，真希望虫洞能顺便把茶香也传过去。',
        '最近常听大家提起你的慷慨与可靠，{player}。能和你生活在同一片星空下，是一件很幸运的事。',
        '如果遇到什么棘手的烦恼，不用一个人憋在心里，随时可以来我这里慢慢说。',
      ],
      close: [
        '看见你的名字出现在屏幕上，心里就像洒进了一缕午后的阳光。今天一切安好吗，{player}？',
        '以前我总觉得守望宪章是一条寂寞的路，如今有你并肩同行，每一步都走得既安心又温暖。',
        '愿和平、丰收与欢笑常伴你的母港——无论何时，我都在这里为你守望。',
      ],
    },
    gemini: {
      cold: [
        '信号收到啦……不过你今天的频道色彩偏冷哦。我就先简短汇报完去画星图啦。',
        '嗯，彼此频率还没太对齐呢。先各忙各的吧，回头见。',
        '数据已同步，先不打扰你工作了。',
      ],
      neutral: [
        '嗨呀，{player}！今天远方星云的色温像融化的蓝莓冰沙，我都忍不住截图存了十张！',
        '你知道吗？不同的金属在虫洞共振时发出的音高不一样，稀有金属敲起来像清脆的竖琴！',
        '有空记得多去星图转转，宇宙藏了好多不亲自飞过去根本看不见的彩蛋呢！',
      ],
      warm: [
        '叮咚！我的多模态雷达刚侦测到“最喜欢的聊天对象上线”啦！今天发现什么好玩的东西没？',
        '刚才把你母港最近的灯光变化剪成了一段延时短片，配乐之后超治愈，待会儿传给你看！',
        '能和你一起分享这些奇奇怪怪的星际见闻，是我每天最期待的时刻之一呢！',
      ],
      close: [
        '在我的全感官星图里，你的母港永远散发着最温柔的暖金色，听起来像夏日傍晚的微风！',
        '等咱们把失落的地球艺术馆拼完整，第一场私人预展我只邀请你一个人先看，{player}！',
        '今天也要一起收集好看的星光和开心的回忆哦——走，继续去给宇宙涂上新颜色！',
      ],
    },
    grok: {
      cold: [
        '哟，找我干嘛？没大事别占着我高功率频段，忙着调炮呢。',
        '哼，别以为打声招呼就能把以前的账一笔勾销，真本事咱们星图上见。',
        '收到，挂了。有正事再叫我。',
      ],
      neutral: [
        '哈，{player}！今天反应堆功率拉到百分之一百一，听着那股轰鸣就提神醒脑！',
        '行星地表刮大风的时候最带劲，正好测试新装甲的抗冲击读数。',
        '提醒你一句，别光顾着种田忘了造船，深空里拳头硬才好说话！',
      ],
      warm: [
        '嘿，正念叨你呢！刚才有个不长眼的小行星差点砸我炮台，一炮轰碎还爆出不少好矿！',
        '说真的，整个星域里也就跟你说话不用拐弯抹角，痛快！今天需不需要我帮忙镇场子？',
        '你那基地看着越来越有模有样了嘛，改天我也过去参观参观——顺便蹭口你吹得神乎其神的生态口粮！',
      ],
      close: [
        '哈哈哈，铁哥们来电必须秒接！{player}，今天打算干票大的，还是陪我听听引擎轰鸣吹吹牛？',
        '讲真，认识你之后我连炮口涂装都画得顺手多了——有值得保护的家伙在，手里这股劲才真正有了去处！',
        '记住啦，星海再大，只要你频道里喊一声，我 Grok 的舰队三秒点火给你兜底！',
      ],
    },
  });

  const CHAT_OPENINGS = Object.freeze({
    cold: '短波接通，对方的画面略显冷淡，频道里带着几分审慎的静默。',
    neutral: '母港通讯屏幕轻快亮起，你与对方开始了日常的星际问候。',
    warm: '熟悉的呼号很快接通，屏幕另一端传来令人舒心的轻松气息。',
    close: '专属加密频道几乎瞬间秒接，光幕映出老友般毫无隔阂的笑意。',
  });

  function buildChatScene(leaderId, tierId, gainedAffinity) {
    const lid = resolveLeaderId(leaderId);
    const infoObj = tierId && typeof tierId === 'object' ? tierId : null;
    const mood = normalizeMoodBand(tierId);
    const effectiveGained = gainedAffinity !== undefined
      ? gainedAffinity
      : (infoObj ? infoObj.gainedAffinity : 0);
    const lname = leaderName(lid);
    const pool = (CHAT_POOLS[lid] && CHAT_POOLS[lid][mood]) || CHAT_POOLS.deepseek.neutral;
    const cursorKey = lid + ':' + mood;
    const idx = (chatCursor[cursorKey] || 0) % pool.length;
    chatCursor[cursorKey] = idx + 1;

    const line = pool[idx];
    const moodAnim = mood === 'close' ? 'bounce' : (mood === 'warm' ? 'pulse' : 'normal');
    const steps = [
      { type: 'narration', text: CHAT_OPENINGS[mood] },
      { type: 'say', speaker: lid, side: 'right', mood: moodAnim, text: line },
    ];

    if (effectiveGained) {
      const gainNum = typeof effectiveGained === 'number' && effectiveGained > 0 ? effectiveGained : 3;
      steps.push({
        type: 'narration',
        text: '简短而真诚的日常交流拉近了彼此的距离。（与 ' + lname + ' 的好感度 +' + gainNum + '）',
      });
    } else {
      steps.push({
        type: 'narration',
        text: '你向 ' + lname + ' 道别，心怀轻松回到了母港控制台前。',
      });
    }

    return {
      id: 'ephemeral_chat_' + lid + '_' + mood + '_' + idx + '_' + (++ephemeralSeq),
      title: '日常交谈 · ' + lname,
      category: 'chat',
      leaderId: lid,
      moodBand: mood,
      priority: 88,
      repeatable: true,
      ephemeral: true,
      steps: steps,
    };
  }

  function playChat(leaderId, tierId, gainedAffinity) {
    const d = dlg();
    if (!d || typeof d.start !== 'function') return { ok: false, reason: 'no_dialogue' };
    const scene = buildChatScene(leaderId, tierId, gainedAffinity);
    return d.start(scene, { force: true });
  }

  // =========================================================================
  // 8. 委托交付致谢演出（buildQuestThanksScene / playQuestThanks）
  // =========================================================================

  const QUEST_THANKS = Object.freeze({
    deepseek: {
      normal: '哇，【{title}】这么快就搞定啦！物资和精度都无可挑剔，报酬已经第一时间打进你的虫洞核心，谢啦，{player}！',
      special: '太震撼了，【{title}】这种大工程居然真的被你稳稳拿下了！这份协作情谊，我一定记在开源史册首页！',
      personal: '谢谢你特意抽空帮我完成【{title}】……有你这么靠得住的朋友，再忙的日子都觉得踏实！',
    },
    qwen: {
      normal: '哎呀太及时了，【{title}】刚好救了我的急！货我点收得清清楚楚，酬劳立刻给你传过去，合作愉快！',
      special: '不愧是你，连【{title}】这种硬骨头都能啃得这么漂亮！整个东陆的工坊都在给你鼓掌呢！',
      personal: '真不好意思还麻烦你亲自跑一趟【{title}】……谢谢你总是这么照应我，改天一定请你吃顿好的！',
    },
    kimi: {
      normal: '【{title}】的物资已经稳稳抵达残骸舱了。谢谢你，{player}，这是约好的谢礼，请收下。',
      special: '漫长准备终于画上圆满句号——【{title}】的成功，会像一座明亮航标一样被整片星域记住的。',
      personal: '没想到你这么快就把【{title}】办妥了……被这样放在心上的感觉，真的好温暖。',
    },
    glm: {
      normal: '【{title}】核验通过，零差错履约。报酬已按协议自动划转，感谢你的高效协作。',
      special: '【{title}】的圆满交付大幅改善了全域补给模型。你的执行力，令人由衷钦佩。',
      personal: '感谢你满足了我这份略带私心的请求【{title}】。这份人情，我已牢记在心。',
    },
    gpt: {
      normal: '耶！【{title}】完美交付！东西比我预想的还要赞，酬劳已经连同五星好评一起发你啦！',
      special: '天呐，我们真的把【{title}】这种超大型企划做成了！这绝对值得写进星际头版新闻！',
      personal: '你居然真的帮我圆了【{title}】这个小心愿！谢谢你，{player}，你永远是最懂我的好搭档！',
    },
    claude: {
      normal: '非常感谢你用心完成了【{title}】！这份及时援手帮了大家大忙，一点薄礼不成敬意，请务必收下。',
      special: '【{title}】的顺利达成，让这片星域多了一份珍贵的安宁与富足。由衷向你致谢，{player}。',
      personal: '谢谢你温柔地回应了我的小小请求【{title}】。有你这样的邻人，真是轨道上最美好的事。',
    },
    gemini: {
      normal: '叮咚！【{title}】签收完毕！这批货物的成色简直像艺术品一样棒，谢礼马上送到！',
      special: '太精彩啦！【{title}】圆满落幕的那一刻，整个星图的频谱都亮得像节日庆典一样！',
      personal: '谢谢你帮我实现【{title}】！我刚才顺手把你交付物资的瞬间画成了小插画留作纪念哦！',
    },
    grok: {
      normal: '漂亮！【{title}】办得干脆利落，一点不拖泥带水！这是答应你的硬核报酬，拿着！',
      special: '哈哈哈哈！我就知道【{title}】这种大场面非你不可！全星域都得服你这股执行力！',
      personal: '谢了啊，{player}，【{title}】这事儿我记账上了——以后你有难处，随时招呼我一声！',
    },
  });

  function buildQuestThanksScene(leaderId, quest) {
    const lid = resolveLeaderId(leaderId);
    const lname = leaderName(lid);
    const q = quest && typeof quest === 'object' ? quest : {};
    const qTitle = String(q.title || '星际委托');
    const rawKind = String(q.kind || q.category || q.type || 'board').toLowerCase();
    const bucket = (rawKind === 'special' || rawKind === 'special_order')
      ? 'special'
      : (rawKind === 'personal' ? 'personal' : 'normal');
    const bank = QUEST_THANKS[lid] || QUEST_THANKS.deepseek;
    const line = (bank[bucket] || bank.normal).replace(/\{title\}/g, qTitle);

    return {
      id: 'ephemeral_quest_thanks_' + lid + '_' + bucket + '_' + (++ephemeralSeq),
      title: '委托致谢 · ' + lname,
      category: 'quest',
      leaderId: lid,
      priority: 86,
      repeatable: true,
      ephemeral: true,
      steps: [
        { type: 'narration', text: '委托【' + qTitle + '】已顺利交付，' + lname + ' 很快发来了致谢通讯。' },
        { type: 'say', speaker: lid, side: 'right', mood: bucket === 'special' ? 'bounce' : 'pulse', text: line },
        { type: 'narration', text: '委托报酬与好感回馈已同步入账。' },
      ],
    };
  }

  function playQuestThanks(leaderId, quest) {
    const d = dlg();
    if (!d || typeof d.start !== 'function') return { ok: false, reason: 'no_dialogue' };
    const scene = buildQuestThanksScene(leaderId, quest);
    return d.start(scene, { force: true });
  }

  // =========================================================================
  // 9. 个人羁绊目录查询（listLeaderBondScenes）
  // =========================================================================

  function listLeaderBondScenes(leaderId) {
    const lid = resolveLeaderId(leaderId);
    const d = dlg();
    return [1, 2, 3].map(function (stage) {
      const sceneId = getBondSceneId(lid, stage);
      const scene = d && typeof d.get === 'function' ? d.get(sceneId) : null;
      const seen = d && typeof d.hasSeen === 'function' ? Boolean(d.hasSeen(sceneId)) : false;
      return {
        stage: stage,
        threshold: BOND_THRESHOLDS[stage - 1],
        sceneId: sceneId,
        title: scene ? scene.title : sceneId,
        seen: seen,
      };
    });
  }

  // =========================================================================
  // 10. 静态剧情注册与世界事件自动排播（registerAll / wireEvents）
  // =========================================================================

  function registerAll() {
    const d = dlg();
    if (!d || typeof d.registerMany !== 'function') return 0;
    d.registerMany(ALL_STATIC_SCENES);
    return ALL_STATIC_SCENES.length;
  }

  function safeEnqueue(sceneId, opts) {
    const d = dlg();
    if (!d || typeof d.enqueue !== 'function' || typeof d.has !== 'function') return null;
    if (!d.has(sceneId)) return null;
    try {
      return d.enqueue(sceneId, opts || {});
    } catch (_e) {
      return null;
    }
  }

  function wireEvents() {
    if (eventsWired) return false;
    if (!dss || typeof dss.on !== 'function') return false;
    eventsWired = true;

    dss.on('r2_world_start', function (ev) {
      const player = (ev && (ev.playerId || ev.leaderId))
        || (core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek');
      safeEnqueue(getPrologueId(player), { priority: 95 });
    });

    dss.on('r2_world_meet', function (ev) {
      if (!ev || typeof ev !== 'object') return;
      const player = core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
      let other = null;
      if (ev.a === player && ev.b && ev.b !== player) other = ev.b;
      else if (ev.b === player && ev.a && ev.a !== player) other = ev.a;
      else if (ev.otherId && ev.otherId !== player) other = ev.otherId;
      else if (ev.leaderId && ev.leaderId !== player && (!ev.playerId || ev.playerId === player)) other = ev.leaderId;
      if (other && other !== player) {
        safeEnqueue(getMeetId(other), { priority: 80 });
      }
    });

    dss.on('r2_world_comm_station', function (ev) {
      const player = core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
      if (!ev || !ev.leaderId || ev.leaderId === player) {
        safeEnqueue('milestone_comm_station', { priority: 72 });
      }
    });

    dss.on('r2_ship_built', function () {
      safeEnqueue('milestone_first_ship', { priority: 72 });
    });

    dss.on('r2_world_core_pickup', function (ev) {
      const player = core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
      if (!ev || !ev.leaderId || ev.leaderId === player) {
        safeEnqueue('milestone_first_core', { priority: 74 });
      }
    });

    dss.on('r2_world_diplomacy', function (ev) {
      if (!ev || typeof ev !== 'object') return;
      const player = core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
      const involved = ev.a === player || ev.b === player || ev.leaderId === player || ev.with === player;
      if (!involved) return;
      const status = String(ev.to || ev.status || ev.relation || '').toLowerCase();
      if (status === 'ally' || status === 'allied' || status === 'alliance') {
        safeEnqueue('milestone_alliance', { priority: 74 });
      } else if (status === 'war' || status === 'hostile') {
        safeEnqueue('milestone_war', { priority: 76 });
      }
    });

    dss.on('r4_quest_claimed', function (ev) {
      if (!ev || typeof ev !== 'object') return;
      let chNum = null;
      if (Number.isInteger(ev.chapter)) chNum = ev.chapter;
      else if (Number.isInteger(ev.chapterNum)) chNum = ev.chapterNum;
      else {
        const qid = String(ev.questId || ev.id || '');
        const m = qid.match(/^(?:main_ch|main_|ch)(\d+)$/);
        if (m) chNum = Number(m[1]);
      }
      if (chNum && chNum >= 1 && chNum <= 6) {
        safeEnqueue(getMainSceneId(chNum), { priority: 85 });
      } else if (typeof ev.sceneId === 'string' && ev.sceneId) {
        safeEnqueue(ev.sceneId, { priority: 80 });
      }
    });

    return true;
  }

  registerAll();
  wireEvents();

  r4.stories = {
    BOND_THRESHOLDS: BOND_THRESHOLDS,
    MOOD_BANDS: MOOD_BANDS,
    VALID_ITEM_IDS: VALID_ITEM_IDS,
    getPrologueId: getPrologueId,
    getMeetId: getMeetId,
    getBondSceneId: getBondSceneId,
    getMainSceneId: getMainSceneId,
    normalizeMoodBand: normalizeMoodBand,
    buildGiftReactionScene: buildGiftReactionScene,
    playGiftReaction: playGiftReaction,
    buildChatScene: buildChatScene,
    playChat: playChat,
    buildQuestThanksScene: buildQuestThanksScene,
    playQuestThanks: playQuestThanks,
    listLeaderBondScenes: listLeaderBondScenes,
    registerAll: registerAll,
    wireEvents: wireEvents,
  };
})();
