@echo off
cd /d "%~dp0"
set "PLAYWRIGHT_BROWSERS_PATH=%~dp0browsers"
call npm install --omit=dev --ignore-scripts
if errorlevel 1 goto fail
call npx playwright install chromium --no-shell
if errorlevel 1 goto fail
echo Cai dat xong. Chay Start-Zalo.cmd tren man hinh Windows.
pause
exit /b 0
:fail
echo Cai dat that bai. Kiem tra Node.js 20 tro len va ket noi mang.
pause
exit /b 1
