@echo off
setlocal
call "%~dp0Install-Windows.cmd" remove
exit /b %errorlevel%
