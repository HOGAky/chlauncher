// Пресеты тем EFIR TIMER copy — применяются одним кликом.
const THEMES = {
  lavender: {
    name: "Lavender (сейчас)",
    styles: { themeId:"lavender", roulettePrimary:"#8b5cf6", rouletteSecondary:"#c4b5fd",
      rouletteSurface:"#17112c", rouletteText:"#f5f3ff", fontFamily:'"Montserrat", sans-serif',
      timerColor:"#ddd6fe", timerGlow:0.6, enableStroke:true,
      buffColor:"#a78bfa", debuffColor:"#d946ef", floatPlusColor:"#c4b5fd",
      floatMinusColor:"#f0abfc", buffCardBg:"#6d28d9", debuffCardBg:"#a21caf" }
  },
  cyberpunk: {
    name: "Неон / Киберпанк",
    styles: { themeId:"cyberpunk", roulettePrimary:"#ff2ea6", rouletteSecondary:"#00f0ff",
      rouletteSurface:"#05020f", rouletteText:"#eaf6ff", fontFamily:'"Montserrat", sans-serif',
      timerColor:"#00f0ff", timerGlow:1.2, enableStroke:true,
      buffColor:"#00f0ff", debuffColor:"#ff2ea6", floatPlusColor:"#00ffa3",
      floatMinusColor:"#ff2ea6", buffCardBg:"#083344", debuffCardBg:"#4a044e" }
  },
  casino: {
    name: "Казино / Золото",
    styles: { themeId:"casino", roulettePrimary:"#f5c451", rouletteSecondary:"#ffe9a8",
      rouletteSurface:"#0d0803", rouletteText:"#fff7df", fontFamily:'"Georgia", serif',
      timerColor:"#ffd76a", timerGlow:0.9, enableStroke:true,
      buffColor:"#f5c451", debuffColor:"#e23d3d", floatPlusColor:"#ffe9a8",
      floatMinusColor:"#ff6b5e", buffCardBg:"#7a5210", debuffCardBg:"#7f1d1d" }
  },
  blood: {
    name: "Красный / Агрессия",
    styles: { themeId:"blood", roulettePrimary:"#ff1f3d", rouletteSecondary:"#ff8fa3",
      rouletteSurface:"#120404", rouletteText:"#ffe4e6", fontFamily:'"Montserrat", sans-serif',
      timerColor:"#ff4d5e", timerGlow:1.0, enableStroke:true,
      buffColor:"#ff8fa3", debuffColor:"#ff1f3d", floatPlusColor:"#ffd1d6",
      floatMinusColor:"#ff1f3d", buffCardBg:"#7f1d1d", debuffCardBg:"#4c0519" }
  },
  minimal: {
    name: "Минимализм / Белый",
    styles: { themeId:"minimal", roulettePrimary:"#111111", rouletteSecondary:"#444444",
      rouletteSurface:"#f5f5f2", rouletteText:"#111111", fontFamily:'"Inter", "Segoe UI", sans-serif',
      timerColor:"#111111", timerGlow:0.0, enableStroke:false,
      buffColor:"#16a34a", debuffColor:"#dc2626", floatPlusColor:"#16a34a",
      floatMinusColor:"#dc2626", buffCardBg:"#16a34a", debuffCardBg:"#dc2626" }
  },
  glass: {
    name: "Liquid / Стекло",
    styles: { themeId:"glass", roulettePrimary:"#38bdf8", rouletteSecondary:"#a5f3fc",
      rouletteSurface:"rgba(15,23,42,.55)", rouletteText:"#e0f2fe", fontFamily:'"Montserrat", sans-serif',
      timerColor:"#bae6fd", timerGlow:0.8, enableStroke:false,
      buffColor:"#38bdf8", debuffColor:"#f472b6", floatPlusColor:"#a5f3fc",
      floatMinusColor:"#f9a8d4", buffCardBg:"#0e7490", debuffCardBg:"#9d174d" }
  },
  pixel: {
    name: "Ретро / Pixel",
    styles: { themeId:"pixel", roulettePrimary:"#ffcf3f", rouletteSecondary:"#3fff8c",
      rouletteSurface:"#101018", rouletteText:"#f8f8f8", fontFamily:'"Courier New", monospace',
      timerColor:"#3fff8c", timerGlow:0.4, enableStroke:true,
      buffColor:"#3fff8c", debuffColor:"#ff3f3f", floatPlusColor:"#3fff8c",
      floatMinusColor:"#ff3f3f", buffCardBg:"#14532d", debuffCardBg:"#7f1d1d" }
  },
  pastel: {
    name: "Аниме / Пастель",
    styles: { themeId:"pastel", roulettePrimary:"#f9a8d4", rouletteSecondary:"#fbcfe8",
      rouletteSurface:"#2b1a2e", rouletteText:"#fdf2f8", fontFamily:'"Comic Sans MS", "Segoe UI", sans-serif',
      timerColor:"#fbcfe8", timerGlow:0.7, enableStroke:true,
      buffColor:"#86efac", debuffColor:"#f9a8d4", floatPlusColor:"#bbf7d0",
      floatMinusColor:"#f9a8d4", buffCardBg:"#166534", debuffCardBg:"#9d174d" }
  },
};
if (typeof module !== "undefined") module.exports = { THEMES };
