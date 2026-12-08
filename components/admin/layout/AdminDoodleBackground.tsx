/*
 * Fondo decorativo del panel de administración: dibujos lineales de
 * envíos (aviones, cajas, camión, pines, globo, rutas punteadas)
 * repetidos en mosaico y pintados con el color principal de cada
 * agencia, muy suaves. Es solo decoración: no recibe clics y los
 * lectores de pantalla lo ignoran.
 */

const DOODLE_PLANE =
  "M0 12 L20 11 L30 0 L35 1 L30 12 L42 13 L46 8 L49 9 L47 15 L49 21 L46 22 L42 17 L30 18 L35 29 L30 30 L20 19 L0 18 Z";

/** Luminancia relativa (0 = negro, 1 = blanco) para ajustar la intensidad. */
function luminance(hex: string) {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export default function AdminDoodleBackground({
  color,
  opacity,
}: {
  color: string;
  opacity?: number;
}) {
  // Los colores oscuros (azul marino, índigo) se notan mucho más que un dorado:
  // se bajan para que los dibujos nunca compitan con letras y números.
  const strokeOpacity = opacity ?? (/^#[0-9a-f]{3,6}$/i.test(color) && luminance(color) < 0.12 ? 0.13 : 0.2);
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="pointer-events-none fixed inset-0 -z-10 h-full w-full"
    >
      <defs>
        <pattern id="admin-doodles" width="320" height="230" patternUnits="userSpaceOnUse">
          <g
            fill="none"
            stroke={color}
            strokeOpacity={strokeOpacity}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path transform="translate(22,26) rotate(-18)" d={DOODLE_PLANE} />
            <path d="M70 70 C 110 40, 150 90, 190 60" strokeDasharray="3 6" />
            <path
              transform="translate(200,30)"
              d="M0 8 L14 0 L28 8 L28 24 L14 32 L0 24 Z M0 8 L14 16 L28 8 M14 16 L14 32 M7 4 L21 12"
            />
            <g transform="translate(255,95)">
              <path d="M10 0 C4 0 0 4.5 0 10 C0 17 10 26 10 26 C10 26 20 17 20 10 C20 4.5 16 0 10 0 Z" />
              <circle cx="10" cy="10" r="3.5" />
            </g>
            <g transform="translate(40,110)">
              <rect x="0" y="6" width="30" height="18" rx="2" />
              <path d="M30 12 L40 12 L46 19 L46 24 L30 24" />
              <circle cx="9" cy="26" r="3.5" />
              <circle cx="38" cy="26" r="3.5" />
            </g>
            <g transform="translate(130,120)">
              <circle cx="13" cy="13" r="13" />
              <ellipse cx="13" cy="13" rx="6" ry="13" />
              <path d="M0 13 L26 13 M3 6 L23 6 M3 20 L23 20" />
            </g>
            <path d="M175 150 C 200 175, 225 140, 250 170" strokeDasharray="3 6" />
            <g transform="translate(95,170)">
              <path d="M0 12 A 14 12 0 0 1 28 12 Z M0 12 L10 26 M28 12 L18 26 M14 12 L14 26" />
              <rect x="8" y="26" width="12" height="10" rx="1" />
            </g>
            <g transform="translate(205,190)">
              <circle cx="11" cy="11" r="11" />
              <path d="M6 11 L10 15 L16 7" />
            </g>
            <g transform="translate(15,185)">
              <rect x="0" y="0" width="22" height="28" rx="2" />
              <path d="M5 8 L17 8 M5 13 L17 13 M5 18 L13 18" />
            </g>
            <path transform="translate(280,170) rotate(20)" d={DOODLE_PLANE} />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#admin-doodles)" />
    </svg>
  );
}
