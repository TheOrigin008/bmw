@echo off
rem Запуск «Моё баварское лето»: локальный сервер + браузер (для ES-модулей нужен http, а не file://)
cd /d "%~dp0"
start "" http://127.0.0.1:8231/
python -m http.server 8231
