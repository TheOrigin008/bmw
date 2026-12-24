# rebrand_patch.py — вымышленный бренд BVM вместо BMW + правка награды за рекламу.
# Одноразовый скрипт ре-брендинга: заменяет логотипы/надписи во всех модулях игры.
import io

def patch(path, pairs):
    p = path
    s = io.open(p, encoding='utf-8').read()
    for old, new in pairs:
        assert old in s, f"NOT FOUND in {path}: {old[:70]}"
        s = s.replace(old, new)
    io.open(p, 'w', encoding='utf-8', newline='').write(s)
    print('patched', path.split('\\')[-1])

# 1) car.js — вымышленный логотип BVM: чёрный обод «BVM · MOTORWERK», диск с диагональным
#    сплитом бирюза/серебро и золотым колечком. Ни сине-белых четвертей, ни «BMW».
patch(r"C:/Users/pdo01/Desktop/BMW-E36-Oil-Game/js/car.js", [
 ("""/** Эмблема BMW: чёрный обод, белое поле, синие/белые сектора */
function roundelTex(px = 128) {
  return canvasTex(px, px, (g, W) => {
    const c = W / 2;
    g.fillStyle = '#0b0d10'; g.beginPath(); g.arc(c, c, c, 0, 7); g.fill();
    g.fillStyle = '#f2f5f8'; g.beginPath(); g.arc(c, c, c * 0.84, 0, 7); g.fill();
    g.fillStyle = '#2f6fc2';
    for (const a0 of [-Math.PI / 2, Math.PI / 2]) {                 // верх-право и низ-лево синие
      g.beginPath(); g.moveTo(c, c); g.arc(c, c, c * 0.84, a0, a0 + Math.PI / 2); g.closePath(); g.fill();
    }
  });
}""",
  """/** Эмблема BVM (вымышленный бренд): чёрный обод с надписью, диск с диагональным
 *  сплитом бирюза/серебро и тонким золотым кольцом — не копия круглых «пропеллеров». */
function roundelTex(px = 128) {
  return canvasTex(px, px, (g, W) => {
    const c = W / 2;
    g.fillStyle = '#0b0d10'; g.beginPath(); g.arc(c, c, c, 0, 7); g.fill();
    g.fillStyle = '#e8ebe9'; g.beginPath(); g.arc(c, c, c * 0.80, 0, 7); g.fill();
    g.save();                                          // диагональный сплит 50/50
    g.beginPath(); g.arc(c, c, c * 0.80, 0, 7); g.clip();
    g.fillStyle = '#1d8a9c'; g.fillRect(0, 0, W, W / 2);
    g.fillStyle = '#dfe3e6'; g.fillRect(0, W / 2, W, W / 2);
    g.strokeStyle = '#c9a227'; g.lineWidth = px * 0.02;
    g.beginPath(); g.moveTo(c - c * 0.80, c + c * 0.80 * 0.28); g.lineTo(c + c * 0.80, c - c * 0.80 * 0.28); g.stroke();
    g.restore();
    g.strokeStyle = '#c9a227'; g.lineWidth = px * 0.012;
    g.beginPath(); g.arc(c, c, c * 0.80, 0, 7); g.stroke();
    g.fillStyle = '#d7dade'; g.font = `bold ${Math.round(px * 0.13)}px Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('BVM', c, c * 0.45);
    g.font = `${Math.round(px * 0.085)}px Arial, sans-serif`;
    g.fillText('MOTORWERK', c, c * 1.62);
  });
}"""),
 ("const rig = { carName: 'BMW M3 E36', driverEye: CAR.driverEye };",
  "const rig = { carName: 'BVM M36 Coupe', driverEye: CAR.driverEye };"),
 ("    g.fillText('BMW Professional', W / 2, 53);",
  "    g.fillText('BVM Professional', W / 2, 53);"),
 ("      g.fillText('BMW', W - 16, H - 26);",
  "      g.fillText('BVM', W - 16, H - 26);"),
])

# 2) engines.js — эмблемы и надписи на клапанных крышках
patch(r"C:/Users/pdo01/Desktop/BMW-E36-Oil-Game/js/engines.js", [
 ("    coverText(cfg.stripes?'BMW Motorsport':'B M W',cfg.stripes?.253:.112,.031,0,coverTop+.009,.027,cover,'#e1e4e6');",
  "    coverText(cfg.stripes?'M36 MOTORWERK':'BVM',cfg.stripes?.253:.112,.031,0,coverTop+.009,.027,cover,'#e1e4e6');"),
 ("    coverText('BMW 4.4', .18, .02, -.07, .372, .02, bank, '#d6dade');",
  "    coverText('BVM 4.4', .18, .02, -.07, .372, .02, bank, '#d6dade');"),
 ("    headH: .09, coverH: .075, coverMat: 'alu', text: 'BMW 1.8',",
  "    headH: .09, coverH: .075, coverMat: 'alu', text: 'BVM 1.8',"),
 ("    headH: .11, coverH: .09, coverMat: 'alu', text: 'BMW 1.8 16V', ribbed: true,",
  "    headH: .11, coverH: .09, coverMat: 'alu', text: 'BVM 1.8 16V', ribbed: true,"),
 ("    headH: .11, coverH: .095, coverMat: 'mag', text: 'BMW 2.5',",
  "    headH: .11, coverH: .095, coverMat: 'mag', text: 'BVM 2.5',"),
 ("    headH: .11, coverH: .095, coverMat: 'mag', text: 'BMW 2.8',",
  "    headH: .11, coverH: .095, coverMat: 'mag', text: 'BVM 2.8',"),
 ("    headH: .11, coverH: .095, coverMat: 'alu', text: 'BMW 3.0',",
  "    headH: .11, coverH: .095, coverMat: 'alu', text: 'BVM 3.0',"),
 ("    headH: .11, coverH: .095, coverMat: 'black', text: 'M3 3.0 BMW Motorsport',",
  "    headH: .11, coverH: .095, coverMat: 'black', text: 'M36 3.0 MOTORWERK',"),
 ("// js/engines.js — библиотека из 7 двигателей BMW для свапа в E36:",
  "// js/engines.js — библиотека из 7 двигателей BVM для свапа в E36:"),
 ("// BMW roundel — одна текстура на все моторы", "// Эмблема BVM — одна текстура на все моторы"),
 ("/** Круглая эмблема BMW (CircleGeometry + roundelTex), лицом вверх при rotX=-90° */",
  "/** Круглая эмблема BVM (CircleGeometry + roundelTex), лицом вверх при rotX=-90° */"),
])

