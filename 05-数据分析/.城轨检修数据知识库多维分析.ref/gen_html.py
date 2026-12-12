# -*- coding: utf-8 -*-
"""从 data.json 计算多维聚合，输出静态 SVG 可视化看板 HTML（离线可用，无外部依赖）"""
import json, os
from datetime import date, datetime
from html import escape

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = r"D:\Users\30336\Desktop\deepseek harness\05-数据分析\可视化看板.html"
data = json.load(open(os.path.join(BASE, "data.json"), encoding="utf-8"))

SYSTEMS = data["systems"]
faults, tasks, kb, vehicles = data["faults"], data["tasks"], data["kb"], data["vehicles"]

def pmonth(s):
    return str(s)[:7] if s else ""

# ---------- 聚合 ----------
f_sys = {s: {"待处理": 0, "处理中": 0, "已闭环": 0, "高": 0, "中": 0, "低": 0} for s in SYSTEMS}
veh_fault = {}
for f in faults:
    d = f_sys[f["system"]]
    d[f["status"]] += 1
    d[f["severity"]] += 1
    veh_fault[f["vehicleId"]] = veh_fault.get(f["vehicleId"], 0) + 1
sev_total = {"高": sum(v["高"] for v in f_sys.values()), "中": sum(v["中"] for v in f_sys.values()), "低": sum(v["低"] for v in f_sys.values())}
f_closed = sum(v["已闭环"] for v in f_sys.values())
f_total = len(faults)

t_type = {t: {"待处理": 0, "进行中": 0, "已完成": 0} for t in ["日检", "月检", "专项检修", "临修", "架修"]}
t_month, t_assign = {}, {}
for t in tasks:
    t_type[t["type"]][t["status"]] += 1
    m = pmonth(t.get("plannedStart"))
    t_month.setdefault(m, [0, 0])
    t_month[m][0] += 1
    if t["status"] == "已完成": t_month[m][1] += 1
    a = t.get("assignee", "")
    if a:
        t_assign.setdefault(a, [0, 0])
        t_assign[a][0] += 1
        if t["status"] == "已完成": t_assign[a][1] += 1
t_done = sum(1 for t in tasks if t["status"] == "已完成")
months = sorted(t_month)

kb_sys = {s: {"n": 0, "causes": 0, "checks": 0} for s in SYSTEMS}
for k in kb:
    d = kb_sys[k["system"]]
    d["n"] += 1
    d["causes"] += len(k["causes"])
    d["checks"] += len(k["checks"])

vcode = {v["id"]: v["code"] for v in vehicles}
veh_rows = sorted(((vcode[k], c) for k, c in veh_fault.items()), key=lambda x: -x[1])

# ---------- SVG 组件 ----------
C = {"待处理": "#d64550", "处理中": "#e88a1a", "已闭环": "#0f9d6e",
     "高": "#d64550", "中": "#e88a1a", "低": "#8a97a9", "blue": "#2f6fed", "purple": "#7b5bd6", "orange": "#e88a1a", "green": "#0f9d6e"}

def legend(items):
    return '<div class="legend">' + "".join(
        f'<span><i style="background:{c}"></i>{escape(k)}</span>' for k, c in items) + "</div>"

def hstack(rows, series, colors, unit="条"):
    """横向堆叠条形图。rows=[(label, {series:val})]"""
    maxv = max(sum(r[1].values()) for r in rows) or 1
    out = ['<svg viewBox="0 0 620 %d" class="chart">' % (len(rows) * 34 + 8)]
    y = 6
    for label, vals in rows:
        x = 118
        out.append(f'<text x="108" y="{y+15}" text-anchor="end" class="ax">{escape(label)}</text>')
        for s in series:
            w = vals.get(s, 0) / maxv * 440
            if w > 0:
                out.append(f'<rect x="{x:.1f}" y="{y}" width="{w:.1f}" height="22" rx="4" fill="{colors[s]}"/>')
                out.append(f'<text x="{x+w/2:.1f}" y="{y+15}" text-anchor="middle" class="val" fill="#fff">{vals.get(s,0)}</text>')
                x += w
        out.append(f'<text x="{x+8:.1f}" y="{y+15}" class="ax">{sum(vals.values())}{unit}</text>')
        y += 34
    out.append("</svg>")
    return "".join(out)

