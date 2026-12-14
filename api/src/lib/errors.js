/* 统一错误码：与前端 services.js / 手册一致 */
'use strict';

const CODES = {
  400: '参数不合法',
  401: '未登录或凭证失效',
  403: '无权限',
  404: '资源不存在',
  405: '方法不允许',
  409: '状态冲突',
  413: '请求体或附件过大',
  415: '文件类型不允许',
  423: '账号锁定',
  429: '请求过于频繁',
  500: '服务器内部错误'
};

function errorBody(status, message, extra) {
  return Object.assign({ error: message || CODES[status] || '请求失败', code: status }, extra || {});
}

module.exports = { CODES, errorBody };