# 3) garage.js — плакат «M Power» с фирменными полосами → вымышленный «MOTORWERK»
patch(r"C:/Users/pdo01/Desktop/BMW-E36-Oil-Game/js/garage.js", [
 ("""  g.save(); g.translate(W * 0.30, H * 0.26); g.rotate(-0.28);
  const cols = ['#7fb2df', '#2b5bab', '#c8102e'];
  cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(-34 + i * 26, -95, 22, 190); });
  g.restore();
  g.fillStyle = '#14161a';
  g.font = `bold ${Math.round(W * 0.26)}px Arial, Helvetica, sans-serif`; g.fillText('M', W * 0.60, H * 0.40);
  g.font = `800 ${Math.round(W * 0.135)}px Arial, Helvetica, sans-serif`; g.fillText('POWER', W * 0.58, H * 0.56);
  g.fillStyle = '#4b5563';
  g.font = `${Math.round(W * 0.058)}px Arial, Helvetica, sans-serif`; g.fillText('SCHNITZER · MÜNCHEN', W * 0.55, H * 0.68);""",
  """  g.save(); g.translate(W * 0.30, H * 0.26); g.rotate(-0.28);
  const cols = ['#d97a1f', '#14161a', '#c9a227'];
  cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(-34 + i * 26, -95, 22, 190); });
  g.restore();
  g.fillStyle = '#14161a';
  g.font = `bold ${Math.round(W * 0.22)}px Arial, Helvetica, sans-serif`; g.fillText('MW', W * 0.60, H * 0.40);
  g.font = `800 ${Math.round(W * 0.125)}px Arial, Helvetica, sans-serif`; g.fillText('MOTORWERK', W * 0.58, H * 0.56);
  g.fillStyle = '#4b5563';
  g.font = `${Math.round(W * 0.058)}px Arial, Helvetica, sans-serif`; g.fillText('WORKSHOP · BAYERN', W * 0.55, H * 0.68);"""),
 ("  // --- плакат BMW M Power (стена -Z) ---", "  // --- плакат «MOTORWERK» (стена -Z) ---"),
])

# 4) props.js — картонная коробка «BMW OE» → «BVM OE»
patch(r"C:/Users/pdo01/Desktop/BMW-E36-Oil-Game/js/props.js", [
 ("    g2.fillText('BMW OE', w / 2, 42);", "    g2.fillText('BVM OE', w / 2, 42);"),
])

# 5) service.js — фраза в тосте
patch(r"C:/Users/pdo01/Desktop/BMW-E36-Oil-Game/js/service.js", [
 ("'Это BMW, тут всё строго по регламенту'", "'Это Bavaria, тут всё строго по регламенту'"),
])

# 6) shop.js — упоминания в описаниях
patch(r"C:/Users/pdo01/Desktop/BMW-E36-Oil-Game/js/shop.js", [
 ("desc: 'Золотой стандарт для M-рядных моторов BMW.'", "desc: 'Золотой стандарт для рядных моторов BVM.'"),
 ("desc: 'Классический зелёный силикатный. Родной вариант для старых BMW.'", "desc: 'Классический зелёный силикатный. Родной вариант для старых BVM.'"),
 ("desc: '6-ступка из M3 — передачи чаще, движок всегда в тонусе.'", "desc: '6-ступка из гоночной M36 — передачи чаще, движок всегда в тонусе.'"),
])

# 7) ui.js — шапка + заголовок стартового экрана с E36
patch(r"C:/Users/pdo01/Desktop/BMW-E36-Oil-Game/js/ui.js", [
 ("<span>BMW E36 · гаражный симулятор</span>", "<span>E36 Coupe · гаражный симулятор</span>"),
])

# 8) index.html — заголовок страницы
patch(r"C:/Users/pdo01/Desktop/BMW-E36-Oil-Game/index.html", [
 ("<title>Моё баварское лето — BMW E36, гаражный симулятор</title>", "<title>Моё баварское лето — гаражный симулятор E36</title>"),
])

# 9) цена rewarded 50k → 25k (баланс: ~40% от дешёвого наряда, двигатели не «фармятся» рекламой)
patch(r"C:/Users/pdo01/Desktop/BMW-E36-Oil-Game/js/main.js", [
 ("ui.toast('💰 +50 000 ₽ за просмотр');", "ui.toast('💰 +25 000 ₽ за просмотр');"),
])
patch(r"C:/Users/pdo01/Desktop/BMW-E36-Oil-Game/js/ui.js", [
 ('💰 +50 000 ₽</button>', '💰 +25 000 ₽</button>'),
])
print("REBRAND DONE")