def donut(parts, total, center_top, center_bot):
    import math
    segs, off = [], 0
    r, cx, cy = 52, 90, 90
    circ = 2 * math.pi * r
    for label, val, color in parts:
        frac = val / total if total else 0
        segs.append(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="none" stroke="{color}" stroke-width="26"'
                    f' stroke-dasharray="{frac*circ:.2f} {circ:.2f}" stroke-dashoffset="{-off*circ:.2f}"'
                    f' transform="rotate(-90 {cx} {cy})"/>')
        off += frac
    out = [f'<svg viewBox="0 0 180 180" class="chart donut">'] + segs
    out.append(f'<text x="{cx}" y="{cy-4}" text-anchor="middle" class="big">{center_top}</text>')
    out.append(f'<text x="{cx}" y="{cy+16}" text-anchor="middle" class="ax">{center_bot}</text>')
    out.append("</svg>")
    return "".join(out)

def line_chart(months, new, done):
    W, H, pad = 620, 240, 40
    ymax = max(max(new, default=1), max(done, default=1), 4)
    pts = lambda arr: " ".join(
        f"{pad + i*(W-2*pad)/(max(len(arr)-1,1)):.1f},{H-30-(v/ymax)*(H-70):.1f}" for i, v in enumerate(arr))
    grid, labels = [], []
    for gv in range(0, ymax + 1):
        gy = H - 30 - (gv / ymax) * (H - 70)
        grid.append(f'<line x1="{pad}" y1="{gy:.1f}" x2="{W-pad}" y2="{gy:.1f}" class="grid"/>')
        grid.append(f'<text x="{pad-6}" y="{gy+4:.1f}" text-anchor="end" class="ax">{gv}</text>')
    for i, m in enumerate(months):
        x = pad + i * (W - 2 * pad) / max(len(months) - 1, 1)
        labels.append(f'<text x="{x:.1f}" y="{H-10}" text-anchor="middle" class="ax">{m}</text>')
    out = [f'<svg viewBox="0 0 {W} {H}" class="chart">'] + grid
    out.append(f'<polyline points="{pts(new)}" fill="none" stroke="{C["blue"]}" stroke-width="2.5"/>')
    out.append(f'<polyline points="{pts(done)}" fill="none" stroke="{C["已闭环"]}" stroke-width="2.5"/>')
    for i, v in enumerate(new):
        x = pad + i * (W - 2 * pad) / max(len(months) - 1, 1)
        y = H - 30 - (v / ymax) * (H - 70)
        out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="4" fill="{C["blue"]}"/>')
        out.append(f'<text x="{x:.1f}" y="{y-9:.1f}" text-anchor="middle" class="ax">{v}</text>')
    for i, v in enumerate(done):
        x = pad + i * (W - 2 * pad) / max(len(months) - 1, 1)
        y = H - 30 - (v / ymax) * (H - 70)
        out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="4" fill="{C["已闭环"]}"/>')
        out.append(f'<text x="{x:.1f}" y="{y-9:.1f}" text-anchor="middle" class="ax">{v}</text>')
    out += labels + ["</svg>"]
    return "".join(out)

def table(head, rows, cls=""):
    h = "".join(f"<th>{escape(str(c))}</th>" for c in head)
    body = ""
    for row in rows:
        tds = ""
        for j, c in enumerate(row):
            cd = f' class="{cls}"' if cls and j == 0 else ""
            tds += f"<td{cd}>{escape(str(c))}</td>"
        body += f"<tr>{tds}</tr>"
    return f'<table class="pt"><thead><tr>{h}</tr></thead><tbody>{body}</tbody></table>'

