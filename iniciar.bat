@echo off
rem Arranca IA Brokers Homes en esta computadora y abre el navegador.
cd /d "%~dp0"
start "" http://localhost:8770/
node --disable-warning=ExperimentalWarning servidor\servidor.js --port 8770
pause
