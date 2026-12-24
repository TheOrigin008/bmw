# server.py — локальный сервер игры без кэширования.
#
# python http.server не шлёт cache-заголовки → браузер по эвристике кэширует
# модули и после обновления игры показывает старый код. Этот сервер всегда
# разрешает ревалидацию: браузер забирает свежие файлы при каждой загрузке.
# Запуск: python server.py [порт]   (по умолчанию 8231)
import os
import sys
from http.server import SimpleHTTPRequestHandler, HTTPServer

os.chdir(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8231

class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

if __name__ == '__main__':
    print(f'Игра: http://127.0.0.1:{PORT}/  (Ctrl+C — стоп)')
    HTTPServer(('127.0.0.1', PORT), NoCacheHandler).serve_forever()
