@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0lib\dotos.ps1" %*
exit /b %ERRORLEVEL%
