@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "MODE=install"
if /i "%~1"=="remove" set "MODE=remove"
if not exist "%~dp0install_windows.py" goto extract
if not exist "%~dp0helper.html" goto extract
call :findpython
if defined LL_PY goto run
if /i "%MODE%"=="remove" goto missing
where winget.exe >nul 2>&1 || goto nowinget
echo Installing Python for your Windows account...
winget install --source winget --id Python.Python.3.13 --exact --scope user --accept-source-agreements --accept-package-agreements
if errorlevel 1 goto missing
call :findpython
if not defined LL_PY goto missing
:run
"%LL_PY%" %LL_FLAG% -I -B -X utf8 "%~dp0install_windows.py" %MODE%
if errorlevel 1 goto failed
exit /b 0

:findpython
set "LL_PY="
set "LL_FLAG="
py -3 -I -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if not errorlevel 1 (
  set "LL_PY=py"
  set "LL_FLAG=-3"
  exit /b 0
)
for %%P in ("%LOCALAPPDATA%\Programs\Python\Python313\python.exe" "%LOCALAPPDATA%\Programs\Python\Launcher\py.exe") do if exist "%%~P" (
  "%%~P" -I -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
  if not errorlevel 1 (
    set "LL_PY=%%~P"
    exit /b 0
  )
)
for /f "delims=" %%P in ('where python.exe 2^>nul ^| findstr /i /v "\\Microsoft\\WindowsApps\\"') do (
  "%%P" -I -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
  if not errorlevel 1 (
    set "LL_PY=%%P"
    exit /b 0
  )
)
exit /b 0

:extract
echo Use Extract All on the ZIP, then start this installer from the extracted folder.
goto failed
:nowinget
echo Install or update Microsoft's App Installer, then run this file again.
goto failed
:missing
echo Python 3.10 or later is needed. Open README.txt for setup, then run this file again.
:failed
pause
exit /b 1
