@echo off
setlocal enabledelayedexpansion
title CabDeck Windows EXE Builder

echo ============================================
echo   CabDeck - Build Windows .exe Release
echo ============================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed on this PC.
  echo Download Node.js LTS from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

echo [1/4] Installing app dependencies...
call npm install
if errorlevel 1 goto :fail

echo.
echo [2/4] Building CabDeck web bundle...
call npm run build
if errorlevel 1 goto :fail

echo.
echo [3/4] Copying bundle into Electron wrapper...
if exist "electron\dist" rmdir /s /q "electron\dist"
xcopy /E /I /Y "dist" "electron\dist" >nul
if errorlevel 1 goto :fail

echo.
echo [4/4] Packaging Windows .exe files (Portable + Installer)...
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
pushd electron
call npm install --no-audit --no-fund
if errorlevel 1 (
  popd
  goto :fail
)
call npm run dist:win
set "ERR=%errorlevel%"
popd
if not "%ERR%"=="0" goto :fail

echo.
echo ============================================
echo   DONE! Your Windows .exe is in: release\
echo   - CabDeck-Portable.exe (run directly!)
echo   - CabDeck-Setup.exe    (optional installer)
echo ============================================
if exist "release" start "" explorer "release"
pause
exit /b 0

:fail
echo.
echo [FAILED] Build stopped with an error. See the messages above.
pause
exit /b 1