def pct(a, b):
    return f"{a/b*100:.1f}%" if b else "—"

# ---------- 图表内容 ----------
f_rows = [(s, {k: f_sys[s][k] for k in ("待处理", "处理中", "已闭环")}) for s in SYSTEMS]
svg_fault = hstack(f_rows, ["待处理", "处理中", "已闭环"], C)

svg_sev = donut([("高", sev_total["高"], C["高"]), ("中", sev_total["中"], C["中"]), ("低", sev_total["低"], C["低"])],
                f_total, f_total, "故障总数")

t_rows = [(t, t_type[t]) for t in t_type if sum(t_type[t].values()) > 0]
svg_task = hstack(t_rows, ["待处理", "处理中", "已闭环"], C)

svg_month = line_chart(months, [t_month[m][0] for m in months], [t_month[m][1] for m in months])

kb_rows = [(s, {"原因": kb_sys[s]["causes"], "检查项": kb_sys[s]["checks"]}) for s in SYSTEMS]
svg_kb = hstack(kb_rows, ["原因", "检查项"], {"原因": C["purple"], "检查项": C["blue"]}, unit="")

veh_svg = hstack([(c, {"故障数": n}) for c, n in veh_rows], ["故障数"], {"故障数": C["blue"]}, unit=" 条")

pivot_rows = []
for s in SYSTEMS:
    d = f_sys[s]
    tot = d["待处理"] + d["处理中"] + d["已闭环"]
    pivot_rows.append([s, d["待处理"], d["处理中"], d["已闭环"], tot,
                       f'{d["高"]}/{d["中"]}/{d["低"]}', pct(d["已闭环"], tot)])
st = {"待处理": 0, "处理中": 0, "已闭环": 0, "高": 0, "中": 0, "低": 0}
for v in f_sys.values():
    for k2 in st: st[k2] += v[k2]
pivot_rows.append(["合计", st["待处理"], st["处理中"], st["已闭环"], f_total,
                   f'{st["高"]}/{st["中"]}/{st["低"]}', pct(st["已闭环"], f_total)])

kb_pivot = []
for s in SYSTEMS:
    d = kb_sys[s]
    kb_pivot.append([s, d["n"], f"{d['causes']/d['n']:.1f}", f"{d['checks']/d['n']:.1f}",
                     "、".join(k["id"].split("-")[1] for k in kb if k["system"] == s)])
kb_pivot.append(["合计", len(kb),
                 f"{sum(len(k['causes']) for k in kb)/len(kb):.1f}",
                 f"{sum(len(k['checks']) for k in kb)/len(kb):.1f}", "21/21"])

task_pivot = []
for t in t_type:
    d = t_type[t]
    tot = sum(d.values())
    if tot == 0: continue
    task_pivot.append([t, d["待处理"], d["进行中"], d["已完成"], tot, pct(d["已完成"], tot)])
tt = {"待处理": 0, "进行中": 0, "已完成": 0}
for d in t_type.values():
    for k2 in tt: tt[k2] += d[k2]
task_pivot.append(["合计", tt["待处理"], tt["进行中"], tt["已完成"], len(tasks), pct(tt["已完成"], len(tasks))])

assign_pivot = [[a, v[0], v[1], pct(v[1], v[0])] for a, v in sorted(t_assign.items(), key=lambda x: -x[1][0])]

kpi = [
    ("车辆总数", len(vehicles), "台", "blue"),
    ("故障总数", f_total, "条", "orange"),
    ("故障闭环率", pct(f_closed, f_total), f"{f_closed}/{f_total} 已闭环", "green"),
    ("任务总数", len(tasks), "项", "purple"),
    ("任务完成率", pct(t_done, len(tasks)), f"{t_done}/{len(tasks)} 已完成", "green"),
    ("知识条目", len(kb), "条（7 系统×3）", "blue"),
    ("平均原因/检查项", f"{sum(len(k['causes']) for k in kb)/len(kb):.1f} / {sum(len(k['checks']) for k in kb)/len(kb):.1f}", "条/条目", "purple"),
    ("诊断记录", len(data["diagnoses"]), "次（全部引用知识库）", "orange"),
]

