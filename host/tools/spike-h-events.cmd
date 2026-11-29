@echo off
rem SPIKE (branch spike-h-events): opens the test host and the button-press script in two windows.
cd /d "%~dp0.."
start "CockpitCast test host" cmd /k "set COCKPITCAST_SPIKE=1&& node src\index.mjs"
timeout /t 3 /nobreak >nul
start "CockpitCast button test" cmd /k "node tools\spike-h-events.mjs"
