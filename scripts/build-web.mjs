// Prepara www/ (la cartella che Capacitor mette dentro l'app):
//   src/index.html      -> www/index.html
//   src/native-bridge.js -> www/native-bridge.js (impacchettato con esbuild)
//   Leaflet e font      -> www/vendor/ (cosi' l'app funziona anche offline)
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const www = join(root, 'www');
const nm = join(root, 'node_modules');

rmSync(www, { recursive: true, force: true });
mkdirSync(join(www, 'vendor/fonts'), { recursive: true });

cpSync(join(root, 'src/index.html'), join(www, 'index.html'));

await build({
  entryPoints: [join(root, 'src/native-bridge.js')],
  outfile: join(www, 'native-bridge.js'),
  bundle: true, format: 'iife', target: ['safari15', 'chrome100'], minify: true, legalComments: 'none',
});

// Leaflet (css, js, immagini dei marker)
cpSync(join(nm, 'leaflet/dist'), join(www, 'vendor/leaflet'), {
  recursive: true,
  filter: (src) => !src.endsWith('.map') && !src.includes('-src'),
});

// Font: Inter 400-800, Chakra Petch 500-700 (sottoinsiemi latin + latin-ext per gli accenti)
const fonts = [['Inter', 'inter', [400, 500, 600, 700, 800]], ['Chakra Petch', 'chakra-petch', [500, 600, 700]]];
let css = '';
for (const [family, pkg, weights] of fonts) {
  const dir = join(nm, '@fontsource', pkg, 'files');
  const files = readdirSync(dir);
  for (const w of weights) {
    for (const [subset, range] of [['latin-ext', 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'], ['latin', 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD']]) {
      const f = `${pkg}-${subset}-${w}-normal.woff2`;
      if (!files.includes(f)) continue;
      cpSync(join(dir, f), join(www, 'vendor/fonts', f));
      css += `@font-face{font-family:"${family}";font-style:normal;font-weight:${w};font-display:swap;src:url(${f}) format("woff2");unicode-range:${range};}\n`;
    }
  }
}
writeFileSync(join(www, 'vendor/fonts/fonts.css'), css);
console.log('www/ pronta');
