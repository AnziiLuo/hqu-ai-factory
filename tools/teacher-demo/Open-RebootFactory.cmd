@echo off
setlocal
set "page=%~dp0RebootFactory.html"
if not exist "%page%" (
    echo RebootFactory.html is missing. Extract the entire ZIP and try again.
    pause
    exit /b 1
)
start "" "%page%"
if errorlevel 1 (
    echo Could not open the page. Open RebootFactory.html in Edge or Chrome.
    pause
    exit /b 1
)
