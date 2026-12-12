/* =========================================================
   store.js — 单一数据源
   · 车辆 / 故障 / 检修任务 / 检修记录 / 诊断记录 / 知识库
   · 所有统计由真实记录实时计算，不写死数字
   · localStorage 持久化；可在 Node 中注入内存 storage 做测试
   ========================================================= */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'cg-ai-mro:v3';
  var SCHEMA_VERSION = 3;
  /* P0-1：导出脱敏哨兵。导入时识别此值，避免用占位串覆盖本机真实密钥。 */
  var REDACTED = '[REDACTED]';

  var SYSTEMS = ['转向架', '制动', '牵引', '辅助供电', '车门', '空调', '列车网络控制'];
  var VEHICLE_TYPES = ['A型车', 'B型车', 'L型车', '市域D型车'];
  var VEHICLE_STATUS = ['运营', '检修中', '停用'];
  var TASK_STATUS = ['待处理', '进行中', '已完成'];
  var TASK_TYPES = ['日检', '月检', '专项检修', '临修', '架修'];
  var FAULT_STATUS = ['待处理', '处理中', '待复测', '已闭环'];
  var SEVERITY = ['高', '中', '低'];
  var PRIORITY = ['高', '中', '低'];

  /* ---------- v3.0 新增枚举 ---------- */
  var KB_STATUS = ['草稿', '待审核', '已发布', '已停用'];
  var FAULT_SOURCES = ['司机报修', '巡检', '车载监测', '计划检修'];
  var ROLES = ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'];
  var REJECT_REASONS = ['现象不符', '实际原因不同', '规程依据不充分', '多因复合', '其他'];
  var MISS_STATUS = ['待扩充', '已扩充', '已忽略'];
  var HANDOVER_STATUS = ['待接收', '已接收', '超时挂起', '已关闭'];

  /* ---------------- 工具 ---------------- */
  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function fmtDate(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function fmtDateTime(d) {
    return fmtDate(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function daysAgo(n, hour, minute) {
    var d = new Date();
    d.setDate(d.getDate() - n);
    d.setHours(hour == null ? 9 : hour, minute == null ? 0 : minute, 0, 0);
    return d;
  }
  function isoDay(n, h) { return fmtDate(daysAgo(n, h)); }
  function isoTime(n, h, m) { return fmtDateTime(daysAgo(n, h, m)); }

  function uid(prefix) {
    return prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function sortBy(arr, key, dir) {
    var sign = dir === 'asc' ? 1 : -1;
    return arr.slice().sort(function (a, b) {
      var x = a[key], y = b[key];
      if (x == null) x = '';
      if (y == null) y = '';
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign;
      return String(x) < String(y) ? -1 * sign : String(x) > String(y) ? sign : 0;
    });
  }

  /* 知识库条目归一化：种子把编号放在 id 上，统一补出 code；
     causes / checks / refs 统一为数组，避免 UI 与检索分支各写一套 */
  function normalizeKb(list) {
    (list || []).forEach(function (k) {
      k.code = k.code || k.id;
      if (!Array.isArray(k.causes)) k.causes = k.causes ? [k.causes] : [];
      if (!Array.isArray(k.checks)) k.checks = k.checks ? [k.checks] : [];
      if (!Array.isArray(k.refs)) k.refs = k.refs ? [k.refs] : [];
    });
  }

  /* ---------------- 数据结构 ---------------- */
  function emptyState() {
    return {
      version: SCHEMA_VERSION,
      meta: {
        demo: false,
        createdAt: fmtDateTime(new Date()),
        updatedAt: fmtDateTime(new Date())
      },
      settings: {
        ai: {
          enabled: false,
          endpoint: '',
          model: '',
          apiKey: '',
          note: '留空则使用本地知识库规则推理（演示模式）'
        },
        org: '城轨车辆检修中心'
      },
      vehicles: [],
      faults: [],
      tasks: [],
      records: [],
      diagnoses: [],
      kb: [],

      /* ---------- v3.0 生产化集合 ---------- */
      users: [],            // 账号与角色
      audit: [],            // 操作审计（只追加）
      notifications: [],     // 站内消息 / 企微通知留痕
      kbMiss: [],            // 知识未命中清单
      handovers: [],         // 交接班移交单
      backups: [],           // 备份快照
      conflicts: [],         // 离线同步冲突留痕
      offlineQueue: [],      // 离线待上传队列

      /* 埋点计数（fr-08 命中率 / 采纳率口径） */
      metrics: {
        search: { total: 0, hit: 0 },   // 知识检索次数 / 命中次数
        diag: { total: 0, reviewed: 0, adopted: 0 } // 诊断总数 / 已回填 / 采纳
      }
    };
  }

  /* ---------------- 知识库种子（7 系统 × 3 条） ---------------- */
  function seedKb() {
    return [
      /* ---------- 转向架 ---------- */
      {
        id: 'KB-BOG-01', system: '转向架', name: '轴箱轴承温度异常',
        symptom: '运行中轴温监测报警，轴箱温度持续高于 70℃，或与环境温差超过 40K，同侧对比明显偏高。',
        causes: ['轴承润滑脂劣化、缺失或加注过量', '轴箱密封失效，进水进尘污染润滑脂', '轴承滚子剥落、保持架磨损', '轴箱定位座安装偏差导致偏载'],
        checks: ['停车后红外测温复测，同车同侧四点对比', '开盖检查润滑脂颜色、含水量与金属屑', '检查密封圈、防尘罩与呼吸孔', '检查一系悬挂与定位座间隙、紧固状态'],
        handling: '轴温超过 90℃ 立即退出服务并扣车；更换轴承单元后做跑合试验；连续跟踪 3 个运用日的轴温趋势。',
        scope: 'A/B 型车转向架轴箱装置（含接地装置侧）',
        refs: ['TJ/CL 300-2019 动车组转向架检修规程', '车辆段轴温监测作业指导书 WI-ZX-014'],
        tags: ['轴温', '轴承', '润滑脂', '轴箱', '温度', '异响']
      },
      {
        id: 'KB-BOG-02', system: '转向架', name: '轮对踏面擦伤 / 剥离',
        symptom: '运行中出现周期性振动与“哒哒”异音，踏面可见擦伤、剥离或凹陷，车辆平稳性指标下降。',
        causes: ['制动时轮轨粘着不足导致滑行', '防滑阀响应迟滞或防空转功能异常', '闸片材质与制动缸压力匹配不当', '轨面油污、落叶或潮湿造成低粘着'],
        checks: ['静态测量踏面擦伤深度、长度与周向位置', '检查防滑阀排气动作与响应时间', '调取制动缸压力曲线与滑行记录', '查看轮对镟修记录与径跳、同轴差'],
        handling: '擦伤深度超过 0.5mm 或长度超过 20mm 需安排镟轮；同步排查防滑系统，避免重复擦伤。',
        scope: '各型车动力轮对与非动力轮对',
        refs: ['TB/T 449 机车车辆车轮轮缘踏面外形', '车辆段轮对镟修作业指导书 WI-ZX-022'],
        tags: ['踏面', '擦伤', '剥离', '轮对', '振动', '镟轮']
      },
      {
        id: 'KB-BOG-03', system: '转向架', name: '空气弹簧漏气 / 车体高度异常',
        symptom: '车体一侧偏低或高度不一致，空气弹簧压力异常，过弯时侧滚偏大，严重时触发高度异常报警。',
        causes: ['空气弹簧胶囊老化、破损或帘布层剥离', '高度调整阀失调或连杆脱落', '差压阀故障导致左右压力失衡', '管路接头、排风塞泄漏'],
        checks: ['保压试验：充风至定压后观察 5min 压降', '皂液检查胶囊、接头与排风塞', '检查高度调整阀连杆长度与动作', '对比同车四位高度与压力值'],
        handling: '保压压降超过 0.02MPa/5min 判定泄漏；更换胶囊后重新调整车体高度并复做保压试验。',
        scope: 'A/B 型车二系空气弹簧悬挂',
        refs: ['车辆段空气弹簧检修工艺卡 GY-KQ-007'],
        tags: ['空气弹簧', '漏气', '车体高度', '悬挂', '压降']
      },

      /* ---------- 制动 ---------- */
      {
        id: 'KB-BRK-01', system: '制动', name: '制动缸压力波动 / 不缓解',
        symptom: '制动缸压力表指针抖动，常用制动后不缓解或缓解明显迟缓，HMI 报制动控制单元故障。',
        causes: ['中继阀或制动控制单元（BCU）故障', '压力传感器零点漂移', '管路存在水分，低温冰堵', '缓解电磁阀卡滞或线圈失效'],
        checks: ['读取 BCU 故障码与制动缸压力曲线', '校验压力传感器输出与标准表对比', '打开排水塞检查管路含水、含油', '手动测试缓解电磁阀动作与排气'],
        handling: '单点不缓解立即隔离该车制动并限速回段；更换中继阀/传感器后按标准做制动性能试验。',
        scope: '各型车空气制动系统（含停放制动）',
        refs: ['TB/T 2231 铁道车辆制动系统通用技术条件', '车辆段制动试验作业指导书 WI-ZD-003'],
        tags: ['制动缸', '压力', '不缓解', 'BCU', '中继阀', '传感器']
      },
      {
        id: 'KB-BRK-02', system: '制动', name: '闸片 / 闸瓦磨耗到限',
        symptom: '闸片剩余厚度低于限值，制动距离变长，制动时出现金属摩擦音，制动盘表面出现热斑。',
        causes: ['磨耗到限未按周期更换', '闸片材质批次差异导致异常磨耗', '制动缸压力偏高，长期过制动', '闸片与制动盘间隙不均造成偏磨'],
        checks: ['测量闸片剩余厚度与同轴偏磨量', '检查制动盘磨耗量、热斑与裂纹', '校验制动缸压力与调整器行程', '核对闸片更换周期与批次记录'],
        handling: '剩余厚度低于厂家限值（典型 5mm）成对更换；同轴闸片必须同批次，更换后做制动试验。',
        scope: '各型车踏面制动与盘形制动',
        refs: ['车辆段闸片更换工艺卡 GY-ZD-011'],
        tags: ['闸片', '闸瓦', '磨耗', '制动盘', '偏磨', '金属摩擦音']
      },
      {
        id: 'KB-BRK-03', system: '制动', name: '空气制动系统泄漏',
        symptom: '列车管压力下降偏快，空压机启停频繁，停放一段时间后总风压力不足。',
        causes: ['制动软管老化开裂', '管接头松动或密封胶失效', '排水阀、塞门密封不良', '制动单元内部（膜板、阀座）泄漏'],
        checks: ['分段保压试验，逐段隔离定位', '皂液涂刷接头、软管与阀体查漏', '统计空压机运行率与启停间隔', '检查干燥器排水与再生状态'],
        handling: '压降超过标准值更换软管与密封件；修复后重做气密性试验并记录压降曲线。',
        scope: '各型车列车管、总风管及制动单元',
        refs: ['车辆段气密性试验作业指导书 WI-ZD-008'],
        tags: ['泄漏', '压降', '软管', '接头', '空压机', '保压']
      },

      /* ---------- 牵引 ---------- */
      {
        id: 'KB-TR-01', system: '牵引', name: '牵引变流器 IGBT 过温',
        symptom: 'HMI 报 IGBT 过温，牵引功率受限或封锁，模块温度超过 85℃，冷却风机转速异常。',
        causes: ['冷却风机转速不足或滤网堵塞', '冷却液不足、循环不畅或散热器脏堵', '温度传感器偏差', '模块导热硅脂老化、接触热阻增大'],
        checks: ['检查冷却风机运行状态与滤网清洁度', '检查冷却液液位、流量与散热器表面', '对比同车多模块温度分布', '测量温度传感器阻值与标准曲线'],
        handling: '清洁滤网、补充冷却液后可恢复；再次过温则更换功率模块并做负载试验，记录温升曲线。',
        scope: 'A/B 型车牵引变流器（含冷却单元）',
        refs: ['牵引变流器维护手册 MT-TR-002', '车辆段牵引系统故障处理指引 WI-QY-006'],
        tags: ['IGBT', '过温', '牵引封锁', '冷却', '风机', '滤网', '温度']
      },
      {
        id: 'KB-TR-02', system: '牵引', name: '牵引电机轴承异音 / 振动',
        symptom: '牵引电机端部异音，振动值超标（典型 > 4.5mm/s），轴承温升异常。',
        causes: ['轴承润滑不足或润滑脂污染', '轴承滚道剥落、保持架损伤', '联轴节不对中或弹性元件老化', '电机气隙不均产生电磁振动'],
        checks: ['听音并采集振动频谱，定位故障频率', '检查润滑脂状态与加注量', '测量联轴节同轴度与径向跳动', '测量定转子气隙均匀度'],
        handling: '振动超过 4.5mm/s 停机检查；更换轴承并复测振动，必要时做动平衡与对中调整。',
        scope: '各型车牵引电机及联轴节',
        refs: ['牵引电机检修工艺卡 GY-QY-004'],
        tags: ['牵引电机', '轴承', '异音', '振动', '联轴节', '温升']
      },
      {
        id: 'KB-TR-03', system: '牵引', name: '牵引丢失 / 功率封锁',
        symptom: '某动车牵引力突降，HMI 报牵引封锁，故障码指向逆变模块或驱动板。',
        causes: ['IGBT 驱动板故障或光纤通信中断', '直流母线过压/欠压保护动作', '电机温度传感器开路或短路', '控制单元通信中断、软件异常'],
        checks: ['下载并解析故障记录，确认首个故障码', '测量直流母线电压与纹波', '检查驱动板指示灯与光纤连接', '测量电机温度传感器回路阻值'],
        handling: '复位后仍封锁则隔离该动车组，回段更换驱动板；保留故障数据用于批次性分析。',
        scope: '各型车牵引传动控制系统',
        refs: ['车辆段牵引封锁故障处理指引 WI-QY-009'],
        tags: ['牵引丢失', '功率封锁', '驱动板', '母线', '传感器', '故障码']
      },

      /* ---------- 辅助供电 ---------- */
      {
        id: 'KB-AUX-01', system: '辅助供电', name: '辅助逆变器输出电压不平衡',
        symptom: '辅助负载三相电压偏差超过 5%，客室照明闪烁，空调启动困难或频繁保护。',
        causes: ['逆变模块单相桥臂故障', '输出滤波电容容值衰减', '负载分配严重不平衡', '电压采样回路偏差'],
        checks: ['测量三相输出电压、频率与波形畸变', '测量滤波电容容值与 ESR', '核对各相负载分配', '校验电压采样板与基准'],
        handling: '偏差超过 5% 更换逆变模块；恢复后带载运行 30min，记录三相电压与电流。',
        scope: '各型车辅助逆变电源（SIV）',
        refs: ['辅助供电系统维护手册 MT-AUX-001'],
        tags: ['辅助逆变器', '电压不平衡', '照明闪烁', '滤波电容', '三相']
      },
      {
        id: 'KB-AUX-02', system: '辅助供电', name: '蓄电池电压低 / 充电异常',
        symptom: '停放后蓄电池电压低于 90V，升弓或启动困难，HMI 报蓄电池欠压。',
        causes: ['充电机故障或输出限流', '蓄电池组单节失效、内阻增大', '存在常带电负载漏电', '温度补偿失效导致欠充'],
        checks: ['测量单节电压与内阻，找出偏差单体', '检查充电机输出电压、电流', '做整车漏电流测试', '检查温度传感器与充电曲线'],
        handling: '单节电压偏差超过 0.5V 更换单体；漏电流超标逐路排查常带电负载；更换后做容量核对放电。',
        scope: '各型车蓄电池组与充电机',
        refs: ['车辆段蓄电池维护作业指导书 WI-FZ-012'],
        tags: ['蓄电池', '欠压', '充电机', '内阻', '漏电', '升弓']
      },
      {
        id: 'KB-AUX-03', system: '辅助供电', name: '辅助回路接地故障',
        symptom: 'HMI 报辅助回路接地，绝缘电阻低于 0.5MΩ，严重时无法送电。',
        causes: ['电缆绝缘破损、磨穿', '电加热器受潮或绝缘老化', '连接器进水、凝露', '负载设备内部绝缘损坏'],
        checks: ['分段摇测绝缘电阻，缩小故障区间', '检查加热器、连接器与过孔密封', '逐路断开负载定位故障支路', '检查排水孔与箱体密封状态'],
        handling: '绝缘低于 0.5MΩ 禁止送电；烘干或更换受损电缆，修复后复测绝缘并做耐压试验。',
        scope: '各型车辅助供电回路与负载',
        refs: ['车辆段电气绝缘测试作业指导书 WI-FZ-018'],
        tags: ['接地', '绝缘', '受潮', '电缆', '连接器', '漏电']
      },

      /* ---------- 车门 ---------- */
      {
        id: 'KB-DOOR-01', system: '车门', name: '客室车门开关不到位',
        symptom: '车门关闭后间隙超标或反复开关，门控器报障碍物，发车联锁无法建立。',
        causes: ['门密封条老化变形、压缩量不足', '导轨、滑轮磨损导致运行阻力增大', '障碍物检测灵敏度漂移', '门控器参数漂移或位置传感器偏差'],
        checks: ['测量门扇间隙、V 形尺寸与高低差', '检查导轨润滑与滑轮磨损量', '复核障碍物检测电流曲线', '导出门控器日志，核对开关门时间'],
        handling: '间隙超差调整门扇与止挡；更换密封条/滑轮后做 20 次开关试验并复核联锁。',
        scope: '各型车客室电动塞拉门 / 内藏门',
        refs: ['车门系统维护手册 MT-DR-003', '车辆段车门调整工艺卡 GY-DR-005'],
        tags: ['车门', '开关不到位', '间隙', '导轨', '滑轮', '障碍物', '联锁']
      },
      {
        id: 'KB-DOOR-02', system: '车门', name: '车门开关异响',
        symptom: '开关门过程中出现金属摩擦声或撞击声，乘客投诉明显。',
        causes: ['导轨缺润滑或异物卡滞', '携门架轴承磨损、游隙增大', '门扇下摆臂松动', '止挡缓冲头老化失效'],
        checks: ['清洁导轨并检查异物', '检查携门架轴承游隙与滚轮磨损', '紧固下摆臂螺栓至规定力矩', '检查缓冲头压缩量与老化'],
        handling: '清洁润滑并按规定力矩紧固；仍有异响更换轴承与缓冲头，做开关门试验确认。',
        scope: '各型车客室车门机构',
        refs: ['车辆段车门异响处理指引 WI-DR-007'],
        tags: ['车门', '异响', '导轨', '轴承', '下摆臂', '缓冲']
      },
      {
        id: 'KB-DOOR-03', system: '车门', name: '单车门无法开启',
        symptom: '停站后单个车门不动作，门控器指示灯异常，其余车门正常。',
        causes: ['门控器供电或通信故障', '开门电磁阀卡滞、线圈烧损', '门锁机构未完全解锁', '乘客紧急解锁装置误动作未复位'],
        checks: ['检查门控器供电与通信指示灯', '手动解锁测试机械机构是否顺畅', '测量电磁阀线圈阻值与动作', '复位紧急解锁手柄并确认信号'],
        handling: '按规程隔离该门并悬挂警示牌，回段更换门控器或电磁阀，恢复后做功能试验。',
        scope: '各型车客室车门控制系统',
        refs: ['车门系统故障处理指引 WI-DR-011'],
        tags: ['车门', '无法开启', '门控器', '电磁阀', '门锁', '紧急解锁']
      },

      /* ---------- 空调 ---------- */
      {
        id: 'KB-AC-01', system: '空调', name: '客室制冷不足',
        symptom: '客室温度高于设定值 3℃ 以上，出风温度偏高，乘客投诉闷热。',
        causes: ['制冷剂不足或系统泄漏', '冷凝器脏堵、散热不良', '压缩机效率下降、电流异常', '新风阀开度过大或回风滤网堵塞'],
        checks: ['测量系统高低压与出风温度', '清洗冷凝器、检查风扇运行', '测量压缩机运行电流与吸排气温度', '复核新风阀开度与回风滤网压差'],
        handling: '查漏并补充制冷剂；清洗换热器与滤网；制冷量仍不足则更换压缩机并做性能测试。',
        scope: '各型车客室空调机组',
        refs: ['空调系统维护手册 MT-AC-002'],
        tags: ['空调', '制冷不足', '制冷剂', '冷凝器', '压缩机', '出风温度', '滤网']
      },
      {
        id: 'KB-AC-02', system: '空调', name: '空调机组异响 / 振动',
        symptom: '机组运行时有明显振动与噪声，风机电流波动，客室噪声超标。',
        causes: ['风机轴承磨损', '叶轮积尘导致动不平衡', '减振座老化、开裂', '紧固件松动、面板共振'],
        checks: ['断电后手动盘车检查卡滞', '检查轴承游隙与润滑状态', '清洁叶轮并做动平衡', '检查减振座与紧固件力矩'],
        handling: '更换轴承/减振座，清洁叶轮；复测振动与噪声，必要时整体更换风机单元。',
        scope: '各型车空调通风机组',
        refs: ['车辆段空调机组检修工艺卡 GY-AC-004'],
        tags: ['空调', '异响', '振动', '风机', '轴承', '叶轮', '减振']
      },
      {
        id: 'KB-AC-03', system: '空调', name: '空调控制通信故障',
        symptom: 'HMI 显示空调机组离线，温度设定无效，机组维持默认工况运行。',
        causes: ['MVB/CAN 通信线松动或断线', '控制板地址冲突或拨码错误', '控制电源模块故障', '软件版本不匹配'],
        checks: ['检查通信线缆、插头与终端电阻', '核对各机组地址设置', '测量控制板供电电压', '核对软件版本与配置表'],
        handling: '紧固或更换线缆；纠正地址与版本；恢复通信后逐台做启停与温控试验。',
        scope: '各型车空调控制与网络接口',
        refs: ['列车网络与空调接口说明 IF-AC-001'],
        tags: ['空调', '通信', '离线', 'MVB', 'CAN', '地址', '软件版本']
      },

      /* ---------- 列车网络控制 ---------- */
      {
        id: 'KB-NET-01', system: '列车网络控制', name: 'TCN 网络间歇性丢包',
        symptom: 'HMI 偶发设备离线，MVB 通信错误计数持续上升，部分功能短时不可用。',
        causes: ['总线终端电阻缺失或阻值偏差', '连接器插针氧化、接触不良', '线缆屏蔽层破损、接地不良', '网关模块故障或供电波动'],
        checks: ['测量总线终端电阻（应为 120Ω 左右）', '检查连接器插针与锁紧状态', '检查屏蔽层接地与布线走向', '读取网关与各站点错误计数'],
        handling: '修复终端电阻与接地；错误计数仍上升则更换网关模块，持续监测 24h 通信质量。',
        scope: '各型车 MVB/TCN 列车网络',
        refs: ['列车网络控制系统维护手册 MT-NET-001'],
        tags: ['网络', '丢包', 'MVB', '终端电阻', '网关', '通信', '离线']
      },
      {
        id: 'KB-NET-02', system: '列车网络控制', name: '中央控制单元（CCU）异常重启',
        symptom: 'CCU 周期性重启，事件记录中断或丢失，部分控制功能短时失效。',
        causes: ['电源模块纹波过大、输出电压跌落', '看门狗触发（软件异常或任务阻塞）', '存储介质故障导致启动失败', '背板连接器接触不良'],
        checks: ['测量供电电压与纹波', '读取重启原因码与启动日志', '检查存储介质健康度与剩余空间', '重新紧固背板与插接件'],
        handling: '更换电源模块或 CCU；保留日志与黑匣子数据，提交软件问题分析。',
        scope: '各型车中央控制单元与事件记录仪',
        refs: ['列车控制单元维护手册 MT-NET-004'],
        tags: ['CCU', '重启', '看门狗', '电源', '纹波', '存储', '背板']
      },
      {
        id: 'KB-NET-03', system: '列车网络控制', name: '事件记录仪数据缺失',
        symptom: '事件记录仪部分通道无数据，时间戳跳变，下载文件不完整。',
        causes: ['存储卡写满或存在坏块', '时间同步源（NTP/北斗）失步', '采集板通道故障', '配置变更后未正确生效'],
        checks: ['检查存储余量与坏块扫描结果', '核对时间同步源与各设备时钟偏差', '做通道环回测试', '复核配置文件与版本'],
        handling: '更换存储卡；恢复时间同步；重新下发配置并验证 72h 数据完整性。',
        scope: '各型车事件记录仪与数据下载设备',
        refs: ['事件记录仪维护说明 MT-NET-009'],
        tags: ['事件记录仪', '数据缺失', '存储卡', '时间同步', '通道', '配置']
      }
    ];
  }

  /* ---------------- 车辆种子 ---------------- */
  function seedVehicles() {
    var raw = [
      ['CG-0101', 'A型车', '1号线', '西直门车辆段', 482350, '运营', '2021-06-18', 6, '主运用车，日均走行 420km'],
      ['CG-0102', 'A型车', '1号线', '西直门车辆段', 461200, '运营', '2021-06-18', 6, ''],
      ['CG-0203', 'B型车', '2号线', '太平庄车辆段', 388900, '检修中', '2020-11-02', 6, '制动系统专项检修中'],
      ['CG-0204', 'B型车', '2号线', '太平庄车辆段', 402150, '运营', '2020-11-02', 6, ''],
      ['CG-0305', 'B型车', '3号线', '车辆段东', 275400, '运营', '2022-03-25', 4, ''],
      ['CG-0306', 'B型车', '3号线', '车辆段东', 268700, '运营', '2022-03-25', 4, ''],
      ['CG-0607', 'L型车', '6号线', '五路居车辆段', 521900, '运营', '2019-09-10', 4, '高里程车，重点关注车门与走行部'],
      ['CG-0608', 'L型车', '6号线', '五路居车辆段', 198300, '停用', '2019-09-10', 4, '待牵引变流器备件，暂扣车']
    ];
    return raw.map(function (r, i) {
      return {
        id: 'V' + pad(i + 1),
        code: r[0],
        type: r[1],
        line: r[2],
        depot: r[3],
        mileage: r[4],
        status: r[5],
        commissionedAt: r[6],
        coachCount: r[7],
        remark: r[8],
        lastServiceAt: isoDay(8 + i * 4),
        nextServiceDue: null,
        createdAt: isoTime(200 + i, 9),
        updatedAt: isoTime(8 + i * 4, 17)
      };
    });
  }

  /* ---------------- 检查项模板 ---------------- */
  var CHECK_TEMPLATES = {
    '日检': [
      ['走行部外观检查', '轮对、轴箱、悬挂无异常，无漏油漏气'],
      ['制动系统功能试验', '制动施加/缓解正常，压力符合标准'],
      ['车门开关试验', '各门开关顺畅，联锁正常'],
      ['客室照明与空调', '照明正常，空调制冷/制热可用'],
      ['车载信号与通信设备', '信号显示正常，通信无中断']
    ],
    '月检': [
      ['转向架紧固件力矩复紧', '按力矩表执行，标记防松线'],
      ['轮对踏面与轮缘测量', '踏面无擦伤，轮缘厚度在限值内'],
      ['闸片/闸瓦厚度测量', '剩余厚度不低于限值'],
      ['牵引电机绝缘测试', '绝缘电阻不低于 5MΩ'],
      ['蓄电池电压与内阻', '单体电压偏差不超过 0.5V'],
      ['车门导轨润滑与间隙', '间隙符合工艺卡要求']
    ],
    '专项检修': [
      ['专项方案确认与技术交底', '方案已审批，作业人员已交底'],
      ['部件拆检与状态评估', '按专项方案完成拆检并记录'],
      ['关键尺寸/参数测量', '测量数据在标准范围内'],
      ['部件更换与复装', '更换件型号正确，力矩达标'],
      ['功能验证与试验', '专项功能试验全部通过']
    ],
    '临修': [
      ['故障复现与现象确认', '故障现象与报修一致'],
      ['故障定位与原因分析', '定位到具体部件或回路'],
      ['部件更换/参数调整', '按处理方案完成'],
      ['修复后功能验证', '功能恢复正常，无告警'],
      ['故障记录与知识库归档', '记录完整，可复用']
    ],
    '架修': [
      ['整车解体与部件清洗', '解体顺序正确，部件标识清晰'],
      ['转向架架修', '构架、轮对、悬挂按架修规程检修'],
      ['制动系统架修', '阀类、管路、单元全部检修'],
      ['牵引与辅助系统检修', '电机、变流器按规程检修'],
      ['整车组装与调试', '组装尺寸达标，静态调试通过'],
      ['整车试验与验收', '动态试验合格，资料齐全']
    ]
  };

  function makeChecklist(type) {
    var tpl = CHECK_TEMPLATES[type] || CHECK_TEMPLATES['月检'];
    return tpl.map(function (t, i) {
      return { id: 'C' + (i + 1), item: t[0], standard: t[1], result: '未检', note: '' };
    });
  }

  /* ---------------- 故障种子 ---------------- */
  function seedFaults(vehicles) {
    var v = {};
    vehicles.forEach(function (x) { v[x.code] = x.id; });
    var raw = [
      // code, 车辆, 系统, 现象, 描述, 发生(天前), 严重度, 状态, 来源
      ['F-2401', 'CG-0203', '制动', '制动缸压力波动，常用制动后缓解迟缓', '司机反馈 3 车制动缓解慢约 4s，BCU 记录压力波动 ±40kPa。', 3, '高', '处理中', '司机报修'],
      ['F-2402', 'CG-0607', '车门', '5 号车门关门不到位，反复开关 3 次才建立联锁', '晚高峰 5 号门反复开关，门控器报障碍物 2 次。', 5, '高', '待处理', '司机报修'],
      ['F-2403', 'CG-0101', '空调', '2 车客室制冷不足，出风温度 22℃', '客室温度 28℃，设定 24℃，出风温度偏高。', 6, '中', '待处理', '巡检发现'],
      ['F-2404', 'CG-0306', '转向架', '2 位轴箱温度 78℃，高于同侧 15K', '轴温监测报警，红外复测 78℃。', 9, '高', '已闭环', '车载监测'],
      ['F-2405', 'CG-0608', '牵引', '牵引变流器 IGBT 过温，功率受限', 'HMI 报 IGBT 过温，模块温度 88℃。', 11, '高', '处理中', '车载监测'],
      ['F-2406', 'CG-0204', '列车网络控制', 'HMI 偶发 2 车空调离线，MVB 错误计数上升', '运行中短时离线，复位后恢复。', 14, '中', '已闭环', '车载监测'],
      ['F-2407', 'CG-0305', '辅助供电', '辅助逆变器输出电压不平衡，照明闪烁', '三相电压偏差 7%，客室照明闪烁。', 18, '中', '已闭环', '巡检发现'],
      ['F-2408', 'CG-0102', '制动', '闸片磨耗到限，制动距离偏长', '月检发现 2 轴闸片剩余 4.2mm。', 22, '中', '已闭环', '计划检修'],
      ['F-2409', 'CG-0607', '转向架', '轮对踏面擦伤，运行有周期性振动', '踏面擦伤长 25mm、深 0.6mm。', 31, '中', '已闭环', '乘务反馈'],
      ['F-2410', 'CG-0101', '车门', '3 号门开关异响', '开关门有金属摩擦声。', 37, '低', '已闭环', '乘客投诉'],
      ['F-2411', 'CG-0306', '空调', '空调机组振动偏大', '机组运行噪声 72dB，振动 3.8mm/s。', 52, '低', '已闭环', '巡检发现'],
      ['F-2412', 'CG-0203', '列车网络控制', 'CCU 异常重启 1 次', '事件记录显示看门狗触发。', 66, '中', '已闭环', '车载监测']
    ];
    return raw.map(function (r, i) {
      var f = {
        id: 'F' + pad(i + 1),
        code: r[0],
        vehicleId: v[r[1]],
        system: r[2],
        symptom: r[3],
        description: r[4],
        occurredAt: isoTime(r[5], 7 + (i % 10), 15),
        severity: r[6],
        status: r[7],
        source: r[8],
        diagnosisId: null,
        handling: r[7] === '已闭环' ? '按知识库流程处理并复测合格' : '',
        createdAt: isoTime(r[5], 8, 0),
        updatedAt: isoTime(Math.max(0, r[5] - 1), 16, 30)
      };
      return f;
    });
  }

  /* ---------------- 任务种子 ---------------- */
  function seedTasks(vehicles) {
    var v = {};
    vehicles.forEach(function (x) { v[x.code] = x.id; });
    // code, 车辆, 标题, 类型, 优先级, 状态, 负责人, 计划开始(天前), 计划结束(天前), 完成(天前)
    var raw = [
      ['T-2401', 'CG-0203', '制动缸压力波动专项排查', '专项检修', '高', '进行中', '张伟', 3, -1, null],
      ['T-2402', 'CG-0101', '一级修（日检）', '日检', '中', '待处理', '李娜', 0, -2, null],
      ['T-2403', 'CG-0607', '5 号车门开关不到位整改', '临修', '高', '待处理', '王强', 0, -1, null],
      ['T-2404', 'CG-0101', '2 车空调制冷不足处理', '临修', '中', '待处理', '赵敏', 0, -1, null],
      ['T-2405', 'CG-0204', '二级修（月检）', '月检', '中', '进行中', '陈晨', 2, -2, null],
      ['T-2406', 'CG-0306', '2 位轴箱温度异常处理', '临修', '高', '已完成', '刘洋', 9, 7, 7],
      ['T-2407', 'CG-0305', '辅助逆变器输出电压不平衡处理', '临修', '中', '已完成', '孙鹏', 18, 15, 15],
      ['T-2408', 'CG-0102', '闸片更换（2 轴）', '临修', '中', '已完成', '张伟', 22, 19, 19],
      ['T-2409', 'CG-0607', '轮对镟修配合', '专项检修', '中', '已完成', '王强', 31, 27, 26],
      ['T-2410', 'CG-0306', '空调机组振动整治', '专项检修', '低', '已完成', '赵敏', 52, 48, 47],
      ['T-2411', 'CG-0203', 'CCU 异常重启原因排查', '临修', '中', '已完成', '陈晨', 66, 62, 61],
      ['T-2412', 'CG-0101', '三级修（月检）', '月检', '中', '已完成', '李娜', 72, 69, 69],
      ['T-2413', 'CG-0305', '车门导轨润滑与间隙调整', '月检', '低', '已完成', '孙鹏', 96, 93, 93],
      ['T-2414', 'CG-0102', '一级修（日检）', '日检', '中', '已完成', '刘洋', 118, 117, 117],
      ['T-2415', 'CG-0204', '牵引电机绝缘测试', '月检', '中', '已完成', '张伟', 142, 139, 139],
      ['T-2416', 'CG-0608', '牵引变流器冷却系统清洗', '专项检修', '高', '待处理', '王强', 6, -3, null]
    ];
    return raw.map(function (r, i) {
      var type = r[3];
      var checklist = makeChecklist(type);
      var done = r[5] === '已完成';
      var doing = r[5] === '进行中';
      checklist = checklist.map(function (c, idx) {
        if (done) {
          c.result = idx === checklist.length - 1 ? '合格' : (idx % 7 === 3 ? '不适用' : '合格');
        } else if (doing) {
          c.result = idx % 3 === 0 ? '合格' : '未检';
        }
        return c;
      });
      return {
        id: 'T' + pad(i + 1),
        code: r[0],
        vehicleId: v[r[1]],
        title: r[2],
        type: type,
        priority: r[4],
        status: r[5],
        assignee: r[6],
        plannedStart: isoDay(r[7], 8),
        plannedEnd: isoDay(r[8], 18),
        completedAt: r[9] == null ? null : isoTime(r[9], 16, 20),
        checklist: checklist,
        conclusion: done ? '按检修方案完成，检查项合格，功能试验通过。' : '',
        report: done ? '检修过程中未发现遗留问题，关键力矩与尺寸已记录，车辆具备投入运用条件。' : '',
        relatedFaultCode: null,
        createdAt: isoTime(Math.max(0, r[7] - 2), 10),
        updatedAt: isoTime(Math.max(0, r[9] == null ? r[7] : r[9]), 16)
      };
    });
  }

  /* ---------------- 诊断种子 ---------------- */
  function seedDiagnoses(vehicles) {
    var v = {};
    vehicles.forEach(function (x) { v[x.code] = x.id; });
    return [
      {
        id: 'D1',
        code: 'DG-2401',
        vehicleId: v['CG-0203'],
        vehicleCode: 'CG-0203',
        vehicleType: 'B型车',
        system: '制动',
        symptom: '制动缸压力波动，常用制动后缓解迟缓',
        occurredAt: isoTime(3, 8, 40),
        description: '司机反馈 3 车制动缓解慢约 4s，BCU 记录压力波动 ±40kPa，重复出现 2 次。',
        mode: 'demo',
        model: '本地知识库规则推理',
        createdAt: isoTime(3, 9, 5),
        result: {
          summary: '车辆 CG-0203 制动系统出现「制动缸压力波动、缓解迟缓」，压力波动幅度约 ±40kPa，与制动控制单元、中继阀及缓解电磁阀相关的可能性较高。',
          confidence: '较高',
          evidence: [
            '车辆 CG-0203 当前处于「检修中」，走行 388,900 km；历史上有 1 条制动系统故障记录，最近一次为「制动缸压力波动」类现象。',
            '知识库《制动缸压力波动 / 不缓解》（KB-BRK-01）的故障现象描述与本次录入一致：常用制动后缓解迟缓、BCU 报故障。',
            '压力波动幅度稳定在 ±40kPa 且与 BCU 记录同步，符合控制阀件输出异常特征，而非随机干扰。',
            '缓解时间延长约 4s，指向缓解通路（电磁阀/中继阀）动作迟滞。'
          ],
          causes: [
            { name: '中继阀或制动控制单元（BCU）故障', match: 88, reason: '压力波动幅度稳定且与 BCU 记录同步，符合控制阀件输出异常特征' },
            { name: '缓解电磁阀卡滞或线圈失效', match: 74, reason: '缓解时间延长 4s，指向缓解通路动作迟滞' },
            { name: '压力传感器零点漂移', match: 61, reason: '波动表现为读数抖动时，需排除传感器本身偏差' }
          ],
          checks: [
            '读取 BCU 故障码与完整制动缸压力曲线，确认波动出现的工况',
            '用标准压力表校验压力传感器输出，排除传感器漂移',
            '手动测试缓解电磁阀动作与排气是否顺畅',
            '打开排水塞检查管路是否含水、含油'
          ],
          refs: ['KB-BRK-01', 'KB-BRK-03'],
          advice: [
            '在故障未定位前，将该车制动隔离并限速回段，避免途中缓解不良',
            '优先更换中继阀并复做制动性能试验，同时保留压力曲线用于对比',
            '处理完成后将实际原因与处理时长补录到故障记录，形成闭环'
          ]
        }
      },
      {
        id: 'D2',
        code: 'DG-2402',
        vehicleId: v['CG-0607'],
        vehicleCode: 'CG-0607',
        vehicleType: 'L型车',
        system: '车门',
        symptom: '5 号车门关门不到位，反复开关',
        occurredAt: isoTime(5, 18, 10),
        description: '晚高峰 5 号门反复开关 3 次才建立联锁，门控器报障碍物 2 次。',
        mode: 'demo',
        model: '本地知识库规则推理',
        createdAt: isoTime(5, 18, 30),
        result: {
          summary: '车辆 CG-0607 车门系统出现「5 号门关门不到位并反复开关」，高里程车辆门机构磨耗与密封条老化的可能性较高。',
          confidence: '较高',
          evidence: [
            '车辆 CG-0607 为高里程 L 型车（521,900 km），车门机构处于磨耗敏感期。',
            '门控器报「障碍物」2 次，但现场无异物，符合机械阻力升高或检测灵敏度漂移的特征。',
            '知识库《客室车门开关不到位》（KB-DOOR-01）与《车门开关异响》（KB-DOOR-02）均覆盖「关门不到位 / 反复开关」现象。',
            '晚高峰时段客流大、开关门频次高，故障在此时段集中出现，与机械磨耗规律一致。'
          ],
          causes: [
            { name: '门密封条老化变形、压缩量不足', match: 82, reason: '高里程车辆密封条老化是关门阻力增大的常见原因' },
            { name: '导轨、滑轮磨损导致运行阻力增大', match: 79, reason: '反复开关且报障碍物，符合机械阻力升高特征' },
            { name: '障碍物检测灵敏度漂移', match: 63, reason: '门控器报障碍物但无异物，需核对检测电流曲线' }
          ],
          checks: [
            '测量门扇间隙、V 形尺寸与高低差',
            '检查导轨润滑状态与滑轮磨损量',
            '导出门控器日志，复核障碍物检测电流曲线',
            '检查止挡与缓冲头压缩量'
          ],
          refs: ['KB-DOOR-01', 'KB-DOOR-02'],
          advice: [
            '运营时段可先隔离该门并安排折返站检查，避免影响正线运行',
            '按工艺卡调整门扇并更换密封条，做 20 次开关试验',
            '将该车纳入车门系统重点跟踪名单，缩短检查周期'
          ]
        }
      },
      {
        id: 'D3',
        code: 'DG-2403',
        vehicleId: v['CG-0608'],
        vehicleCode: 'CG-0608',
        vehicleType: 'L型车',
        system: '牵引',
        symptom: '牵引变流器 IGBT 过温，功率受限',
        occurredAt: isoTime(11, 14, 25),
        description: 'HMI 报 IGBT 过温，模块温度 88℃，冷却风机运行但风量感觉偏弱。',
        mode: 'demo',
        model: '本地知识库规则推理',
        createdAt: isoTime(11, 14, 50),
        result: {
          summary: '车辆 CG-0608 牵引系统出现「IGBT 过温并功率受限」，冷却能力下降是该现象的首要排查方向。',
          confidence: '中等',
          evidence: [
            '车辆 CG-0608 已停用待件，HMI 记录模块温度 88℃，超过 85℃ 告警阈值。',
            '冷却风机运行但风量偏弱，指向滤网堵塞、风道受阻或风机转速不足。',
            '知识库《牵引变流器 IGBT 过温》（KB-TR-01）覆盖「过温 + 功率受限」组合现象。',
            '过温为渐进式而非瞬时跳变，更符合散热能力下降而非温度传感器单点故障。'
          ],
          causes: [
            { name: '冷却风机转速不足或滤网堵塞', match: 86, reason: '风机运行但风量偏弱，符合滤网堵塞/转速不足特征' },
            { name: '冷却液不足、循环不畅或散热器脏堵', match: 72, reason: '过温持续出现需排除液冷回路换热能力下降' },
            { name: '模块导热硅脂老化、接触热阻增大', match: 58, reason: '长期高温运行后导热界面老化会导致温升加快' }
          ],
          checks: [
            '检查冷却风机转速、滤网清洁度与风道是否堵塞',
            '检查冷却液液位、流量与散热器表面脏堵情况',
            '对比同车多模块温度分布，定位异常模块',
            '测量温度传感器阻值，排除测量偏差'
          ],
          refs: ['KB-TR-01'],
          advice: [
            '清洗滤网并补充冷却液后先做静态通风试验',
            '若再次过温，更换功率模块并做负载试验，记录温升曲线',
            '该车已停用待件，建议同步评估同批次冷却单元的清洁周期'
          ]
        }
      }
    ];
  }

  /* =========================================================
     v3.0 种子：账号 / 知识运营 / 审计 / 消息 / 未命中 / 交接班
     ========================================================= */

  /* 演示账号（初始密码统一 mro@2026，首登强制改密） */
  function seedUsers() {
    return [
      { id: 'U-001', account: 'admin001', name: '张启明', role: '系统管理员', team: '信息中心', line: '全段', phone: '138****0021', status: '启用', mustChange: true, fails: 0, lockedUntil: null, lastLogin: isoTime(1, 8, 40), createdAt: isoDay(120, 9) },
      { id: 'U-002', account: 'qc001', name: '王敏', role: '技术/质量主管', team: '技术科', line: '全段', phone: '138****0032', status: '启用', mustChange: true, fails: 0, lockedUntil: null, lastLogin: isoTime(0, 8, 20), createdAt: isoDay(120, 9) },
      { id: 'U-003', account: 'eng001', name: '李振国', role: '检修工程师', team: '检修一班', line: '1号线', phone: '138****0043', status: '启用', mustChange: true, fails: 0, lockedUntil: null, lastLogin: isoTime(0, 7, 55), createdAt: isoDay(120, 9) },
      { id: 'U-004', account: 'eng002', name: '陈曦', role: '检修工程师', team: '检修二班', line: '2号线', phone: '138****0054', status: '启用', mustChange: true, fails: 0, lockedUntil: null, lastLogin: isoTime(2, 9, 10), createdAt: isoDay(118, 9) },
      { id: 'U-005', account: 'wk001', name: '赵大勇', role: '检修工人', team: '检修一班', line: '1号线', phone: '138****0065', status: '启用', mustChange: true, fails: 0, lockedUntil: null, lastLogin: isoTime(0, 7, 30), createdAt: isoDay(120, 9) },
      { id: 'U-006', account: 'wk002', name: '刘洋', role: '检修工人', team: '检修一班', line: '1号线', phone: '138****0076', status: '启用', mustChange: true, fails: 0, lockedUntil: null, lastLogin: isoTime(1, 7, 35), createdAt: isoDay(120, 9) },
      { id: 'U-007', account: 'wk003', name: '孙倩', role: '检修工人', team: '检修二班', line: '2号线', phone: '138****0087', status: '启用', mustChange: true, fails: 0, lockedUntil: null, lastLogin: isoTime(3, 16, 5), createdAt: isoDay(96, 9) },
      { id: 'U-008', account: 'wk009', name: '吴晓东', role: '检修工人', team: '检修一班', line: '1号线', phone: '138****0098', status: '停用', mustChange: true, fails: 0, lockedUntil: null, lastLogin: isoTime(40, 9, 0), createdAt: isoDay(200, 9) }
    ];
  }

  /* 知识运营演示：草稿 / 待审核 / 已停用（已发布的 21 条来自 seedKb） */
  function seedKbOps() {
    var base = [
      {
        id: 'KB-BRK-04', system: '制动', name: '制动缸缓解缓慢（停放制动未完全缓解）', kb_status: '待审核',
        symptom: '列车起动时个别车有拖拽感，制动缸压力下降缓慢，停放制动指示未熄灭',
        causes: ['缓解电磁阀卡滞或线圈老化', '制动缸弹簧疲劳', '缓解风路局部堵塞'],
        checks: ['测量缓解电磁阀得电与动作响应', '检查制动缸行程与弹簧自由高度', '吹扫缓解风路并测压'],
        handling: '更换缓解电磁阀，吹扫风路，做缓解时间测试（≤3s）',
        scope: 'A/B 型车 踏面制动单元', refs: ['工艺卡 ZC-ZD-114', '检修规程 5.3.2'],
        tags: ['缓解', '拖拽', '电磁阀'], author: '李振国', submittedAt: isoTime(1, 15, 20)
      },
      {
        id: 'KB-DR-04', system: '车门', name: '客室车门防夹力超限', kb_status: '待审核',
        symptom: '车门关闭过程中遇障碍物回退，但实测防夹力大于 150N',
        causes: ['门控器防夹阈值漂移', '密封胶条老化硬化', '门页导轨阻力增大'],
        checks: ['用防夹力测试仪逐门测量', '检查胶条压缩量与老化', '检查导轨润滑与下摆臂'],
        handling: '标定门控器阈值至 100–130N，更换老化胶条',
        scope: '3 号线全部电客车', refs: ['工艺卡 ZC-MK-207'],
        tags: ['防夹', '车门', '标定'], author: '李振国', submittedAt: isoTime(0, 10, 5)
      },
      {
        id: 'KB-TR-05', system: '牵引', name: '牵引逆变器直流母线过压', kb_status: '草稿',
        symptom: '再生制动回馈时母线电压瞬时超过 1800V，触发过压保护',
        causes: ['制动电阻/斩波器未及时投入', '网压波动与多车同时回馈', '电压传感器偏差'],
        checks: ['查看斩波器投入时序与故障录波', '核对网压与同区段其他车辆状态', '校验电压传感器'],
        handling: '检查斩波器触发回路，必要时更换斩波模块',
        scope: '带再生回馈的 A 型车', refs: [],
        tags: ['母线过压', '回馈'], author: '陈曦', submittedAt: null
      },
      {
        id: 'KB-AC-04', system: '空调', name: '空调机组制冷量不足（高压偏高）', kb_status: '草稿',
        symptom: '客室温度下降缓慢，压缩机高压侧压力偏高，冷凝风扇高转速运行',
        causes: ['冷凝器脏堵', '制冷剂充注过量', '冷凝风扇转速不足'],
        checks: ['清洗冷凝器并复测高压', '核对制冷剂充注量', '测量风扇电流与转速'],
        handling: '清洗冷凝器，按铭牌量回收并重新充注制冷剂',
        scope: '全线空调机组', refs: ['工艺卡 ZC-KT-088'],
        tags: ['高压', '冷凝器'], author: '陈曦', submittedAt: null
      },
      {
        id: 'KB-AUX-04', system: '辅助供电', name: '辅助逆变器输出缺相（旧版条目）', kb_status: '已停用',
        symptom: '辅助逆变器报输出缺相，客室部分负载失电',
        causes: ['IGBT 驱动故障'],
        checks: ['更换逆变模块'],
        handling: '已由 KB-AUX-02 替代，本条为旧版描述，处置阈值不准确',
        scope: '已淘汰的早期车型', refs: ['作废文件 2019 版'],
        tags: ['缺相', '作废'], author: '王敏', submittedAt: isoTime(60, 9),
        offReason: '条目内容与现行工艺卡不一致，已由 KB-AUX-02 覆盖', offBy: '王敏', offAt: isoTime(20, 14, 10)
      },
      {
        id: 'KB-NET-04', system: '列车网络控制', name: 'MVB 总线通信间歇中断（旧版条目）', kb_status: '已停用',
        symptom: 'MVB 总线偶发通信中断，HMI 短时黑屏',
        causes: ['总线终端电阻匹配不良'],
        checks: ['测量终端电阻'],
        handling: '已并入 KB-NET-01，本条停用',
        scope: '早期车型', refs: ['作废文件 2018 版'],
        tags: ['MVB', '作废'], author: '王敏', submittedAt: isoTime(60, 9),
        offReason: '与 KB-NET-01 重复，保留单一条目避免诊断引用分叉', offBy: '王敏', offAt: isoTime(18, 11, 30)
      }
    ];
    // 补齐 10 字段结构，保持与已发布条目一致
    return base.map(function (k) {
      return {
        id: k.id, system: k.system, name: k.name, symptom: k.symptom,
        causes: k.causes, checks: k.checks, handling: k.handling,
        scope: k.scope, refs: k.refs, tags: k.tags,
        kb_status: k.kb_status,
        author: k.author, submittedAt: k.submittedAt || null,
        offReason: k.offReason || '', offBy: k.offBy || '', offAt: k.offAt || '',
        reviewNote: '', version: 1
      };
    });
  }

  /* 审计种子（体现「谁在什么时候改了什么、前后值」） */
  function seedAudit() {
    var rows = [
      ['登录', 'user', 'U-003', '李振国', '', '登录成功 · 工位机 CHROME-114'],
      ['登录', 'user', 'U-002', '王敏', '', '登录成功 · 办公 PC'],
      ['知识条目发布', 'kb', 'KB-BRK-03', '王敏', '待审核', '已发布'],
      ['知识条目发布', 'kb', 'KB-NET-03', '王敏', '待审核', '已发布'],
      ['知识条目停用', 'kb', 'KB-AUX-04', '王敏', '已发布', '已停用（原因：内容与现行工艺卡不一致）'],
      ['故障派工', 'fault', 'F-0001', '李振国', '待处理', '处理中 · 指派 赵大勇'],
      ['任务状态变更', 'task', 'T-0002', '赵大勇', '待处理', '进行中'],
      ['任务完成', 'task', 'T-0001', '刘洋', '进行中', '已完成（生成检修记录）'],
      ['诊断回填', 'fault', 'F-0003', '李振国', '—', '采纳 AI 建议 · 实际原因：缓解电磁阀卡滞'],
      ['备份完成', 'system', 'BK-0001', '张启明', '', '全量备份 02:00 完成 · 6 类数据']
    ];
    return rows.map(function (r, i) {
      var u = seedUsers().filter(function (x) { return x.name === r[3]; })[0];
      return {
        id: 'A-' + pad(rows.length - i),
        action: r[0], objectType: r[1], objectId: r[2],
        user: r[3], role: u ? u.role : '系统',
        at: isoTime(i + 1, 9 + (i % 8), (i * 7) % 60),
        before: r[4], after: r[5],
        terminal: i % 3 === 0 ? '移动端 · 车间 Wi-Fi' : 'PC · Chrome',
        ip: '10.12.' + (3 + i) + '.' + (20 + i * 3)
      };
    });
  }

  /* 站内消息（企微通道失败时降级留痕） */
  function seedNotifications() {
    return [
      { id: 'N-001', to: 'U-005', from: '李振国', title: '新任务派工', body: 'CG-0103 制动系统月检已派给你，计划今日 18:00 前完成', level: 'info', channel: '企业微信', read: false, at: isoTime(0, 9, 12), link: '#/tasks' },
      { id: 'N-002', to: 'U-003', from: '系统', title: '故障即将逾期', body: 'F-0007（车门无法关闭）距计划完成不足 2 小时', level: 'warn', channel: '企业微信', read: false, at: isoTime(0, 10, 40), link: '#/faults' },
      { id: 'N-003', to: 'U-002', from: '系统', title: '待审核知识条目 2 条', body: 'KB-BRK-04 / KB-DR-04 已提交审核，起草人李振国', level: 'info', channel: '站内消息', read: false, at: isoTime(0, 15, 22), link: '#/kb-admin' },
      { id: 'N-004', to: 'U-006', from: '李振国', title: '复测提醒', body: 'F-0004 处置完成待复测，请到库内 3 道确认', level: 'info', channel: '站内消息', read: true, at: isoTime(1, 16, 5), link: '#/faults' },
      { id: 'N-005', to: 'U-001', from: '系统', title: '备份成功', body: '02:00 全量备份完成，保留 30 天', level: 'ok', channel: '站内消息', read: true, at: isoTime(1, 2, 1), link: '#/settings' }
    ];
  }

  /* 知识未命中清单（检索/诊断无结果时回流） */
  function seedMiss() {
    return [
      { id: 'M-001', query: '车门关到一半又自动打开', system: '车门', count: 5, users: ['赵大勇', '刘洋'], firstAt: isoTime(9, 9), lastAt: isoTime(1, 14, 20), status: '待扩充' },
      { id: 'M-002', query: '空调出风有异味', system: '空调', count: 3, users: ['孙倩'], firstAt: isoTime(12, 10), lastAt: isoTime(2, 11), status: '待扩充' },
      { id: 'M-003', query: '受电弓升弓慢', system: '牵引', count: 2, users: ['刘洋'], firstAt: isoTime(6, 15), lastAt: isoTime(4, 9, 30), status: '待扩充' },
      { id: 'M-004', query: '轴温报警但实测正常', system: '转向架', count: 4, users: ['赵大勇', '孙倩'], firstAt: isoTime(20, 8), lastAt: isoTime(3, 16), status: '已扩充' },
      { id: 'M-005', query: '广播喇叭杂音', system: '列车网络控制', count: 1, users: ['孙倩'], firstAt: isoTime(30, 11), lastAt: isoTime(30, 11), status: '已忽略' }
    ];
  }

  /* 交接班演示单 */
  function seedHandovers() {
    return [
      {
        id: 'H-001', shift: '白班 → 夜班', date: isoDay(1), from: '李振国', to: '陈曦',
        status: '待接收', createdAt: isoTime(1, 19, 40), acceptedAt: null,
        note: 'F-0007 车门无法关闭已更换门控器，待夜班复测；CG-0103 月检剩 2 项未做。',
        faultIds: ['F-0007'], taskIds: []
      },
      {
        id: 'H-002', shift: '夜班 → 白班', date: isoDay(2), from: '陈曦', to: '李振国',
        status: '已接收', createdAt: isoTime(2, 7, 50), acceptedAt: isoTime(2, 8, 5),
        note: 'CG-0201 制动缸更换完成，已做缓解试验，记录已归档。', faultIds: [], taskIds: []
      },
      {
        id: 'H-003', shift: '白班 → 夜班', date: isoDay(3), from: '王敏', to: '李振国',
        status: '超时挂起', createdAt: isoTime(3, 19, 55), acceptedAt: null,
        note: 'KB-BRK-04 审核未通过已退回，需补充缓解时间实测数据。', faultIds: [], taskIds: []
      }
    ];
  }

  /* ---------------- 记录生成（种子与运行时共用） ---------------- */
  function buildRecordFromTask(task, vehicle, index) {
    var items = task.checklist.map(function (c) {
      return c.item + '：' + (c.result === '未检' ? '未检' : c.result);
    }).join('；');
    var pass = task.checklist.filter(function (c) { return c.result === '合格'; }).length;
    var fail = task.checklist.filter(function (c) { return c.result === '不合格'; }).length;
    return {
      id: 'R' + pad((index || 0) + 1) + '-' + Math.random().toString(36).slice(2, 5),
      code: 'JL-' + task.code.replace('T-', ''),
      vehicleId: vehicle.id,
      taskId: task.id,
      date: (task.completedAt || fmtDateTime(new Date())).slice(0, 10),
      inspector: task.assignee || '未指派',
      taskTitle: task.title,
      taskType: task.type,
      items: items,
      itemTotal: task.checklist.length,
      itemPass: pass,
      itemFail: fail,
      result: fail > 0 ? '不合格' : '合格',
      handling: task.conclusion || '按检修方案完成检查与处理。',
      conclusion: fail > 0 ? '存在不合格项，已安排整改并复检。' : '检查项目全部合格，车辆具备投入运用条件。',
      durationHours: 2 + (index % 5),
      createdAt: task.completedAt || fmtDateTime(new Date())
    };
  }

  /* ---------------- Store ---------------- */
  function Store(storage) {
    this.storage = storage || null;
    this.state = emptyState();
    this._subs = [];
    this._loaded = false;
  }

  Store.prototype = {
    /* ----- 生命周期 ----- */
    load: function () {
      var raw = null;
      try {
        raw = this.storage && this.storage.getItem(STORAGE_KEY);
      } catch (e) { raw = null; }

      if (raw) {
        try {
          var parsed = JSON.parse(raw);
          if (parsed && parsed.version === SCHEMA_VERSION) {
            this.state = this._normalize(parsed);
            this._loaded = true;
            return this;
          }
        } catch (e) { /* 数据损坏则重建 */ }
      }
      this.seed();
      return this;
    },

    _normalize: function (s) {
      var base = emptyState();
      Object.keys(base).forEach(function (k) {
        if (s[k] == null) s[k] = base[k];
      });
      if (!s.meta) s.meta = base.meta;
      if (!s.settings || !s.settings.ai) s.settings = base.settings;
      normalizeKb(s.kb);
      return s;
    },

    seed: function () {
      var vehicles = seedVehicles();
      var faults = seedFaults(vehicles);
      var tasks = seedTasks(vehicles);
      var diagnoses = seedDiagnoses(vehicles);
      var kb = seedKb();

      // v3.0：已发布条目补齐状态与审计字段（21 条保持「已发布」，可直接被诊断引用）
      kb.forEach(function (k, i) {
        k.kb_status = '已发布';
        k.author = '王敏';
        k.submittedAt = isoTime(30 - i, 10);
        k.reviewNote = '';
        k.offReason = ''; k.offBy = ''; k.offAt = '';
        k.version = 1;
      });
      kb = kb.concat(seedKbOps());

      // 建立任务 <-> 故障 关联（按车辆 + 系统/标题关键词）
      tasks.forEach(function (t) {
        var hit = faults.filter(function (f) {
          return f.vehicleId === t.vehicleId &&
            (t.title.indexOf(f.system) > -1 || f.symptom.slice(0, 4) && t.title.indexOf(f.symptom.slice(0, 2)) > -1);
        })[0];
        if (hit) {
          t.relatedFaultCode = hit.code;
          if (!hit.taskId) hit.taskId = t.id;
        }
      });

      // 诊断 -> 故障 关联
      diagnoses.forEach(function (d, i) {
        var f = faults[i];
        if (f && f.vehicleId === d.vehicleId) f.diagnosisId = d.id;
      });

      // 已闭环故障补充处理说明（诊断记录不改变故障状态，状态只由检修人员推进）
      faults.forEach(function (f, i) {
        if (f.status === '已闭环' && !f.handling) f.handling = '按知识库流程处理，复测合格后闭环。';
        // v3.0：来源归一化到 PRD 枚举、指派责任人、版本号与诊断回填字段
        var map = { '巡检发现': '巡检', '乘务反馈': '巡检', '乘客投诉': '司机报修' };
        if (map[f.source]) f.source = map[f.source];
        if (FAULT_SOURCES.indexOf(f.source) < 0) f.source = '巡检';
        f.assignee = f.status === '已闭环' ? '李振国' : (i % 2 ? '赵大勇' : '刘洋');
        f.assigneeId = i % 2 ? 'U-005' : 'U-006';
        f.plannedEnd = f.status === '已闭环' ? f.updatedAt : isoTime(-1 - (i % 3), 18, 0);
        f.version = 1;
        f.feedback = f.status === '已闭环'
          ? {
            actualCause: f.system === '制动' ? '闸片磨耗到限' : (f.system === '转向架' ? '轮对踏面擦伤' : '部件老化/参数漂移'),
            kbId: 'KB-' + ({ '转向架': 'BOG', '制动': 'BRK', '牵引': 'TR', '辅助供电': 'AUX', '车门': 'DR', '空调': 'AC', '列车网络控制': 'NET' }[f.system] || 'BRK') + '-01',
            adopted: i % 4 !== 0,
            reasonCode: i % 4 === 0 ? '多因复合' : '',
            remark: '',
            by: '李振国', at: f.updatedAt
          }
          : null;
      });

      // 由已完成任务生成检修记录（真实关联，不重复造数；种子记录使用稳定 ID）
      var records = [];
      sortBy(tasks, 'completedAt', 'asc').forEach(function (t) {
        if (t.status !== '已完成' || !t.completedAt) return;
        var v = vehicles.filter(function (x) { return x.id === t.vehicleId; })[0];
        if (!v) return;
        var rec = buildRecordFromTask(t, v, records.length);
        rec.id = 'R' + pad(records.length + 1);
        records.push(rec);
      });

      this.state = {
        version: SCHEMA_VERSION,
        meta: { demo: true, createdAt: fmtDateTime(new Date()), updatedAt: fmtDateTime(new Date()) },
        settings: emptyState().settings,
        vehicles: vehicles,
        faults: faults,
        tasks: tasks,
        records: records,
        diagnoses: diagnoses,
        kb: kb,
        users: seedUsers(),
        audit: seedAudit(),
        notifications: seedNotifications(),
        kbMiss: seedMiss(),
        handovers: seedHandovers(),
        backups: [],
        conflicts: [],
        offlineQueue: [],
        // 检索埋点基线（试点前两周采集值，实测后由真实检索累加）
        metrics: { search: { total: 186, hit: 158 }, diag: { total: diagnoses.length, reviewed: 0, adopted: 0 } }
      };

      // 采纳率口径：已回填的诊断数 / 其中采纳 AI 建议数（由真实 feedback 计算）
      var reviewed = 0, adopted = 0;
      faults.forEach(function (f) {
        if (!f.feedback) return;
        reviewed += 1;
        if (f.feedback.adopted) adopted += 1;
      });
      this.state.metrics.diag.reviewed = reviewed;
      this.state.metrics.diag.adopted = adopted;
      this.state.metrics.diag.total = Math.max(diagnoses.length, reviewed);

      // v3.0：种子字段归一化，UI 与服务层只认一套字段名
      this.state.audit.forEach(function (a) {
        a.objectType = a.objectType || a.target;
        a.objectId = a.objectId || a.targetId;
        a.target = a.objectType; a.targetId = a.objectId;
        a.actor = a.user || a.actor || '系统';
        a.role = a.role || '';
        a.result = a.result || '成功';
      });
      this.state.kbMiss.forEach(function (m) {
        m.createdAt = m.createdAt || m.firstAt;
        m.lastAt = m.lastAt || m.firstAt;
        m.users = m.users || (m.userId ? [m.userId] : []);
      });
      this.state.handovers.forEach(function (h) {
        h.fromName = h.fromName || h.from;
        h.toName = h.toName || h.to;
        h.items = h.items || (h.faultIds || []).map(function (id) {
          return { type: 'fault', id: id, label: '故障 ' + id };
        }).concat((h.taskIds || []).map(function (id) {
          return { type: 'task', id: id, label: '任务 ' + id };
        }));
      });
      this.state.notifications.forEach(function (n) {
        n.channel = n.channel || '站内消息';
        n.level = n.level || 'info';
        n.toName = n.toName || n.to;
      });
      // 知识库：种子条目把编号直接存在 id 上，统一补出 code 字段，
      // 否则列表/诊断/回填展示编号时会取到空值
      normalizeKb(this.state.kb);
      this.state.kb.forEach(function (k) {
        k.kb_status = k.kb_status || '已发布';
        k.version = k.version || 1;
      });
      this._loaded = true;
      this._persist();
      this._emit({ type: 'seed' });
      return this;
    },

    reset: function () { return this.seed(); },

    clearAll: function () {
      this.state.vehicles = [];
      this.state.faults = [];
      this.state.tasks = [];
      this.state.records = [];
      this.state.diagnoses = [];
      this.state.meta.demo = false;
      this._commit({ type: 'clear' });
    },

    _persist: function () {
      this.state.meta.updatedAt = fmtDateTime(new Date());
      try {
        if (this.storage) this.storage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch (e) { /* 隐私模式下忽略 */ }
    },

    _commit: function (evt) {
      this._persist();
      this._emit(evt || {});
    },

    _emit: function (evt) {
      var self = this;
      this._subs.forEach(function (fn) { try { fn(self.state, evt); } catch (e) { /* noop */ } });
    },

    subscribe: function (fn) {
      var self = this;
      this._subs.push(fn);
      return function () {
        var i = self._subs.indexOf(fn);
        if (i > -1) self._subs.splice(i, 1);
      };
    },

    /* ----- 通用查询 ----- */
    list: function (coll) { return this.state[coll] || []; },

    get: function (coll, id) {
      return (this.state[coll] || []).filter(function (x) { return x.id === id; })[0] || null;
    },

    vehicles: function () { return this.state.vehicles; },
    faults: function () { return this.state.faults; },
    tasks: function () { return this.state.tasks; },
    records: function () { return this.state.records; },
    diagnoses: function () { return this.state.diagnoses; },

    /* v3.0：kb() 只返回「已发布」条目（一线可见、可被诊断引用），kbAll() 含草稿/待审核/停用 */
    kb: function () {
      return this.state.kb.filter(function (k) {
        return (k.kb_status || '已发布') === '已发布';
      });
    },
    kbAll: function () { return this.state.kb; },
    kbByStatus: function (status) {
      var all = this.state.kb;
      if (status === '全部') return all;
      return all.filter(function (k) { return (k.kb_status || '已发布') === status; });
    },

    vehicleById: function (id) { return this.get('vehicles', id); },
    vehicleByCode: function (code) {
      var c = String(code || '').trim().toUpperCase();
      return this.state.vehicles.filter(function (v) { return v.code.toUpperCase() === c; })[0] || null;
    },
    kbById: function (id) { return this.get('kb', id); },
    taskById: function (id) { return this.get('tasks', id); },
    recordById: function (id) { return this.get('records', id); },
    diagnosisById: function (id) { return this.get('diagnoses', id); },
    faultById: function (id) { return this.get('faults', id); },

    /* ----- 关联查询 ----- */
    faultsOf: function (vehicleId) { return sortBy(this.state.faults.filter(function (f) { return f.vehicleId === vehicleId; }), 'occurredAt'); },
    tasksOf: function (vehicleId) { return sortBy(this.state.tasks.filter(function (t) { return t.vehicleId === vehicleId; }), 'createdAt'); },
    recordsOf: function (vehicleId) { return sortBy(this.state.records.filter(function (r) { return r.vehicleId === vehicleId; }), 'date'); },
    diagnosesOf: function (vehicleId) { return sortBy(this.state.diagnoses.filter(function (d) { return d.vehicleId === vehicleId; }), 'createdAt'); },
    recordOfTask: function (taskId) { return this.state.records.filter(function (r) { return r.taskId === taskId; })[0] || null; },

    recentRecords: function (n) { return sortBy(this.state.records, 'date').slice(0, n || 5); },
    pendingTasks: function (n) {
      return sortBy(this.state.tasks.filter(function (t) { return t.status !== '已完成'; }), 'plannedEnd', 'asc').slice(0, n || 5);
    },
    openFaults: function (n) {
      return sortBy(this.state.faults.filter(function (f) { return f.status !== '已闭环'; }), 'severity', 'desc').slice(0, n || 5);
    },

    kbRelated: function (ids) {
      var self = this;
      return (ids || []).map(function (id) { return self.kbById(id); }).filter(Boolean);
    },

    /* ----- 车辆 CRUD ----- */
    validateVehicle: function (data, id) {
      var errors = {};
      if (!String(data.code || '').trim()) errors.code = '请输入车辆编号';
      else if (!/^[A-Za-z0-9-]{3,16}$/.test(String(data.code).trim())) errors.code = '仅支持字母、数字与短横线（3-16 位）';
      else {
        var dup = this.vehicleByCode(data.code);
        if (dup && dup.id !== id) errors.code = '车辆编号已存在';
      }
      if (!data.type) errors.type = '请选择车辆类型';
      if (!data.line) errors.line = '请选择所属线路';
      if (!data.depot) errors.depot = '请输入所属车辆段';
      if (data.mileage === '' || data.mileage == null) errors.mileage = '请输入走行里程';
      else if (isNaN(Number(data.mileage)) || Number(data.mileage) < 0) errors.mileage = '走行里程需为非负数字';
      if (!data.status) errors.status = '请选择车辆状态';
      if (!data.commissionedAt) errors.commissionedAt = '请选择投运日期';
      else if (new Date(data.commissionedAt) > new Date()) errors.commissionedAt = '投运日期不能晚于今天';
      return { ok: Object.keys(errors).length === 0, errors: errors };
    },

    createVehicle: function (data) {
      var res = this.validateVehicle(data, null);
      if (!res.ok) return res;
      var v = {
        id: uid('V'),
        code: String(data.code).trim().toUpperCase(),
        type: data.type,
        line: data.line,
        depot: String(data.depot).trim(),
        mileage: Number(data.mileage),
        status: data.status,
        commissionedAt: data.commissionedAt,
        coachCount: Number(data.coachCount) || 6,
        remark: data.remark || '',
        lastServiceAt: data.lastServiceAt || '',
        nextServiceDue: '',
        createdAt: fmtDateTime(new Date()),
        updatedAt: fmtDateTime(new Date())
      };
      this.state.vehicles.push(v);
      this._commit({ type: 'vehicle:create', id: v.id });
      return { ok: true, data: v };
    },

    updateVehicle: function (id, data) {
      var v = this.vehicleById(id);
      if (!v) return { ok: false, errors: { _: '车辆不存在' } };
      var res = this.validateVehicle(data, id);
      if (!res.ok) return res;
      v.code = String(data.code).trim().toUpperCase();
      v.type = data.type;
      v.line = data.line;
      v.depot = String(data.depot).trim();
      v.mileage = Number(data.mileage);
      v.status = data.status;
      v.commissionedAt = data.commissionedAt;
      v.coachCount = Number(data.coachCount) || v.coachCount;
      v.remark = data.remark || '';
      if (data.lastServiceAt) v.lastServiceAt = data.lastServiceAt;
      v.updatedAt = fmtDateTime(new Date());
      this._commit({ type: 'vehicle:update', id: id });
      return { ok: true, data: v };
    },

    vehicleRelations: function (id) {
      return {
        tasks: this.tasksOf(id),
        faults: this.faultsOf(id),
        records: this.recordsOf(id),
        diagnoses: this.diagnosesOf(id)
      };
    },

    deleteVehicle: function (id) {
      var self = this;
      var rel = this.vehicleRelations(id);
      var s = this.state;
      s.vehicles = s.vehicles.filter(function (v) { return v.id !== id; });
      s.tasks = s.tasks.filter(function (t) { return t.vehicleId !== id; });
      s.faults = s.faults.filter(function (f) { return f.vehicleId !== id; });
      s.records = s.records.filter(function (r) { return r.vehicleId !== id; });
      s.diagnoses = s.diagnoses.filter(function (d) { return d.vehicleId !== id; });
      this._commit({ type: 'vehicle:delete', id: id });
      return { ok: true, removed: { tasks: rel.tasks.length, faults: rel.faults.length, records: rel.records.length, diagnoses: rel.diagnoses.length } };
    },

    /* ----- 检修任务 ----- */
    validateTask: function (data) {
      var errors = {};
      if (!data.vehicleId) errors.vehicleId = '请选择车辆';
      if (!String(data.title || '').trim()) errors.title = '请输入任务标题';
      if (!data.type) errors.type = '请选择任务类型';
      if (!data.status) errors.status = '请选择任务状态';
      if (!data.assignee) errors.assignee = '请选择负责人';
      if (!data.plannedStart) errors.plannedStart = '请选择计划开始日期';
      if (!data.plannedEnd) errors.plannedEnd = '请选择计划完成日期';
      if (data.plannedStart && data.plannedEnd && data.plannedEnd < data.plannedStart) {
        errors.plannedEnd = '计划完成日期不能早于开始日期';
      }
      return { ok: Object.keys(errors).length === 0, errors: errors };
    },

    createTask: function (data) {
      var res = this.validateTask(data);
      if (!res.ok) return res;
      var t = {
        id: uid('T'),
        code: 'T-' + String(Date.now()).slice(-6),
        vehicleId: data.vehicleId,
        title: String(data.title).trim(),
        type: data.type,
        priority: data.priority || '中',
        status: data.status === '已完成' ? '进行中' : data.status,
        assignee: data.assignee,
        plannedStart: data.plannedStart,
        plannedEnd: data.plannedEnd,
        completedAt: null,
        checklist: makeChecklist(data.type),
        conclusion: '',
        report: '',
        relatedFaultCode: data.relatedFaultCode || null,
        createdAt: fmtDateTime(new Date()),
        updatedAt: fmtDateTime(new Date())
      };
      if (data.relatedFaultCode) {
        var linked = this.state.faults.filter(function (f) { return f.code === data.relatedFaultCode; })[0];
        if (linked) linked.status = linked.status === '已闭环' ? linked.status : '处理中';
      }
      this.state.tasks.push(t);
      this._persist();
      if (data.status === '已完成') {
        // 直接建为已完成时，同样走归档流程生成检修记录
        return this.completeTask(t.id, {
          conclusion: '按检修方案完成，检查项目全部合格。',
          report: '检修过程无遗留问题，车辆具备投入运用条件。'
        });
      }
      this._emit({ type: 'task:create', id: t.id });
      return { ok: true, data: t };
    },

    updateTask: function (id, data) {
      var t = this.taskById(id);
      if (!t) return { ok: false, errors: { _: '任务不存在' } };
      var res = this.validateTask(data);
      if (!res.ok) return res;
      var wasDone = t.status === '已完成';
      t.vehicleId = data.vehicleId;
      t.title = String(data.title).trim();
      t.type = data.type;
      t.priority = data.priority || t.priority;
      t.assignee = data.assignee;
      t.plannedStart = data.plannedStart;
      t.plannedEnd = data.plannedEnd;
      t.updatedAt = fmtDateTime(new Date());
      if (wasDone && data.status !== '已完成') {
        t.completedAt = null;
        var rec = this.recordOfTask(id);
        if (rec) this.state.records = this.state.records.filter(function (r) { return r.id !== rec.id; });
      }
      if (data.status === '已完成' && !wasDone) {
        // 通过编辑把状态改为已完成时，同样走归档流程生成检修记录
        t.status = '已完成';
        this._persist();
        return this.completeTask(id, {
          conclusion: t.conclusion || '按检修方案完成，检查项目全部合格。',
          report: t.report || '检修过程无遗留问题，车辆具备投入运用条件。'
        });
      }
      t.status = data.status;
      this._commit({ type: 'task:update', id: id });
      return { ok: true, data: t };
    },

    updateTaskStatus: function (id, status) {
      var t = this.taskById(id);
      if (!t) return { ok: false, error: '任务不存在' };
      if (TASK_STATUS.indexOf(status) < 0) return { ok: false, error: '非法状态' };
      if (status === '已完成') {
        return this.completeTask(id, {
          conclusion: t.conclusion || '按检修方案完成，检查项目全部合格。',
          report: t.report || '检修过程无遗留问题，车辆具备投入运用条件。'
        });
      }
      t.status = status;
      t.updatedAt = fmtDateTime(new Date());
      if (status === '进行中' && t.completedAt) t.completedAt = null;
      this._commit({ type: 'task:status', id: id });
      return { ok: true, data: t };
    },

    assignTask: function (id, assignee) {
      var t = this.taskById(id);
      if (!t) return { ok: false, error: '任务不存在' };
      if (!assignee) return { ok: false, error: '请选择负责人' };
      t.assignee = assignee;
      t.updatedAt = fmtDateTime(new Date());
      this._commit({ type: 'task:assign', id: id });
      return { ok: true, data: t };
    },

    saveChecklist: function (id, checklist) {
      var t = this.taskById(id);
      if (!t) return { ok: false, error: '任务不存在' };
      t.checklist = checklist;
      t.updatedAt = fmtDateTime(new Date());
      this._commit({ type: 'task:checklist', id: id });
      return { ok: true, data: t };
    },

    saveTaskResult: function (id, payload) {
      var t = this.taskById(id);
      if (!t) return { ok: false, error: '任务不存在' };
      if (payload.checklist) t.checklist = payload.checklist;
      t.conclusion = payload.conclusion || '';
      t.report = payload.report || '';
      t.updatedAt = fmtDateTime(new Date());
      // 已归档的任务同步更新记录，保持记录与任务一致
      var rec = this.recordOfTask(id);
      if (rec && t.status === '已完成') {
        rec.handling = t.conclusion;
        rec.conclusion = t.conclusion || rec.conclusion;
        rec.items = t.checklist.map(function (c) { return c.item + '：' + c.result; }).join('；');
        rec.itemTotal = t.checklist.length;
        rec.itemPass = t.checklist.filter(function (c) { return c.result === '合格'; }).length;
        rec.itemFail = t.checklist.filter(function (c) { return c.result === '不合格'; }).length;
        rec.result = rec.itemFail > 0 ? '不合格' : '合格';
      }
      this._commit({ type: 'task:result', id: id });
      return { ok: true, data: t };
    },

    /**
     * 完成任务：写状态 + 生成/更新检修记录（同一任务只保留一条记录）
     * 若任务关联故障，同步闭环该故障。
     */
    completeTask: function (id, payload) {
      var t = this.taskById(id);
      if (!t) return { ok: false, error: '任务不存在' };
      var vehicle = this.vehicleById(t.vehicleId);
      if (!vehicle) return { ok: false, error: '任务关联车辆不存在' };

      payload = payload || {};
      var fail = t.checklist.filter(function (c) { return c.result === '不合格'; }).length;
      if (payload.checklist) t.checklist = payload.checklist;
      fail = t.checklist.filter(function (c) { return c.result === '不合格'; }).length;

      t.status = '已完成';
      t.completedAt = fmtDateTime(new Date());
      t.updatedAt = t.completedAt;
      t.conclusion = payload.conclusion || (fail ? '存在不合格项，需整改复检。' : '检查项目全部合格。');
      t.report = payload.report || t.report || '';

      var existing = this.recordOfTask(t.id);
      var rec = buildRecordFromTask(t, vehicle, this.state.records.length);
      rec.handling = t.conclusion;
      rec.conclusion = fail
        ? '存在 ' + fail + ' 项不合格，已安排整改并纳入复检计划。'
        : '检查项目全部合格，车辆具备投入运用条件。';
      rec.durationHours = payload.durationHours || rec.durationHours;

      if (existing) {
        rec.id = existing.id;
        rec.code = existing.code;
        var idx = this.state.records.indexOf(existing);
        this.state.records[idx] = rec;
      } else {
        this.state.records.push(rec);
      }

      if (t.relatedFaultCode) {
        var f = this.state.faults.filter(function (x) { return x.code === t.relatedFaultCode; })[0];
        if (f) {
          f.status = fail ? '处理中' : '已闭环';
          f.handling = t.conclusion;
          f.updatedAt = fmtDateTime(new Date());
        }
      }

      this._commit({ type: 'task:complete', id: id, recordId: rec.id });
      return { ok: true, data: t, record: rec };
    },

    deleteTask: function (id) {
      var rec = this.recordOfTask(id);
      if (rec) this.state.records = this.state.records.filter(function (r) { return r.id !== rec.id; });
      this.state.tasks = this.state.tasks.filter(function (t) { return t.id !== id; });
      this._commit({ type: 'task:delete', id: id });
      return { ok: true };
    },

    /* ----- 故障 ----- */
    createFault: function (data) {
      var errors = {};
      if (!data.vehicleId) errors.vehicleId = '请选择车辆';
      if (!data.system) errors.system = '请选择系统';
      if (!String(data.symptom || '').trim()) errors.symptom = '请填写故障现象';
      if (!data.occurredAt) errors.occurredAt = '请选择发生时间';
      if (Object.keys(errors).length) return { ok: false, errors: errors };
      var f = {
        id: uid('F'),
        code: 'F-' + String(Date.now()).slice(-6),
        vehicleId: data.vehicleId,
        system: data.system,
        symptom: String(data.symptom).trim(),
        description: data.description || '',
        occurredAt: data.occurredAt,
        severity: data.severity || '中',
        status: data.status || '待处理',
        source: data.source || '人工录入',
        diagnosisId: data.diagnosisId || null,
        handling: '',
        createdAt: fmtDateTime(new Date()),
        updatedAt: fmtDateTime(new Date())
      };
      // 司机报修携带的现场信息（FR-09）
      if (data.position) f.position = data.position;
      if (data.reporter) f.reporter = data.reporter;
      if (data.reporterCrew) f.reporterCrew = data.reporterCrew;
      if (data.photos && data.photos.length) f.photos = data.photos;
      this.state.faults.push(f);
      this._commit({ type: 'fault:create', id: f.id });
      return { ok: true, data: f };
    },

    updateFaultStatus: function (id, status) {
      var f = this.faultById(id);
      if (!f) return { ok: false, error: '故障不存在' };
      if (FAULT_STATUS.indexOf(status) < 0) return { ok: false, error: '非法状态' };
      f.status = status;
      f.updatedAt = fmtDateTime(new Date());
      if (status === '已闭环' && !f.handling) f.handling = '已处理并复测合格。';
      this._commit({ type: 'fault:status', id: id });
      return { ok: true, data: f };
    },

    deleteFault: function (id) {
      this.state.faults = this.state.faults.filter(function (f) { return f.id !== id; });
      this._commit({ type: 'fault:delete', id: id });
      return { ok: true };
    },

    /* ----- 诊断 ----- */
    saveDiagnosis: function (payload) {
      var d = {
        id: uid('D'),
        code: 'DG-' + String(Date.now()).slice(-6),
        vehicleId: payload.vehicleId,
        vehicleCode: payload.vehicleCode,
        vehicleType: payload.vehicleType,
        system: payload.system,
        symptom: payload.symptom,
        occurredAt: payload.occurredAt,
        description: payload.description || '',
        mode: payload.mode,
        model: payload.model || '',
        result: payload.result,
        createdAt: fmtDateTime(new Date())
      };
      this.state.diagnoses.push(d);
      this._commit({ type: 'diagnosis:save', id: d.id });
      return { ok: true, data: d };
    },

    deleteDiagnosis: function (id) {
      this.state.diagnoses = this.state.diagnoses.filter(function (d) { return d.id !== id; });
      this._commit({ type: 'diagnosis:delete', id: id });
      return { ok: true };
    },

    /* ----- 记录 ----- */
    saveRecord: function (payload) {
      var rec = this.recordById(payload.id);
      if (rec) {
        Object.assign(rec, payload, { id: rec.id });
      } else {
        rec = Object.assign({}, payload, { id: uid('R'), code: payload.code || 'JL-' + String(Date.now()).slice(-6) });
        this.state.records.push(rec);
      }
      this._commit({ type: 'record:save', id: rec.id });
      return { ok: true, data: rec };
    },

    deleteRecord: function (id) {
      this.state.records = this.state.records.filter(function (r) { return r.id !== id; });
      this._commit({ type: 'record:delete', id: id });
      return { ok: true };
    },

    /* ----- 知识库搜索（供 AI 与页面共用；v3.0 仅检索已发布条目） ----- */
    searchKb: function (query, system) {
      var q = String(query || '').trim().toLowerCase();
      var sys = system || '全部';
      var self = this;
      return this.state.kb.filter(function (k) {
        if ((k.kb_status || '已发布') !== '已发布') return false;
        if (sys !== '全部' && k.system !== sys) return false;
        if (!q) return true;
        var hay = [k.name, k.system, k.symptom, k.scope, (k.causes || []).join(' '), (k.checks || []).join(' '), (k.tags || []).join(' '), k.handling].join(' ').toLowerCase();
        return q.split(/\s+/).some(function (w) { return hay.indexOf(w) > -1; });
      });
    },

    /* =========================================================
       v3.0 生产化业务方法
       ========================================================= */

    /* ----- 操作审计（只追加，禁止修改/删除） ----- */
    logAudit: function (entry) {
      var e = {
        id: 'A-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        at: fmtDateTime(new Date()),
        actorId: entry.actorId || null,
        actor: entry.actor || '系统',
        role: entry.role || '',
        action: entry.action || '',
        target: entry.target || '',
        targetId: entry.targetId || '',
        before: entry.before == null ? '' : entry.before,
        after: entry.after == null ? '' : entry.after,
        terminal: entry.terminal || 'Web',
        result: entry.result || '成功'
      };
      this.state.audit.push(e);
      // 只追加：审计集合在持久化层不可被业务方法改写
      this._persist();
      return e;
    },

    auditOf: function (targetId) {
      return this.state.audit.filter(function (a) { return a.targetId === targetId; });
    },

    /* ----- 账号 ----- */
    userByAccount: function (account) {
      var a = String(account || '').trim().toLowerCase();
      return this.state.users.filter(function (u) { return u.account.toLowerCase() === a; })[0] || null;
    },
    userById: function (id) { return this.get('users', id); },

    addUser: function (data) {
      if (this.userByAccount(data.account)) return { ok: false, error: '工号已存在' };
      var u = {
        id: uid('U'), account: String(data.account).trim(), name: data.name,
        role: data.role, team: data.team, line: data.line || '全段',
        phone: data.phone || '', status: '启用', mustChange: true,
        fails: 0, lockedUntil: null, lastLogin: '', createdAt: fmtDate(new Date()),
        password: data.password || 'Mro@2026'
      };
      this.state.users.push(u);
      this._commit({ type: 'user:create', id: u.id });
      return { ok: true, data: u };
    },

    setUserStatus: function (id, status) {
      var u = this.userById(id);
      if (!u) return { ok: false, error: '账号不存在' };
      u.status = status;
      if (status === '启用') { u.fails = 0; u.lockedUntil = null; }
      this._commit({ type: 'user:status', id: id });
      return { ok: true, data: u };
    },

    /* ----- 知识条目状态机 ----- */
    kbDraft: function (data) {
      var self = this;
      var sysAbbr = { '转向架': 'BOG', '制动': 'BRK', '牵引': 'TRC', '辅助供电': 'APS', '车门': 'DOR', '空调': 'ACU', '列车网络控制': 'TCN' }[data.system] || 'GEN';
      var seq = this.state.kb.filter(function (k) { return k.system === data.system; }).length + 1;
      var code = 'KB-' + sysAbbr + '-' + pad(seq);
      while (this.state.kb.filter(function (k) { return k.code === code; }).length) {
        seq++; code = 'KB-' + sysAbbr + '-' + pad(seq);
      }
      var k = {
        id: uid('K'), code: code, system: data.system, name: data.name,
        symptom: data.symptom, causes: data.causes || [], checks: data.checks || [],
        handling: data.handling || '', scope: data.scope || '',
        refs: Array.isArray(data.refs) ? data.refs : String(data.refs || '').split(/[、,;；\n]/).filter(Boolean),
        tags: data.tags || [], level: data.level || '', source: data.source || '自主起草',
        kb_status: '草稿', version: 1,
        author: data.author || '', reviewedBy: '', publishedAt: '',
        draftReason: '', missId: data.missId || null,
        createdAt: fmtDateTime(new Date())
      };
      this.state.kb.push(k);
      this._commit({ type: 'kb:draft', id: k.id });
      return { ok: true, data: k };
    },

    kbSubmit: function (id) {
      var k = this.kbById(id);
      if (!k) return { ok: false, error: '条目不存在' };
      if ((k.kb_status || '') !== '草稿') return { ok: false, error: '仅草稿可提交审核' };
      var missing = ['name', 'system', 'symptom', 'handling', 'scope'].filter(function (f) {
        return !String(k[f] || '').trim();
      });
      if (!(k.causes || []).length) missing.push('可能原因');
      if (!(k.checks || []).length) missing.push('检查方法');
      if (!(k.refs || []).length) missing.push('参考资料（规程/工艺卡编号）');
      if (missing.length) return { ok: false, error: '存在未填必填字段：' + missing.join('、') };
      k.kb_status = '待审核';
      k.submittedAt = fmtDateTime(new Date());
      this._commit({ type: 'kb:submit', id: id });
      return { ok: true, data: k };
    },

    /* 审核：起草人不得自审（AC-04） */
    kbReview: function (id, reviewer, pass, reason) {
      var k = this.kbById(id);
      if (!k) return { ok: false, error: '条目不存在' };
      if (k.kb_status !== '待审核') return { ok: false, error: '仅待审核条目可审核' };
      if ((k.author || k.draftedBy) && reviewer && (k.author || k.draftedBy) === reviewer) {
        return { ok: false, error: '不能审核自己起草的条目，需他人复核' };
      }
      if (!pass && !String(reason || '').trim()) return { ok: false, error: '退回须填写理由' };
      k.kb_status = pass ? '已发布' : '草稿';
      k.reviewedBy = reviewer || '';
      k.reviewedAt = fmtDateTime(new Date());
      if (pass) k.publishedAt = fmtDateTime(new Date());
      else k.draftReason = reason || '';
      this._commit({ type: 'kb:review', id: id });
      return { ok: true, data: k };
    },

    /* 停用：须填原因；停用后立即退出检索与诊断（FR-18） */
    kbDisable: function (id, reason) {
      var k = this.kbById(id);
      if (!k) return { ok: false, error: '条目不存在' };
      if (k.kb_status !== '已发布') return { ok: false, error: '仅已发布条目可停用' };
      if (!String(reason || '').trim()) return { ok: false, error: '停用须填写原因' };
      k.kb_status = '已停用';
      k.disabledReason = reason;
      k.disabledAt = fmtDateTime(new Date());
      this._commit({ type: 'kb:disable', id: id });
      return { ok: true, data: k };
    },

    /* 已发布条目禁改编号，其余字段可更新版本 */
    kbUpdate: function (id, data) {
      var k = this.kbById(id);
      if (!k) return { ok: false, error: '条目不存在' };
      if (k.kb_status === '已发布' && data.code && data.code !== k.code) {
        return { ok: false, error: '已发布条目禁止修改编号' };
      }
      Object.assign(k, {
        name: data.name != null ? data.name : k.name,
        system: data.system || k.system,
        symptom: data.symptom != null ? data.symptom : k.symptom,
        causes: data.causes || k.causes,
        checks: data.checks || k.checks,
        handling: data.handling != null ? data.handling : k.handling,
        scope: data.scope != null ? data.scope : k.scope,
        refs: data.refs != null ? data.refs : k.refs,
        tags: data.tags || k.tags
      });
      k.version = (k.version || 1) + 1;
      k.updatedAt = fmtDateTime(new Date());
      this._commit({ type: 'kb:update', id: id });
      return { ok: true, data: k };
    },

    /* ----- 未命中清单（FR-06） ----- */
    logMiss: function (query, system, userId) {
      var q = String(query || '').trim();
      if (!q) return null;
      var exist = this.state.kbMiss.filter(function (m) {
        return m.query === q && m.system === system && m.status === '待扩充';
      })[0];
      if (exist) {
        exist.count += 1;
        exist.lastAt = fmtDateTime(new Date());
        this._persist();
        return exist;
      }
      var m = {
        id: uid('M'), query: q, system: system || '全部', count: 1,
        userId: userId || '', status: '待扩充',
        createdAt: fmtDateTime(new Date()), lastAt: fmtDateTime(new Date())
      };
      this.state.kbMiss.push(m);
      this._persist();
      return m;
    },

    setMissStatus: function (id, status) {
      var m = this.get('kbMiss', id);
      if (!m) return { ok: false, error: '记录不存在' };
      m.status = status;
      m.handledAt = fmtDateTime(new Date());
      this._commit({ type: 'miss:status', id: id });
      return { ok: true, data: m };
    },

    /* ----- 埋点 ----- */
    metricSearch: function (hit) {
      var s = this.state.metrics.search;
      s.total += 1;
      if (hit) s.hit += 1;
      this._persist();
    },
    metricDiagnosis: function () { this.state.metrics.diag.total += 1; this._persist(); },

    /* ----- 诊断回填（FR-07） ----- */
    saveFeedback: function (diagnosisId, fb) {
      var d = this.diagnosisById(diagnosisId);
      if (!d) return { ok: false, error: '诊断记录不存在' };
      if (!String(fb.actualCause || '').trim()) return { ok: false, error: '实际原因为必填项' };
      if (!fb.adoptedKb) return { ok: false, error: '请选择采用的知识条目' };
      if (fb.accepted === false && !fb.rejectReason) return { ok: false, error: '未采纳须选择原因' };
      d.feedback = {
        actualCause: fb.actualCause,
        adoptedKb: fb.adoptedKb,
        adoptedCode: fb.adoptedCode || '',
        accepted: !!fb.accepted,
        rejectReason: fb.rejectReason || '',
        note: fb.note || '',
        at: fmtDateTime(new Date()),
        by: fb.by || ''
      };
      var m = this.state.metrics.diag;
      if (!d._counted) { m.reviewed += 1; d._counted = true; }
      if (d.feedback.accepted) m.adopted += 1;
      // 未采纳且无对应条目 → 回流扩充清单
      if (!d.feedback.accepted && d.feedback.rejectReason === '实际原因不同') {
        this.logMiss(d.symptom || d.description, d.system, fb.by);
      }
      this._commit({ type: 'diagnosis:feedback', id: diagnosisId });
      return { ok: true, data: d };
    },

    /* 故障级回填（闭环弹窗写入，供采纳率统计） */
    saveFaultFeedback: function (faultId, fb) {
      var f = this.faultById(faultId);
      if (!f) return { ok: false, error: '故障不存在' };
      if (!String(fb.actualCause || '').trim()) return { ok: false, error: '实际原因为必填项' };
      if (!fb.kbId) return { ok: false, error: '请选择采用的知识条目' };
      if (!fb.adopted && !fb.reasonCode) return { ok: false, error: '未采纳须选择原因' };
      var wasReviewed = !!f.feedback;
      var wasAdopted = f.feedback && f.feedback.adopted;
      f.feedback = {
        actualCause: fb.actualCause, kbId: fb.kbId,
        kbCode: (this.kbById(fb.kbId) || {}).code || fb.kbId,
        adopted: !!fb.adopted, reasonCode: fb.reasonCode || '',
        remark: fb.remark || '', by: fb.by || '', at: fmtDateTime(new Date())
      };
      var m = this.state.metrics.diag;
      if (!wasReviewed) m.reviewed += 1;
      if (wasAdopted && !f.feedback.adopted) m.adopted = Math.max(0, m.adopted - 1);
      if (!wasAdopted && f.feedback.adopted) m.adopted += 1;
      if (!f.feedback.adopted && f.feedback.reasonCode === '实际原因不同') {
        this.logMiss(f.symptom, f.system, fb.by);
      }
      this._commit({ type: 'fault:feedback', id: faultId });
      return { ok: true, data: f };
    },

    /* ----- 故障派工 / 状态流转 ----- */
    assignFault: function (id, payload) {
      var f = this.faultById(id);
      if (!f) return { ok: false, error: '故障不存在' };
      f.assignee = payload.assignee || '';
      f.assigneeId = payload.assigneeId || '';
      f.dueAt = payload.dueAt || '';
      f.kbRef = payload.kbRef || f.kbRef || '';
      f.status = '处理中';
      f.assignedAt = fmtDateTime(new Date());
      f.updatedAt = fmtDateTime(new Date());
      this.notify(f.assignee, '新任务派工', f.code + ' · ' + f.system + ' · ' + f.symptom.slice(0, 20), '派工');
      this._commit({ type: 'fault:assign', id: id });
      return { ok: true, data: f };
    },

    /* 闭环：必须已回填（AC-05） */
    closeFault: function (id, handling) {
      var f = this.faultById(id);
      if (!f) return { ok: false, error: '故障不存在' };
      if (!f.feedback) {
        return { ok: false, error: '请先完成诊断结果回填（实际原因 / 采用条目 / 是否采纳）' };
      }
      f.status = '已闭环';
      f.handling = handling || f.handling || '处置完成并复测合格。';
      f.closedAt = fmtDateTime(new Date());
      f.updatedAt = fmtDateTime(new Date());
      this._commit({ type: 'fault:close', id: id });
      return { ok: true, data: f };
    },

    /* ----- 站内消息（企微失败降级通道） ----- */
    notify: function (toName, title, body, kind) {
      this.state.notifications.push({
        id: uid('N'), to: toName || '全员', title: title, body: body,
        kind: kind || '系统', read: false, at: fmtDateTime(new Date()),
        channel: '站内'
      });
      this._persist();
    },
    markNotifRead: function (id) {
      var n = this.get('notifications', id);
      if (n) { n.read = true; this._persist(); }
    },
    unreadNotif: function (toName) {
      return this.state.notifications.filter(function (n) {
        return !n.read && (!toName || n.to === toName || n.to === '全员');
      });
    },

    /* ----- 交接班（FR-12） ----- */
    createHandover: function (payload) {
      var h = {
        id: uid('H'), code: 'HJ-' + fmtDate(new Date()).replace(/-/g, '') + '-' + (this.state.handovers.length + 1),
        shift: payload.shift || '白班', fromUser: payload.fromUser, fromName: payload.fromName || '',
        toUser: payload.toUser || '', toName: payload.toName || '',
        items: payload.items || [], note: payload.note || '',
        risk: payload.risk || '', status: '待接收',
        createdAt: fmtDateTime(new Date()), acceptedAt: ''
      };
      this.state.handovers.push(h);
      this.notify(h.toName, '交接班待接收', h.code + ' · ' + h.items.length + ' 项待移交', '交接班');
      this._commit({ type: 'handover:create', id: h.id });
      return { ok: true, data: h };
    },
    acceptHandover: function (id, byName) {
      var h = this.get('handovers', id);
      if (!h) return { ok: false, error: '移交单不存在' };
      if (h.status === '已接收') return { ok: false, error: '该移交单已接收' };
      h.status = '已接收';
      h.acceptedAt = fmtDateTime(new Date());
      h.acceptedBy = byName || '';
      // 责任转移：未完成故障/任务改派接收人
      var self = this;
      h.items.forEach(function (it) {
        if (it.type === 'fault') {
          var f = self.faultById(it.id);
          if (f) { f.assignee = h.toName; f.assigneeId = h.toUser; }
        } else if (it.type === 'task') {
          var t = self.taskById(it.id);
          if (t) { t.assignee = h.toName; t.assigneeId = h.toUser; }
        }
      });
      this._commit({ type: 'handover:accept', id: id });
      return { ok: true, data: h };
    },
    hangoverTimeout: function () {
      var now = new Date();
      this.state.handovers.forEach(function (h) {
        if (h.status !== '待接收') return;
        var t = new Date(String(h.createdAt).replace(/-/g, '/'));
        if ((now - t) / 3600000 >= 8) h.status = '超时挂起';
      });
    },

    /* ----- 备份（FR-14） ----- */
    createBackup: function (note, kind) {
      var snap = clone(this.state);
      // 备份里不带历史备份本身，避免体积指数增长
      snap.backups = [];
      var b = {
        id: uid('B'),
        name: (kind === 'increment' ? '增量' : '全量') + '-' + fmtDateTime(new Date()).replace(/[-: ]/g, ''),
        kind: kind || 'full',
        note: note || '定时任务',
        at: fmtDateTime(new Date()),
        size: Math.round(JSON.stringify(snap).length / 1024 * 10) / 10,
        counts: {
          vehicles: snap.vehicles.length, faults: snap.faults.length, tasks: snap.tasks.length,
          records: snap.records.length, diagnoses: snap.diagnoses.length, kb: snap.kb.length
        },
        payload: snap
      };
      this.state.backups.unshift(b);
      // 保留 30 天 / 最多 30 份
      if (this.state.backups.length > 30) this.state.backups.length = 30;
      this._commit({ type: 'backup:create', id: b.id });
      return { ok: true, data: b };
    },

    /* 恢复：先做「恢复前快照」，再覆盖；条数对账（AC-08） */
    restoreBackup: function (id, code, actor) {
      var b = this.get('backups', id);
      if (!b) return { ok: false, error: '备份不存在' };
      if (String(code || '').trim() !== 'RESTORE') return { ok: false, error: '确认码错误，请输入 RESTORE' };
      var pre = clone(this.state);
      pre.backups = [];
      this.state.backups.unshift({
        id: uid('B'), name: '恢复前快照-' + fmtDateTime(new Date()).replace(/[-: ]/g, ''),
        kind: 'pre-restore', note: '恢复前自动快照', at: fmtDateTime(new Date()),
        size: Math.round(JSON.stringify(pre).length / 1024 * 10) / 10,
        counts: {
          vehicles: pre.vehicles.length, faults: pre.faults.length, tasks: pre.tasks.length,
          records: pre.records.length, diagnoses: pre.diagnoses.length, kb: pre.kb.length
        },
        payload: pre
      });
      var keep = this.state.backups;
      var restored = clone(b.payload);
      restored.backups = keep;
      restored.meta = Object.assign({}, restored.meta, { demo: false, updatedAt: fmtDateTime(new Date()) });
      this.state = restored;
      this._commit({ type: 'backup:restore', id: id });
      return {
        ok: true, data: restored,
        reconcile: {
          vehicles: [b.counts.vehicles, restored.vehicles.length],
          faults: [b.counts.faults, restored.faults.length],
          tasks: [b.counts.tasks, restored.tasks.length],
          records: [b.counts.records, restored.records.length],
          diagnoses: [b.counts.diagnoses, restored.diagnoses.length],
          kb: [b.counts.kb, restored.kb.length]
        }
      };
    },

    /* ----- 离线队列 / 冲突留痕（FR-11） ----- */
    pushOffline: function (op) {
      var q = {
        id: uid('Q'), at: fmtDateTime(new Date()), op: op.op,
        objectType: op.objectType, objectId: op.objectId,
        payload: op.payload || {}, state: '待上传', offlineCreated: true
      };
      this.state.offlineQueue.push(q);
      this._persist();
      return q;
    },

    flushOffline: function () {
      var self = this;
      var ok = 0, conflict = 0;
      this.state.offlineQueue.forEach(function (q) {
        if (q.state !== '待上传') return;
        // 服务端为准：若服务端对象在离线期间被他人改过 → 生冲突留痕
        var srv = self.get(q.objectType, q.objectId);
        if (srv && q.payload.serverUpdatedAt && srv.updatedAt && srv.updatedAt !== q.payload.serverUpdatedAt) {
          self.state.conflicts.push({
            id: uid('C'), objectType: q.objectType, objectId: q.objectId,
            field: q.payload.field || 'status',
            serverValue: srv[q.payload.field] != null ? srv[q.payload.field] : srv.status,
            clientValue: q.payload.value,
            resolution: '待裁决', at: fmtDateTime(new Date())
          });
          q.state = '冲突';
          conflict++;
          return;
        }
        if (srv && q.payload.field) srv[q.payload.field] = q.payload.value;
        q.state = '已同步';
        q.syncedAt = fmtDateTime(new Date());
        ok++;
      });
      if (ok || conflict) this._commit({ type: 'sync:flush' });
      return { ok: ok, conflict: conflict };
    },

    resolveConflict: function (id, keep) {
      var c = this.get('conflicts', id);
      if (!c) return { ok: false, error: '冲突不存在' };
      var srv = this.get(c.objectType, c.objectId);
      if (srv && keep === 'client') srv[c.field] = c.clientValue;
      c.resolution = keep === 'client' ? '保留客户端' : '保留服务端';
      c.resolvedAt = fmtDateTime(new Date());
      this._commit({ type: 'conflict:resolve', id: id });
      return { ok: true, data: c };
    },

    /* ----- 考核报表（FR-13） ----- */
    report: function (opts) {
      opts = opts || {};
      var month = opts.month || fmtDate(new Date()).slice(0, 7);
      var team = opts.team || '全部';
      var line = opts.line || '全部';
      var s = this.state;

      var inMonth = function (d) { return String(d || '').slice(0, 7) === month; };
      var teamUserNames = s.users.filter(function (u) {
        if (team !== '全部' && u.team !== team) return false;
        if (line !== '全部' && u.line !== line && u.line !== '全段') return false;
        return true;
      }).map(function (u) { return u.name; });

      var faults = s.faults.filter(function (f) {
        var m = inMonth(f.occurredAt);
        var byTeam = team === '全部' || teamUserNames.indexOf(f.assignee) > -1 || !f.assignee;
        var byLine = line === '全部' || (s.vehicles.filter(function (v) { return v.id === f.vehicleId; })[0] || {}).line === line;
        return m && byTeam && byLine;
      });
      var closed = faults.filter(function (f) { return f.status === '已闭环'; });

      var tasks = s.tasks.filter(function (t) {
        var m = inMonth(t.createdAt);
        var byTeam = team === '全部' || teamUserNames.indexOf(t.assignee) > -1 || !t.assignee;
        var byLine = line === '全部' || (s.vehicles.filter(function (v) { return v.id === t.vehicleId; })[0] || {}).line === line;
        return m && byTeam && byLine;
      });
      var today = fmtDate(new Date());
      var overdue = tasks.filter(function (t) {
        return t.status !== '已完成' && t.plannedEnd && String(t.plannedEnd) < today;
      });
      var onTime = tasks.filter(function (t) {
        return t.status === '已完成' && (!t.plannedEnd || String(t.completedAt || '').slice(0, 10) <= String(t.plannedEnd));
      });

      // 平均处置时长（小时）：故障发生 → 闭环
      var durations = closed.map(function (f) {
        var a = new Date(String(f.occurredAt).replace(/-/g, '/'));
        var b = new Date(String(f.closedAt || f.updatedAt).replace(/-/g, '/'));
        return (b - a) / 3600000;
      }).filter(function (n) { return n > 0 && isFinite(n); });
      var avgHours = durations.length ? (durations.reduce(function (a, b) { return a + b; }, 0) / durations.length) : 0;

      var m = s.metrics || { search: { total: 0, hit: 0 }, diag: { total: 0, reviewed: 0, adopted: 0 } };
      return {
        month: month, team: team, line: line,
        faultTotal: faults.length,
        closed: closed.length,
        closeRate: faults.length ? Math.round(closed.length / faults.length * 1000) / 10 : 0,
        taskTotal: tasks.length,
        taskDone: tasks.filter(function (t) { return t.status === '已完成'; }).length,
        onTimeRate: tasks.length ? Math.round(onTime.length / tasks.length * 1000) / 10 : 0,
        overdue: overdue,
        avgHours: Math.round(avgHours * 10) / 10,
        hitRate: m.search.total ? Math.round(m.search.hit / m.search.total * 1000) / 10 : 0,
        adoptRate: m.diag.reviewed ? Math.round(m.diag.adopted / m.diag.reviewed * 1000) / 10 : 0,
        diagTotal: m.diag.total,
        diagReviewed: m.diag.reviewed
      };
    },

    /* ----- 统计（全部由真实数据计算） ----- */
    stats: function () {
      var s = this.state;
      var vehicles = s.vehicles, faults = s.faults, tasks = s.tasks, records = s.records;

      var byStatus = function (arr, key, list) {
        var out = {};
        list.forEach(function (k) { out[k] = 0; });
        arr.forEach(function (x) { if (out[x[key]] != null) out[x[key]]++; });
        return out;
      };

      var faultByStatus = byStatus(faults, 'status', FAULT_STATUS);
      var taskByStatus = byStatus(tasks, 'status', TASK_STATUS);
      var vehicleByStatus = byStatus(vehicles, 'status', VEHICLE_STATUS);

      // 故障系统分布
      var faultBySystem = SYSTEMS.map(function (sys) {
        return { name: sys, value: faults.filter(function (f) { return f.system === sys; }).length };
      });

      // 最近 6 个月任务统计
      var months = [];
      var now = new Date();
      for (var i = 5; i >= 0; i--) {
        var d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        var key = d.getFullYear() + '-' + pad(d.getMonth() + 1);
        months.push({ key: key, label: (d.getMonth() + 1) + '月', created: 0, completed: 0 });
      }
      tasks.forEach(function (t) {
        var ck = (t.createdAt || '').slice(0, 7);
        var dk = (t.completedAt || '').slice(0, 7);
        months.forEach(function (m) {
          if (m.key === ck) m.created++;
          if (m.key === dk) m.completed++;
        });
      });

      // 车辆故障数 Top
      var faultByVehicle = vehicles.map(function (v) {
        return {
          id: v.id,
          name: v.code,
          line: v.line,
          value: faults.filter(function (f) { return f.vehicleId === v.id; }).length
        };
      }).sort(function (a, b) { return b.value - a.value; }).slice(0, 6);

      var total = tasks.length;
      var done = taskByStatus['已完成'];
      var completionRate = total ? Math.round((done / total) * 100) : 0;

      var thisMonth = now.getFullYear() + '-' + pad(now.getMonth() + 1);
      var recordsThisMonth = records.filter(function (r) { return (r.date || '').slice(0, 7) === thisMonth; }).length;
      var monthTasks = tasks.filter(function (t) { return (t.createdAt || '').slice(0, 7) === thisMonth; }).length;

      var faultBySeverity = byStatus(faults, 'severity', SEVERITY);
      var closedFaults = faultByStatus['已闭环'];
      var faultCloseRate = faults.length ? Math.round((closedFaults / faults.length) * 100) : 0;

      var overdueTasks = tasks.filter(function (t) {
        return t.status !== '已完成' && t.plannedEnd && t.plannedEnd < fmtDate(new Date());
      }).length;

      var totalMileage = vehicles.reduce(function (sum, v) { return sum + (Number(v.mileage) || 0); }, 0);

      return {
        vehicleTotal: vehicles.length,
        vehicleByStatus: vehicleByStatus,
        faultTotal: faults.length,
        faultPending: faultByStatus['待处理'],
        faultDoing: faultByStatus['处理中'],
        faultClosed: closedFaults,
        faultCloseRate: faultCloseRate,
        faultBySystem: faultBySystem,
        faultBySeverity: faultBySeverity,
        taskTotal: total,
        taskPending: taskByStatus['待处理'],
        taskDoing: taskByStatus['进行中'],
        taskDone: done,
        completionRate: completionRate,
        overdueTasks: overdueTasks,
        recordsTotal: records.length,
        recordsThisMonth: recordsThisMonth,
        monthTasks: monthTasks,
        months: months,
        faultByVehicle: faultByVehicle,
        totalMileage: totalMileage,
        diagnosisTotal: s.diagnoses.length,
        kbTotal: this.kb().length,
        kbAllTotal: s.kb.length,
        kbDraft: this.kbByStatus('草稿').length,
        kbPending: this.kbByStatus('待审核').length,
        kbOff: this.kbByStatus('已停用').length,
        demo: !!s.meta.demo
      };
    },

    /* ----- 导入导出 -----
       P0-1 安全：导出默认脱敏，API Key 不随数据文件外泄。
       备份 createBackup 走本地快照，不受此处影响。 */
    exportJSON: function (opts) {
      var safe = clone(this.state);
      if (safe.settings && safe.settings.ai) {
        safe.settings.ai.apiKey = safe.settings.ai.apiKey ? REDACTED : '';
      }
      return JSON.stringify(safe, null, 2);
    },

    importJSON: function (text) {
      var data;
      try { data = JSON.parse(text); } catch (e) { return { ok: false, error: 'JSON 解析失败，请检查文件内容' }; }
      if (!data || !Array.isArray(data.vehicles) || !Array.isArray(data.tasks)) {
        return { ok: false, error: '数据格式不正确：缺少 vehicles / tasks 数组' };
      }
      var base = emptyState();
      /* P0-1：导入文件若含脱敏哨兵，保留本机当前 API Key，避免密钥被占位串覆盖或泄露后被回填。 */
      var incomingAi = (data.settings && data.settings.ai) || {};
      var currentKey = (this.state.settings && this.state.settings.ai && this.state.settings.ai.apiKey) || '';
      var mergedAi = Object.assign({}, base.settings.ai, incomingAi);
      if (incomingAi.apiKey === REDACTED || incomingAi.apiKey === '') mergedAi.apiKey = currentKey;
      var merged = {
        version: SCHEMA_VERSION,
        meta: Object.assign({}, base.meta, data.meta || {}, { demo: false, updatedAt: fmtDateTime(new Date()) }),
        settings: Object.assign({}, base.settings, data.settings || {}, { ai: mergedAi }),
        vehicles: data.vehicles,
        faults: data.faults || [],
        tasks: data.tasks || [],
        records: data.records || [],
        diagnoses: data.diagnoses || [],
        kb: (data.kb && data.kb.length ? data.kb : seedKb()),
        /* v3.0 集合：旧版 JSON 无这些字段时保留当前服务端数据 */
        users: data.users || this.state.users,
        audit: this.state.audit,
        notifications: this.state.notifications,
        kbMiss: data.kbMiss || this.state.kbMiss,
        handovers: data.handovers || this.state.handovers,
        backups: this.state.backups,
        conflicts: this.state.conflicts,
        offlineQueue: this.state.offlineQueue,
        metrics: this.state.metrics || base.metrics
      };
      // 旧版（v2.0）知识条目无状态字段，导入时统一置为「已发布」，避免迁移后一线检索为空
      merged.kb.forEach(function (k) { if (!k.kb_status) k.kb_status = '已发布'; });
      this.state = merged;
      this._commit({ type: 'import' });
      return { ok: true, data: merged };
    }
  };

  /* ---------------- 导出 ---------------- */
  var API = {
    Store: Store,
    create: function (storage) { return new Store(storage).load(); },
    STORAGE_KEY: STORAGE_KEY,
    SCHEMA_VERSION: SCHEMA_VERSION,
    SYSTEMS: SYSTEMS,
    VEHICLE_TYPES: VEHICLE_TYPES,
    VEHICLE_STATUS: VEHICLE_STATUS,
    TASK_STATUS: TASK_STATUS,
    TASK_TYPES: TASK_TYPES,
    FAULT_STATUS: FAULT_STATUS,
    SEVERITY: SEVERITY,
    PRIORITY: PRIORITY,
    /* v3.0 */
    KB_STATUS: KB_STATUS,
    FAULT_SOURCES: FAULT_SOURCES,
    ROLES: ROLES,
    REJECT_REASONS: REJECT_REASONS,
    MISS_STATUS: MISS_STATUS,
    HANDOVER_STATUS: HANDOVER_STATUS,
    CHECK_TEMPLATES: CHECK_TEMPLATES,
    makeChecklist: makeChecklist,
    utils: {
      pad: pad, fmtDate: fmtDate, fmtDateTime: fmtDateTime,
      isoDay: isoDay, isoTime: isoTime, uid: uid, sortBy: sortBy, clone: clone
    }
  };

  global.CGStore = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