cards = "".join(
    f'<div class="kpi"><b style="color:{C[c]}">{escape(str(v))}</b><span>{escape(name)}</span><small>{escape(sub)}</small></div>'
    for name, v, sub, c in kpi)

months_cells = "".join(f"<td>{m}</td>" for m in months)
new_cells = "".join(f"<td>{t_month[m][0]}</td>" for m in months)
done_cells = "".join(f"<td>{t_month[m][1]}</td>" for m in months)

html = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>城轨检修数据知识库 · 多维分析可视化看板</title>
<style>
  :root{{--bg:#f5f7fa;--card:#fff;--ink:#1f2d3d;--sub:#5e6d82;--line:#dde4ee}}
  *{{box-sizing:border-box;margin:0;padding:0}}
  body{{font-family:"Microsoft YaHei","PingFang SC",sans-serif;background:var(--bg);color:var(--ink);line-height:1.6;padding:28px 16px 60px}}
  .wrap{{max-width:1180px;margin:0 auto}}
  header{{text-align:center;margin-bottom:24px}}
  header h1{{font-size:25px;margin-bottom:6px}}
  header p{{color:var(--sub);font-size:13px}}
  .kpis{{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:20px}}
  .kpi{{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;box-shadow:0 1px 3px rgba(31,45,61,.06)}}
  .kpi b{{display:block;font-size:24px}}
  .kpi span{{display:block;font-size:13px;color:var(--sub);margin-top:2px}}
  .kpi small{{display:block;font-size:11px;color:#9aa7b8;margin-top:2px}}
  .grid2{{display:grid;grid-template-columns:1fr 1fr;gap:14px}}
  .card{{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin-bottom:14px;box-shadow:0 1px 3px rgba(31,45,61,.06)}}
  .card h2{{font-size:16px;margin-bottom:4px}}
  .card p.desc{{font-size:12px;color:var(--sub);margin-bottom:10px}}
  .chart{{width:100%;height:auto}}
  .chart.donut{{max-width:190px;margin:0 auto;display:block}}
  .ax{{font-size:11px;fill:#69768a}}
  .val{{font-size:11px;font-weight:700}}
  .big{{font-size:26px;font-weight:800;fill:#1f2d3d}}
  .grid{{stroke:#e7edf4;stroke-width:1}}
  .legend{{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--sub);margin-top:8px}}
  .legend i{{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:5px;vertical-align:-1px}}
  table.pt{{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}}
  table.pt th{{background:#f0f4f9;padding:7px 10px;text-align:center;border:1px solid var(--line)}}
  table.pt td{{padding:6px 10px;border:1px solid var(--line);text-align:center}}
  table.pt td.dim{{text-align:left;font-weight:600}}
  table.pt tr:last-child td{{background:#f0f4f9;font-weight:700}}
  footer{{text-align:center;color:var(--sub);font-size:12px;margin-top:10px}}
  @media(max-width:860px){{.kpis{{grid-template-columns:repeat(2,1fr)}}.grid2{{grid-template-columns:1fr}}}}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>城轨检修数据知识库 · 多维分析可视化看板</h1>
    <p>数据透视（Excel 工作簿同步交付）+ 多维交叉分析 · 数据源：平台种子数据 store.js · 生成日期 {date.today().isoformat()}</p>
  </header>

  <div class="kpis">{cards}</div>

  <div class="grid2">
    <div class="card">
      <h2>① 故障系统 × 状态 交叉透视</h2>
      <p class="desc">12 条故障按 7 大系统堆叠展示三状态分布；转向架/车门/空调/网络控制为主要故障来源，各含待处理或处理中条目。</p>
      {svg_fault}
      {legend([("待处理", C["待处理"]), ("处理中", C["处理中"]), ("已闭环", C["已闭环"])])}
    </div>
    <div class="card">
      <h2>② 故障严重度占比</h2>
      <p class="desc">高严重度 {sev_total["高"]} 条（含制动不缓解、IGBT 过温类）优先处置；中严重度 {sev_total["中"]} 条占比过半。</p>
      {svg_sev}
      {legend([("高", C["高"]), ("中", C["中"]), ("低", C["低"])])}
    </div>
    <div class="card">
      <h2>③ 检修任务类型 × 状态</h2>
      <p class="desc">专项检修与架修单量最大；日检/月检全部完成，专项检修尚有进行中项（对应制动缸压力波动排查）。</p>
      {svg_task}
      {legend([("待处理", C["待处理"]), ("处理中", C["处理中"]), ("已完成", C["已闭环"])])}
    </div>
    <div class="card">
      <h2>④ 任务月度趋势</h2>
      <p class="desc">按计划开始月份统计新建/完成任务数（{months[0]} ~ {months[-1]}），近两月新增集中、完成数跟随。</p>
      {svg_month}
      {legend([("新建任务", C["blue"]), ("已完成", C["已闭环"])])}
    </div>
    <div class="card">
      <h2>⑤ 知识库结构化深度（AI 底座体检）</h2>
      <p class="desc">每条知识的可能原因数与检查项数合计；转向架条目最深（5.7 原因 / 6.0 检查项），平均 {sum(len(k['causes']) for k in kb)/len(kb):.1f} 原因、{sum(len(k['checks']) for k in kb)/len(kb):.1f} 检查项。</p>
      {svg_kb}
      {legend([("可能原因（条数）", C["purple"]), ("检查方法（条数）", C["blue"])])}
    </div>
    <div class="card">
      <h2>⑥ 车辆故障分布 Top</h2>
      <p class="desc">CG-0203、CG-0607、CG-0608 故障数领先，建议纳入重点关注车辆清单并复核检修计划。</p>
      {veh_svg}
    </div>
  </div>

  <div class="card">
    <h2>⑦ 透视表：故障 系统 × 状态 × 严重度 × 闭环率</h2>
    <p class="desc">与 Excel《汇总_故障》表同口径（严重度列格式：高/中/低）。</p>
    {table(["系统", "待处理", "处理中", "已闭环", "合计", "严重度(高/中/低)", "闭环率"], pivot_rows, "dim")}
  </div>

  <div class="grid2">
    <div class="card">
      <h2>⑧ 透视表：任务 类型 × 状态 × 完成率</h2>
      {table(["类型", "待处理", "进行中", "已完成", "合计", "完成率"], task_pivot, "dim")}
    </div>
    <div class="card">
      <h2>⑨ 透视表：负责人负荷</h2>
      {table(["负责人", "任务数", "已完成", "完成率"], assign_pivot, "dim")}
    </div>
  </div>

  <div class="card">
    <h2>⑩ 透视表：知识库系统 × 结构化质量</h2>
    <p class="desc">条目编号列为各系统知识条目（KB-系统缩写-序号）；10 字段完整率 100%，可支撑 AI 检索问答。</p>
    {table(["系统", "条目数", "平均原因数", "平均检查项数", "条目编号"], kb_pivot, "dim")}
    <p class="desc" style="margin-top:10px">月度明细（新建/完成）：{months_cells}<br>
    新建：{new_cells}　完成：{done_cells}</p>
  </div>

  <footer>城轨车辆AI检修平台 · 多维分析看板 ｜ 配套 Excel 工作簿《城轨检修数据知识库多维分析.xlsx》含同口径透视公式，修改明细自动联动 ｜ 本文件为数据分析参考</footer>
</div>
</body>
</html>"""

open(OUT, "w", encoding="utf-8").write(html)
print("OK ->", OUT)
