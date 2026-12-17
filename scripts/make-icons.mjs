// Genera le immagini sorgente per @capacitor/assets dal logo dell'app.
import sharp from 'sharp';
const grad = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffa53d"/><stop offset=".55" stop-color="#ff6b1a"/><stop offset="1" stop-color="#ff3b30"/></linearGradient></defs>`;
const bolt = (cx, cy, size) => { const s = size / 20; return `<path transform="translate(${cx - 12 * s} ${cy - 12 * s}) scale(${s})" d="m13 2-9 12h7l-1 8 10-12h-8l1-8Z" fill="#fff"/>`; };
const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${grad}${body}</svg>`);
const out = (buf, f) => sharp(buf).png().toFile('assets/' + f);
await out(svg(1024, 1024, `<rect width="1024" height="1024" fill="url(#g)"/>${bolt(512, 512, 560)}`), 'icon-only.png');
await out(svg(1024, 1024, bolt(512, 512, 400)), 'icon-foreground.png');
await out(svg(1024, 1024, `<rect width="1024" height="1024" fill="url(#g)"/>`), 'icon-background.png');
const splash = `<rect width="2732" height="2732" fill="#0a0a0c"/><rect x="1226" y="1226" width="280" height="280" rx="88" fill="url(#g)"/>${bolt(1366, 1366, 150)}`;
await out(svg(2732, 2732, splash), 'splash.png');
await out(svg(2732, 2732, splash), 'splash-dark.png');
console.log('ok');
