// ЛАВКА СЛОВ — детализированные SVG-пейзажи биомов.
// Приём: атмосферная перспектива (дальнее светлее и мягче), feTurbulence —
// текстуры облаков/пены/песка/дыма, анимированные SVG-элементы.
const BIOME_SVG = {

/* ================= ЛЕТНИЙ БЕРЕГ ================= */
summer: `
<svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" style="position:absolute;inset:0;width:100%;height:100%">
<defs>
  <linearGradient id="ssky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#1a6fc4"/><stop offset="38%" stop-color="#5fb4e8"/>
    <stop offset="68%" stop-color="#a5dcf5"/><stop offset="88%" stop-color="#dbf2fd"/><stop offset="100%" stop-color="#f2fbfe"/>
  </linearGradient>
  <radialGradient id="ssun" cx="50%" cy="50%" r="50%">
    <stop offset="0%" stop-color="#fffef0"/><stop offset="30%" stop-color="#fde68a"/>
    <stop offset="68%" stop-color="rgba(253,230,138,.35)"/><stop offset="100%" stop-color="rgba(253,230,138,0)"/>
  </radialGradient>
  <linearGradient id="ssea" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#8fd4ea"/><stop offset="14%" stop-color="#43a8d6"/>
    <stop offset="42%" stop-color="#1a86bd"/><stop offset="75%" stop-color="#0a5f93"/><stop offset="100%" stop-color="#064870"/>
  </linearGradient>
  <linearGradient id="sglint" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="rgba(255,244,200,.85)"/><stop offset="100%" stop-color="rgba(255,244,200,0)"/>
  </linearGradient>
  <linearGradient id="ssand" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#f7da96"/><stop offset="55%" stop-color="#ecc177"/><stop offset="100%" stop-color="#d6a355"/>
  </linearGradient>
  <linearGradient id="swet" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="rgba(107,196,224,.55)"/><stop offset="100%" stop-color="rgba(236,193,119,0)"/>
  </linearGradient>
  <linearGradient id="srock" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#8a7a66"/><stop offset="100%" stop-color="#4d3f30"/>
  </linearGradient>
  <filter id="fcloud"><feTurbulence type="fractalNoise" baseFrequency=".011 .022" numOctaves="4" seed="11"/>
    <feDisplacementMap in="SourceGraphic" scale="120"/><feGaussianBlur stdDeviation="4"/></filter>
  <filter id="fcirrus"><feTurbulence type="fractalNoise" baseFrequency=".004 .03" numOctaves="3" seed="23"/>
    <feDisplacementMap in="SourceGraphic" scale="60"/><feGaussianBlur stdDeviation="7"/></filter>
  <filter id="ffoam"><feTurbulence type="fractalNoise" baseFrequency=".035 .12" numOctaves="3" seed="4"/>
    <feDisplacementMap in="SourceGraphic" scale="40"/></filter>
  <filter id="fgrain"><feTurbulence type="fractalNoise" baseFrequency=".75" numOctaves="2" seed="9"/>
    <feColorMatrix values="0 0 0 0 .5 0 0 0 0 .36 0 0 0 0 .16 0 0 0 .13 0"/></filter>
  <filter id="fwave"><feTurbulence type="fractalNoise" baseFrequency=".008 .045" numOctaves="3" seed="2">
    <animate attributeName="seed" values="2;16;2" dur="10s" repeatCount="indefinite"/></feTurbulence>
    <feDisplacementMap in="SourceGraphic" scale="28"/></filter>
  <filter id="frock"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="4" seed="7"/>
    <feDisplacementMap in="SourceGraphic" scale="24"/></filter>
</defs>
<rect width="1600" height="560" fill="url(#ssky)"/>
<!-- перистые облака -->
<g filter="url(#fcirrus)" fill="#fff" opacity=".55">
  <path d="M80 90 Q400 40 760 90 Q1100 140 1520 80 L1520 130 Q1100 180 760 130 Q400 90 80 130 Z"/>
  <path d="M900 60 Q1200 30 1500 70 L1500 95 Q1200 75 900 95 Z" opacity=".7"/>
</g>
<circle cx="1310" cy="150" r="200" fill="url(#ssun)"/>
<circle cx="1310" cy="150" r="54" fill="#fffbe8" opacity=".95"/>
<!-- кучевые облака -->
<g filter="url(#fcloud)" fill="#fff">
  <g opacity=".96"><ellipse cx="330" cy="150" rx="170" ry="42"/><ellipse cx="440" cy="126" rx="115" ry="36"/><ellipse cx="250" cy="132" rx="90" ry="30"/></g>
  <g opacity=".85"><ellipse cx="1030" cy="110" rx="200" ry="40"/><ellipse cx="1150" cy="92" rx="120" ry="32"/></g>
  <g opacity=".6"><ellipse cx="720" cy="230" rx="150" ry="26"/><ellipse cx="140" cy="270" rx="130" ry="22"/></g>
</g>
<!-- далёкий берег слева -->
<path d="M-20 432 Q80 400 200 416 Q300 428 340 440 L-20 448 Z" fill="#5d8fa8" opacity=".5"/>
<!-- море -->
<rect y="432" width="1600" height="300" fill="url(#ssea)"/>
<rect y="430" width="1600" height="4" fill="#eaf8fd" opacity=".95"/>
<!-- солнечная дорожка -->
<path d="M1150 432 L1470 432 L1420 700 L1210 700 Z" fill="url(#sglint)" opacity=".5"/>
<g stroke="#fdf6d8" stroke-width="3" fill="none" opacity=".65" filter="url(#fwave)">
  <path d="M1180 470 Q1310 460 1440 470"/><path d="M1160 520 Q1310 508 1450 520"/>
  <path d="M1190 580 Q1310 570 1430 580"/><path d="M1200 640 Q1310 632 1420 640"/>
</g>
<!-- волны -->
<g opacity=".55" stroke="#cfeef8" stroke-width="3.5" fill="none" filter="url(#fwave)">
  <path d="M0 505 Q200 488 400 505 T800 505 T1200 505 T1600 505"/>
  <path d="M0 575 Q240 556 480 575 T960 575 T1600 575" opacity=".7"/>
  <path d="M0 655 Q260 634 520 655 T1040 655 T1600 655" opacity=".5"/>
</g>
<!-- пена прибоя -->
<g filter="url(#ffoam)" fill="#eef9fe" opacity=".75">
  <path d="M0 700 Q300 682 600 700 T1200 700 T1600 700 L1600 718 Q1200 712 600 718 T0 718 Z"/>
</g>
<g filter="url(#ffoam)" fill="#fff" opacity=".95">
  <path d="M0 736 Q400 714 800 736 T1600 736 L1600 762 Q800 752 0 762 Z"/>
</g>
<!-- парусники -->
<g opacity=".9"><path d="M1180 428 l0 -36 28 36 z" fill="#f8fafc"/>
  <path d="M1184 428 l0 -27 -19 27 z" fill="#cbd5e1"/>
  <path d="M1158 430 q22 9 46 0 l-4 9 q-19 6 -38 0 z" fill="#78350f"/></g>
<g transform="translate(300,8) scale(.55)" opacity=".7"><path d="M1180 428 l0 -36 28 36 z" fill="#f1f5f9"/>
  <path d="M1184 428 l0 -27 -19 27 z" fill="#94a3b8"/>
  <path d="M1158 430 q22 9 46 0 l-4 9 q-19 6 -38 0 z" fill="#57340f"/></g>
<!-- песок -->
<path d="M0 724 Q500 694 1600 720 L1600 900 0 900 Z" fill="url(#swet)"/>
<path d="M0 756 Q600 726 1600 750 L1600 900 0 900 Z" fill="url(#ssand)"/>
<rect y="742" width="1600" height="158" filter="url(#fgrain)" opacity=".55"/>
<!-- следы и ракушки -->
<g fill="#b98a4a" opacity=".7">
  <ellipse cx="500" cy="830" rx="9" ry="5"/><ellipse cx="470" cy="848" rx="9" ry="5"/>
  <ellipse cx="560" cy="846" rx="9" ry="5"/><ellipse cx="530" cy="864" rx="9" ry="5"/>
</g>
<g><path d="M860 830 q10 -14 20 0 q-10 8 -20 0" fill="#f2d8c0"/><path d="M864 828 l3 -6 M872 826 l0 -8 M878 828 l-3 -6" stroke="#c98d5f" stroke-width="1.5"/></g>
<g transform="translate(980,846)"><path d="M0 -9 L3 -3 9 -3 4 2 6 8 0 4 -6 8 -4 2 -9 -3 -3 -3 Z" fill="#e8927c"/></g>
<!-- скалы справа -->
<g filter="url(#frock)">
  <path d="M1460 900 L1450 780 Q1460 700 1520 660 Q1580 630 1620 660 L1620 900 Z" fill="url(#srock)"/>
  <path d="M1520 660 Q1570 640 1620 662 L1620 720 Q1570 690 1530 720 Z" fill="#6b5a45"/>
  <path d="M1468 800 Q1500 790 1528 800" stroke="#3a2f22" stroke-width="4" fill="none" opacity=".6"/>
</g>
<g filter="url(#frock)" opacity=".9">
  <path d="M-20 900 L-20 830 Q20 780 70 790 Q110 800 108 840 L96 900 Z" fill="url(#srock)"/>
</g>
<!-- пальма детальная слева -->
<g>
  <path d="M170 860 Q182 720 154 570" stroke="#6b4226" stroke-width="19" fill="none" stroke-linecap="round"/>
  <path d="M170 860 Q182 720 154 570" stroke="#8a5a34" stroke-width="13" fill="none" stroke-linecap="round"/>
  <path d="M166 800 L186 802 M168 740 L188 742 M160 680 L178 683 M150 620 L166 624" stroke="#5b3a1e" stroke-width="3"/>
  <g stroke-linecap="round" fill="none">
    <path d="M154 572 Q96 560 36 590" stroke="#1e6b32" stroke-width="10"/>
    <path d="M154 572 Q104 548 52 552" stroke="#2d8a44" stroke-width="8"/>
    <path d="M154 572 Q166 510 224 492" stroke="#1e6b32" stroke-width="10"/>
    <path d="M154 572 Q192 536 250 534" stroke="#2d8a44" stroke-width="8"/>
    <path d="M154 572 Q108 512 50 502" stroke="#175c2a" stroke-width="9"/>
    <path d="M154 572 Q152 500 116 456" stroke="#1e6b32" stroke-width="9"/>
    <path d="M154 572 Q200 512 258 506" stroke="#175c2a" stroke-width="8"/>
  </g>
  <circle cx="144" cy="586" r="10" fill="#5b3a1e"/><circle cx="166" cy="590" r="9" fill="#6b4226"/>
</g>
</svg>`,

/* ================= ДЖУНГЛИ ================= */
jungle: `
<svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" style="position:absolute;inset:0;width:100%;height:100%">
<defs>
  <linearGradient id="jsky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#1e3d28"/><stop offset="30%" stop-color="#2d5c36"/>
    <stop offset="65%" stop-color="#1a4426"/><stop offset="100%" stop-color="#06180c"/>
  </linearGradient>
  <linearGradient id="jray" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="rgba(255,248,190,.65)"/><stop offset="70%" stop-color="rgba(255,248,190,.06)"/>
    <stop offset="100%" stop-color="rgba(255,248,190,0)"/>
  </linearGradient>
  <linearGradient id="jmistg" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="rgba(190,230,200,0)"/><stop offset="100%" stop-color="rgba(190,230,200,.35)"/>
  </linearGradient>
  <filter id="jmist"><feTurbulence type="fractalNoise" baseFrequency=".006 .018" numOctaves="3" seed="5"/>
    <feDisplacementMap in="SourceGraphic" scale="90"/><feGaussianBlur stdDeviation="12"/></filter>
  <filter id="jcanopy"><feTurbulence type="fractalNoise" baseFrequency=".02 .03" numOctaves="4" seed="14"/>
    <feDisplacementMap in="SourceGraphic" scale="55"/></filter>
  <filter id="jtrunk"><feTurbulence type="fractalNoise" baseFrequency=".03 .15" numOctaves="3" seed="6"/>
    <feDisplacementMap in="SourceGraphic" scale="14"/></filter>
  <linearGradient id="jtrunkg" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0%" stop-color="#4a351d"/><stop offset="50%" stop-color="#6b4f2a"/><stop offset="100%" stop-color="#332410"/>
  </linearGradient>
  <linearGradient id="jleafg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="#34d399"/><stop offset="50%" stop-color="#16a34a"/><stop offset="100%" stop-color="#14532d"/>
  </linearGradient>
  <linearGradient id="jleafd" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="#1a7a3c"/><stop offset="100%" stop-color="#0a3519"/>
  </linearGradient>
</defs>
<rect width="1600" height="900" fill="url(#jsky)"/>
<!-- дальние кроны (светлее, мягче) -->
<g filter="url(#jcanopy)" fill="#4a8a5c" opacity=".55">
  <ellipse cx="200" cy="240" rx="260" ry="110"/><ellipse cx="640" cy="200" rx="300" ry="120"/>
  <ellipse cx="1100" cy="230" rx="280" ry="110"/><ellipse cx="1500" cy="210" rx="240" ry="100"/>
</g>
<g filter="url(#jcanopy)" fill="#2f6b41" opacity=".75">
  <ellipse cx="140" cy="300" rx="280" ry="130"/><ellipse cx="560" cy="270" rx="320" ry="140"/>
  <ellipse cx="1020" cy="290" rx="300" ry="130"/><ellipse cx="1460" cy="280" rx="260" ry="120"/>
</g>
<g filter="url(#jcanopy)" fill="#1c5330" opacity=".9">
  <ellipse cx="300" cy="380" rx="320" ry="150"/><ellipse cx="820" cy="360" rx="340" ry="150"/>
  <ellipse cx="1360" cy="370" rx="300" ry="140"/>
</g>
<!-- объёмные лучи -->
<g>
  <polygon points="480,0 660,0 430,900 200,900" fill="url(#jray)" opacity=".5">
    <animate attributeName="opacity" values=".5;.7;.5" dur="8s" repeatCount="indefinite"/></polygon>
  <polygon points="860,0 980,0 1140,900 960,900" fill="url(#jray)" opacity=".38">
    <animate attributeName="opacity" values=".38;.55;.38" dur="10s" repeatCount="indefinite"/></polygon>
  <polygon points="180,0 270,0 120,900 10,900" fill="url(#jray)" opacity=".28"/>
  <polygon points="1240,0 1330,0 1520,900 1400,900" fill="url(#jray)" opacity=".3"/>
</g>
<!-- стволы -->
<g filter="url(#jtrunk)">
  <path d="M90 900 Q100 640 84 420 Q76 280 100 150 L160 150 Q140 280 148 420 Q162 640 172 900 Z" fill="url(#jtrunkg)"/>
  <path d="M1420 900 Q1414 640 1432 400 Q1442 260 1420 140 L1480 140 Q1500 260 1490 420 Q1478 640 1494 900 Z" fill="url(#jtrunkg)"/>
  <path d="M740 900 Q736 720 748 560 L796 560 Q786 720 792 900 Z" fill="url(#jtrunkg)" opacity=".8"/>
  <path d="M1150 900 Q1144 740 1156 600 L1196 600 Q1188 740 1194 900 Z" fill="url(#jtrunkg)" opacity=".7"/>
</g>
<!-- корни-полки -->
<g fill="#3a2a15">
  <path d="M84 900 Q60 850 30 840 Q70 830 100 860 Q96 880 96 900 Z"/>
  <path d="M168 900 Q196 850 230 846 Q196 832 164 862 Q170 882 172 900 Z"/>
  <path d="M1426 900 Q1400 852 1364 842 Q1406 830 1440 862 Q1432 882 1434 900 Z"/>
  <path d="M1490 900 Q1516 852 1550 846 Q1518 832 1486 862 Q1492 882 1494 900 Z"/>
</g>
<!-- мох на стволах -->
<g fill="#2f6b3a" opacity=".7">
  <path d="M96 500 Q130 480 148 510 Q120 530 96 500 Z"/>
  <path d="M1440 470 Q1470 450 1492 480 Q1460 500 1440 470 Z"/>
</g>
<!-- туман -->
<g filter="url(#jmist)">
  <rect y="640" width="1600" height="260" fill="url(#jmistg)" opacity=".6"/>
  <ellipse cx="400" cy="790" rx="420" ry="70" fill="#a7d7b8" opacity=".2"/>
  <ellipse cx="1250" cy="830" rx="480" ry="80" fill="#a7d7b8" opacity=".18"/>
</g>
<!-- земля -->
<path d="M0 830 Q400 800 800 828 T1600 832 L1600 900 0 900 Z" fill="#041f10"/>
<path d="M0 850 Q500 830 900 852 T1600 850 L1600 900 0 900 Z" fill="#021407"/>
<!-- папоротники на переднем плане -->
<g fill="none" stroke-linecap="round">
  <g transform="translate(120,880)" stroke="#1a7a3c" stroke-width="7">
    <path d="M0 0 Q-30 -70 -70 -95"/><path d="M0 0 Q-10 -80 -30 -120"/>
    <path d="M0 0 Q10 -85 30 -125"/><path d="M0 0 Q30 -70 70 -95"/><path d="M0 0 Q0 -90 0 -140"/>
  </g>
  <g transform="translate(1420,880)" stroke="#1a7a3c" stroke-width="7">
    <path d="M0 0 Q-30 -70 -70 -95"/><path d="M0 0 Q-10 -80 -30 -120"/>
    <path d="M0 0 Q10 -85 30 -125"/><path d="M0 0 Q30 -70 70 -95"/><path d="M0 0 Q0 -90 0 -140"/>
  </g>
  <g transform="translate(400,895) scale(.7)" stroke="#14532d" stroke-width="8">
    <path d="M0 0 Q-30 -70 -70 -95"/><path d="M0 0 Q0 -90 0 -140"/><path d="M0 0 Q30 -70 70 -95"/>
  </g>
</g>
<!-- листья-веера на лиане -->
<g stroke="#0d3d1e" stroke-width="3" fill="#1c6b36">
  <path d="M320 0 Q310 120 340 260 Q356 340 330 440" fill="none" stroke="#0d3d1e" stroke-width="8"/>
  <ellipse cx="330" cy="150" rx="16" ry="30" transform="rotate(-30 330 150)"/>
  <ellipse cx="336" cy="230" rx="15" ry="28" transform="rotate(25 336 230)"/>
  <ellipse cx="338" cy="310" rx="15" ry="28" transform="rotate(-28 338 310)"/>
  <ellipse cx="332" cy="390" rx="14" ry="26" transform="rotate(30 332 390)"/>
</g>
<g stroke="#0d3d1e" stroke-width="3" fill="#1c6b36">
  <path d="M1290 0 Q1300 140 1268 280 Q1250 370 1276 470" fill="none" stroke="#0d3d1e" stroke-width="8"/>
  <ellipse cx="1284" cy="170" rx="16" ry="30" transform="rotate(28 1284 170)"/>
  <ellipse cx="1278" cy="260" rx="15" ry="28" transform="rotate(-26 1278 260)"/>
  <ellipse cx="1274" cy="350" rx="15" ry="28" transform="rotate(28 1274 350)"/>
  <ellipse cx="1280" cy="430" rx="14" ry="26" transform="rotate(-24 1280 430)"/>
</g>
<!-- крупные листья банана/монстеры -->
<g>
  <g transform="translate(40,640) rotate(-14)">
    <path d="M0 0 Q140 -90 300 -40 Q150 60 0 0 Z" fill="url(#jleafg)"/>
    <path d="M14 -2 Q150 -56 280 -36" stroke="#0a3519" stroke-width="5" fill="none"/>
    <path d="M70 -22 L52 6 M120 -34 L106 -4 M170 -40 L160 -12 M220 -40 L214 -14" stroke="#0a3519" stroke-width="3.5" fill="none"/>
    <path d="M40 -10 Q60 -4 84 -8" stroke="#052e16" stroke-width="2" fill="none"/>
  </g>
  <g transform="translate(1560,680) rotate(194)">
    <path d="M0 0 Q140 -90 300 -40 Q150 60 0 0 Z" fill="url(#jleafg)"/>
    <path d="M14 -2 Q150 -56 280 -36" stroke="#0a3519" stroke-width="5" fill="none"/>
    <path d="M70 -22 L52 6 M120 -34 L106 -4 M170 -40 L160 -12 M220 -40 L214 -14" stroke="#0a3519" stroke-width="3.5" fill="none"/>
  </g>
  <g transform="translate(340,800) rotate(-6)">
    <path d="M0 0 Q110 -64 240 -30 Q120 44 0 0 Z" fill="url(#jleafd)"/>
    <path d="M12 -2 Q120 -40 226 -28" stroke="#03130a" stroke-width="4" fill="none"/>
  </g>
  <g transform="translate(1260,820) rotate(186)">
    <path d="M0 0 Q120 -70 260 -32 Q130 50 0 0 Z" fill="url(#jleafd)"/>
    <path d="M12 -2 Q130 -44 244 -30" stroke="#03130a" stroke-width="4" fill="none"/>
  </g>
  <g transform="translate(700,850) rotate(-2)">
    <path d="M0 0 Q100 -50 200 -26 Q100 36 0 0 Z" fill="url(#jleafd)"/>
  </g>
</g>
<!-- лианы висячие -->
<g stroke="#155227" stroke-width="9" fill="none" stroke-linecap="round">
  <path d="M300 -10 Q290 140 322 262 Q342 340 320 420">
    <animate attributeName="d" values="M300 -10 Q290 140 322 262 Q342 340 320 420;M300 -10 Q308 140 330 262 Q352 340 334 420;M300 -10 Q290 140 322 262 Q342 340 320 420" dur="8s" repeatCount="indefinite"/></path>
  <path d="M1290 -10 Q1300 160 1268 300 Q1254 380 1276 460">
    <animate attributeName="d" values="M1290 -10 Q1300 160 1268 300 Q1254 380 1276 460;M1290 -10 Q1286 160 1256 300 Q1240 380 1260 460;M1290 -10 Q1300 160 1268 300 Q1254 380 1276 460" dur="10s" repeatCount="indefinite"/></path>
  <path d="M700 -10 Q714 120 690 240" opacity=".7"/>
  <path d="M940 -10 Q928 100 950 200" opacity=".6"/>
</g>
<circle cx="320" cy="420" r="13" fill="#1c6b36"/><circle cx="1276" cy="460" r="13" fill="#1c6b36"/>
<circle cx="690" cy="240" r="10" fill="#1c6b36"/><circle cx="950" cy="200" r="9" fill="#1c6b36"/>
<!-- цветы -->
<g fill="#e11d48"><circle cx="316" cy="438" r="7"/><circle cx="334" cy="446" r="5"/></g>
<g fill="#f59e0b"><circle cx="1280" cy="478" r="7"/><circle cx="1266" cy="486" r="5"/></g>
</svg>`,

/* ================= ЛЕДЯНЫЕ ВЕРШИНЫ ================= */
ice: `
<svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" style="position:absolute;inset:0;width:100%;height:100%">
<defs>
  <linearGradient id="isky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#03071a"/><stop offset="35%" stop-color="#0a1a42"/>
    <stop offset="70%" stop-color="#133a63"/><stop offset="100%" stop-color="#1e5a80"/>
  </linearGradient>
  <linearGradient id="iice" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#aee4f7"/><stop offset="35%" stop-color="#5fb8e0"/>
    <stop offset="70%" stop-color="#2b8fc0"/><stop offset="100%" stop-color="#176d97"/>
  </linearGradient>
  <linearGradient id="imount" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#eef7fe"/><stop offset="45%" stop-color="#b9d4e8"/><stop offset="100%" stop-color="#7fa8c4"/>
  </linearGradient>
  <linearGradient id="imountm" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#a8c6dc"/><stop offset="100%" stop-color="#5a7f9c"/>
  </linearGradient>
  <linearGradient id="imountf" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#6d90ac"/><stop offset="100%" stop-color="#33506e"/>
  </linearGradient>
  <radialGradient id="imoon" cx="42%" cy="38%" r="60%">
    <stop offset="0%" stop-color="#ffffff"/><stop offset="80%" stop-color="#dce9f2"/><stop offset="100%" stop-color="#b8cddd"/>
  </radialGradient>
  <filter id="iaur"><feTurbulence type="fractalNoise" baseFrequency=".006 .03" numOctaves="3" seed="21">
    <animate attributeName="seed" values="21;37;21" dur="18s" repeatCount="indefinite"/></feTurbulence>
    <feDisplacementMap in="SourceGraphic" scale="80"/><feGaussianBlur stdDeviation="15"/></filter>
  <filter id="imist"><feTurbulence type="fractalNoise" baseFrequency=".008 .03" numOctaves="3" seed="17"/>
    <feDisplacementMap in="SourceGraphic" scale="70"/><feGaussianBlur stdDeviation="9"/></filter>
  <filter id="iridge"><feTurbulence type="fractalNoise" baseFrequency=".02 .06" numOctaves="3" seed="3"/>
    <feDisplacementMap in="SourceGraphic" scale="20"/></filter>
</defs>
<rect width="1600" height="620" fill="url(#isky)"/>
<!-- млечный путь -->
<g fill="#dbeafe" opacity=".5">
  <ellipse cx="800" cy="60" rx="700" ry="90" opacity=".18" transform="rotate(-12 800 60)"/>
  <circle cx="300" cy="90" r="1.2"/><circle cx="420" cy="70" r="1"/><circle cx="520" cy="110" r="1.4"/>
  <circle cx="700" cy="50" r="1.1"/><circle cx="860" cy="80" r="1.3"/><circle cx="1000" cy="55" r="1"/>
  <circle cx="1160" cy="100" r="1.2"/><circle cx="1300" cy="60" r="1.1"/><circle cx="1440" cy="95" r="1.3"/>
</g>
<!-- звёзды -->
<g fill="#fff">
  <circle cx="140" cy="80" r="2.2"/><circle cx="320" cy="150" r="1.5"/><circle cx="480" cy="60" r="2.6"/>
  <circle cx="660" cy="120" r="1.7"/><circle cx="820" cy="50" r="2.2"/><circle cx="980" cy="140" r="1.9"/>
  <circle cx="1140" cy="70" r="2.4"/><circle cx="1300" cy="160" r="1.5"/><circle cx="1480" cy="90" r="2.2"/>
  <circle cx="240" cy="230" r="1.4"/><circle cx="560" cy="200" r="1.9"/><circle cx="900" cy="220" r="1.5"/>
  <circle cx="1240" cy="230" r="1.9"/><circle cx="420" cy="30" r="1.2"/><circle cx="1060" cy="30" r="1.7"/>
  <circle cx="60" cy="180" r="1.6"/><circle cx="1540" cy="190" r="1.4"/><circle cx="760" cy="260" r="1.3"/>
  <circle cx="380" cy="260" r="1.1"/><circle cx="1180" cy="270" r="1.4"/><circle cx="1520" cy="290" r="1.2"/>
</g>
<!-- аврора -->
<g filter="url(#iaur)">
  <path d="M-100 60 Q300 10 620 80 Q940 150 1240 80 Q1480 30 1700 70 L1700 240 Q1480 190 1240 230 Q940 290 620 210 Q300 140 -100 190 Z" fill="#34d399" opacity=".55"/>
  <path d="M-100 130 Q400 80 820 150 Q1240 220 1700 140 L1700 290 Q1240 330 820 250 Q400 180 -100 270 Z" fill="#38bdf8" opacity=".42"/>
  <path d="M-100 200 Q500 160 920 220 Q1340 280 1700 210 L1700 330 Q1340 360 920 300 Q500 240 -100 310 Z" fill="#a78bfa" opacity=".32"/>
</g>
<!-- луна -->
<circle cx="220" cy="140" r="50" fill="url(#imoon)"/>
<circle cx="206" cy="150" r="9" fill="#c3d5e3" opacity=".8"/><circle cx="238" cy="126" r="7" fill="#c3d5e3" opacity=".6"/>
<circle cx="230" cy="158" r="5" fill="#c3d5e3" opacity=".6"/>
<circle cx="220" cy="140" r="66" fill="none" stroke="#e8f4fc" stroke-width="2" opacity=".35"/>
<!-- дальние горы -->
<path d="M-40 620 L140 400 260 520 400 380 540 560 640 470 780 620 Z" fill="url(#imountf)" opacity=".8"/>
<path d="M880 620 L1080 380 1200 520 1320 370 1460 560 1560 460 1660 620 Z" fill="url(#imountf)" opacity=".8"/>
<!-- средние горы -->
<path d="M200 620 L420 360 540 500 680 330 850 560 940 460 1060 620 Z" fill="url(#imountm)"/>
<!-- ближние горы с гребнями -->
<path d="M420 620 L620 320 720 460 830 300 990 540 1080 440 1180 620 Z" fill="url(#imount)"/>
<!-- снежные шапки и тени -->
<g fill="#fbfdff">
  <path d="M620 320 L680 390 640 430 720 460 830 300 720 460 660 400 Z" opacity=".95"/>
  <path d="M830 300 L880 370 840 410 920 460 990 540 880 440 Z" opacity=".9"/>
  <path d="M420 360 L470 430 440 470 520 510 540 500 470 430 Z" opacity=".8"/>
  <path d="M1080 380 L1130 450 1090 490 1200 520 1140 440 Z" opacity=".85"/>
  <path d="M1320 370 L1370 440 1330 480 1460 560 1360 460 Z" opacity=".85"/>
</g>
<g stroke="#4a6d8a" stroke-width="3" fill="none" opacity=".5" filter="url(#iridge)">
  <path d="M620 330 L560 500 520 620"/><path d="M830 310 L890 480 940 620"/>
  <path d="M1080 390 L1030 500 990 620"/><path d="M1320 380 L1270 490 1220 620"/>
</g>
<!-- дымка над водой -->
<rect y="560" width="1600" height="80" filter="url(#imist)" fill="#bfe3f5" opacity=".3"/>
<!-- замёрзшее море -->
<rect y="620" width="1600" height="280" fill="url(#iice)"/>
<!-- отражение авроры -->
<g filter="url(#imist)" opacity=".3">
  <path d="M200 630 Q600 640 900 660 Q1200 680 1500 660 L1500 700 Q1200 720 900 700 Q600 680 200 690 Z" fill="#34d399"/>
  <path d="M300 720 Q700 740 1100 730 Q1400 720 1600 740 L1600 770 Q1100 780 600 770 Q300 760 300 750 Z" fill="#38bdf8"/>
</g>
<!-- льдины -->
<g>
  <path d="M120 700 L200 680 280 700 260 720 150 720 Z" fill="#e8f6fd" opacity=".85"/>
  <path d="M520 740 L640 716 760 740 720 765 560 765 Z" fill="#dff2fc" opacity=".8"/>
  <path d="M1020 700 L1120 680 1230 700 1180 725 1060 725 Z" fill="#e8f6fd" opacity=".85"/>
  <path d="M1380 790 L1480 770 1560 790 1520 815 1420 815 Z" fill="#dff2fc" opacity=".8"/>
  <path d="M300 820 L420 800 540 820 480 845 340 845 Z" fill="#e8f6fd" opacity=".75"/>
  <path d="M880 830 L1000 810 1120 830 1060 855 920 855 Z" fill="#dff2fc" opacity=".7"/>
</g>
<!-- блики на льду -->
<g stroke="#e0f2fe" stroke-width="3" fill="none" opacity=".55">
  <path d="M100 670 Q400 656 700 672 T1500 668"/>
  <path d="M0 760 Q500 744 900 764 T1600 760"/>
  <path d="M200 860 Q600 844 1000 862 T1600 858"/>
</g>
<!-- трещины -->
<g stroke="#0e4a68" stroke-width="2.5" fill="none" opacity=".65">
  <path d="M300 680 L420 750 380 810 480 890"/>
  <path d="M900 660 L1020 740 980 800 1100 880"/>
  <path d="M1300 690 L1400 750 1370 810 1460 870"/>
  <path d="M600 700 L700 760 660 820"/>
</g>
<!-- передние глыбы -->
<g>
  <path d="M-20 900 L30 770 110 830 190 740 280 840 340 790 400 900 Z" fill="url(#imount)"/>
  <path d="M1180 900 L1260 780 1340 840 1420 750 1510 850 1570 800 1640 900 Z" fill="url(#imount)"/>
  <path d="M40 790 L80 850 110 830" stroke="#fff" stroke-width="4" fill="none" opacity=".85"/>
  <path d="M1260 790 L1300 850 1330 830" stroke="#fff" stroke-width="4" fill="none" opacity=".85"/>
  <path d="M190 760 L230 830 260 810" stroke="#cfe8f5" stroke-width="3" fill="none" opacity=".7"/>
</g>
</svg>`,

/* ================= ПУСТЫНЯ ================= */
desert: `
<svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" style="position:absolute;inset:0;width:100%;height:100%">
<defs>
  <linearGradient id="dsky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#8a3b1f"/><stop offset="35%" stop-color="#c95f2e"/>
    <stop offset="62%" stop-color="#e88d4a"/><stop offset="85%" stop-color="#f9bc78"/><stop offset="100%" stop-color="#fde3b8"/>
  </linearGradient>
  <radialGradient id="dsun" cx="50%" cy="50%" r="50%">
    <stop offset="0%" stop-color="#fff8e0"/><stop offset="38%" stop-color="#ffc257"/>
    <stop offset="72%" stop-color="rgba(255,194,87,.3)"/><stop offset="100%" stop-color="rgba(255,194,87,0)"/>
  </radialGradient>
  <linearGradient id="ddune1" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#f6c377"/><stop offset="100%" stop-color="#d9964c"/>
  </linearGradient>
  <linearGradient id="ddune2" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#e2a054"/><stop offset="100%" stop-color="#ad6f2b"/>
  </linearGradient>
  <linearGradient id="ddune3" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#c88434"/><stop offset="100%" stop-color="#8a5018"/>
  </linearGradient>
  <linearGradient id="ddune4" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#b06b24"/><stop offset="100%" stop-color="#6d3f10"/>
  </linearGradient>
  <filter id="dhaze"><feTurbulence type="fractalNoise" baseFrequency=".004 .05" numOctaves="2" seed="6">
    <animate attributeName="seed" values="6;22;6" dur="9s" repeatCount="indefinite"/></feTurbulence>
    <feDisplacementMap in="SourceGraphic" scale="20"/></filter>
  <filter id="dgrain"><feTurbulence type="fractalNoise" baseFrequency=".68" numOctaves="2" seed="3"/>
    <feColorMatrix values="0 0 0 0 .55 0 0 0 0 .34 0 0 0 0 .1 0 0 0 .11 0"/></filter>
  <filter id="dripple"><feTurbulence type="fractalNoise" baseFrequency=".006 .12" numOctaves="2" seed="15"/>
    <feDisplacementMap in="SourceGraphic" scale="16"/></filter>
</defs>
<rect width="1600" height="540" fill="url(#dsky)"/>
<circle cx="800" cy="360" r="250" fill="url(#dsun)"/>
<circle cx="800" cy="360" r="84" fill="#fff4d0"/>
<circle cx="800" cy="360" r="84" fill="none" stroke="#ffe9b0" stroke-width="3" opacity=".8"/>
<!-- пыльные облака -->
<g fill="#f2b373" opacity=".45" filter="url(#dhaze)">
  <path d="M200 200 Q400 180 620 200 Q800 218 980 200 Q1150 185 1400 205 L1400 230 Q1150 215 980 230 Q800 245 620 230 Q400 215 200 230 Z"/>
  <path d="M600 120 Q800 105 1000 120 L1000 140 Q800 128 600 140 Z"/>
</g>
<!-- далёкие месы (Монумент-Вэлли) -->
<g fill="#9a5426" opacity=".75">
  <path d="M40 540 L60 430 Q70 390 110 385 L220 385 Q260 390 265 430 L280 540 Z"/>
  <path d="M1340 540 L1355 440 Q1364 400 1400 395 L1490 395 Q1524 400 1530 440 L1545 540 Z"/>
</g>
<g fill="#b06a34" opacity=".85">
  <path d="M280 540 L300 470 Q310 440 350 435 L430 435 Q470 440 475 470 L490 540 Z"/>
  <path d="M1150 540 L1170 480 Q1180 452 1215 448 L1290 448 Q1325 452 1330 480 L1345 540 Z"/>
  <path d="M700 540 L720 500 Q730 478 760 475 L830 475 Q860 478 866 500 L880 540 Z" opacity=".7"/>
</g>
<!-- мираж -->
<rect y="500" width="1600" height="60" filter="url(#dhaze)" fill="#f9c88a" opacity=".5"/>
<!-- дюны -->
<path d="M-20 555 Q320 480 640 552 Q960 624 1280 555 Q1480 518 1620 552 L1620 900 -20 900 Z" fill="url(#ddune1)"/>
<path d="M-20 555 Q320 480 640 552 Q620 590 600 620 Q320 545 -20 615 Z" fill="#c07f34" opacity=".4"/>
<path d="M-20 650 Q380 570 780 655 Q1180 740 1620 640 L1620 900 -20 900 Z" fill="url(#ddune2)"/>
<path d="M-20 650 Q380 570 780 655 Q750 695 720 730 Q380 645 -20 725 Z" fill="#a3601d" opacity=".45"/>
<path d="M-20 770 Q500 690 900 775 Q1300 855 1620 760 L1620 900 -20 900 Z" fill="url(#ddune3)"/>
<path d="M-20 855 Q600 790 1000 860 Q1400 920 1620 860 L1620 900 -20 900 Z" fill="url(#ddune4)"/>
<rect y="770" width="1600" height="130" filter="url(#dgrain)" opacity=".6"/>
<!-- ветровые ряби на дюнах -->
<g stroke="#fbd79a" stroke-width="2.5" fill="none" opacity=".5" filter="url(#dripple)">
  <path d="M-20 555 Q320 480 640 552"/>
  <path d="M-20 650 Q380 570 780 655"/>
  <path d="M-20 770 Q500 690 900 775"/>
  <path d="M200 700 Q400 670 620 700 M300 730 Q480 705 660 730"/>
  <path d="M1000 720 Q1200 695 1420 720 M950 800 Q1150 775 1350 800"/>
</g>
<!-- кактусы -->
<g transform="translate(1330,700)">
  <path d="M30 130 L30 40 Q30 20 42 20 Q54 20 54 40 L54 60 Q54 68 62 68 L74 68 Q82 68 82 56 L82 34 Q82 22 94 22 Q106 22 106 36 L106 130 Z" fill="#3d6b2f"/>
  <path d="M42 30 L42 128 M70 60 L70 128 M94 40 L94 128" stroke="#2b5220" stroke-width="3"/>
  <ellipse cx="68" cy="132" rx="46" ry="9" fill="rgba(0,0,0,.25)"/>
</g>
<g transform="translate(180,760) scale(.7)">
  <path d="M30 130 L30 50 Q30 30 42 30 Q54 30 54 50 L54 66 Q54 74 62 74 L70 74 Q78 74 78 60 L78 44 Q78 32 90 32 Q102 32 102 46 L102 130 Z" fill="#35632a"/>
  <path d="M42 40 L42 128 M78 60 L78 128" stroke="#2b5220" stroke-width="3"/>
</g>
<!-- камни -->
<g>
  <ellipse cx="420" cy="830" rx="34" ry="16" fill="#8a5a2c"/>
  <ellipse cx="470" cy="845" rx="22" ry="11" fill="#7a4c22"/>
  <ellipse cx="390" cy="848" rx="16" ry="8" fill="#96652f"/>
</g>
<!-- сухая ветка -->
<g transform="translate(1060,810)" stroke="#4a2e14" stroke-width="5" fill="none" stroke-linecap="round">
  <path d="M0 60 Q6 24 -6 4 M0 60 Q18 42 36 32 M0 60 Q-14 48 -32 42 M0 60 L-2 88 M0 30 Q12 20 24 18"/>
</g>
<!-- череп -->
<g transform="translate(240,812)">
  <ellipse cx="26" cy="20" rx="30" ry="20" fill="#e8ddc8"/>
  <ellipse cx="14" cy="22" rx="7" ry="9" fill="#3a2c1a"/><ellipse cx="38" cy="22" rx="7" ry="9" fill="#3a2c1a"/>
  <path d="M20 34 L24 42 M28 34 L32 42" stroke="#3a2c1a" stroke-width="2"/>
  <path d="M-4 14 Q-20 4 -26 -8 M56 14 Q72 4 78 -8" stroke="#e8ddc8" stroke-width="7" fill="none" stroke-linecap="round"/>
  <ellipse cx="26" cy="40" rx="36" ry="6" fill="rgba(0,0,0,.2)"/>
</g>
<!-- стервятник в небе -->
<g stroke="#5b3413" stroke-width="5" fill="none" stroke-linecap="round">
  <path d="M400 170 Q430 150 460 168 M460 168 Q490 150 520 168">
    <animate attributeName="d" values="M400 170 Q430 150 460 168 M460 168 Q490 150 520 168;M400 172 Q430 158 460 172 M460 172 Q490 158 520 172;M400 170 Q430 150 460 168 M460 168 Q490 150 520 168" dur="3s" repeatCount="indefinite"/></path>
</g>
</svg>`,

/* ================= ВУЛКАН ================= */
volcano: `
<svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" style="position:absolute;inset:0;width:100%;height:100%">
<defs>
  <linearGradient id="vsky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#080303"/><stop offset="35%" stop-color="#1f0a0a"/>
    <stop offset="70%" stop-color="#4d1010"/><stop offset="100%" stop-color="#7a1a1a"/>
  </linearGradient>
  <radialGradient id="vglow" cx="50%" cy="100%" r="80%">
    <stop offset="0%" stop-color="rgba(249,115,22,.6)"/><stop offset="55%" stop-color="rgba(220,38,38,.22)"/>
    <stop offset="100%" stop-color="rgba(220,38,38,0)"/>
  </radialGradient>
  <linearGradient id="vcone" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#421d14"/><stop offset="60%" stop-color="#241009"/><stop offset="100%" stop-color="#120604"/>
  </linearGradient>
  <linearGradient id="vconeside" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0%" stop-color="#170806"/><stop offset="100%" stop-color="#341510"/>
  </linearGradient>
  <linearGradient id="vlava" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#fef08a"/><stop offset="35%" stop-color="#fb923c"/><stop offset="100%" stop-color="#b91c1c"/>
  </linearGradient>
  <radialGradient id="vlavaglow" cx="50%" cy="50%" r="50%">
    <stop offset="0%" stop-color="#fde047"/><stop offset="100%" stop-color="rgba(251,146,60,0)"/>
  </radialGradient>
  <linearGradient id="vriver" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#fbbf24"/><stop offset="50%" stop-color="#ea580c"/><stop offset="100%" stop-color="#7f1d1d"/>
  </linearGradient>
  <filter id="vsmoke"><feTurbulence type="fractalNoise" baseFrequency=".009 .022" numOctaves="4" seed="13">
    <animate attributeName="seed" values="13;30;13" dur="14s" repeatCount="indefinite"/></feTurbulence>
    <feDisplacementMap in="SourceGraphic" scale="120"/><feGaussianBlur stdDeviation="13"/></filter>
  <filter id="vrock"><feTurbulence type="fractalNoise" baseFrequency=".04 .08" numOctaves="4" seed="10"/>
    <feDisplacementMap in="SourceGraphic" scale="22"/></filter>
  <filter id="vg"><feGaussianBlur stdDeviation="8"/></filter>
</defs>
<rect width="1600" height="900" fill="url(#vsky)"/>
<rect width="1600" height="900" fill="url(#vglow)"/>
<!-- пепел в небе -->
<g fill="#b3705c" opacity=".4">
  <circle cx="200" cy="90" r="2"/><circle cx="700" cy="60" r="1.6"/><circle cx="1200" cy="110" r="2"/>
  <circle cx="1500" cy="60" r="1.4"/><circle cx="420" cy="140" r="1.3"/><circle cx="1000" cy="150" r="1.5"/>
</g>
<!-- дымный шлейф -->
<g filter="url(#vsmoke)" fill="#332622" opacity=".9">
  <ellipse cx="800" cy="180" rx="320" ry="95"/><ellipse cx="660" cy="90" rx="260" ry="75"/>
  <ellipse cx="980" cy="110" rx="220" ry="65"/><ellipse cx="520" cy="150" rx="180" ry="55"/>
</g>
<g filter="url(#vsmoke)" fill="#f97316" opacity=".2">
  <ellipse cx="800" cy="215" rx="240" ry="55"/>
</g>
<!-- дальние скалы -->
<path d="M-20 600 L160 470 300 555 430 470 560 600 Z" fill="#1a0c08" opacity=".9"/>
<path d="M1100 600 L1280 460 1420 555 1540 480 1640 600 Z" fill="#1a0c08" opacity=".9"/>
<!-- вулкан -->
<path d="M540 580 L730 230 Q770 195 830 230 L1060 580 Z" fill="url(#vcone)"/>
<path d="M540 580 L730 230 Q758 200 790 215 L880 580 Z" fill="url(#vconeside)" opacity=".8"/>
<!-- каменные грани -->
<g stroke="#170806" stroke-width="4" fill="none" opacity=".7" filter="url(#vrock)">
  <path d="M700 300 L660 440 700 560"/><path d="M860 290 L920 430 880 560"/>
  <path d="M780 260 L740 400 760 560"/><path d="M620 480 L680 520 L640 570"/>
</g>
<!-- жерло -->
<ellipse cx="800" cy="222" rx="110" ry="30" fill="#f97316"/>
<ellipse cx="800" cy="218" rx="70" ry="18" fill="#fde047"/>
<ellipse cx="800" cy="212" rx="105" ry="46" fill="url(#vlavaglow)" opacity=".95"/>
<!-- фонтан из жерла -->
<g fill="#fbbf24">
  <circle cx="790" cy="190" r="7"><animate attributeName="cy" values="190;120" dur="1.2s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;0" dur="1.2s" repeatCount="indefinite"/></circle>
  <circle cx="815" cy="195" r="5"><animate attributeName="cy" values="195;140" dur="1.6s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;0" dur="1.6s" repeatCount="indefinite"/></circle>
  <circle cx="802" cy="185" r="9"><animate attributeName="cy" values="185;100" dur="1.4s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;0" dur="1.4s" repeatCount="indefinite"/></circle>
</g>
<!-- потоки лавы по склону -->
<g fill="none" stroke-linecap="round">
  <path d="M762 250 Q748 340 712 410 Q684 470 694 552" stroke="url(#vlava)" stroke-width="18" opacity=".95">
    <animate attributeName="stroke-width" values="18;23;18" dur="4.5s" repeatCount="indefinite"/></path>
  <path d="M762 250 Q748 340 712 410 Q684 470 694 552" stroke="#fef08a" stroke-width="6" opacity=".95"/>
  <path d="M838 250 Q858 350 900 430 Q932 490 920 560" stroke="url(#vlava)" stroke-width="14" opacity=".92"/>
  <path d="M838 250 Q858 350 900 430 Q932 490 920 560" stroke="#fef08a" stroke-width="5" opacity=".85"/>
  <path d="M800 250 Q798 320 810 380" stroke="#ea580c" stroke-width="8" opacity=".8"/>
</g>
<!-- базальтовое поле -->
<path d="M-20 570 Q400 530 800 565 Q1200 600 1620 565 L1620 900 -20 900 Z" fill="#180905"/>
<!-- плиты базальта -->
<g fill="#241009" stroke="#0a0302" stroke-width="3">
  <path d="M60 640 L160 630 200 690 90 705 Z"/><path d="M280 680 L400 668 440 730 320 745 Z"/>
  <path d="M520 640 L660 632 700 700 560 712 Z"/><path d="M820 690 L960 680 1000 745 860 758 Z"/>
  <path d="M1120 640 L1260 632 1300 700 1160 712 Z"/><path d="M1400 690 L1540 680 1580 748 1440 760 Z"/>
  <path d="M200 790 L340 780 380 850 240 862 Z"/><path d="M640 800 L780 790 820 860 680 872 Z"/>
  <path d="M1060 800 L1200 790 1240 862 1100 874 Z"/><path d="M1420 820 L1560 810 1590 878 1450 888 Z"/>
</g>
<!-- светящиеся швы между плитами -->
<g fill="none" stroke-linecap="round">
  <path d="M-20 605 Q300 585 620 610 Q900 632 1200 605 T1620 605" stroke="#f97316" stroke-width="7" opacity=".85">
    <animate attributeName="opacity" values=".85;1;.85" dur="3.2s" repeatCount="indefinite"/></path>
  <path d="M-20 680 Q400 660 800 685 Q1200 710 1620 680" stroke="#dc2626" stroke-width="9" opacity=".85"/>
  <path d="M-20 768 Q500 748 900 773 Q1300 798 1620 768" stroke="#f97316" stroke-width="11" opacity=".9"/>
  <path d="M-20 850 Q600 830 1100 853 Q1400 868 1620 848" stroke="#fde047" stroke-width="5" opacity=".75"/>
</g>
<!-- река лавы -->
<path d="M-20 700 Q300 670 560 700 Q820 730 1080 705 Q1340 680 1620 710 L1620 780 Q1340 750 1080 775 Q820 800 560 772 Q300 745 -20 775 Z" fill="url(#vriver)" opacity=".95"/>
<path d="M-20 720 Q300 695 560 722 Q820 748 1080 725 Q1340 702 1620 728" stroke="#fef08a" stroke-width="8" fill="none" opacity=".85"/>
<!-- горящие валуны -->
<g>
  <ellipse cx="180" cy="640" rx="30" ry="18" fill="#2a1210"/>
  <ellipse cx="180" cy="633" rx="18" ry="10" fill="#f97316" opacity=".85"/>
  <ellipse cx="1240" cy="660" rx="36" ry="20" fill="#2a1210"/>
  <ellipse cx="1240" cy="652" rx="22" ry="11" fill="#fbbf24" opacity=".8"/>
</g>
</svg>`
};
