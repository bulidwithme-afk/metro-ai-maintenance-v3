@echo off
chcp 65001 >nul
title 城轨车辆AI检修 v3.0
echo.
echo   城轨车辆AI检修 · 智能运维平台 v3.0（生产化版）
echo   --------------------------------------------
echo   演示账号：admin001 / qc001 / eng001 / wk001
echo   初始密码：Mro@2026（首次登录会强制改密）
echo.
echo   正在用默认浏览器打开...
start "" "%~dp0web\index.html"
echo.
echo   若页面行为异常（离线缓存 / localStorage 受限），请改用本地静态服务：
echo     python -m http.server 8080   然后访问 http://127.0.0.1:8080/
echo.
timeout /t 6 >nul
