/* 校验工具：显式规则、确定性判定，不依赖运行时推断 */
'use strict';

function isNonEmpty(v) { return typeof v === 'string' ? v.trim().length > 0 : v != null; }
function isInt(v, min, max) {
  const n = Number(v);
  if (!Number.isInteger(n)) return false;
  if (min != null && n < min) return false;
  if (max != null && n > max) return false;
  return true;
}
function isEnum(v, list) { return list.indexOf(String(v)) > -1; }
function isDate(v) {
  if (!isNonEmpty(v)) return false;
  const t = Date.parse(v);
  return !Number.isNaN(t);
}
function fail(res, sendJson, status, msg) { return sendJson(res, status, { error: msg }); }

/** 批量必填校验：返回缺失字段名数组 */
function missing(body, fields) {
  return fields.filter((f) => !isNonEmpty(body && body[f]));
}

module.exports = { isNonEmpty, isInt, isEnum, isDate, fail, missing };
