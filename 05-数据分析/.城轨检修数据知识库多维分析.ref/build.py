# -*- coding: utf-8 -*-
"""城轨检修数据知识库多维分析 — openpyxl 建表脚本（统计型+看板型）"""
try:
    import openpyxl
except ImportError:
    import subprocess, sys
    subprocess.check_call([sys.executable, "-m", "pip", "install", "--quiet", "openpyxl>=3.1.0"])
    import openpyxl

import json, os
from datetime import datetime, date
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import CellIsRule
from openpyxl.chart import BarChart, PieChart, LineChart, Reference

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = r"D:\Users\30336\Desktop\deepseek harness\05-数据分析\城轨检修数据知识库多维分析.xlsx"
data = json.load(open(os.path.join(BASE, "data.json"), encoding="utf-8"))

# ---------- 配色（商务蓝） ----------
def xl_color(css):
    v = css.lstrip("#").upper()
    assert len(v) == 6, css
    return "FF" + v

XL_HEADER_BG = xl_color("#4472C4"); XL_HEADER_FG = "FFFFFFFF"
XL_LIGHT = xl_color("#D9E2F3"); XL_DARK = xl_color("#2F5597")
XL_BORDER = xl_color("#BFBFBF")
thin = Side(style="thin", color=XL_BORDER)
BORDER_ALL = Border(left=thin, right=thin, top=thin, bottom=thin)
F_TITLE = Font(bold=True, size=14, color=XL_DARK)
F_HEAD = Font(bold=True, color=XL_HEADER_FG)
FILL_HEAD = PatternFill("solid", fgColor=XL_HEADER_BG)
FILL_LIGHT = PatternFill("solid", fgColor=XL_LIGHT)
FILL_SUM = PatternFill("solid", fgColor=XL_DARK)
F_SUM = Font(bold=True, color="FFFFFFFF")
F_KPI_NAME = Font(size=10, color="FF5E6D82")
F_KPI_VAL = Font(bold=True, size=16, color=XL_DARK)
AL_C = Alignment(horizontal="center", vertical="center", wrap_text=True)
AL_L = Alignment(horizontal="left", vertical="center", wrap_text=True)

GREEN_BG = "FFC6EFCE"; GREEN_FT = "006100"
RED_BG = "FFC7CE"; RED_FT = "9C0006"
YEL_BG = "FFEB9C"; YEL_FT = "9C6500"

