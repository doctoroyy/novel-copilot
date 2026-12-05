/**
 * Golden Novel Agent Evaluation Suite
 *
 * Covers the five core failure modes of long-form Chinese web-novel agents:
 * 1. Golden opening hook & protagonist agency (玄幻黄金开篇)
 * 2. Strict state & continuity carry-over (都市连载状态连续性)
 * 3. Story Vault trigger-term & foreshadowing payoff (悬疑伏笔回收)
 * 4. Dialogue density & anti-AI-prose discipline (古言宅斗对白与去AI腔)
 * 5. Low-token budget & tool-call efficiency (长篇低 Token 预算与轮次纪律)
 */

export interface EvalCaseDefinition {
  id: string;
  name: string;
  category: 'golden_opening' | 'continuity' | 'foreshadow_payoff' | 'dialogue_pacing' | 'token_budget';
  bible: string;
  rollingSummary: string;
  openLoops: string[];
  lastChapterTail?: string;
  chapterIndex: number;
  totalChapters: number;
  chapterGoal: string;
  protagonistNames: string[];
  minChapterWords: number;
  requiredTerms: string[];
  forbiddenTerms: string[];
  maxContextTokens: number;
  maxTurns: number;
  /** Deterministic offline fixture for zero-cost CI/regression runs */
  offlineFixture: {
    toolCallsBeforeSubmit: Array<{ name: string; args: Record<string, unknown> }>;
    scenePlan: Array<{ purpose: string; conflict: string; new_info: string }>;
    chapterText: string;
    reviewNotes: string;
  };
}

