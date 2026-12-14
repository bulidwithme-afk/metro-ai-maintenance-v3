/* RBAC 能力矩阵：与前端 services.js 的 CAPS 保持同一口径（32 项） */
'use strict';

const CAPS = {
  'home:view':       ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
  'vehicle:view':    ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
  'vehicle:write':   ['检修工程师', '技术/质量主管'],
  'vehicle:delete':  ['技术/质量主管'],
  'task:view':       ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
  'task:write':      ['检修工程师', '技术/质量主管'],
  'task:execute':    ['检修工人', '检修工程师'],
  'fault:view':      ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
  'fault:report':    ['检修工人', '检修工程师', '技术/质量主管'],
  'fault:assign':    ['检修工程师', '技术/质量主管'],
  'fault:close':     ['检修工程师'],
  'fault:feedback':  ['检修工程师'],
  'diagnosis:run':   ['检修工人', '检修工程师', '技术/质量主管'],
  'kb:view':         ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
  'kb:draft':        ['检修工程师'],
  'kb:submit':       ['检修工程师'],
  'kb:review':       ['技术/质量主管'],
  'kb:disable':      ['技术/质量主管'],
  'kb:miss':         ['技术/质量主管'],
  'record:view':     ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
  'record:delete':   ['技术/质量主管'],
  'record:export':   ['检修工程师', '技术/质量主管'],
  'report:view':     ['技术/质量主管', '系统管理员'],
  'report:export':   ['技术/质量主管'],
  'audit:view':      ['技术/质量主管', '系统管理员'],
  'user:manage':     ['系统管理员'],
  'backup:manage':   ['系统管理员'],
  'settings:ai':     ['系统管理员'],
  'settings:data':   ['系统管理员'],
  'handover:create': ['检修工人', '检修工程师'],
  'handover:accept': ['检修工人', '检修工程师', '技术/质量主管'],
  'handover:watch':  ['技术/质量主管', '系统管理员']
};

// 系统管理员为超级管理员：显式补全到每个能力项
Object.keys(CAPS).forEach((k) => {
  if (CAPS[k].indexOf('系统管理员') === -1) CAPS[k].push('系统管理员');
});

const CAP_LABEL = {
  'vehicle:write': '车辆档案维护', 'vehicle:delete': '删除车辆',
  'task:write': '任务派工', 'fault:assign': '故障派工',
  'fault:close': '故障闭环', 'kb:draft': '知识条目起草',
  'kb:review': '知识审核发布', 'kb:disable': '知识条目停用',
  'report:export': '报表导出', 'user:manage': '账号与角色管理',
  'backup:manage': '备份与恢复'
};

function can(role, cap) {
  const list = CAPS[cap];
  return !!list && list.indexOf(role) > -1;
}

module.exports = { CAPS, CAP_LABEL, can };
