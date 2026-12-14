/* =========================================================
   ui.js — 通用 UI 能力：转义、弹窗、Toast、表单、图表
   ========================================================= */
(function (global) {
  'use strict';

  var UI = {};

  /* ---------------- 基础工具 ---------------- */
  UI.esc = function (v) {
    if (v == null) return '';
    return String(v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  UI.icon = function (name, cls) {
    return '<svg class="' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  };

  UI.debounce = function (fn, wait) {
    var t;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, wait || 200);
    };
  };

  UI.fmtNum = function (n) {
    if (n == null || isNaN(n)) return '0';
    return Number(n).toLocaleString('zh-CN');
  };

  UI.relTime = function (dateStr) {
    if (!dateStr) return '—';
    var d = new Date(String(dateStr).replace(/-/g, '/'));
    if (isNaN(d.getTime())) return dateStr;
    var diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    if (diff < 86400 * 30) return Math.floor(diff / 86400) + ' 天前';
    return String(dateStr).slice(0, 10);
  };

  UI.day = function (s) { return s ? String(s).slice(0, 10) : '—'; };

  UI.today = function () {
    var d = new Date();
    function p(n) { return n < 10 ? '0' + n : n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };

  UI.nowLocal = function () {
    var d = new Date();
    function p(n) { return n < 10 ? '0' + n : n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  };

  /* ---------------- Toast ---------------- */
  var TOAST_ICONS = { ok: 'check', err: 'close', warn: 'alert', info: 'alert' };
  UI.toast = function (msg, type, ms) {
    var root = document.getElementById('toast-root');
    if (!root) return;
    var el = document.createElement('div');
    el.className = 'toast toast-' + (type || 'info');
    el.innerHTML = UI.icon(TOAST_ICONS[type] || 'alert') +
      '<div>' + UI.esc(msg) + '</div>';
    root.appendChild(el);
    var ttl = ms || (type === 'err' ? 4200 : 2800);
    setTimeout(function () {
      el.classList.add('is-out');
      setTimeout(function () { el.remove(); }, 240);
    }, ttl);
  };

  /* ---------------- 弹窗 ---------------- */
  var openModals = [];

  UI.modal = function (opts) {
    var root = document.getElementById('modal-root');
    var backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML =
      '<div class="modal ' + (opts.size ? 'modal-' + opts.size : '') + '" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
        '<div class="modal-head">' +
          '<div><h3 id="modal-title">' + UI.esc(opts.title || '') + '</h3>' +
          (opts.subtitle ? '<p>' + UI.esc(opts.subtitle) + '</p>' : '') + '</div>' +
          '<button class="icon-btn" data-modal-close aria-label="关闭">' + UI.icon('close') + '</button>' +
        '</div>' +
        '<div class="modal-body">' + (opts.body || '') + '</div>' +
        (opts.footer !== false
          ? '<div class="modal-foot">' + (opts.footer || '<button class="btn" data-modal-close>关闭</button>') + '</div>'
          : '') +
      '</div>';

    root.appendChild(backdrop);
    document.body.style.overflow = 'hidden';

    var modal = backdrop.querySelector('.modal');
    var closed = false;

    function close() {
      if (closed) return;
      closed = true;
      backdrop.remove();
      openModals = openModals.filter(function (m) { return m !== close; });
      if (!openModals.length) document.body.style.overflow = '';
      if (opts.onClose) opts.onClose();
    }

    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop && opts.dismissible !== false) close();
      if (e.target.closest('[data-modal-close]')) close();
    });

    function onKey(e) {
      if (e.key === 'Escape' && opts.dismissible !== false) close();
    }
    document.addEventListener('keydown', onKey);
    openModals.push(close);

    var origClose = close;
    close = function () {
      document.removeEventListener('keydown', onKey);
      origClose();
    };
    openModals[openModals.length - 1] = close;

    var focusable = modal.querySelector('input:not([type=hidden]), select, textarea, button');
    if (focusable) setTimeout(function () { focusable.focus(); }, 40);

    if (opts.onMount) opts.onMount(modal, close);

    return { el: modal, close: close };
  };

  /**
   * 二次确认弹窗（Promise）
   */
  UI.confirm = function (opts) {
    return new Promise(function (resolve) {
      var m = UI.modal({
        title: opts.title || '请确认',
        size: 'sm',
        body: '<div class="stack" style="gap:12px">' +
          '<p class="dim" style="font-size:13px;line-height:1.7">' + (opts.html || UI.esc(opts.message || '')) + '</p>' +
          (opts.extra || '') +
          '</div>',
        footer:
          '<button class="btn" data-act="cancel">' + UI.esc(opts.cancelText || '取消') + '</button>' +
          '<button class="btn ' + (opts.danger ? 'btn-danger solid' : 'btn-primary') + '" data-act="ok">' +
          UI.esc(opts.confirmText || '确认') + '</button>',
        onClose: function () { resolve(false); },
        onMount: function (el, close) {
          el.querySelector('[data-act="ok"]').addEventListener('click', function () {
            if (opts.beforeResolve) {
              var r = opts.beforeResolve(el);
              if (r === false) return;
            }
            /* 兼容回调式调用：多数页面用 onOk 承载确认后的业务逻辑
               （退出登录、审核通过、账号启停、重置密码、知识库发布等）。
               此前只 resolve Promise 而未调用 onOk，导致这些按钮点击后
               弹窗关闭但业务动作从未执行。onOk 返回 false 时阻止关闭。 */
            if (typeof opts.onOk === 'function') {
              var ret = opts.onOk(el);
              if (ret === false) return;
            }
            resolve(true);
            close();
          });
          el.querySelector('[data-act="cancel"]').addEventListener('click', function () {
            resolve(false);
            close();
          });
        }
      });
      return m;
    });
  };

  /* ---------------- 表单 ---------------- */
  UI.formData = function (form) {
    var data = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || el.disabled) return;
      if (el.type === 'checkbox') { data[el.name] = el.checked; return; }
      if (el.type === 'radio') { if (el.checked) data[el.name] = el.value; return; }
      data[el.name] = el.value;
    });
    return data;
  };

  UI.clearErrors = function (form) {
    Array.prototype.forEach.call(form.querySelectorAll('.field'), function (f) { f.classList.remove('has-error'); });
    Array.prototype.forEach.call(form.querySelectorAll('.err-msg'), function (e) { e.textContent = ''; });
  };

  UI.setErrors = function (form, errors) {
    UI.clearErrors(form);
    var first = null;
    Object.keys(errors || {}).forEach(function (name) {
      var input = form.querySelector('[name="' + name + '"]');
      var field = input ? input.closest('.field') : null;
      if (!field) {
        UI.toast(errors[name], 'err');
        return;
      }
      field.classList.add('has-error');
      var msg = field.querySelector('.err-msg');
      if (msg) msg.textContent = errors[name];
      if (!first) first = field;
    });
    if (first) {
      first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      var el = first.querySelector('input, select, textarea');
      if (el) el.focus({ preventScroll: true });
    }
  };

  UI.field = function (opts) {
    var id = opts.name;
    var cls = 'field' + (opts.className ? ' ' + opts.className : '');
    var label = '<label for="' + id + '">' + UI.esc(opts.label) +
      (opts.required ? ' <span class="req">*</span>' : '') + '</label>';
    var control = '';

    if (opts.type === 'select') {
      control = '<select class="select" id="' + id + '" name="' + id + '"' + (opts.required ? ' required' : '') + '>' +
        (opts.placeholder ? '<option value="">' + UI.esc(opts.placeholder) + '</option>' : '') +
        (opts.options || []).map(function (o) {
          var val = typeof o === 'string' ? o : o.value;
          var text = typeof o === 'string' ? o : o.label;
          var sel = String(opts.value) === String(val) ? ' selected' : '';
          return '<option value="' + UI.esc(val) + '"' + sel + '>' + UI.esc(text) + '</option>';
        }).join('') +
        '</select>';
    } else if (opts.type === 'textarea') {
      control = '<textarea class="textarea" id="' + id + '" name="' + id + '" rows="' + (opts.rows || 3) +
        '" placeholder="' + UI.esc(opts.placeholder || '') + '">' + UI.esc(opts.value || '') + '</textarea>';
    } else {
      control = '<input class="input" type="' + (opts.type || 'text') + '" id="' + id + '" name="' + id + '"' +
        ' value="' + UI.esc(opts.value == null ? '' : opts.value) + '"' +
        ' placeholder="' + UI.esc(opts.placeholder || '') + '"' +
        (opts.min != null ? ' min="' + opts.min + '"' : '') +
        (opts.step != null ? ' step="' + opts.step + '"' : '') +
        (opts.required ? ' required' : '') +
        (opts.readonly ? ' readonly' : '') + '>';
    }

    return '<div class="' + cls + '">' + label + control +
      (opts.hint ? '<span class="hint">' + opts.hint + '</span>' : '') +
      '<span class="err-msg"></span></div>';
  };

  /* ---------------- 状态/徽章 ---------------- */
  var BADGE_MAP = {
    '运营': 'ok', '检修中': 'warn', '停用': 'muted',
    '待处理': 'warn', '进行中': 'info', '已完成': 'ok',
    '处理中': 'info', '已闭环': 'ok',
    '高': 'danger', '中': 'warn', '低': 'muted',
    '合格': 'ok', '不合格': 'danger', '部分合格': 'warn', '未检': 'muted', '不适用': 'muted',
    /* v3.0 状态机 */
    '草稿': 'muted', '待审核': 'warn', '已发布': 'ok', '已停用': 'muted',
    '待接收': 'warn', '已接收': 'ok', '超时挂起': 'danger', '已关闭': 'muted',
    '待上传': 'warn', '已同步': 'ok', '冲突': 'danger',
    '待扩充': 'warn', '已扩充': 'ok', '已忽略': 'muted',
    '启用': 'ok', '待受理': 'warn', '成功': 'ok', '403 拒绝': 'danger'
  };

  UI.badge = function (text, tone) {
    var t = tone || BADGE_MAP[text] || 'info';
    return '<span class="badge badge-' + t + '">' + UI.esc(text) + '</span>';
  };

  UI.statusBadge = function (s) { return UI.badge(s); };

  UI.severityBadge = function (s) {
    var t = s === '高' ? 'danger' : s === '中' ? 'warn' : 'muted';
    return '<span class="badge badge-' + t + '">' + UI.esc(s) + '级</span>';
  };

  UI.empty = function (icon, title, desc, action) {
    return '<div class="empty">' +
      '<span class="em-icon">' + UI.icon(icon || 'file') + '</span>' +
      '<b>' + UI.esc(title) + '</b>' +
      (desc ? '<p>' + UI.esc(desc) + '</p>' : '') +
      (action || '') +
      '</div>';
  };

  /* ---------------- 图表 ---------------- */
  var PALETTE = ['#2f86ff', '#37d2ff', '#a78bfa', '#23c98a', '#ffb224', '#ff5f6d', '#5b8def', '#7fe3ff'];

  UI.chartColor = function (i) { return PALETTE[i % PALETTE.length]; };

  UI.chart = {};

  /** 计算“好看”的坐标轴上限，保证 4 等分刻度为整数 */
  UI.chart.niceMax = function (value) {
    var v = Math.max(1, Math.ceil(value));
    if (v <= 4) return 4;
    var step = Math.ceil(v / 4);
    var mag = Math.pow(10, Math.floor(Math.log(step) / Math.LN10));
    var norm = step / mag;
    var nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 3 ? 3 : norm <= 5 ? 5 : 10;
    return nice * mag * 4;
  };

  /**
   * 环形图
   * data: [{name, value}] , opts:{size, thickness, centerLabel, centerValue}
   */
  UI.chart.donut = function (data, opts) {
    opts = opts || {};
    var size = opts.size || 190;
    var r = 62, cx = size / 2, cy = size / 2, thick = opts.thickness || 18;
    var total = data.reduce(function (s, d) { return s + d.value; }, 0);
    var C = 2 * Math.PI * r;
    var offset = 0;
    var segs = '';

    if (!total) {
      segs = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="' + thick + '"/>';
    } else {
      data.forEach(function (d, i) {
        if (!d.value) return;
        var len = (d.value / total) * C;
        segs += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" ' +
          'stroke="' + (d.color || UI.chartColor(i)) + '" stroke-width="' + thick + '" ' +
          'stroke-dasharray="' + (len - 2.5) + ' ' + (C - len + 2.5) + '" ' +
          'stroke-dashoffset="' + (-offset) + '" stroke-linecap="round" ' +
          'transform="rotate(-90 ' + cx + ' ' + cy + ')">' +
          '<title>' + UI.esc(d.name) + '：' + d.value + '（' + Math.round(d.value / total * 100) + '%）</title>' +
          '</circle>';
        offset += len;
      });
    }

    var center = '';
    if (opts.centerValue != null) {
      center = '<text x="' + cx + '" y="' + (cy - 2) + '" text-anchor="middle" fill="#eaf3ff" font-size="24" font-weight="700">' +
        UI.esc(opts.centerValue) + '</text>' +
        '<text x="' + cx + '" y="' + (cy + 18) + '" text-anchor="middle" fill="#8aa3c0" font-size="11">' +
        UI.esc(opts.centerLabel || '') + '</text>';
    }

    return '<svg class="chart" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + UI.esc(opts.aria || '环形图') + '">' +
      segs + center + '</svg>';
  };

  /**
   * 分组柱状图
   * opts: {labels:[], series:[{name,color,data:[]}], height, yMax, unit, showValue}
   */
  UI.chart.bars = function (opts) {
    var labels = opts.labels || [];
    var series = opts.series || [];
    var W = opts.width || 640;
    var H = opts.height || 240;
    var padL = 38, padR = 14, padT = 18, padB = 34;
    var iw = W - padL - padR, ih = H - padT - padB;
    var max = opts.yMax || Math.max.apply(null, series.reduce(function (a, s) { return a.concat(s.data); }, [1]).concat([1]));
    max = opts.yMax ? max : UI.chart.niceMax(max);

    var grid = '';
    for (var g = 0; g <= 4; g++) {
      var y = padT + (ih / 4) * g;
      var v = Math.round(max - (max / 4) * g);
      grid += '<line class="grid-line" x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '"/>' +
        '<text class="axis-label" x="' + (padL - 8) + '" y="' + (y + 3.5) + '" text-anchor="end">' + v + '</text>';
    }

    var groupW = iw / Math.max(1, labels.length);
    var barW = Math.min(26, (groupW * 0.62) / Math.max(1, series.length));
    var bars = '';
    var xLabels = '';

    labels.forEach(function (lb, i) {
      var gx = padL + groupW * i + (groupW - barW * series.length - 6 * (series.length - 1)) / 2;
      xLabels += '<text class="axis-label" x="' + (padL + groupW * i + groupW / 2) + '" y="' + (H - 12) + '" text-anchor="middle">' + UI.esc(lb) + '</text>';
      series.forEach(function (s, si) {
        var val = s.data[i] || 0;
        var h = Math.max(val > 0 ? 2 : 0, (val / max) * ih);
        var x = gx + si * (barW + 6);
        var y = padT + ih - h;
        bars += '<rect class="bar" x="' + x + '" y="' + y + '" width="' + barW + '" height="' + h + '" rx="4" ' +
          'fill="' + (s.color || UI.chartColor(si)) + '" opacity="0.92">' +
          '<title>' + UI.esc(s.name) + ' · ' + UI.esc(lb) + '：' + val + UI.esc(opts.unit || '') + '</title></rect>';
        if (opts.showValue && val > 0) {
          bars += '<text class="value-label" x="' + (x + barW / 2) + '" y="' + (y - 5) + '" text-anchor="middle">' + val + '</text>';
        }
      });
    });

    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + UI.esc(opts.aria || '柱状图') + '">' +
      grid +
      '<line class="axis-line" x1="' + padL + '" y1="' + (padT + ih) + '" x2="' + (W - padR) + '" y2="' + (padT + ih) + '"/>' +
      bars + xLabels + '</svg>';
  };

  /**
   * 横向条形图（带文字标签）
   * data: [{name, value, color}]
   */
  UI.chart.hbar = function (data, opts) {
    opts = opts || {};
    var rowH = opts.rowH || 34;
    var W = opts.width || 560;
    var padL = opts.labelWidth || 104;
    var padR = 46;
    var H = Math.max(rowH * data.length + 8, 60);
    var max = Math.max(1, Math.max.apply(null, data.map(function (d) { return d.value; }).concat([1])));
    var rows = '';

    data.forEach(function (d, i) {
      var y = i * rowH + 8;
      var w = ((W - padL - padR) * d.value) / max;
      rows += '<text x="' + (padL - 10) + '" y="' + (y + 15) + '" text-anchor="end" fill="#b7cbe2" font-size="11.5">' + UI.esc(d.name) + '</text>' +
        '<rect x="' + padL + '" y="' + (y + 4) + '" width="' + (W - padL - padR) + '" height="14" rx="7" fill="rgba(255,255,255,0.05)"/>' +
        '<rect class="bar" x="' + padL + '" y="' + (y + 4) + '" width="' + Math.max(w, d.value > 0 ? 4 : 0) + '" height="14" rx="7" ' +
        'fill="' + (d.color || UI.chartColor(i)) + '">' +
        '<title>' + UI.esc(d.name) + '：' + d.value + UI.esc(opts.unit || '') + '</title></rect>' +
        '<text x="' + (W - padR + 6) + '" y="' + (y + 15) + '" fill="#eaf3ff" font-size="11.5" font-weight="600">' + d.value + '</text>';
    });

    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + UI.esc(opts.aria || '条形图') + '">' + rows + '</svg>';
  };

  /**
   * 折线/面积图
   * data: [{name, color, data:[]}]
   */
  UI.chart.line = function (opts) {
    var labels = opts.labels || [];
    var series = opts.series || [];
    var W = opts.width || 640, H = opts.height || 220;
    var padL = 36, padR = 16, padT = 18, padB = 32;
    var iw = W - padL - padR, ih = H - padT - padB;
    var all = series.reduce(function (a, s) { return a.concat(s.data); }, [0]);
    var max = Math.max.apply(null, all.concat([1]));
    max = opts.yMax || UI.chart.niceMax(max);
    var stepX = labels.length > 1 ? iw / (labels.length - 1) : iw;

    var grid = '';
    for (var g = 0; g <= 4; g++) {
      var y = padT + (ih / 4) * g;
      grid += '<line class="grid-line" x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '"/>' +
        '<text class="axis-label" x="' + (padL - 8) + '" y="' + (y + 3.5) + '" text-anchor="end">' + Math.round(max - (max / 4) * g) + '</text>';
    }

    var xl = labels.map(function (lb, i) {
      return '<text class="axis-label" x="' + (padL + stepX * i) + '" y="' + (H - 10) + '" text-anchor="middle">' + UI.esc(lb) + '</text>';
    }).join('');

    var paths = series.map(function (s, si) {
      var color = s.color || UI.chartColor(si);
      var pts = s.data.map(function (v, i) {
        return [padL + stepX * i, padT + ih - (v / max) * ih];
      });
      var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
      var area = d + ' L' + (padL + stepX * (s.data.length - 1)) + ' ' + (padT + ih) + ' L' + padL + ' ' + (padT + ih) + ' Z';
      var dots = pts.map(function (p, i) {
        return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="3.4" fill="#071b2f" stroke="' + color + '" stroke-width="2">' +
          '<title>' + UI.esc(s.name) + ' · ' + UI.esc(labels[i]) + '：' + s.data[i] + '</title></circle>';
      }).join('');
      return '<path d="' + area + '" fill="' + color + '" opacity="0.1"/>' +
        '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>' + dots;
    }).join('');

    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + UI.esc(opts.aria || '趋势图') + '">' +
      grid + paths + '<line class="axis-line" x1="' + padL + '" y1="' + (padT + ih) + '" x2="' + (W - padR) + '" y2="' + (padT + ih) + '"/>' + xl + '</svg>';
  };

  /**
   * 半环仪表盘
   */
  UI.chart.gauge = function (percent, opts) {
    opts = opts || {};
    var W = 220, H = 130;
    var cx = W / 2, cy = H - 16, r = 82, thick = 14;
    var C = Math.PI * r;
    var p = Math.max(0, Math.min(100, percent || 0));
    var len = (p / 100) * C;
    var color = opts.color || (p >= 80 ? '#23c98a' : p >= 50 ? '#37d2ff' : '#ffb224');
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="完成率 ' + p + '%">' +
      '<path d="M ' + (cx - r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 0 1 ' + (cx + r) + ' ' + cy + '" fill="none" ' +
      'stroke="rgba(255,255,255,0.08)" stroke-width="' + thick + '" stroke-linecap="round"/>' +
      '<path d="M ' + (cx - r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 0 1 ' + (cx + r) + ' ' + cy + '" fill="none" ' +
      'stroke="' + color + '" stroke-width="' + thick + '" stroke-linecap="round" ' +
      'stroke-dasharray="' + len + ' ' + C + '" style="filter:drop-shadow(0 0 6px ' + color + '66)"/>' +
      '<text x="' + cx + '" y="' + (cy - 22) + '" text-anchor="middle" fill="#eaf3ff" font-size="30" font-weight="700">' + p + '%</text>' +
      '<text x="' + cx + '" y="' + (cy - 2) + '" text-anchor="middle" fill="#8aa3c0" font-size="11">' + UI.esc(opts.label || '任务完成率') + '</text>' +
      '</svg>';
  };

  /* ---------------- 页面通用片段 ---------------- */
  UI.pageBack = function (href, text) {
    return '<a class="page-back" href="' + href + '">' + UI.icon('arrow') + '<span>' + UI.esc(text || '返回') + '</span></a>';
  };

  UI.cardHead = function (title, sub, extra, iconName) {
    return '<div class="card-head"><div><h2 class="card-title">' +
      (iconName ? UI.icon(iconName) : '') + UI.esc(title) + '</h2>' +
      (sub ? '<div class="card-sub">' + UI.esc(sub) + '</div>' : '') + '</div>' +
      (extra || '') + '</div>';
  };

  UI.qualityTag = function (demo) {
    return demo
      ? '<span class="chip chip-demo" title="以下统计由内置示例数据计算">演示数据</span>'
      : '<span class="chip" title="由本机录入的真实业务数据计算">业务数据</span>';
  };

  /**
   * 通过隐藏 iframe 打印指定 HTML（只打印目标内容，不受当前页面影响）
   * 浏览器“打印”对话框中可选择“另存为 PDF”，即导出 PDF。
   */
  UI.printHtml = function (title, innerHtml) {
    var css =
      'body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;color:#111;margin:24px;line-height:1.7;font-size:12.5px}' +
      'h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:18px 0 8px}h3{font-size:16px;margin:0 0 8px}h4{font-size:13px;margin:16px 0 8px}' +
      '.muted{color:#555}.fs-xs{font-size:11px}.fs-sm{font-size:12px}.mono{font-family:Consolas,monospace}' +
      'table{width:100%;border-collapse:collapse;margin:8px 0}' +
      'th,td{border:1px solid #bbb;padding:6px 8px;text-align:left;vertical-align:top;font-size:12px}' +
      'th{background:#eee;font-weight:600}' +
      '.badge{display:inline-block;padding:1px 7px;border:1px solid #999;border-radius:4px;font-size:11px}' +
      '.between{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}' +
      '.kv-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 16px}' +
      '.kv dt{font-size:11px;color:#666}.kv dd{margin:0;font-size:12.5px;font-weight:600}' +
      '.divider{height:1px;background:#ddd;margin:12px 0}' +
      '.alert{border:1px solid #ccc;padding:8px 10px;border-radius:6px;margin:8px 0}' +
      '.timeline,.progress,.checklist,.chip,.no-print{display:none}' +
      '@page{margin:14mm}';

    var html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<title>' + UI.esc(title) + '</title><style>' + css + '</style></head><body>' +
      innerHtml +
      '<p style="margin-top:24px;font-size:10.5px;color:#777">本报告由城轨车辆AI检修平台生成 · ' +
      new Date().toLocaleString('zh-CN') + '</p></body></html>';

    var old = document.getElementById('print-frame');
    if (old) old.remove();

    var frame = document.createElement('iframe');
    frame.id = 'print-frame';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;';
    document.body.appendChild(frame);

    var doc = frame.contentWindow.document;
    doc.open();
    doc.write(html);
    doc.close();

    setTimeout(function () {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch (e) {
        UI.toast('当前浏览器不支持直接打印，请使用 Ctrl+P', 'warn');
      }
      setTimeout(function () { if (frame.parentNode) frame.remove(); }, 2000);
    }, 180);
  };

  global.CGUI = UI;
  if (typeof module !== 'undefined' && module.exports) module.exports = UI;
})(typeof window !== 'undefined' ? window : globalThis);
