/* 分页与排序：统一口径，防止超大查询 */
'use strict';

function pageOf(query) {
  const page = Math.max(1, parseInt(query && query.page, 10) || 1);
  const sizeRaw = parseInt(query && query.pageSize, 10) || 50;
  const pageSize = Math.min(200, Math.max(1, sizeRaw));
  return { page, pageSize, offset: (page - 1) * pageSize, limit: pageSize };
}

function paged(res, sendJson, total, rows, p) {
  return sendJson(res, 200, {
    total: Number(total) || 0,
    page: p.page,
    pageSize: p.pageSize,
    rows: rows
  });
}

module.exports = { pageOf, paged };
