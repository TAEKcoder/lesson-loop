@echo off
setlocal
cd /d "%~dp0" || exit /b 1
py -3 -I -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if not errorlevel 1 (
  py -3 -I -X utf8 -u "%~dp0helper.py"
  goto finished
)
python -I -c "import sys;sys.exit(sys.version_info < (3,10))" >nul 2>&1
if not errorlevel 1 (
  python -I -X utf8 -u "%~dp0helper.py"
  goto finished
)
echo.
echo Python 3.10 or later is required. Open README.txt for the Korean setup guide.
echo For Python, run the following in PowerShell, then reopen this launcher:
echo   winget install --source winget --id Python.Python.3.13 -e
pause
exit /b 1
:finished
if errorlevel 1 (
  echo.
  echo See README.txt for setup and troubleshooting.
  pause
  exit /b 1
)
exit /b 0