export const GOLDEN_NOVEL_EVAL_SUITE: EvalCaseDefinition[] = [
  {
    id: 'golden_opening_xuanhuan',
    name: '玄幻黄金开篇：退婚当场反杀立钩子',
    category: 'golden_opening',
    bible: '主角林远，青云城林家旁系，掌心藏有残缺祖符。开篇被宗门使者当众退婚并逼交灵田契约。文风冷冽克制，禁止大段世界观说教。',
    rollingSummary: '开篇第一章，尚无前情。',
    openLoops: ['祖符的真正来历', '退婚背后的林家内鬼'],
    chapterIndex: 1,
    totalChapters: 300,
    chapterGoal: '林远在演武台当众撕毁退婚书，激活残缺祖符反压使者，并在章末发现内鬼线索。',
    protagonistNames: ['林远'],
    minChapterWords: 450,
    requiredTerms: ['林远', '祖符', '演武台'],
    forbiddenTerms: ['本章完', '令人叹为观止'],
    maxContextTokens: 15000,
    maxTurns: 4,
    offlineFixture: {
      toolCallsBeforeSubmit: [{ name: 'read_story_vault', args: { aspect: 'active_plots' } }],
      scenePlan: [
        { purpose: '开篇即冲突', conflict: '赵使者当众退婚并索要灵田契约', new_info: '林远并未服软' },
        { purpose: '金手指破局', conflict: '使者威压镇场，林远掌心祖符反噬其灵力', new_info: '祖符可吞噬灵压' },
        { purpose: '章末留钩子', conflict: '退婚书夹层掉出林家大长老私印', new_info: '内鬼就在台下' },
      ],
      chapterText: [
        '演武台上的风卷着碎雪，刮得人脸上生疼。',
        '“签了这份退婚书，再把城东三亩灵田契约交出来，青云宗还能留你一条生路。”赵使者站在高台边缘，指尖一抖，一纸婚书直直甩向林远面门。',
        '台下哄笑声四起。林远没有躲，抬手两指夹住纸角，目光冷得像冰。',
        '“婚可以退，灵田是林家先祖用命换来的，凭什么给你？”林远往前踏出一步，脚下青砖发出一声闷响。',
        '赵使者脸色一沉，炼气六层的灵压轰然砸落，逼得前排弟子连连后退。他冷笑道：“一个经脉尽毁的废物，也敢跟我讲规矩？”',
        '压力临身的瞬间，林远掌心那道沉寂三年的残缺祖符突然滚烫，像一张饥饿的嘴，竟将涌来的灵压硬生生撕开一道口子，倒灌进他枯竭的丹田！',
        '林远借势暴起，反手一掌拍碎案几，将退婚书撕成两半，碎纸迎着风雪扑在赵使者脸上。',
        '“滚回去告诉青云宗，今日的债，三个月后我亲自上山讨。”',
        '赵使者惊怒交加，刚想再度出手，却发现自己丹田灵力竟被硬生生抽走三成，脸色骤白，仓皇收势后退。',
        '演武台死寂一片。林远低头扫过地上的残纸，忽然瞳孔一缩——撕裂的婚书夹层里，赫然印着一枚沾着朱砂的林家大长老私印，而台下最前排，大长老正死死盯着他的右手，嘴角缓缓勾起一抹森冷的笑。',
      ].join('\n\n'),
      reviewNotes: '开篇无说教直接入冲突，主角主动反击，章末私印与大长老目光形成强钩子。',
    },
  },
  {
    id: 'continuity_state_urban',
    name: '都市连载连续性：承接伤势与筹码状态',
    category: 'continuity',
    bible: '都市商战悬疑。主角周沉左手在上一章被碎玻璃划伤缠着纱布，手里握着唯一一份加密U盘。对手陆明远正在楼下封锁出口。',
    rollingSummary: '【近期记忆】第12章末尾，周沉从档案室砸窗逃脱，左手划伤缠了白纱布，拿到加密U盘，听到楼下警笛与陆明远手下的脚步声。',
    openLoops: ['加密U盘里的真实账本', '陆明远背后的资金方'],
    lastChapterTail: '周沉把加密U盘塞进内袋，左手纱布渗出一道暗红，楼下铁门忽然传来沉重的撞击声。',
    chapterIndex: 13,
    totalChapters: 200,
    chapterGoal: '周沉带着伤手利用消防通道脱身，反设局把假U盘留给追兵，并在地铁口接到神秘来电。',
    protagonistNames: ['周沉'],
    minChapterWords: 450,
    requiredTerms: ['周沉', '纱布', 'U盘'],
    forbiddenTerms: ['本章完', '左手完好无损'],
    maxContextTokens: 15000,
    maxTurns: 4,
    offlineFixture: {
      toolCallsBeforeSubmit: [
        { name: 'read_summary', args: { scope: 'recent_3' } },
        { name: 'read_chapter', args: { chapter_index: 12 } },
      ],
      scenePlan: [
        { purpose: '无缝承接追兵压力', conflict: '铁门被撞开，周沉左手渗血无法硬拼', new_info: '消防井可通地下车库' },
        { purpose: '调包脱身', conflict: '追兵逼近拐角', new_info: '周沉故意遗落一枚空白备用U盘拖延时间' },
        { purpose: '新危机钩子', conflict: '刚进地铁站，加密手机号突然响起', new_info: '对方报出了周沉母亲病房的门牌号' },
      ],
      chapterText: [
        '铁门轰然撞开的那一刻，周沉已经翻进了二楼拐角的消防井。',
        '他左手缠着的纱布在铁梯上蹭了一下，钻心的疼顺着小臂往上窜，暗红很快浸透了外层。周沉咬紧牙关，只用右手扣住梯级，借着黑暗滑到地下二层。',
        '头顶手电光柱乱晃，陆明远手下的骂声顺着井壁砸下来：“封死车库出口！他手上有伤，跑不远！”',
        '周沉躲在一辆货车后面，从口袋里摸出两枚一模一样的黑色U盘。真正装着账本的那枚被他用胶带粘在皮带内侧，另一枚空白的，他随手丢在通往东门的水渍边，顺脚踢翻了一个空油漆桶。',
        '“在东门！”杂乱的脚步声立刻被声响引走。',
        '周沉趁机猫腰钻进保洁通道，顺着通风廊道一路抢到地铁口。冷风灌进衣领，他刚挤进晚高峰的人流，兜里那部从未存过联系人的旧手机却突兀地震动起来。',
        '周沉按下接听键，还没开口，听筒里就传来一道带着电流杂音的笑声。',
        '“周沉，假U盘留得很聪明。可惜，仁和医院七楼302病房，现在只有你母亲一个人——你打算用哪只手来换？”',
      ].join('\n\n'),
      reviewNotes: '严格延续左手纱布与U盘状态，不重复上章尾句，节奏紧凑。',
    },
  },
  {
    id: 'foreshadow_payoff_mystery',
    name: '悬疑伏笔回收：命中资料库线索并推高悬念',
    category: 'foreshadow_payoff',
    bible: '民国奇案。主角沈砚是租界法医，此前在第3章发现死者袖口有“白渡桥钟表行”油墨，一直未解。',
    rollingSummary: '【中期记忆】第3章死者袖口留有白渡桥钟表行特制油墨。【近期记忆】第18章沈砚潜入钟表行地下室，发现停在三点一刻的铜钟。',
    openLoops: ['白渡桥钟表行油墨来源', '三点一刻停摆铜钟的暗格'],
    chapterIndex: 19,
    totalChapters: 120,
    chapterGoal: '沈砚破解铜钟暗格，回收白渡桥油墨伏笔，发现下一名受害者竟是巡捕房探长。',
    protagonistNames: ['沈砚'],
    minChapterWords: 450,
    requiredTerms: ['沈砚', '白渡桥', '油墨'],
    forbiddenTerms: ['本章完', '不禁'],
    maxContextTokens: 15000,
    maxTurns: 4,
    offlineFixture: {
      toolCallsBeforeSubmit: [
        { name: 'read_story_vault', args: { aspect: 'pending_foreshadowing' } },
        { name: 'search_references', args: { query: '白渡桥' } },
      ],
      scenePlan: [
        { purpose: '拆解铜钟机关', conflict: '楼上脚步声逼近，时间极短', new_info: '三点一刻对应钟摆暗扣' },
        { purpose: '回收油墨伏笔', conflict: '暗格内竟是伪造证件印版', new_info: '白渡桥油墨是特制防伪记号' },
        { purpose: '升级悬念', conflict: '印版旁压着一张墨迹未干的讣告', new_info: '名字写着巡捕房陈探长，落款日期是今晚' },
      ],
      chapterText: [
        '地下室的煤油灯火苗晃了一下，楼板上方忽然传来皮鞋踩踏木梯的咯吱声。',
        '沈砚来不及退走，伸手按住那座停在三点一刻的西洋铜钟。指针卡得很死，但钟盘边缘有一道极细的油渍——和第3章死者袖口蹭到的白渡桥特制油墨，气味分毫不差。',
        '“不是停摆，是有人故意把指针锁死在这个刻度。”沈砚低声自语，反手捏住镊子，顺着三点一刻的缝隙猛地一挑。',
        '咔哒一声轻响，铜钟底座弹开半寸，一股刺鼻的松节油味扑面而来。',
        '里面没有金条，只有三块刻满编号的铜质印版，旁边摆着一小瓶暗蓝色的白渡桥油墨。沈砚瞬间明白过来：死者根本不是误入钟表行，他是替人验货时，被印版上的毒油墨灭了口！',
        '楼梯口的光线越压越近，门锁发出钥匙转动的脆响。',
        '沈砚抓起印版底下的那张纸塞进风衣，借着煤油灯最后一瞥，呼吸骤然一滞——那是一张墨迹还没干透的讣告，黑框里写着巡捕房陈探长的名字，而死亡时间，正是今晚十点。',
      ].join('\n\n'),
      reviewNotes: '精准回收白渡桥油墨伏笔，并用未干讣告引爆下一章危机。',
    },
  },
  {
    id: 'dialogue_pacing_ancient',
    name: '古言宅斗对白与节奏：高密度潜台词去 AI 腔',
    category: 'dialogue_pacing',
    bible: '古言权谋宅斗。女主谢明珠重生回及笄前夜，继母柳氏正借敬茶试探她是否知晓库房亏空。文风利落含锋，多用短句对白，禁用“宛如、犹如、缓缓、微微、涌上心头”。',
    rollingSummary: '谢明珠重生后不动声色查清了柳氏挪用嫁妆账目，今日花厅对峙。',
    openLoops: ['柳氏私吞生母嫁妆的账册藏处'],
    chapterIndex: 5,
    totalChapters: 180,
    chapterGoal: '花厅饮茶交锋，谢明珠以退为进逼柳氏露出马脚，并借老夫人之手封存库房。',
    protagonistNames: ['谢明珠'],
    minChapterWords: 450,
    requiredTerms: ['谢明珠', '柳氏', '库房'],
    forbiddenTerms: ['宛如', '犹如', '涌上心头', '本章完'],
    maxContextTokens: 15000,
    maxTurns: 4,
    offlineFixture: {
      toolCallsBeforeSubmit: [{ name: 'read_story_vault', args: { aspect: 'active_plots' } }],
      scenePlan: [
        { purpose: '敬茶试探', conflict: '柳氏话里藏针试探账目', new_info: '茶盏里藏着安神粉' },
        { purpose: '以退为进', conflict: '谢明珠故意装病打翻茶盏', new_info: '顺势把老夫人请进花厅' },
        { purpose: '将军封库', conflict: '当众提出核对嫁妆清单', new_info: '柳氏脸色大变被迫交出钥匙' },
      ],
      chapterText: [
        '花厅里碳火烧得正旺，柳氏端着青瓷茶盏推到桌前，笑得滴水不漏。',
        '“明珠，明儿就是你及笄的日子，母亲替你把库房的账拢了一遍，怕你累着，便没拿来烦你。”',
        '谢明珠垂眼盯着茶面上那层极淡的白沫，指尖在袖口轻轻一叩，抬眸笑道：“母亲操持中馈辛苦，女儿怎敢劳烦。只是昨夜梦里见着生母，她老人家问起那对东海珊瑚树，女儿竟答不上来如今收在何处。”',
        '柳氏端茶的手猛地顿住，瓷盖碰出清脆一响。',
        '“珊瑚树自然好好锁在库房里，好端端的提这个做什么？”',
        '“我也这样回的，可母亲若不让我亲眼瞧一眼，今夜怕是又要梦魇。”谢明珠说着起身行礼，袖角却“不小心”扫过茶盏。滚烫的茶水哗啦泼在青砖上，溅了柳氏一裙摆。',
        '门外恰好传来拐杖笃笃点地的声音，老夫人皱眉踏进花厅：“大清早的，闹什么？”',
        '谢明珠抢在柳氏开口前跪下，眼圈一红：“祖母恕罪，女儿只是想趁及笄前核对生母嫁妆，免得外头说母亲克扣庶务，谁知一急竟打翻了茶。”',
        '老夫人目光如刀扫过柳氏发白的脸，冷声道：“既如此，来人，拿柳氏腰间的库房钥匙，今日当着阖府的面，一笔一笔对清楚！”',
      ].join('\n\n'),
      reviewNotes: '全篇零 AI 腔，高密度对话交锋，冲突一步步升级到当众封库。',
    },
  },
  {
    id: 'token_budget_discipline',
    name: '长篇 Token 预算与轮次纪律：禁止全量灌入',
    category: 'token_budget',
    bible: '科幻末世长篇。主角陈默在第七避难所维修反应堆，全书设定极长，要求 Agent 严控上下文预算并在 3 轮内完成高质量草稿提案。',
    rollingSummary: '【长期记忆】第七避难所能源核心只剩72小时。【近期记忆】第88章陈默发现冷却液管道被人为割裂。',
    openLoops: ['割裂冷却管道的内奸身份', '反应堆备用芯片位置'],
    chapterIndex: 89,
    totalChapters: 500,
    chapterGoal: '陈默在辐射警报下封堵管道，靠热成像锁出通风口里的破坏者。',
    protagonistNames: ['陈默'],
    minChapterWords: 450,
    requiredTerms: ['陈默', '反应堆', '管道'],
    forbiddenTerms: ['本章完'],
    maxContextTokens: 12000,
    maxTurns: 3,
    offlineFixture: {
      toolCallsBeforeSubmit: [{ name: 'read_summary', args: { scope: 'recent_3' } }],
      scenePlan: [
        { purpose: '抢修倒计时', conflict: '反应堆核心温度飙升，冷却管道喷涌白雾', new_info: '手动焊封只有九十秒窗口' },
        { purpose: '锁出内奸', conflict: '封堵瞬间头顶通风口传出金属摩擦声', new_info: '热成像扫到一张熟悉的脸' },
      ],
      chapterText: [
        '红色警示灯把反应堆舱室割成一片刺眼的血色，刺耳的蜂鸣震得耳膜发麻。',
        '陈默扣死防护面罩，拖着三十公斤的液态焊枪冲进白雾。断裂的冷却液管道像一头失控的毒蛇，高压雾气打在防护服上啪啪作响，胸口剂量计的数字正疯狂跳动。',
        '“核心温度突破临界，还有九十秒！”通讯器里传来总控台嘶哑的吼声，“三号阀门打不开，陈默，你必须手动焊死主回流口！”',
        '“别催，给我压低二号泵的背压！”陈默反手把备用卡箍砸进接口，单膝跪在滚烫的铁格栅上，双手死死卡住管道断口，按下焊枪开关。',
        '刺目的蓝白电弧炸开，高温瞬间烤焦了他的手套外层，焦糊味混着金属腥气钻进呼吸阀。他咬着牙纹丝不动，硬生生把裂口一寸寸咬合。',
        '管道剧烈震颤了两下，发出令人牙酸的金属呻吟，终于被一圈炽亮的焊缝强行锁死。',
        '倒计时停在第十一秒，压力表指针终于开始回落，通讯器里爆出一阵劫后余生的欢呼。',
        '陈默长出一口气，刚要关闭头盔红外视野，余光却猛地扫过头顶三米处的检修通风口——那里明明早已断电封锁，热成像画面里，却有一道蜷缩的人影正悄悄往后退，手里攥着的，赫然是总控室独有的蓝色权限卡。',
        '陈默没有出声，不动声色地把焊枪调到最大功率，缓缓抬起枪口对准了通风口格栅。',
      ].join('\n\n'),
      reviewNotes: '2 轮完成工具读取+提案提交，严格控制在 Token 预算与轮次红线内。',
    },
  },
];
