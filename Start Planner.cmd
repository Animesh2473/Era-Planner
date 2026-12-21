@echo off
cd /d "%~dp0"
node start-planner.js
if errorlevel 1 pause
