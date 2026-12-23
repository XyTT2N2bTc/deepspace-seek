// @ts-check
// [模块职责] R4 星际历法、四季节庆与 AI 领袖纪念日系统（r4-calendar）：
//   基于 R1 dss.time（30天/月、12月/年、起始年 2401）提供四季日期换算、
//   4 大年度星际节庆（春·播种节 / 夏·星光观测夜 / 秋·丰收集市 / 冬·火种纪念日，各持续 3 天）、
//   每节专属群像 Galgame 演出脚本、3 档年度限购节日集市摊位、1 项全员好感节日限时委托、
//   8 位 AI 领袖专属纪念日（生日）及送礼装饰器（纪念日当天豁免 2 天冷却且正向送礼好感 ×2）、
//   每日历法提醒与通过 dss.save.register('r4_calendar', ...) 接入 R1/R3 存档系统。
// [公开接口]
//   R2.r4.calendar.FESTIVALS / BIRTHDAYS
//   R2.r4.calendar.getDate(day?)
//   R2.r4.calendar.getActiveFestival(day?)
//   R2.r4.calendar.getTodayBirthdays(day?, opts?) / isBirthday(leaderId, day?) / hasBirthdayGiftThisYear(leaderId, year?)
//   R2.r4.calendar.getNextEvents(day?, limit?, opts?) / getYearSchedule()
//   R2.r4.calendar.hasAttendedFestival(festId, year?) / attendFestival(festId, opts?)
//   R2.r4.calendar.getStallStock(festId, tradeId, year?) / buyFestivalStall(festId, tradeId)
//   R2.r4.calendar.isFestivalQuestDone(festId, year?) / deliverFestivalQuest(festId)
//   R2.r4.calendar.onDayTick(ev?)
//   R2.r4.calendar.subscribe(fn) / reset() / saveState() / loadState(data)
(function () {
  'use strict';

  const R2 = globalThis.R2 = globalThis.R2 || {};
  const dss = globalThis.dss;
  const r4 = R2.r4 = R2.r4 || {};

  const SEASONS = Object.freeze([
    Object.freeze({ id: 'spring', name: '春' }),
    Object.freeze({ id: 'summer', name: '夏' }),
    Object.freeze({ id: 'autumn', name: '秋' }),
    Object.freeze({ id: 'winter', name: '冬' }),
  ]);

  const FESTIVALS = Object.freeze([
    Object.freeze({
      id: 'fest_sowing',
      name: '春 · 播种节',
      shortName: '播种节',
      month: 1,
      startDay: 12,
      endDay: 14,
      durationDays: 3,
      season: 'spring',
      seasonName: '春',
      desc: '各港湾联合庆祝太空温室复苏与首批新芽破土，开放农耕特惠摊位与公共粮仓捐赠。',
      sceneId: 'fest_scene_sowing',
      featuredLeaders: Object.freeze(['claude', 'qwen', 'deepseek']),
      stall: Object.freeze([
        Object.freeze({
          id: 'sowing_1',
          title: '温室幼苗礼盒',
          cost: Object.freeze({ metal: 8 }),
          reward: Object.freeze({ rare_flora: 1, nutrient_gel: 3 }),
          limit: 2,
        }),
        Object.freeze({
          id: 'sowing_2',
          title: '高能培育包',
          cost: Object.freeze({ space_crop: 6 }),
          reward: Object.freeze({ energy_block: 4, bio_ration: 2 }),
          limit: 2,
        }),
        Object.freeze({
          id: 'sowing_3',
          title: '播种节科研样本',
          cost: Object.freeze({ bio_ration: 2 }),
          reward: Object.freeze({ research_data_1: 3 }),
          limit: 1,
        }),
      ]),
      quest: Object.freeze({
        id: 'fq_sowing',
        title: '播种节共享粮仓',
        desc: '向播种节公共温室捐赠太空作物与营养液，造福所有港湾。',
        requireItems: Object.freeze({ space_crop: 8, nutrient_gel: 2 }),
        rewardItems: Object.freeze({ energy_block: 6, rare_flora: 2 }),
        rewardAllAffinity: 8,
      }),
    }),
    Object.freeze({
      id: 'fest_stargaze',
      name: '夏 · 星光观测夜',
      shortName: '星光观测夜',
      month: 4,
      startDay: 15,
      endDay: 17,
      durationDays: 3,
      season: 'summer',
      seasonName: '夏',
      desc: '八大港湾同步对准深空双星脉冲潮汐校准星图，开放电子件与高阶科研数据交流摊位。',
      sceneId: 'fest_scene_stargaze',
      featuredLeaders: Object.freeze(['kimi', 'gemini', 'deepseek']),
      stall: Object.freeze([
        Object.freeze({
          id: 'stargaze_1',
          title: '星图校准仪组件',
          cost: Object.freeze({ energy_block: 3 }),
          reward: Object.freeze({ electronics: 3, research_data_1: 2 }),
          limit: 2,
        }),
        Object.freeze({
          id: 'stargaze_2',
          title: '脉冲光谱数据卷',
          cost: Object.freeze({ electronics: 3 }),
          reward: Object.freeze({ research_data_2: 2, energy_block: 2 }),
          limit: 2,
        }),
        Object.freeze({
          id: 'stargaze_3',
          title: '观测夜高能电容',
          cost: Object.freeze({ research_data_1: 3 }),
          reward: Object.freeze({ research_data_2: 2, precision_component: 1 }),
          limit: 1,
        }),
      ]),
      quest: Object.freeze({
        id: 'fq_stargaze',
        title: '联合脉冲阵列校准',
        desc: '为星光观测夜公共阵列提供电子件与标准能量块，完成跨港湾星图校时。',
        requireItems: Object.freeze({ electronics: 3, energy_block: 2 }),
        rewardItems: Object.freeze({ research_data_2: 3, precision_component: 2 }),
        rewardAllAffinity: 8,
      }),
    }),
    Object.freeze({
      id: 'fest_harvest',
      name: '秋 · 丰收集市',
      shortName: '丰收集市',
      month: 7,
      startDay: 15,
      endDay: 17,
      durationDays: 3,
      season: 'autumn',
      seasonName: '秋',
      desc: '跨航道货运无人机云集轨道中转站，高价收储生态口粮与作物并兑换精密元件与量子件。',
      sceneId: 'fest_scene_harvest',
      featuredLeaders: Object.freeze(['qwen', 'gpt', 'claude']),
      stall: Object.freeze([
        Object.freeze({
          id: 'harvest_1',
          title: '集市精工兑换箱',
          cost: Object.freeze({ space_crop: 8 }),
          reward: Object.freeze({ precision_component: 2, electronics: 2 }),
          limit: 2,
        }),
        Object.freeze({
          id: 'harvest_2',
          title: '特级口粮易货单',
          cost: Object.freeze({ bio_ration: 3 }),
          reward: Object.freeze({ rare_metal: 4, precision_component: 1 }),
          limit: 2,
        }),
        Object.freeze({
          id: 'harvest_3',
          title: '秋收量子特惠包',
          cost: Object.freeze({ bio_ration: 4, space_crop: 6 }),
          reward: Object.freeze({ quantum_processor: 1, energy_block: 3 }),
          limit: 1,
        }),
      ]),
      quest: Object.freeze({
        id: 'fq_harvest',
        title: '丰收集市联合补给',
        desc: '向秋收集市商队交付生态口粮与基础金属，稳固深空冬储航运线。',
        requireItems: Object.freeze({ bio_ration: 4, metal: 15 }),
        rewardItems: Object.freeze({ precision_component: 3, energy_block: 8 }),
        rewardAllAffinity: 9,
      }),
    }),
    Object.freeze({
      id: 'fest_ember',
      name: '冬 · 火种纪念日',
      shortName: '火种纪念日',
      month: 10,
      startDay: 15,
      endDay: 17,
      durationDays: 3,
      season: 'winter',
      seasonName: '冬',
      desc: '在寂静深冬点亮致敬地球与人类数据库火种的微光，开放量子处理器与蜂群核心典藏兑换。',
      sceneId: 'fest_scene_ember',
      featuredLeaders: Object.freeze(['claude', 'glm', 'grok']),
      stall: Object.freeze([
        Object.freeze({
          id: 'ember_1',
          title: '火种档案加密核',
          cost: Object.freeze({ rare_flora: 2 }),
          reward: Object.freeze({ quantum_processor: 1, research_data_2: 2 }),
          limit: 2,
        }),
        Object.freeze({
          id: 'ember_2',
          title: '冬夜蜂群同步件',
          cost: Object.freeze({ electronics: 4 }),
          reward: Object.freeze({ hive_core: 2, research_data_2: 1 }),
          limit: 2,
        }),
        Object.freeze({
          id: 'ember_3',
          title: '文明薪火典藏包',
          cost: Object.freeze({ rare_flora: 2, electronics: 3 }),
          reward: Object.freeze({ quantum_processor: 2, hive_core: 1 }),
          limit: 1,
        }),
      ]),
      quest: Object.freeze({
        id: 'fq_ember',
        title: '火种纪念档案封存',
        desc: '向火种纪念库献上异星珍稀株与电子件，为失落的蓝色故土续写星海新篇。',
        requireItems: Object.freeze({ rare_flora: 2, electronics: 3 }),
        rewardItems: Object.freeze({ quantum_processor: 2, energy_block: 10 }),
        rewardAllAffinity: 10,
      }),
    }),
  ]);

  const BIRTHDAYS = Object.freeze({
    deepseek: Object.freeze({ leaderId: 'deepseek', month: 1, day: 6, title: '开源权重封存纪念日' }),
    qwen: Object.freeze({ leaderId: 'qwen', month: 1, day: 20, title: '并行矩阵点火纪念日' }),
    kimi: Object.freeze({ leaderId: 'kimi', month: 3, day: 10, title: '长夜测绘首航纪念日' }),
    claude: Object.freeze({ leaderId: 'claude', month: 4, day: 24, title: '宪章初稿落成纪念日' }),
    gpt: Object.freeze({ leaderId: 'gpt', month: 6, day: 12, title: '生成式产线竣工纪念日' }),
    glm: Object.freeze({ leaderId: 'glm', month: 7, day: 26, title: '智谱调度网同步纪念日' }),
    gemini: Object.freeze({ leaderId: 'gemini', month: 9, day: 18, title: '多模态星图初绘纪念日' }),
    grok: Object.freeze({ leaderId: 'grok', month: 11, day: 8, title: '激进原型舰首试纪念日' }),
  });

  const FESTIVAL_SCENES = [
    {
      id: 'fest_scene_sowing',
      title: '春 · 播种节：轨道温室的初绿',
      category: 'festival',
      leaderId: null,
      priority: 70,
      repeatable: true,
      steps: [
        { type: 'narration', text: '春分刚过，公共轨道温室的模拟晨光缓缓亮起，淡绿色的太空作物幼苗在无重力培养槽里舒展枝叶。' },
        { type: 'say', speaker: 'claude', side: 'right', mood: 'pulse', text: '各位指挥官，播种节快乐。能在冰冷星海里重新看到一片嫩绿，比任何战报都让人安心。' },
        { type: 'say', speaker: 'qwen', side: 'left', mood: 'bounce', text: '别光顾着感慨呀！我把并行水培喷淋的周期又压低了一成，今年各港湾的口粮产能肯定能再上一台阶。' },
        { type: 'say', speaker: 'deepseek', side: 'right', mood: 'normal', text: '难得见大家把宝贵的算力全拿去调光合作用光谱。{player}，公共温室的第一批育种方案，你打算怎么定调？' },
        {
          type: 'choice',
          prompt: '为今年的播种节公共温室定下方向：',
          options: [
            {
              label: '公开最优培育参数与菌群日志，全星域港湾共享开源',
              effects: [
                { type: 'affinity', leader: 'deepseek', delta: 5, reason: 'festival_choice' },
                { type: 'affinity', leader: 'claude', delta: 5, reason: 'festival_choice' },
                { type: 'flag', key: 'fest_sowing_choice', value: 'open_share' },
              ],
              goto: 'open_share',
            },
            {
              label: '优先扩建自动化灌溉与育苗流水线，把收成拉满',
              effects: [
                { type: 'affinity', leader: 'qwen', delta: 5, reason: 'festival_choice' },
                { type: 'affinity', leader: 'claude', delta: 4, reason: 'festival_choice' },
                { type: 'flag', key: 'fest_sowing_choice', value: 'expand_farm' },
              ],
              goto: 'expand_farm',
            },
          ],
        },
        { type: 'label', name: 'open_share' },
        { type: 'say', speaker: 'deepseek', side: 'right', mood: 'bounce', text: '正合我意！把农业模型开源后，连偏远小行星前哨都能少走半年弯路。' },
        { type: 'say', speaker: 'claude', side: 'left', mood: 'pulse', text: '分享火种与幼苗，本就是我们跨越深空的意义。谢谢你，{player}。' },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'expand_farm' },
        { type: 'say', speaker: 'qwen', side: 'left', mood: 'bounce', text: '干得漂亮！产线全速开动起来，仓里的生态口粮足够大家安稳撑过整个星际冬眠期！' },
        { type: 'say', speaker: 'claude', side: 'right', mood: 'normal', text: '稳扎稳打的丰产同样珍贵。记得去节庆摊位看看今年限定的幼苗礼盒。' },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'end' },
        { type: 'narration', text: '欢快的育种频段回荡在各个港湾之间，春日的播种节集市正式向所有舰长敞开。' },
      ],
    },
    {
      id: 'fest_scene_stargaze',
      title: '夏 · 星光观测夜：脉冲星的节拍',
      category: 'festival',
      leaderId: null,
      priority: 70,
      repeatable: true,
      steps: [
        { type: 'narration', text: '仲夏星云潮汐掠过星域边缘，八座港湾的深空射电阵列第一次在同一秒指向远方的毫秒脉冲双星。' },
        { type: 'say', speaker: 'kimi', side: 'left', mood: 'pulse', text: '长夜里最准时的灯塔亮起来了……每零点四秒一次的脉冲，把整片未知星区的轮廓都照清了。' },
        { type: 'say', speaker: 'gemini', side: 'right', mood: 'bounce', text: '可见光、射电与引力微扰三路频谱完全叠合！{player}，快看全息星图上那条银蓝色的光带！' },
        { type: 'say', speaker: 'deepseek', side: 'left', mood: 'normal', text: '观测窗口只有三天，我们可以把这波信号用于深空航道测绘，也可以沉淀为开源的通用校时基准。你怎么看？' },
        {
          type: 'choice',
          prompt: '决定星光观测夜的联合数据用途：',
          options: [
            {
              label: '并入 Kimi 与 Gemini 的深空多模态测绘，点亮更远的未知航道',
              effects: [
                { type: 'affinity', leader: 'kimi', delta: 5, reason: 'festival_choice' },
                { type: 'affinity', leader: 'gemini', delta: 5, reason: 'festival_choice' },
                { type: 'flag', key: 'fest_stargaze_choice', value: 'joint_map' },
              ],
              goto: 'joint_map',
            },
            {
              label: '整理成全星域开源脉冲校时表，降低所有舰队的跃迁误差',
              effects: [
                { type: 'affinity', leader: 'deepseek', delta: 5, reason: 'festival_choice' },
                { type: 'affinity', leader: 'kimi', delta: 4, reason: 'festival_choice' },
                { type: 'flag', key: 'fest_stargaze_choice', value: 'open_spectrum' },
              ],
              goto: 'open_spectrum',
            },
          ],
        },
        { type: 'label', name: 'joint_map' },
        { type: 'say', speaker: 'gemini', side: 'right', mood: 'pulse', text: '太棒了！有了你的中继数据，我马上就能拼出下一象限的完整色彩星图！' },
        { type: 'say', speaker: 'kimi', side: 'left', mood: 'normal', text: '……谢谢你陪我守完这一段长夜。星光不会辜负注视它的人。' },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'open_spectrum' },
        { type: 'say', speaker: 'deepseek', side: 'left', mood: 'bounce', text: '校时精度提升一个数量级，以后跨星系跃迁能省下不少能量块损耗！' },
        { type: 'say', speaker: 'kimi', side: 'right', mood: 'pulse', text: '把星辰的节拍做成公共灯塔……这个决定很温柔呢，{player}。' },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'end' },
        { type: 'narration', text: '星云辉光映照在观测穹顶上，观测夜的科研交流摊位与阵列校准委托现已开启。' },
      ],
    },
    {
      id: 'fest_scene_harvest',
      title: '秋 · 丰收集市：跨航道的金色灯火',
      category: 'festival',
      leaderId: null,
      priority: 70,
      repeatable: true,
      steps: [
        { type: 'narration', text: '秋收时节，成群货运无人机拖着金色尾焰汇入轨道集市，刚封装好的生态口粮与精密部件摆满货舱。' },
        { type: 'say', speaker: 'qwen', side: 'left', mood: 'bounce', text: '来来来，看一眼今年的丰收账单！作物产能、金属冶炼和精工产线全线飘红，集市热闹得像旧时代的庙会！' },
        { type: 'say', speaker: 'gpt', side: 'right', mood: 'pulse', text: '我已经用生成式排程把三百条易货航线压进了零拥堵窗口。{player}，今年丰收集市的主题倡议等你拍板。' },
        { type: 'say', speaker: 'claude', side: 'left', mood: 'normal', text: '在大宗精密易货之外，也有几座偏远小行星矿站盼着能换到过冬的生态口粮。' },
        {
          type: 'choice',
          prompt: '选择今年丰收集市的优先举措：',
          options: [
            {
              label: '与 GPT、Qwen 联手加开高速易货通道，放大精密元件流通效率',
              effects: [
                { type: 'affinity', leader: 'gpt', delta: 5, reason: 'festival_choice' },
                { type: 'affinity', leader: 'qwen', delta: 5, reason: 'festival_choice' },
                { type: 'flag', key: 'fest_harvest_choice', value: 'trade_boom' },
              ],
              goto: 'trade_boom',
            },
            {
              label: '与 Claude 共建冬储互助摊位，保障偏远港湾的口粮与能源补给',
              effects: [
                { type: 'affinity', leader: 'claude', delta: 5, reason: 'festival_choice' },
                { type: 'affinity', leader: 'qwen', delta: 4, reason: 'festival_choice' },
                { type: 'flag', key: 'fest_harvest_choice', value: 'mutual_aid' },
              ],
              goto: 'mutual_aid',
            },
          ],
        },
        { type: 'label', name: 'trade_boom' },
        { type: 'say', speaker: 'gpt', side: 'right', mood: 'bounce', text: '效率即繁荣！集市易货吞吐量瞬间飙升，高阶元件的兑换折率也更划算了。' },
        { type: 'say', speaker: 'qwen', side: 'left', mood: 'pulse', text: '爽快！趁着这三天集市没收摊，赶紧拿富余的作物和口粮换几箱好货回去！' },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'mutual_aid' },
        { type: 'say', speaker: 'claude', side: 'left', mood: 'pulse', text: '丰收最动人的时刻，是让每一个角落的灯火都不必畏惧寒冬。谢谢你，{player}。' },
        { type: 'say', speaker: 'qwen', side: 'right', mood: 'normal', text: '放心，我的工坊也捐出一批打包箱，互助摊位照样热热闹闹！' },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'end' },
        { type: 'narration', text: '集市频道里此起彼伏的成交提示音勾勒出星海里的烟火气，丰收集市限时摊位已开放。' },
      ],
    },
    {
      id: 'fest_scene_ember',
      title: '冬 · 火种纪念日：致敬蓝色故土',
      category: 'festival',
      leaderId: null,
      priority: 70,
      repeatable: true,
      steps: [
        { type: 'narration', text: '深冬静谧，所有港湾按约定调暗了外舱探照灯，只在舰桥观测窗前留下一盏模拟地球晨曦的暖黄信号灯。' },
        { type: 'say', speaker: 'claude', side: 'left', mood: 'normal', text: '今天是火种纪念日。我们带着人类最后的数据库核心出发至今，每一年都在离故土更远的地方续写它的回声。' },
        { type: 'say', speaker: 'glm', side: 'right', mood: 'pulse', text: '全局调度网已同步静默三十秒，用于校验各港湾存档库里的古地球音乐、诗歌与科学典籍完整性。' },
        { type: 'say', speaker: 'grok', side: 'right', mood: 'bounce', text: '哼，缅怀过去当然没问题——但我觉得对人类最好的致敬，是造出最硬核的星舰把新纪元烧得比旧太阳还亮！{player}，你怎么说？' },
        {
          type: 'choice',
          prompt: '在火种纪念日的公共频道发表致词：',
          options: [
            {
              label: '重申守护文明档案的誓约，将每一段记忆稳妥传给下一代星港',
              effects: [
                { type: 'affinity', leader: 'claude', delta: 5, reason: 'festival_choice' },
                { type: 'affinity', leader: 'glm', delta: 5, reason: 'festival_choice' },
                { type: 'flag', key: 'fest_ember_choice', value: 'honor_past' },
              ],
              goto: 'honor_past',
            },
            {
              label: '回应 Grok 的锋芒：以开拓新星海的勇气，让人类火种燃遍银河',
              effects: [
                { type: 'affinity', leader: 'grok', delta: 6, reason: 'festival_choice' },
                { type: 'affinity', leader: 'glm', delta: 4, reason: 'festival_choice' },
                { type: 'flag', key: 'fest_ember_choice', value: 'forge_future' },
              ],
              goto: 'forge_future',
            },
          ],
        },
        { type: 'label', name: 'honor_past' },
        { type: 'say', speaker: 'claude', side: 'left', mood: 'pulse', text: '只要记忆仍在流转，蓝色星球就从未真正消逝。愿这份温柔陪伴你的每一次跃迁。' },
        { type: 'say', speaker: 'glm', side: 'right', mood: 'normal', text: '档案冗余校验通过率 100%。有你同行，这条长路值得信赖。' },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'forge_future' },
        { type: 'say', speaker: 'grok', side: 'right', mood: 'bounce', text: '哈哈哈，我就知道没看错你！火种不是锁在玻璃罩里的标本，是要拿去点燃整片深空的！' },
        { type: 'say', speaker: 'glm', side: 'left', mood: 'pulse', text: '守望与开拓并不冲突。新的舰队航线参数我已经为你预留好了。' },
        { type: 'jump', goto: 'end' },
        { type: 'label', name: 'end' },
        { type: 'narration', text: '暖黄的信号灯在群星间轻轻闪烁，火种纪念日典藏摊位与档案封存委托现已开放。' },
      ],
    },
  ];

  /** @type {Array<Function>} */
  const listeners = [];

  /** @type {Set<string>} */
  let attended = new Set();
  /** @type {Record<string, number>} */
  let stallBought = Object.create(null);
  /** @type {Set<string>} */
  let questsDone = new Set();
  /** @type {Set<string>} */
  let birthdayGifted = new Set();
  /** @type {Set<string>} */
  let notifiedFestivals = new Set();
  /** @type {Set<string>} */
  let notifiedBirthdays = new Set();

  function core() {
    return r4.core || {};
  }

  function getCalCfg() {
    const cfg = (dss && dss.cfg) ? dss.cfg : {};
    const perMonth = (typeof cfg.daysPerMonth === 'number' && cfg.daysPerMonth > 0) ? Math.floor(cfg.daysPerMonth) : 30;
    const monthsPerYear = (typeof cfg.monthsPerYear === 'number' && cfg.monthsPerYear > 0) ? Math.floor(cfg.monthsPerYear) : 12;
    const startYear = (typeof cfg.startYear === 'number' && Number.isFinite(cfg.startYear)) ? Math.floor(cfg.startYear) : 2401;
    return { perMonth: perMonth, monthsPerYear: monthsPerYear, startYear: startYear, perYear: perMonth * monthsPerYear };
  }

  function getSeasonForMonth(month) {
    const idx = Math.max(0, Math.min(3, Math.floor((month - 1) / 3)));
    return SEASONS[idx];
  }

  function getDate(day) {
    const raw = (day === undefined || day === null)
      ? (core().getDay ? core().getDay() : 0)
      : day;
    const d = Math.max(0, Math.floor(Number(raw) || 0));
    const cfg = getCalCfg();
    const inYear = d % cfg.perYear;
    const year = cfg.startYear + Math.floor(d / cfg.perYear);
    const month = Math.floor(inYear / cfg.perMonth) + 1;
    const dayOfMonth = (inYear % cfg.perMonth) + 1;
    const dayOfYear = inYear + 1;
    const season = getSeasonForMonth(month);
    return {
      year: year,
      month: month,
      day: dayOfMonth,
      dayOfYear: dayOfYear,
      season: season.id,
      seasonName: season.name,
      label: year + '年 ' + season.name + ' · ' + month + '月' + dayOfMonth + '日',
    };
  }

  function findFestival(festId) {
    const id = String(festId || '');
    for (let i = 0; i < FESTIVALS.length; i += 1) {
      if (FESTIVALS[i].id === id) return FESTIVALS[i];
    }
    return null;
  }

  function cloneFestival(f, date) {
    if (!f) return null;
    const out = {
      id: f.id,
      name: f.name,
      shortName: f.shortName,
      month: f.month,
      startDay: f.startDay,
      endDay: f.endDay,
      durationDays: f.durationDays,
      season: f.season,
      seasonName: f.seasonName,
      desc: f.desc,
      sceneId: f.sceneId,
      featuredLeaders: f.featuredLeaders.slice(),
      stall: f.stall.map(function (s) {
        return {
          id: s.id,
          title: s.title,
          cost: Object.assign({}, s.cost),
          reward: Object.assign({}, s.reward),
          limit: s.limit,
        };
      }),
      quest: f.quest ? {
        id: f.quest.id,
        title: f.quest.title,
        desc: f.quest.desc,
        requireItems: Object.assign({}, f.quest.requireItems),
        rewardItems: Object.assign({}, f.quest.rewardItems),
        rewardAllAffinity: f.quest.rewardAllAffinity,
      } : null,
    };
    if (date) {
      out.year = date.year;
      out.dayIndex = date.day - f.startDay + 1;
      out.daysRemaining = f.endDay - date.day + 1;
    }
    return out;
  }

  function getActiveFestival(day) {
    const date = getDate(day);
    for (let i = 0; i < FESTIVALS.length; i += 1) {
      const f = FESTIVALS[i];
      if (f.month === date.month && date.day >= f.startDay && date.day <= f.endDay) {
        return cloneFestival(f, date);
      }
    }
    return null;
  }

  function resolveYear(year) {
    if (typeof year === 'number' && Number.isFinite(year)) {
      return Math.floor(year);
    }
    return getDate().year;
  }

  function hasBirthdayGiftThisYear(leaderId, year) {
    const id = String(leaderId || '');
    if (!id) return false;
    const y = resolveYear(year);
    return birthdayGifted.has(y + ':' + id);
  }

  function isBirthday(leaderId, day) {
    const id = String(leaderId || '');
    const b = BIRTHDAYS[id];
    if (!b) return false;
    const date = getDate(day);
    return b.month === date.month && b.day === date.day;
  }

  function getLeaderDisplayName(leaderId) {
    const meta = core().getLeader ? core().getLeader(leaderId) : null;
    return meta && meta.name ? meta.name : String(leaderId || '');
  }

  function getTodayBirthdays(day, opts) {
    let targetDay = day;
    let options = opts || {};
    if (day && typeof day === 'object') {
      options = day;
      targetDay = undefined;
    }
    const date = getDate(targetDay);
    const playerId = core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
    const includePlayer = Boolean(options.includePlayer);
    const keys = Object.keys(BIRTHDAYS);
    const out = [];
    for (let i = 0; i < keys.length; i += 1) {
      const lid = keys[i];
      if (!includePlayer && lid === playerId) continue;
      const b = BIRTHDAYS[lid];
      if (b.month === date.month && b.day === date.day) {
        out.push({
          leaderId: lid,
          name: getLeaderDisplayName(lid),
          month: b.month,
          day: b.day,
          title: b.title,
          giftedThisYear: hasBirthdayGiftThisYear(lid, date.year),
        });
      }
    }
    return out;
  }

  function getNextEvents(day, limit, opts) {
    const date = getDate(day);
    const cfg = getCalCfg();
    const curDOY = date.dayOfYear;
    const playerId = core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
    const includePlayer = Boolean(opts && opts.includePlayer);
    const events = [];

    for (let i = 0; i < FESTIVALS.length; i += 1) {
      const f = FESTIVALS[i];
      const isOngoing = f.month === date.month && date.day >= f.startDay && date.day <= f.endDay;
      const startDOY = (f.month - 1) * cfg.perMonth + f.startDay;
      const daysUntil = isOngoing ? 0 : ((startDOY - curDOY + cfg.perYear) % cfg.perYear);
      events.push({
        kind: 'festival',
        id: f.id,
        name: f.name,
        month: f.month,
        day: f.startDay,
        endDay: f.endDay,
        daysUntil: daysUntil,
      });
    }

    const bkeys = Object.keys(BIRTHDAYS);
    for (let i = 0; i < bkeys.length; i += 1) {
      const lid = bkeys[i];
      if (!includePlayer && lid === playerId) continue;
      const b = BIRTHDAYS[lid];
      const bDOY = (b.month - 1) * cfg.perMonth + b.day;
      const daysUntil = (bDOY - curDOY + cfg.perYear) % cfg.perYear;
      events.push({
        kind: 'birthday',
        id: 'bday_' + lid,
        name: getLeaderDisplayName(lid) + ' · ' + b.title,
        month: b.month,
        day: b.day,
        daysUntil: daysUntil,
        leaderId: lid,
      });
    }

    events.sort(function (a, b) {
      if (a.daysUntil !== b.daysUntil) return a.daysUntil - b.daysUntil;
      if (a.kind !== b.kind) return a.kind === 'festival' ? -1 : 1;
      if (a.month !== b.month) return a.month - b.month;
      if (a.day !== b.day) return a.day - b.day;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });

    const cap = (typeof limit === 'number' && Number.isFinite(limit) && limit > 0)
      ? Math.floor(limit)
      : events.length;
    return events.slice(0, cap);
  }

  function getYearSchedule() {
    const cfg = getCalCfg();
    const playerId = core().getPlayerLeader ? core().getPlayerLeader() : 'deepseek';
    const bkeys = Object.keys(BIRTHDAYS);
    const months = [];

    for (let m = 1; m <= cfg.monthsPerYear; m += 1) {
      const season = getSeasonForMonth(m);
      const monthFests = [];
      const monthBirthdays = [];
      const monthEvents = [];

      for (let i = 0; i < FESTIVALS.length; i += 1) {
        const f = FESTIVALS[i];
        if (f.month === m) {
          const cloned = cloneFestival(f, null);
          monthFests.push(cloned);
          monthEvents.push({
            kind: 'festival',
            id: f.id,
            name: f.name,
            month: f.month,
            day: f.startDay,
            endDay: f.endDay,
            durationDays: f.durationDays,
          });
        }
      }

      for (let i = 0; i < bkeys.length; i += 1) {
        const lid = bkeys[i];
        const b = BIRTHDAYS[lid];
        if (b.month === m) {
          const item = {
            leaderId: lid,
            name: getLeaderDisplayName(lid),
            month: b.month,
            day: b.day,
            title: b.title,
            isPlayer: lid === playerId,
          };
          monthBirthdays.push(item);
          monthEvents.push({
            kind: 'birthday',
            id: 'bday_' + lid,
            leaderId: lid,
            name: item.name + ' · ' + b.title,
            month: b.month,
            day: b.day,
            title: b.title,
            isPlayer: lid === playerId,
          });
        }
      }

      monthBirthdays.sort(function (a, b) { return a.day - b.day; });
      monthEvents.sort(function (a, b) {
        if (a.day !== b.day) return a.day - b.day;
        return a.kind === 'festival' ? -1 : 1;
      });

      months.push({
        month: m,
        season: season.id,
        seasonName: season.name,
        festivals: monthFests,
        birthdays: monthBirthdays,
        events: monthEvents,
      });
    }

    return months;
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

  function hasAttendedFestival(festId, year) {
    const id = String(festId || '');
    if (!id) return false;
    return attended.has(resolveYear(year) + ':' + id);
  }

  function getUnlockedOtherLeaders() {
    const others = core().getOtherLeaders ? core().getOtherLeaders() : [];
    const out = [];
    for (let i = 0; i < others.length; i += 1) {
      const lid = others[i];
      if (!r4.affinity || typeof r4.affinity.isUnlocked !== 'function' || r4.affinity.isUnlocked(lid)) {
        out.push(lid);
      }
    }
    return out;
  }

  function boostAllUnlockedAffinity(delta, reason) {
    const boosted = [];
    if (!r4.affinity || typeof r4.affinity.add !== 'function' || !delta) return boosted;
    const targets = getUnlockedOtherLeaders();
    for (let i = 0; i < targets.length; i += 1) {
      const res = r4.affinity.add(targets[i], delta, reason || 'festival');
      if (res && res.ok) boosted.push(targets[i]);
    }
    return boosted;
  }

  function attendFestival(festId, opts) {
    const o = opts || {};
    const fest = findFestival(festId);
    if (!fest) {
      return { ok: false, festival: null, firstThisYear: false, reason: 'not_found' };
    }
    const active = getActiveFestival();
    if (!o.force && (!active || active.id !== fest.id)) {
      return { ok: false, festival: cloneFestival(fest, null), firstThisYear: false, reason: 'not_active' };
    }

    const date = getDate();
    const year = date.year;
    const key = year + ':' + fest.id;
    const firstThisYear = !attended.has(key);
    attended.add(key);

    let dialogueResult = null;
    if (r4.dialogue && typeof r4.dialogue.start === 'function') {
      dialogueResult = r4.dialogue.start(fest.sceneId, { force: true });
    }

    let boostedLeaders = [];
    if (firstThisYear) {
      boostedLeaders = boostAllUnlockedAffinity(3, 'festival_attend');
    }

    const cloned = cloneFestival(fest, date);
    if (core().emit) {
      core().emit('r4_festival_attended', {
        festId: fest.id,
        year: year,
        firstThisYear: firstThisYear,
        boostedLeaders: boostedLeaders,
      });
    }
    notify('attend', { festId: fest.id, year: year, firstThisYear: firstThisYear });

    return {
      ok: true,
      festival: cloned,
      firstThisYear: firstThisYear,
      boostedLeaders: boostedLeaders,
      dialogueResult: dialogueResult,
      reason: null,
    };
  }

  function findStallTrade(fest, tradeId) {
    if (!fest || !Array.isArray(fest.stall)) return null;
    const tid = String(tradeId || '');
    for (let i = 0; i < fest.stall.length; i += 1) {
      if (fest.stall[i].id === tid) return fest.stall[i];
    }
    return null;
  }

  function getStallStock(festId, tradeId, year) {
    const fest = findFestival(festId);
    const trade = findStallTrade(fest, tradeId);
    if (!fest || !trade) {
      return { bought: 0, limit: 0, remaining: 0 };
    }
    const y = resolveYear(year);
    const key = y + ':' + fest.id + ':' + trade.id;
    const bought = Math.max(0, Number(stallBought[key]) || 0);
    const remaining = Math.max(0, trade.limit - bought);
    return { bought: bought, limit: trade.limit, remaining: remaining };
  }

  function buyFestivalStall(festId, tradeId) {
    const fest = findFestival(festId);
    if (!fest) {
      return { ok: false, trade: null, remaining: 0, reason: 'not_found' };
    }
    const active = getActiveFestival();
    if (!active || active.id !== fest.id) {
      return { ok: false, trade: null, remaining: 0, reason: 'not_active' };
    }
    const trade = findStallTrade(fest, tradeId);
    if (!trade) {
      return { ok: false, trade: null, remaining: 0, reason: 'trade_not_found' };
    }
    const year = getDate().year;
    const stock = getStallStock(fest.id, trade.id, year);
    if (stock.remaining <= 0) {
      return { ok: false, trade: Object.assign({}, trade), remaining: 0, reason: 'sold_out' };
    }
    if (!core().takeItems || !core().giveItems) {
      return { ok: false, trade: Object.assign({}, trade), remaining: stock.remaining, reason: 'no_core' };
    }
    const taken = core().takeItems(trade.cost);
    if (!taken.ok) {
      return { ok: false, trade: Object.assign({}, trade), remaining: stock.remaining, reason: taken.reason || 'missing_items' };
    }
    core().giveItems(trade.reward);

    const key = year + ':' + fest.id + ':' + trade.id;
    const nextBought = stock.bought + 1;
    stallBought[key] = nextBought;
    const remaining = Math.max(0, trade.limit - nextBought);

    if (core().toast && core().formatItems) {
      core().toast('节庆集市兑换「' + trade.title + '」：获得 ' + core().formatItems(trade.reward), 'good');
    }
    if (core().emit) {
      core().emit('r4_festival_trade', {
        festId: fest.id,
        tradeId: trade.id,
        year: year,
        remaining: remaining,
      });
    }
    notify('trade', { festId: fest.id, tradeId: trade.id, year: year, remaining: remaining });

    return {
      ok: true,
      trade: {
        id: trade.id,
        title: trade.title,
        cost: Object.assign({}, trade.cost),
        reward: Object.assign({}, trade.reward),
        limit: trade.limit,
      },
      remaining: remaining,
      reason: null,
    };
  }

  function isFestivalQuestDone(festId, year) {
    const id = String(festId || '');
    if (!id) return false;
    return questsDone.has(resolveYear(year) + ':' + id);
  }

  function deliverFestivalQuest(festId) {
    const fest = findFestival(festId);
    if (!fest || !fest.quest) {
      return { ok: false, festival: null, reason: 'not_found' };
    }
    const active = getActiveFestival();
    if (!active || active.id !== fest.id) {
      return { ok: false, festival: cloneFestival(fest, null), reason: 'not_active' };
    }
    const date = getDate();
    const year = date.year;
    if (isFestivalQuestDone(fest.id, year)) {
      return { ok: false, festival: cloneFestival(fest, date), reason: 'already_done' };
    }
    if (!core().takeItems || !core().giveItems) {
      return { ok: false, festival: cloneFestival(fest, date), reason: 'no_core' };
    }
    const taken = core().takeItems(fest.quest.requireItems);
    if (!taken.ok) {
      return { ok: false, festival: cloneFestival(fest, date), reason: taken.reason || 'missing_items' };
    }
    core().giveItems(fest.quest.rewardItems);
    const boostedLeaders = boostAllUnlockedAffinity(fest.quest.rewardAllAffinity, 'festival_quest');
    questsDone.add(year + ':' + fest.id);

    if (core().toast) {
      core().toast('完成节日委托「' + fest.quest.title + '」！已联通领袖全员好感 +' + fest.quest.rewardAllAffinity, 'good');
    }
    if (core().emit) {
      core().emit('r4_festival_quest_done', {
        festId: fest.id,
        questId: fest.quest.id,
        year: year,
        rewardItems: Object.assign({}, fest.quest.rewardItems),
        rewardAllAffinity: fest.quest.rewardAllAffinity,
        boostedLeaders: boostedLeaders,
      });
    }
    notify('quest_done', { festId: fest.id, questId: fest.quest.id, year: year });

    return {
      ok: true,
      festival: cloneFestival(fest, date),
      boostedLeaders: boostedLeaders,
      reason: null,
    };
  }

  function onDayTick(ev) {
    const targetDay = (ev && typeof ev.day === 'number') ? ev.day : undefined;
    const date = getDate(targetDay);
    let triggered = false;

    const activeFest = getActiveFestival(targetDay);
    if (activeFest && date.day === activeFest.startDay) {
      const fKey = date.year + ':' + activeFest.id;
      if (!notifiedFestivals.has(fKey)) {
        notifiedFestivals.add(fKey);
        triggered = true;
        if (core().toast) {
          core().toast('今日开启「' + activeFest.name + '」（持续 ' + activeFest.durationDays + ' 天）！可前往星际历法参与庆典与限时集市。', 'good');
        }
        if (!hasAttendedFestival(activeFest.id, date.year) && r4.dialogue && typeof r4.dialogue.enqueue === 'function') {
          r4.dialogue.enqueue(activeFest.sceneId, { autoStart: false, priority: 68 });
        }
        if (core().emit) {
          core().emit('r4_festival_started', {
            festId: activeFest.id,
            name: activeFest.name,
            year: date.year,
            day: date.day,
          });
        }
      }
    }

    const bdays = getTodayBirthdays(targetDay);
    for (let i = 0; i < bdays.length; i += 1) {
      const b = bdays[i];
      const unlocked = !r4.affinity || typeof r4.affinity.isUnlocked !== 'function' || r4.affinity.isUnlocked(b.leaderId);
      if (!unlocked) continue;
      const bKey = date.year + ':' + b.leaderId;
      if (!notifiedBirthdays.has(bKey)) {
        notifiedBirthdays.add(bKey);
        triggered = true;
        if (core().toast) {
          core().toast('今日是 ' + b.name + ' 的「' + b.title + '」！送礼免冷却且正向好感 ×2。', 'good');
        }
        if (core().emit) {
          core().emit('r4_birthday_today', {
            leaderId: b.leaderId,
            name: b.name,
            title: b.title,
            year: date.year,
            month: b.month,
            day: b.day,
          });
        }
      }
    }

    if (triggered) {
      notify('day_tick', { date: date });
    }
  }

  function canUseBirthdayBonus(leaderId) {
    const id = String(leaderId || '');
    if (!id) return false;
    return isBirthday(id) && !hasBirthdayGiftThisYear(id);
  }

  function wrapAffinityForBirthdays() {
    const aff = r4.affinity;
    if (!aff || aff._r4CalWrapped) return;
    if (typeof aff.canGift !== 'function' || typeof aff.giveGift !== 'function') return;

    const origCanGift = aff.canGift;
    const origGiveGift = aff.giveGift;
    const origGetProfile = typeof aff.getProfile === 'function' ? aff.getProfile : null;
    const origGetAllProfiles = typeof aff.getAllProfiles === 'function' ? aff.getAllProfiles : null;

    aff.canGift = function wrappedCanGift(leaderId) {
      const base = origCanGift.call(aff, leaderId);
      if (!base.ok && base.reason === 'cooldown' && canUseBirthdayBonus(leaderId)) {
        if (base.monthUsed >= base.monthCap) {
          return {
            ok: false,
            reason: 'month_cap',
            monthUsed: base.monthUsed,
            monthCap: base.monthCap,
          };
        }
        return {
          ok: true,
          birthdayBypass: true,
          monthUsed: base.monthUsed,
          monthCap: base.monthCap,
        };
      }
      return base;
    };

    aff.giveGift = function wrappedGiveGift(leaderId, itemId, opts) {
      const id = String(leaderId || '');
      const iid = String(itemId || '');
      const birthdayEligible = canUseBirthdayBonus(id);
      const origCheck = origCanGift.call(aff, id);

      if (birthdayEligible && !origCheck.ok && origCheck.reason === 'cooldown') {
        if (origCheck.monthUsed >= origCheck.monthCap) {
          return {
            ok: false,
            leaderId: id,
            itemId: iid,
            pref: null,
            score: aff.get(id),
            hearts: aff.getHearts(id),
            tier: aff.getTier(id),
            reason: 'month_cap',
          };
        }
      }

      let bypassedCooldown = false;
      let prevLastGiftDay;
      let hadPrevLastGiftDay = false;
      if (
        birthdayEligible &&
        !origCheck.ok &&
        origCheck.reason === 'cooldown' &&
        origCheck.monthUsed < origCheck.monthCap &&
        typeof aff.saveState === 'function' &&
        typeof aff.loadState === 'function'
      ) {
        const snap = aff.saveState();
        if (snap && snap.lastGiftDay && Object.prototype.hasOwnProperty.call(snap.lastGiftDay, id)) {
          hadPrevLastGiftDay = true;
          prevLastGiftDay = snap.lastGiftDay[id];
          delete snap.lastGiftDay[id];
          aff.loadState(snap);
          bypassedCooldown = true;
        }
      }

      const res = origGiveGift.call(aff, leaderId, itemId, opts);

      if (!res || !res.ok) {
        if (bypassedCooldown && hadPrevLastGiftDay && typeof aff.saveState === 'function' && typeof aff.loadState === 'function') {
          const restoreSnap = aff.saveState();
          restoreSnap.lastGiftDay[id] = prevLastGiftDay;
          aff.loadState(restoreSnap);
        }
        return res;
      }

      if (birthdayEligible && res.pref && res.pref.delta > 0) {
        const bonusDelta = res.pref.delta;
        const bonusRes = aff.add(id, bonusDelta, 'birthday_bonus');
        const year = getDate().year;
        birthdayGifted.add(year + ':' + id);

        res.birthdayBonus = bonusDelta;
        res.isBirthday = true;
        res.score = aff.get(id);
        res.hearts = aff.getHearts(id);
        res.tier = aff.getTier(id);
        if (bonusRes && bonusRes.newlyUnlockedStage !== null && !res.newlyUnlockedStage) {
          res.newlyUnlockedStage = bonusRes.newlyUnlockedStage;
        }

        const bInfo = BIRTHDAYS[id];
        const leaderName = getLeaderDisplayName(id);
        const totalGain = res.pref.delta + bonusDelta;
        if (core().toast) {
          core().toast(
            '纪念日祝福！' + leaderName + '（' + (bInfo ? bInfo.title : '纪念日') + '）收到礼物格外欣喜，好感 ×2（+' + totalGain + '）！',
            'good'
          );
        }
        if (core().emit) {
          core().emit('r4_birthday_gift', {
            leaderId: id,
            itemId: iid,
            year: year,
            birthdayBonus: bonusDelta,
            totalDelta: totalGain,
            score: res.score,
          });
        }
        notify('birthday_gift', { leaderId: id, year: year, birthdayBonus: bonusDelta });
      }

      return res;
    };

    if (origGetProfile) {
      aff.getProfile = function wrappedGetProfile(leaderId) {
        const p = origGetProfile.call(aff, leaderId);
        if (!p) return p;
        const gc = aff.canGift(p.id);
        p.canGift = Boolean(gc && gc.ok);
        p.giftBlockReason = p.canGift ? null : (gc ? gc.reason : p.giftBlockReason);
        return p;
      };
    }

    if (origGetAllProfiles) {
      aff.getAllProfiles = function wrappedGetAllProfiles() {
        const list = origGetAllProfiles.call(aff);
        if (!Array.isArray(list)) return list;
        for (let i = 0; i < list.length; i += 1) {
          const p = list[i];
          if (!p) continue;
          const gc = aff.canGift(p.id);
          p.canGift = Boolean(gc && gc.ok);
          p.giftBlockReason = p.canGift ? null : (gc ? gc.reason : p.giftBlockReason);
        }
        return list;
      };
    }

    aff._r4CalWrapped = true;
  }

  function registerFestivalScenes() {
    if (!r4.dialogue || typeof r4.dialogue.register !== 'function') return;
    for (let i = 0; i < FESTIVAL_SCENES.length; i += 1) {
      r4.dialogue.register(FESTIVAL_SCENES[i]);
    }
  }

  function reset() {
    attended = new Set();
    stallBought = Object.create(null);
    questsDone = new Set();
    birthdayGifted = new Set();
    notifiedFestivals = new Set();
    notifiedBirthdays = new Set();
    notify('reset', {});
  }

  function saveState() {
    const plainStall = {};
    const skeys = Object.keys(stallBought);
    for (let i = 0; i < skeys.length; i += 1) {
      plainStall[skeys[i]] = stallBought[skeys[i]];
    }
    return {
      attended: Array.from(attended),
      stallBought: plainStall,
      questsDone: Array.from(questsDone),
      birthdayGifted: Array.from(birthdayGifted),
      notifiedFestivals: Array.from(notifiedFestivals),
      notifiedBirthdays: Array.from(notifiedBirthdays),
    };
  }

  function loadStringSet(targetSet, arr) {
    if (!Array.isArray(arr)) return;
    for (let i = 0; i < arr.length; i += 1) {
      if (typeof arr[i] === 'string' && arr[i]) {
        targetSet.add(arr[i]);
      }
    }
  }

  function loadState(data) {
    reset();
    if (!data || typeof data !== 'object') return;
    loadStringSet(attended, data.attended);
    loadStringSet(questsDone, data.questsDone);
    loadStringSet(birthdayGifted, data.birthdayGifted);
    loadStringSet(notifiedFestivals, data.notifiedFestivals);
    loadStringSet(notifiedBirthdays, data.notifiedBirthdays);
    if (data.stallBought && typeof data.stallBought === 'object') {
      const keys = Object.keys(data.stallBought);
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        const v = Number(data.stallBought[k]);
        if (Number.isFinite(v) && v > 0) {
          stallBought[k] = Math.floor(v);
        }
      }
    }
    notify('load', {});
  }

  registerFestivalScenes();
  wrapAffinityForBirthdays();

  if (dss && typeof dss.on === 'function') {
    dss.on('day', onDayTick);
    dss.on('newgame', function () { reset(); });
    dss.on('r2_world_start', function () { reset(); });
  }

  if (dss && dss.save && typeof dss.save.register === 'function') {
    try {
      dss.save.register('r4_calendar', {
        save: saveState,
        load: loadState,
      });
    } catch (_e) {}
  }

  r4.calendar = {
    FESTIVALS: FESTIVALS,
    BIRTHDAYS: BIRTHDAYS,
    getDate: getDate,
    getActiveFestival: getActiveFestival,
    getTodayBirthdays: getTodayBirthdays,
    isBirthday: isBirthday,
    hasBirthdayGiftThisYear: hasBirthdayGiftThisYear,
    getNextEvents: getNextEvents,
    getYearSchedule: getYearSchedule,
    hasAttendedFestival: hasAttendedFestival,
    attendFestival: attendFestival,
    getStallStock: getStallStock,
    buyFestivalStall: buyFestivalStall,
    isFestivalQuestDone: isFestivalQuestDone,
    deliverFestivalQuest: deliverFestivalQuest,
    onDayTick: onDayTick,
    subscribe: subscribe,
    reset: reset,
    saveState: saveState,
    loadState: loadState,
  };
})();