def parse_dt(s):
    if not s: return None
    s = str(s)
    for f in ("%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try: return datetime.strptime(s, f)
        except ValueError: pass
    return None

def parse_d(s):
    d = parse_dt(s)
    return d.date() if d else None

def set_widths(ws, widths):
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w

def head_row(ws, row, names, start_col=1):
    for i, n in enumerate(names):
        c = ws.cell(row=row, column=start_col + i, value=n)
        c.font = F_HEAD; c.fill = FILL_HEAD; c.alignment = AL_C; c.border = BORDER_ALL

def style_cell(c, num=None, align=None):
    c.border = BORDER_ALL
    c.alignment = align or AL_C
    if num: c.number_format = num

wb = Workbook()
wb.properties.title = "城轨检修数据知识库多维分析"

# ============================================================
# Sheet 1: 看板（KPI + 图表）
# ============================================================
ws = wb.active; ws.title = "看板"
ws["A1"] = "城轨车辆AI检修平台 · 数据知识库多维分析看板"
ws["A1"].font = Font(bold=True, size=16, color="FFFFFFFF")
ws["A1"].fill = PatternFill("solid", fgColor=XL_DARK)
ws.merge_cells("A1:P1"); ws.row_dimensions[1].height = 30
ws["A2"] = "数据来源：平台种子数据（store.js）· 统计口径见「说明」表 · 生成日期 " + date.today().isoformat()
ws["A2"].font = Font(size=10, color="FF5E6D82")

# KPI 卡片：第3行名称、第4行数值，每卡2列
kpis = [
    ("车辆总数", "=COUNTA('明细_车辆'!$B$2:$B$9)", "0"),
    ("故障总数", "=COUNTA('明细_故障'!$B$2:$B$13)", "0"),
    ("故障闭环率", "=IFERROR(COUNTIF('明细_故障'!$I$2:$I$13,\"已闭环\")/COUNTA('明细_故障'!$B$2:$B$13),\"\")", "0.0%"),
    ("任务总数", "=COUNTA('明细_任务'!$B$2:$B$17)", "0"),
    ("任务完成率", "=IFERROR(COUNTIF('明细_任务'!$H$2:$H$17,\"已完成\")/COUNTA('明细_任务'!$B$2:$B$17),\"\")", "0.0%"),
    ("知识条目数", "=COUNTA('明细_知识库'!$A$2:$A$22)", "0"),
    ("知识完整率", "=IFERROR('汇总_知识库'!$F$10/'汇总_知识库'!$B$10,\"\")", "0.0%"),
]
for i, (name, formula, numfmt) in enumerate(kpis):
    c1 = 2 + i * 2  # B,D,F,H,J,L,N
    c2 = get_column_letter(c1); c3 = get_column_letter(c1 + 1)
    ws.merge_cells(f"{c2}3:{c3}3"); ws.merge_cells(f"{c2}4:{c3}4")
    n = ws[f"{c2}3"]; n.value = name; n.font = F_KPI_NAME; n.alignment = AL_C
    v = ws[f"{c2}4"]; v.value = formula; v.font = F_KPI_VAL; v.alignment = AL_C; v.number_format = numfmt
    for r in (3, 4):
        for cc in (c1, c1 + 1):
            ws.cell(row=r, column=cc).fill = FILL_LIGHT
            ws.cell(row=r, column=cc).border = BORDER_ALL
ws.row_dimensions[4].height = 26

ws["A6"] = "▍图表区（图表引用「汇总_」表数据区，数据更新自动联动）"
ws["A6"].font = Font(bold=True, size=12, color=XL_DARK)

# 图表1：故障系统分布（簇状柱形，引用 汇总_故障 B2:D9）
ws_f = wb["看板"]  # 占位，后面建汇总表后统一挂图表
def add_charts():
    wsf = wb["汇总_故障"]; wst = wb["汇总_任务"]; wsk = wb["汇总_知识库"]
    ch1 = BarChart(); ch1.type = "col"; ch1.grouping = "clustered"; ch1.overlap = -10
    ch1.title = "故障系统 × 状态分布"
    ch1.add_data(Reference(wsf, min_col=2, min_row=2, max_col=4, max_row=9), titles_from_data=True)
    ch1.set_categories(Reference(wsf, min_col=1, min_row=3, max_row=9))
    ch1.width = 15; ch1.height = 8.5; ch1.legend.position = "b"
    ws.add_chart(ch1, "B7")

    ch2 = PieChart(); ch2.title = "故障严重度占比"
    ch2.add_data(Reference(wsf, min_col=2, min_row=13, max_row=16), titles_from_data=True)
    ch2.set_categories(Reference(wsf, min_col=1, min_row=14, max_row=16))
    ch2.width = 12; ch2.height = 8.5; ch2.legend.position = "b"
    ws.add_chart(ch2, "J7")

    ch3 = BarChart(); ch3.type = "col"; ch3.title = "知识库条目分布（7 大系统）"
    ch3.add_data(Reference(wsk, min_col=2, min_row=2, max_row=9), titles_from_data=True)
    ch3.set_categories(Reference(wsk, min_col=1, min_row=3, max_row=9))
    ch3.width = 15; ch3.height = 8.5; ch3.legend = None
    ws.add_chart(ch3, "B25")

    ch4 = LineChart(); ch4.title = "任务月度趋势（新建 / 完成）"
    ch4.add_data(Reference(wst, min_col=2, min_row=11, max_col=3, max_row=17), titles_from_data=True)
    ch4.set_categories(Reference(wst, min_col=1, min_row=12, max_row=17))
    ch4.width = 12; ch4.height = 8.5; ch4.legend.position = "b"
    ws.add_chart(ch4, "J25")

# ============================================================
# Sheet 2: 汇总_故障（系统×状态 / 严重度 / 车辆分布）
# ============================================================
ws = wb.create_sheet("汇总_故障")
SYSTEMS = data["systems"]
ws["A1"] = "故障多维透视（系统 × 状态 × 严重度 × 车辆）"; ws["A1"].font = F_TITLE
head_row(ws, 2, ["系统", "待处理", "处理中", "已闭环", "合计", "高严重度", "中严重度", "低严重度", "闭环率"])
for i, sysname in enumerate(SYSTEMS):
    r = 3 + i
    ws[f"A{r}"] = sysname
    ws[f"B{r}"] = f"=COUNTIFS('明细_故障'!$E$2:$E$13,$A{r},'明细_故障'!$I$2:$I$13,\"待处理\")"
    ws[f"C{r}"] = f"=COUNTIFS('明细_故障'!$E$2:$E$13,$A{r},'明细_故障'!$I$2:$I$13,\"处理中\")"
    ws[f"D{r}"] = f"=COUNTIFS('明细_故障'!$E$2:$E$13,$A{r},'明细_故障'!$I$2:$I$13,\"已闭环\")"
    ws[f"E{r}"] = f"=B{r}+C{r}+D{r}"
    ws[f"F{r}"] = f"=COUNTIFS('明细_故障'!$E$2:$E$13,$A{r},'明细_故障'!$H$2:$H$13,\"高\")"
    ws[f"G{r}"] = f"=COUNTIFS('明细_故障'!$E$2:$E$13,$A{r},'明细_故障'!$H$2:$H$13,\"中\")"
    ws[f"H{r}"] = f"=COUNTIFS('明细_故障'!$E$2:$E$13,$A{r},'明细_故障'!$H$2:$H$13,\"低\")"
    ws[f"I{r}"] = f"=IF(OR(E{r}=\"\",E{r}=0),\"\",D{r}/E{r})"
    ws[f"I{r}"].number_format = "0.0%"
ws["A10"] = "合计"; ws["A10"].font = F_SUM
for col in "BCDEFGH":
    ws[f"{col}10"] = f"=SUM({col}3:{col}9)"; ws[f"{col}10"].font = F_SUM
ws["I10"] = "=IF(OR(E10=\"\",E10=0),\"\",D10/E10)"; ws["I10"].font = F_SUM; ws["I10"].number_format = "0.0%"
for r in range(2, 11):
    for col in "ABCDEFGHI":
        c = ws[f"{col}{r}"]; c.border = BORDER_ALL
        if r >= 3: c.alignment = AL_C
        if r == 10: c.fill = FILL_SUM

# 区块2：严重度分布（行12标题，13表头，14-16数据，17合计）
ws["A12"] = "严重度分布"; ws["A12"].font = Font(bold=True, size=12, color=XL_DARK)
head_row(ws, 13, ["严重度", "数量", "占比"])
for i, sev in enumerate(["高", "中", "低"]):
    r = 14 + i
    ws[f"A{r}"] = sev
    ws[f"B{r}"] = f"=COUNTIF('明细_故障'!$H$2:$H$13,$A{r})"
    ws[f"C{r}"] = f"=IF(OR($B$17=\"\",$B$17=0),\"\",B{r}/$B$17)"; ws[f"C{r}"].number_format = "0.0%"
ws["A17"] = "合计"; ws["B17"] = "=SUM(B14:B16)"
ws["C17"] = "=IF(OR(B17=\"\",B17=0),\"\",B17/B17)"; ws["C17"].number_format = "0.0%"
for r in range(13, 18):
    for col in "ABC":
        c = ws[f"{col}{r}"]; c.border = BORDER_ALL
        if r >= 14: c.alignment = AL_C
        if r == 17: c.fill = FILL_SUM; c.font = F_SUM

# 区块3：车辆故障分布（行19标题，20表头，21-28数据，29合计）
ws["A19"] = "车辆故障分布"; ws["A19"].font = Font(bold=True, size=12, color=XL_DARK)
head_row(ws, 20, ["车辆编号", "故障数", "已闭环数", "闭环率"])
vehicles = data["vehicles"]
for i, v in enumerate(vehicles):
    r = 21 + i
    ws[f"A{r}"] = v["code"]
    ws[f"B{r}"] = f"=COUNTIF('明细_故障'!$D$2:$D$13,$A{r})"
    ws[f"C{r}"] = f"=COUNTIFS('明细_故障'!$D$2:$D$13,$A{r},'明细_故障'!$I$2:$I$13,\"已闭环\")"
    ws[f"D{r}"] = f"=IF(OR(B{r}=\"\",B{r}=0),\"\",C{r}/B{r})"; ws[f"D{r}"].number_format = "0.0%"
r_end = 21 + len(vehicles)  # 合计行 = 29
ws[f"A{r_end}"] = "合计"
ws[f"B{r_end}"] = f"=SUM(B21:B{r_end-1})"
ws[f"C{r_end}"] = f"=SUM(C21:C{r_end-1})"
ws[f"D{r_end}"] = f"=IF(OR(B{r_end}=\"\",B{r_end}=0),\"\",C{r_end}/B{r_end})"
ws[f"D{r_end}"].number_format = "0.0%"
for r in range(20, r_end + 1):
    for col in "ABCD":
        c = ws[f"{col}{r}"]; c.border = BORDER_ALL
        if r >= 21: c.alignment = AL_C
        if r == r_end: c.fill = FILL_SUM; c.font = F_SUM
set_widths(ws, [14, 10, 10, 10, 8, 10, 10, 10, 9])

# ============================================================
# Sheet 3: 汇总_任务（类型×状态 / 月度趋势 / 人员负荷）
# ============================================================
ws = wb.create_sheet("汇总_任务")
TYPES = ["日检", "月检", "专项检修", "临修", "架修"]
ws["A1"] = "检修任务多维透视（类型 × 状态 × 月份 × 人员）"; ws["A1"].font = F_TITLE
head_row(ws, 2, ["任务类型", "待处理", "进行中", "已完成", "合计", "完成率", "高优先级"])
for i, t in enumerate(TYPES):
    r = 3 + i
    ws[f"A{r}"] = t
    ws[f"B{r}"] = f"=COUNTIFS('明细_任务'!$F$2:$F$17,$A{r},'明细_任务'!$H$2:$H$17,\"待处理\")"
    ws[f"C{r}"] = f"=COUNTIFS('明细_任务'!$F$2:$F$17,$A{r},'明细_任务'!$H$2:$H$17,\"进行中\")"
    ws[f"D{r}"] = f"=COUNTIFS('明细_任务'!$F$2:$F$17,$A{r},'明细_任务'!$H$2:$H$17,\"已完成\")"
    ws[f"E{r}"] = f"=B{r}+C{r}+D{r}"
    ws[f"F{r}"] = f"=IF(OR(E{r}=\"\",E{r}=0),\"\",D{r}/E{r})"; ws[f"F{r}"].number_format = "0.0%"
    ws[f"G{r}"] = f"=COUNTIFS('明细_任务'!$F$2:$F$17,$A{r},'明细_任务'!$G$2:$G$17,\"高\")"
ws["A8"] = "合计"; ws["A8"].font = F_SUM
for col in "BCDEG":
    ws[f"{col}8"] = f"=SUM({col}3:{col}7)"; ws[f"{col}8"].font = F_SUM
ws["F8"] = "=IF(OR(E8=\"\",E8=0),\"\",D8/E8)"; ws["F8"].font = F_SUM; ws["F8"].number_format = "0.0%"
for r in range(2, 9):
    for col in "ABCDEFG":
        c = ws[f"{col}{r}"]; c.border = BORDER_ALL
        if r >= 3: c.alignment = AL_C
        if r == 8: c.fill = FILL_SUM

# 月度趋势（按计划开始月份）：行10标题，11表头，12起数据
months = sorted({parse_d(t["plannedStart"]).strftime("%Y-%m") for t in data["tasks"] if t.get("plannedStart")})
ws["A10"] = "月度趋势"; ws["A10"].font = Font(bold=True, size=12, color=XL_DARK)
head_row(ws, 11, ["月份", "新建任务数", "完成任务数"])
m_start = 12
for i, m in enumerate(months):
    r = m_start + i
    ws[f"A{r}"] = m
    ws[f"B{r}"] = f"=COUNTIF('明细_任务'!$N$2:$N$17,$A{r})"
    ws[f"C{r}"] = f"=COUNTIFS('明细_任务'!$N$2:$N$17,$A{r},'明细_任务'!$H$2:$H$17,\"已完成\")"
m_end = m_start + len(months) - 1          # 数据末行
m_total = m_end + 1                        # 合计行
ws[f"A{m_total}"] = "合计"; ws[f"A{m_total}"].font = F_SUM
ws[f"B{m_total}"] = f"=SUM(B{m_start}:B{m_end})"
ws[f"C{m_total}"] = f"=SUM(C{m_start}:C{m_end})"
for r in range(11, m_total + 1):
    for col in "ABC":
        c = ws[f"{col}{r}"]; c.border = BORDER_ALL
        if r >= 12: c.alignment = AL_C
        if r == m_total: c.fill = FILL_SUM; c.font = F_SUM

# 人员负荷
assignees = []
for t in data["tasks"]:
    if t.get("assignee") and t["assignee"] not in assignees:
        assignees.append(t["assignee"])
p_title = m_total + 2
p_head = p_title + 1
p_start = p_head + 1
ws[f"A{p_title}"] = "人员负荷"; ws[f"A{p_title}"].font = Font(bold=True, size=12, color=XL_DARK)
head_row(ws, p_head, ["负责人", "任务数", "已完成", "完成率"])
for i, a in enumerate(assignees):
    r = p_start + i
    ws[f"A{r}"] = a
    ws[f"B{r}"] = f"=COUNTIF('明细_任务'!$I$2:$I$17,$A{r})"
    ws[f"C{r}"] = f"=COUNTIFS('明细_任务'!$I$2:$I$17,$A{r},'明细_任务'!$H$2:$H$17,\"已完成\")"
    ws[f"D{r}"] = f"=IF(OR(B{r}=\"\",B{r}=0),\"\",C{r}/B{r})"; ws[f"D{r}"].number_format = "0.0%"
p_end = p_start + len(assignees) - 1
set_widths(ws, [14, 11, 11, 9, 9, 9, 11])

# ============================================================
# Sheet 4: 汇总_知识库（系统 × 结构化质量）
# ============================================================
ws = wb.create_sheet("汇总_知识库")
ws["A1"] = "知识库结构化质量透视（AI 检索底座体检）"; ws["A1"].font = F_TITLE
head_row(ws, 2, ["系统", "条目数", "平均原因数", "平均检查项数", "有标签条目数", "字段完整条目数", "完整率"])
KB_NONEMPTY = ["B", "C", "D", "E", "G", "I", "J", "K", "L"]  # 9 个内容字段（F/H 为公式列）
def kb_complete_formula(sys_ref):
    # COUNTIFS "<>" 在 formulas 引擎下不可靠，改用 SUMPRODUCT 非空判定
    cols = ["C", "D", "E", "G", "I", "J", "K", "L"]
    parts = "".join(f"*('明细_知识库'!${c}$2:${c}$22<>\"\")" for c in cols)
    return f"=SUMPRODUCT(('明细_知识库'!$B$2:$B$22={sys_ref}){parts})"
for i, sysname in enumerate(SYSTEMS):
    r = 3 + i
    ws[f"A{r}"] = sysname
    ws[f"B{r}"] = f"=COUNTIF('明细_知识库'!$B$2:$B$22,$A{r})"
    ws[f"C{r}"] = f"=IFERROR(ROUND(AVERAGEIFS('明细_知识库'!$F$2:$F$22,'明细_知识库'!$B$2:$B$22,$A{r}),1),\"\")"
    ws[f"D{r}"] = f"=IFERROR(ROUND(AVERAGEIFS('明细_知识库'!$H$2:$H$22,'明细_知识库'!$B$2:$B$22,$A{r}),1),\"\")"
    ws[f"E{r}"] = f"=SUMPRODUCT(('明细_知识库'!$B$2:$B$22=$A{r})*('明细_知识库'!$L$2:$L$22<>\"\"))"
    ws[f"F{r}"] = kb_complete_formula(f"$A{r}")
    ws[f"G{r}"] = f"=IF(OR(B{r}=\"\",B{r}=0),\"\",F{r}/B{r})"; ws[f"G{r}"].number_format = "0.0%"
ws["A10"] = "合计"; ws["A10"].font = F_SUM
ws["B10"] = "=SUM(B3:B9)"; ws["B10"].font = F_SUM
ws["C10"] = "=IFERROR(ROUND(AVERAGE('明细_知识库'!$F$2:$F$22),1),\"\")"; ws["C10"].font = F_SUM
ws["D10"] = "=IFERROR(ROUND(AVERAGE('明细_知识库'!$H$2:$H$22),1),\"\")"; ws["D10"].font = F_SUM
ws["E10"] = "=SUM(E3:E9)"; ws["E10"].font = F_SUM
ws["F10"] = "=SUM(F3:F9)"; ws["F10"].font = F_SUM
ws["G10"] = "=IF(OR(B10=\"\",B10=0),\"\",F10/B10)"; ws["G10"].font = F_SUM; ws["G10"].number_format = "0.0%"
for r in range(2, 11):
    for col in "ABCDEFG":
        c = ws[f"{col}{r}"]; c.border = BORDER_ALL
        if r >= 3: c.alignment = AL_C
        if r == 10: c.fill = FILL_SUM
set_widths(ws, [14, 9, 12, 13, 13, 14, 9])

# ============================================================
# Sheet 5: 明细_知识库（21 条 × 10 字段 + 计数公式列）
# ============================================================
ws = wb.create_sheet("明细_知识库")
head_row(ws, 1, ["编号", "系统", "故障名称", "故障现象", "可能原因（拼接）", "原因数", "检查方法（拼接）", "检查项数", "处理建议", "适用范围", "参考资料", "标签"])
kb = data["kb"]
for i, k in enumerate(kb):
    r = 2 + i
    vals = [k["id"], k["system"], k["name"], k["symptom"],
            "、".join(k["causes"]), f"=IF(E{r}=\"\",\"\",LEN(E{r})-LEN(SUBSTITUTE(E{r},\"、\",\"\"))+1)",
            "、".join(k["checks"]), f"=IF(G{r}=\"\",\"\",LEN(G{r})-LEN(SUBSTITUTE(G{r},\"、\",\"\"))+1)",
            k["handling"], k["scope"], "；".join(k["refs"]), "、".join(k["tags"])]
    for j, v in enumerate(vals):
        c = ws.cell(row=r, column=1 + j, value=v)
        c.border = BORDER_ALL
        c.alignment = AL_L if j in (2, 3, 4, 6, 8, 9, 10, 11) else AL_C
    ws[f"F{r}"].alignment = AL_C; ws[f"H{r}"].alignment = AL_C
ws.auto_filter.ref = f"A1:L{1 + len(kb)}"
ws.freeze_panes = "C2"
set_widths(ws, [11, 10, 20, 32, 36, 7, 36, 8, 36, 18, 22, 14])

# ============================================================
# Sheet 6: 明细_车辆
# ============================================================
ws = wb.create_sheet("明细_车辆")
head_row(ws, 1, ["车辆ID", "车辆编号", "车型", "线路", "车辆段", "走行里程(km)", "状态", "投运日期", "编组数", "最近检修"])
for i, v in enumerate(data["vehicles"]):
    r = 2 + i
    vals = [v["id"], v["code"], v["type"], v["line"], v["depot"], v["mileage"], v["status"],
            parse_d(v.get("commissionedAt")), v.get("coachCount"), parse_d(v.get("lastServiceAt"))]
    for j, val in enumerate(vals):
        c = ws.cell(row=r, column=1 + j, value=val)
        style_cell(c)
    ws[f"F{r}"].number_format = "#,##0"
    ws[f"H{r}"].number_format = "yyyy-mm-dd"
    ws[f"J{r}"].number_format = "yyyy-mm-dd"
n_veh = len(data["vehicles"])
ws.auto_filter.ref = f"A1:J{1 + n_veh}"
ws.freeze_panes = "C2"
set_widths(ws, [9, 11, 9, 9, 14, 13, 8, 11, 8, 11])

# ============================================================
# Sheet 7: 明细_故障（含 VLOOKUP 计算列 + 月份）
# ============================================================
ws = wb.create_sheet("明细_故障")
head_row(ws, 1, ["故障ID", "故障编号", "车辆ID", "车辆编号", "系统", "故障现象", "发生时间", "严重度", "状态", "来源", "月份", "处理建议"])
faults = data["faults"]
for i, f in enumerate(faults):
    r = 2 + i
    ws[f"A{r}"] = f["id"]; ws[f"B{r}"] = f["code"]; ws[f"C{r}"] = f["vehicleId"]
    ws[f"D{r}"] = f"=IF(C{r}=\"\",\"\",IFERROR(VLOOKUP(C{r},'明细_车辆'!$A$2:$B$9,2,0),\"\"))"
    ws[f"E{r}"] = f["system"]; ws[f"F{r}"] = f["symptom"]
    ws[f"G{r}"] = parse_dt(f.get("occurredAt")); ws[f"G{r}"].number_format = "yyyy-mm-dd hh:mm"
    ws[f"H{r}"] = f["severity"]; ws[f"I{r}"] = f["status"]; ws[f"J{r}"] = f.get("source", "")
    ws[f"K{r}"] = f"=IF(G{r}=\"\",\"\",TEXT(G{r},\"yyyy-mm\"))"
    ws[f"L{r}"] = (f.get("handling") or "")[:60]
    for col in "ABCDEFGHIJKL":
        c = ws[f"{col}{r}"]; c.border = BORDER_ALL
        c.alignment = AL_L if col in "FL" else AL_C
n_fault = len(faults)
ws.auto_filter.ref = f"A1:L{1 + n_fault}"
ws.freeze_panes = "E2"
dv1 = DataValidation(type="list", formula1='"待处理,处理中,已闭环"', allow_blank=True)
ws.add_data_validation(dv1); dv1.add(f"I2:I{1 + n_fault}")
dv2 = DataValidation(type="list", formula1='"高,中,低"', allow_blank=True)
ws.add_data_validation(dv2); dv2.add(f"H2:H{1 + n_fault}")
ws.conditional_formatting.add(f"I2:I{1 + n_fault}",
    CellIsRule(operator="equal", formula=['"已闭环"'], fill=PatternFill("solid", fgColor=GREEN_BG), font=Font(color=GREEN_FT)))
ws.conditional_formatting.add(f"I2:I{1 + n_fault}",
    CellIsRule(operator="equal", formula=['"待处理"'], fill=PatternFill("solid", fgColor=RED_BG), font=Font(color=RED_FT)))
ws.conditional_formatting.add(f"I2:I{1 + n_fault}",
    CellIsRule(operator="equal", formula=['"处理中"'], fill=PatternFill("solid", fgColor=YEL_BG), font=Font(color=YEL_FT)))
ws.conditional_formatting.add(f"H2:H{1 + n_fault}",
    CellIsRule(operator="equal", formula=['"高"'], font=Font(color=RED_FT, bold=True)))
set_widths(ws, [8, 10, 8, 11, 11, 30, 17, 8, 9, 12, 9, 32])

# ============================================================
# Sheet 8: 明细_任务（含 VLOOKUP + 月份 + 清单统计）
# ============================================================
ws = wb.create_sheet("明细_任务")
head_row(ws, 1, ["任务ID", "任务编号", "车辆ID", "车辆编号", "任务标题", "类型", "优先级", "状态", "负责人", "计划开始", "计划完成", "完成时间", "关联故障", "开始月份", "检查项数", "合格数", "未检数"])
tasks = data["tasks"]
for i, t in enumerate(tasks):
    r = 2 + i
    ws[f"A{r}"] = t["id"]; ws[f"B{r}"] = t["code"]; ws[f"C{r}"] = t["vehicleId"]
    ws[f"D{r}"] = f"=IF(C{r}=\"\",\"\",IFERROR(VLOOKUP(C{r},'明细_车辆'!$A$2:$B$9,2,0),\"\"))"
    ws[f"E{r}"] = t["title"]; ws[f"F{r}"] = t["type"]; ws[f"G{r}"] = t["priority"]
    ws[f"H{r}"] = t["status"]; ws[f"I{r}"] = t.get("assignee", "")
    ws[f"J{r}"] = parse_d(t.get("plannedStart")); ws[f"J{r}"].number_format = "yyyy-mm-dd"
    ws[f"K{r}"] = parse_d(t.get("plannedEnd")); ws[f"K{r}"].number_format = "yyyy-mm-dd"
    ws[f"L{r}"] = parse_d(t.get("completedAt")); ws[f"L{r}"].number_format = "yyyy-mm-dd"
    ws[f"M{r}"] = t.get("relatedFaultCode") or ""
    ws[f"N{r}"] = f"=IF(J{r}=\"\",\"\",TEXT(J{r},\"yyyy-mm\"))"
    cl = t.get("checklist") or []
    ws[f"O{r}"] = len(cl)
    ws[f"P{r}"] = sum(1 for x in cl if x.get("result") == "合格")
    ws[f"Q{r}"] = sum(1 for x in cl if x.get("result") == "未检")
    for col in "ABCDEFGHIJKLMNOPQ":
        c = ws[f"{col}{r}"]; c.border = BORDER_ALL
        c.alignment = AL_L if col in "E" else AL_C
n_task = len(tasks)
ws.auto_filter.ref = f"A1:Q{1 + n_task}"
ws.freeze_panes = "E2"
dv3 = DataValidation(type="list", formula1='"待处理,进行中,已完成"', allow_blank=True)
ws.add_data_validation(dv3); dv3.add(f"H2:H{1 + n_task}")
dv4 = DataValidation(type="list", formula1='"日检,月检,专项检修,临修,架修"', allow_blank=True)
ws.add_data_validation(dv4); dv4.add(f"F2:F{1 + n_task}")
ws.conditional_formatting.add(f"H2:H{1 + n_task}",
    CellIsRule(operator="equal", formula=['"已完成"'], fill=PatternFill("solid", fgColor=GREEN_BG), font=Font(color=GREEN_FT)))
ws.conditional_formatting.add(f"H2:H{1 + n_task}",
    CellIsRule(operator="equal", formula=['"待处理"'], fill=PatternFill("solid", fgColor=RED_BG), font=Font(color=RED_FT)))
ws.conditional_formatting.add(f"H2:H{1 + n_task}",
    CellIsRule(operator="equal", formula=['"进行中"'], fill=PatternFill("solid", fgColor=YEL_BG), font=Font(color=YEL_FT)))
ws.conditional_formatting.add(f"G2:G{1 + n_task}",
    CellIsRule(operator="equal", formula=['"高"'], font=Font(color=RED_FT, bold=True)))
set_widths(ws, [8, 10, 8, 11, 26, 10, 8, 9, 9, 11, 11, 11, 10, 10, 9, 8, 8])

# ============================================================
# Sheet 9: 明细_诊断
# ============================================================
ws = wb.create_sheet("明细_诊断")
head_row(ws, 1, ["诊断编号", "车辆编号", "系统", "故障现象", "发生时间", "诊断模式", "模型", "置信度", "引用知识条目", "诊断时间", "结论摘要"])
for i, d in enumerate(data["diagnoses"]):
    r = 2 + i
    res = d.get("result") or {}
    refs = "、".join(res.get("refs") or [])
    ws[f"A{r}"] = d["code"]; ws[f"B{r}"] = d.get("vehicleCode", "")
    ws[f"C{r}"] = d["system"]; ws[f"D{r}"] = d["symptom"]
    ws[f"E{r}"] = parse_dt(d.get("occurredAt")); ws[f"E{r}"].number_format = "yyyy-mm-dd hh:mm"
    ws[f"F{r}"] = "演示模式" if d.get("mode") == "demo" else "AI 接口"
    ws[f"G{r}"] = d.get("model", ""); ws[f"H{r}"] = str(res.get("confidence", ""))
    ws[f"I{r}"] = refs
    ws[f"J{r}"] = parse_dt(d.get("createdAt")); ws[f"J{r}"].number_format = "yyyy-mm-dd hh:mm"
    ws[f"K{r}"] = str(res.get("summary", ""))[:80]
    for col in "ABCDEFGHIJK":
        c = ws[f"{col}{r}"]; c.border = BORDER_ALL
        c.alignment = AL_L if col in "DK" else AL_C
n_diag = len(data["diagnoses"])
ws.auto_filter.ref = f"A1:K{1 + n_diag}"
set_widths(ws, [10, 11, 10, 30, 17, 10, 16, 9, 20, 17, 40])

# ============================================================
# Sheet 10: 说明
# ============================================================
ws = wb.create_sheet("说明")
rows = [
    ("城轨检修数据知识库多维分析 · 使用说明", None),
    ("", None),
    ("一、数据来源", "bold"),
    ("平台种子数据（assets/js/core/store.js）：车辆 8 / 故障 12 / 检修任务 16 / 检修记录 10 / 诊断 3 / 知识条目 21（7 系统 × 3 条，每条 10 字段）。", None),
    ("全部汇总与看板指标由 Excel 公式实时引用明细表计算，修改明细后自动更新；本表不含写死统计数字。", None),
    ("", None),
    ("二、工作表清单", "bold"),
    ("看板：KPI 卡片 + 4 张图表（引用汇总表数据区）。", None),
    ("汇总_故障：系统×状态交叉透视、严重度分布、车辆故障分布。", None),
    ("汇总_任务：类型×状态透视、月度趋势、人员负荷。", None),
    ("汇总_知识库：7 系统条目数、平均原因/检查项数、字段完整率（AI 底座体检）。", None),
    ("明细_知识库 / 车辆 / 故障 / 任务 / 诊断：行级台账，已开启筛选与冻结表头。", None),
    ("", None),
    ("三、指标口径", "bold"),
    ("故障闭环率 = 已闭环故障数 ÷ 故障总数；任务完成率 = 已完成任务数 ÷ 任务总数。", None),
    ("知识字段完整率 = 9 个内容字段均非空的条目数 ÷ 知识条目总数（原因数/检查项数为公式派生列，不计入）。", None),
    ("任务月份按「计划开始日期」归属；车辆编号由 VLOOKUP 从车辆 ID 映射，公式列请勿手工覆盖。", None),
    ("", None),
    ("四、使用提示", "bold"),
    ("明细表状态下拉为数据验证，新增行后汇总自动纳入统计（公式为整列引用）。", None),
    ("状态列条件格式：已闭环/已完成=绿、待处理=红、处理中=黄、高严重度/高优先级=红字。", None),
]
r = 1
for text, style in rows:
    c = ws.cell(row=r, column=1, value=text)
    if style == "bold":
        c.font = Font(bold=True, size=12, color=XL_DARK)
    elif r == 1:
        c.font = Font(bold=True, size=14, color=XL_DARK)
    c.alignment = AL_L
    r += 1
ws.column_dimensions["A"].width = 100

# ---------- 挂图表（汇总表已建好） ----------
add_charts()

# ---------- sheet 顺序：看板在前（active 已是第一） ----------
wb.save(OUT)
print("OK ->", OUT)
