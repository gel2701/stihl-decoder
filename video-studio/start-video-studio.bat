@echo off
setlocal
title STIHLDecoder Video Studio

rem Start de lokale Video Studio vanuit de repositorymap.
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 of hoger is niet gevonden. Installeer Node.js vanaf https://nodejs.org en start daarna Install-VideoStudio.ps1 opnieuw.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Afhankelijkheden installeren ^(npm ci^)...
  call npm ci
  if errorlevel 1 (
    echo npm ci is mislukt. Controleer je internetverbinding en probeer het opnieuw.
    pause
    exit /b 1
  )
)

rem De lokale server opent de browser automatisch zodra hij luistert.
set "VIDEO_STUDIO_OPEN_BROWSER=1"
node video-studio\server.mjs

if errorlevel 1 (
  echo De Video Studio is gestopt met een fout. Zie de melding hierboven.
  pause
)
