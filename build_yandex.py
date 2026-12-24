# build_yandex.py — собирает ZIP для загрузки на Яндекс Игры.
#
# Требования платформы: index.html в корне архива, все пути относительные,
# никаких внешних запросов (three.js лежит в lib/), никаких dev-файлов.
# Запуск:  python build_yandex.py   →  yandex-e36.zip
import os
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, 'yandex-e36.zip')

# что берём: только то, что нужно игре в рантайме
INCLUDE_DIRS = ['js', 'lib', 'assets']
INCLUDE_FILES = ['index.html']
# что исключаем из включаемых папок (служебное/тяжёлое)
EXCLUDE_SUFFIX = ('.mjs', '.map', '.md')

def main():
    if os.path.exists(OUT):
        os.remove(OUT)
    n = 0
    with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for d in INCLUDE_DIRS:
            base = os.path.join(ROOT, d)
            for dirpath, _, files in os.walk(base):
                for f in files:
                    if f.endswith(EXCLUDE_SUFFIX) or f == '.gitkeep':
                        continue
                    full = os.path.join(dirpath, f)
                    rel = os.path.relpath(full, ROOT)
                    z.write(full, rel.replace('\\', '/'))
                    n += 1
        for f in INCLUDE_FILES:
            z.write(os.path.join(ROOT, f), f)
            n += 1
    size = os.path.getsize(OUT)
    print(f'yandex-e36.zip: {n} файлов, {size / 1024 / 1024:.1f} МБ')
    print('Загружать: Яндекс Игры → консоль разработчика → добавить игру → ZIP-архив')

if __name__ == '__main__':
    main()
