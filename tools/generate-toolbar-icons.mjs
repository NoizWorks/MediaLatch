import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SOURCE_SVG = path.join(ROOT, 'icons/toolbar-source.svg');
const SUBSAMPLES = 16; // 256 coverage samples per pixel.
const THEMES = ['violet', 'blue', 'dark', 'light', 'red', 'sakura'];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  const cand = [Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride)];
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    let bestFilter = 0, bestScore = Infinity;
    for (let f = 0; f < 5; f++) {
      let score = 0;
      const dst = cand[f];
      for (let i = 0; i < stride; i++) {
        const x = rgba[rowOff + i];
        const a = i >= 4 ? rgba[rowOff + i - 4] : 0;
        const b = y > 0 ? rgba[prevOff + i] : 0;
        const c = (y > 0 && i >= 4) ? rgba[prevOff + i - 4] : 0;
        const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? ((a + b) >> 1) : paeth(a, b, c);
        const v = (x - pred) & 0xff;
        dst[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) { bestScore = score; bestFilter = f; }
    }
    const outOff = y * (stride + 1);
    raw[outOff] = bestFilter;
    cand[bestFilter].copy(raw, outOff + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

export function decodePng(buf) {
  let pos = 8, width = 0, height = 0, colorType = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9]; }
    else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const rgba = Buffer.alloc(width * height * 4);
  const prev = Buffer.alloc(stride), cur = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i];
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? ((a + b) >> 1) : paeth(a, b, c);
      cur[i] = (x + pred) & 0xff;
    }
    cur.copy(prev);
    for (let x = 0; x < width; x++) {
      const si = x * bpp, di = (y * width + x) * 4;
      rgba[di] = cur[si]; rgba[di + 1] = cur[si + 1]; rgba[di + 2] = cur[si + 2];
      rgba[di + 3] = bpp === 4 ? cur[si + 3] : 255;
    }
  }
  return { width, height, rgba };
}

function parseHex(hex) {
  const h = hex.replace('#', '').trim();
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function parseAttrs(tag) {
  const attrs = {};
  const pattern=/([a-zA-Z0-9_-]+)="([^"]*)"/g;
  for (const m of tag.matchAll(pattern)) {
    if(Object.hasOwn(attrs,m[1]))throw Error('Duplicate toolbar SVG attribute');
    attrs[m[1]] = m[2];
  }
  if(tag.replace(pattern,'').trim())throw Error('Unsupported toolbar SVG attribute syntax');
  return attrs;
}

// shortcut: only local rounded-rect/straight-stroke masters are supported; use a full SVG renderer for other geometry.
export function parsePathSegments(d) {
  const pattern = /[MLHVZz]|[-+]?(?:\d+\.?\d*|\.\d+)/g;
  if (d.replace(pattern, '').replace(/[\s,]/g, '')) throw new Error('Unsupported SVG path syntax in toolbar-source.svg');
  const tokens = d.match(pattern) || [];
  const segs = [];
  let i = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0;
  const number = () => {
    const token = tokens[i++];
    if (token === undefined || !Number.isFinite(Number(token))) throw new Error('Missing SVG path coordinate in toolbar-source.svg');
    return Number(token);
  };
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) cmd = tokens[i++];
    if (cmd === 'M') { cx = number(); cy = number(); sx = cx; sy = cy; cmd = 'L'; }
    else if (cmd === 'L') { const nx = number(), ny = number(); segs.push([cx, cy,nx, ny]); cx = nx; cy = ny; }
    else if (cmd === 'H') { const nx = number(); segs.push([cx, cy, nx, cy]); cx = nx; }
    else if (cmd === 'V') { const ny = number(); segs.push([cx, cy, cx, ny]); cy = ny; }
    else if (cmd === 'Z' || cmd === 'z') { segs.push([cx, cy, sx, sy]); cx = sx; cy = sy; cmd = ''; }
    else throw new Error(`Unsupported SVG path command in toolbar-source.svg: ${cmd}`);
  }
  return segs;
}

export function loadToolbarSource(svgPath = SOURCE_SVG) {
  return parseToolbarSource(fs.readFileSync(svgPath, 'utf8'));
}

export function parseToolbarSource(xml) {
  const check = (ok) => { if (!ok) throw Error('Unsupported or invalid toolbar SVG master'); };
  const finite = (...values) => values.every(Number.isFinite);
  const only=(attrs,keys)=>check(Object.keys(attrs).every(key=>keys.includes(key)));
  const themes = {};
  for (const m of xml.matchAll(/<linearGradient\b([^>]*)>([\s\S]*?)<\/linearGradient>/g)) {
    const attrs = parseAttrs(m[1]);
    if (!attrs.id?.startsWith('theme-')) continue;
    only(attrs,['id','x1','y1','x2','y2','data-bezel-16','data-bezel-32']);
    check(!attrs.transform && attrs.x1==='0%' && attrs.y1==='0%' && attrs.x2==='100%' && attrs.y2==='100%' && !attrs.gradientTransform && !attrs.gradientUnits);
    const name = attrs.id.slice('theme-'.length);
    check(!themes[name] && !m[2].replace(/<stop\b[^>]*\/>/g,'').trim());
    const stops = [...m[2].matchAll(/<stop\b([^/>]*)\/?>/g)].map(sm => {
      const sa = parseAttrs(sm[1]);
      only(sa,['offset','stop-color']);
      check(typeof sa.offset==='string' && /^#[a-f\d]{6}$/i.test(sa['stop-color']));
      const off = sa.offset.endsWith('%') ? Number(sa.offset.slice(0, -1)) / 100 : Number(sa.offset);
      check(Number.isFinite(off) && off>=0 && off<=1);
      return { offset: off, rgb: parseHex(sa['stop-color']) };
    }).sort((a, b) => a.offset - b.offset);
    themes[name] = {
      stops,
      bezelOpacity: { 32: Number(attrs['data-bezel-32'] ?? 0.22), 16: Number(attrs['data-bezel-16'] ?? 0.18) }
    };
    check(stops.length>=2 && stops[0].offset===0 && stops.at(-1).offset===1 && stops.every((stop,i)=>!i||stop.offset>stops[i-1].offset));
    check(Object.values(themes[name].bezelOpacity).every(v=>Number.isFinite(v)&&v>=0&&v<=1));
  }
  const masters = {};
  for (const m of xml.matchAll(/<g\b([^>]*\bid="master-(16|32)"[^>]*)>([\s\S]*?)<\/g>/g)) {
    const size = Number(m[2]);
    const attrs=parseAttrs(m[1]);only(attrs,['id','data-size']);
    check(!masters[size] && Number(attrs['data-size'])===size);
    // The local master grammar is flat, self-closing rects and straight paths only.
    check(!m[3].replace(/<(?:rect|path)\b[^>]*\/>/g,'').trim());
    let base = null, bezel = null;
    const glyphPaths = [];
    for (const rm of m[3].matchAll(/<rect\b([^/>]*)\/?>/g)) {
      const ra = parseAttrs(rm[1]);
      only(ra,ra['data-layer']==='base'?['data-layer','x','y','width','height','rx']:['data-layer','x','y','width','height','rx','fill','stroke','stroke-width']);
      const rect = { x: Number(ra.x || 0), y: Number(ra.y || 0), w: Number(ra.width), h: Number(ra.height), rx: Number(ra.rx || 0), sw: Number(ra['stroke-width'] || 0) };
      check(!ra.transform && !ra.ry && finite(...Object.values(rect)) && rect.w>0 && rect.h>0 && rect.rx>=0 && rect.rx<=Math.min(rect.w,rect.h)/2 && rect.sw>=0);
      if (ra['data-layer'] === 'base') {check(!base);base = rect;}
      else if (ra['data-layer'] === 'bezel') {check(!bezel && rect.sw>0 && ra.stroke==='#ffffff' && ra.fill==='none');bezel = rect;}
      else check(false);
    }
    for (const pm of m[3].matchAll(/<path\b([^/>]*)\/?>/g)) {
      const pa = parseAttrs(pm[1]);
      only(pa,['data-layer','d','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin']);
      check(pa['data-layer']==='glyph' && !pa.transform && pa.fill==='none' && pa.stroke==='#ffffff' && pa['stroke-linecap']==='round' && pa['stroke-linejoin']==='round');
      const segments=parsePathSegments(pa.d || ''),sw=Number(pa['stroke-width']);
      check(segments.length>0 && Number.isFinite(sw) && sw>0);
      glyphPaths.push({segments,sw});
    }
    check(base && bezel && glyphPaths.length>0);
    masters[size] = { size, base, bezel, glyphPaths };
  }
  check(masters[16] && masters[32] && THEMES.every(name=>themes[name]));
  return { themes, masters };
}

function sdRoundBox(px, py, x, y, w, h, rx) {
  const hw = w * 0.5, hh = h * 0.5;
  const qx = Math.abs(px - (x + hw)) - (hw - rx);
  const qy = Math.abs(py - (y + hh)) - (hh - rx);
  const ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0;
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - rx;
}

function distToSegSq(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const wx = px - ax, wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq)) : 0;
  const dx = wx - t * vx, dy = wy - t * vy;
  return dx * dx + dy * dy;
}

function sampleGradient(stops, t) {
  if (t <= stops[0].offset) return stops[0].rgb;
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i].offset) {
      const a = stops[i - 1], b = stops[i];
      const u = (t - a.offset) / (b.offset - a.offset);
      return [
        a.rgb[0] + (b.rgb[0] - a.rgb[0]) * u,
        a.rgb[1] + (b.rgb[1] - a.rgb[1]) * u,
        a.rgb[2] + (b.rgb[2] - a.rgb[2]) * u
      ];
    }
  }
  return stops.at(-1).rgb;
}

export function renderIcon(master, theme, size) {
  const rgba = Buffer.alloc(size * size * 4);
  const { base, bezel, glyphPaths } = master;
  const scale = master.size / size;
  const bezelOp = theme.bezelOpacity[master.size] ?? 0;
  const bezelHalf = bezel ? bezel.sw * 0.5 : 0;
  const totalSamples = SUBSAMPLES * SUBSAMPLES;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let sumR = 0, sumG = 0, sumB = 0, inside = 0;
      for (let syi = 0; syi < SUBSAMPLES; syi++) {
        const sy = (py + (syi + 0.5) / SUBSAMPLES) * scale;
        for (let sxi = 0; sxi < SUBSAMPLES; sxi++) {
          const sx = (px + (sxi + 0.5) / SUBSAMPLES) * scale;
          if (sdRoundBox(sx, sy, base.x, base.y, base.w, base.h, base.rx) > 0) continue;
          inside++;
          const t = Math.max(0, Math.min(1, (sx + sy) / (2 * master.size)));
          let [cr, cg, cb] = sampleGradient(theme.stops, t);
          if (bezel && bezelOp > 0) {
            const db = Math.abs(sdRoundBox(sx, sy, bezel.x, bezel.y, bezel.w, bezel.h, bezel.rx));
            if (db <= bezelHalf) {
              cr += (255 - cr) * bezelOp;
              cg += (255 - cg) * bezelOp;
              cb += (255 - cb) * bezelOp;
            }
          }
          let hitGlyph = false;
          for (const gp of glyphPaths) {
            const rSq = (gp.sw * 0.5) * (gp.sw * 0.5);
            for (const [ax, ay, bx, by] of gp.segments) {
              if (distToSegSq(sx, sy, ax, ay, bx, by) <= rSq) { hitGlyph = true; break; }
            }
            if (hitGlyph) break;
          }
          if (hitGlyph) { cr = 255; cg = 255; cb = 255; }
          sumR += cr; sumG += cg; sumB += cb;
        }
      }
      const di = (py * size + px) * 4;
      const alpha = Math.round((inside * 255) / totalSamples);
      if (alpha > 0) {
        rgba[di] = Math.round(sumR / inside);
        rgba[di + 1] = Math.round(sumG / inside);
        rgba[di + 2] = Math.round(sumB / inside);
        rgba[di + 3] = alpha;
      }
    }
  }
  return rgba;
}

const FONT_5X7 = {
  ' ': [0,0,0,0,0,0,0], '-': [0,0,0,31,0,0,0], '.': [0,0,0,0,0,12,12], ':': [0,12,12,0,12,12,0], '/': [1,2,4,8,16,0,0],
  '0': [14,17,19,21,25,17,14], '1': [4,12,4,4,4,4,14], '2': [14,17,1,6,8,16,31], '3': [31,2,4,6,1,17,14],
  '4': [2,6,10,18,31,2,2], '5': [31,16,30,1,1,17,14], '6': [6,8,16,30,17,17,14], '7': [31,1,2,4,8,8,8],
  '8': [14,17,17,14,17,17,14], '9': [14,17,17,15,1,2,12],
  'A': [14,17,17,31,17,17,17], 'B': [30,17,17,30,17,17,30], 'C': [14,17,16,16,16,17,14], 'D': [30,17,17,17,17,17,30],
  'E': [31,16,16,30,16,16,31], 'F': [31,16,16,30,16,16,16], 'G': [14,17,16,23,17,17,15], 'H': [17,17,17,31,17,17,17],
  'I': [14,4,4,4,4,4,14], 'K': [17,18,20,24,20,18,17], 'L': [16,16,16,16,16,16,31], 'M': [17,27,21,21,17,17,17],
  'N': [17,25,21,19,17,17,17], 'O': [14,17,17,17,17,17,14], 'P': [30,17,17,30,16,16,16], 'R': [30,17,17,30,20,18,17],
  'S': [15,16,16,14,1,1,30], 'T': [31,4,4,4,4,4,4], 'U': [17,17,17,17,17,17,14], 'V': [17,17,17,17,17,10,4],
  'W': [17,17,17,21,21,27,17], 'X': [17,17,10,4,10,17,17]
};

function createCanvas(w, h, bg) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { rgba[i * 4] = bg[0]; rgba[i * 4 + 1] = bg[1]; rgba[i * 4 + 2] = bg[2]; rgba[i * 4 + 3] = 255; }
  return {
    w, h, rgba,
    fillRect(x0, y0, rw, rh, rgb) {
      for (let y = Math.max(0, y0); y < Math.min(h, y0 + rh); y++) {
        for (let x = Math.max(0, x0); x < Math.min(w, x0 + rw); x++) {
          const di = (y * w + x) * 4;
          rgba[di] = rgb[0]; rgba[di + 1] = rgb[1]; rgba[di + 2] = rgb[2]; rgba[di + 3] = 255;
        }
      }
    },
    blitScaled(icon, dx, dy, scale) {
      for (let iy = 0; iy < icon.height; iy++) {
        for (let ix = 0; ix < icon.width; ix++) {
          const si = (iy * icon.width + ix) * 4;
          const a = icon.rgba[si + 3] / 255;
          if (a <= 0) continue;
          const sr = icon.rgba[si], sg = icon.rgba[si + 1], sb = icon.rgba[si + 2];
          for (let sy = 0; sy < scale; sy++) {
            const ty = dy + iy * scale + sy;
            if (ty < 0 || ty >= h) continue;
            for (let sx = 0; sx < scale; sx++) {
              const tx = dx + ix * scale + sx;
              if (tx < 0 || tx >= w) continue;
              const di = (ty * w + tx) * 4;
              rgba[di] = Math.round(sr * a + rgba[di] * (1 - a));
              rgba[di + 1] = Math.round(sg * a + rgba[di + 1] * (1 - a));
              rgba[di + 2] = Math.round(sb * a + rgba[di + 2] * (1 - a));
            }
          }
        }
      }
    },
    drawText(text, x0, y0, rgb, scale = 1) {
      const s = text.toUpperCase();
      for (let ci = 0; ci < s.length; ci++) {
        const rows = FONT_5X7[s[ci]] || FONT_5X7[' '];
        for (let r = 0; r < 7; r++) {
          for (let c = 0; c < 5; c++) {
            if ((rows[r] >> (4 - c)) & 1) this.fillRect(x0 + (ci * 6 + c) * scale, y0 + r * scale, scale, scale, rgb);
          }
        }
      }
    }
  };
}

function buildContactSheet(outPath, beforeDir) {
  const themes = THEMES;
  const bgs = [
    { label: 'LIGHT BAR #FFFFFF', rgb: [255, 255, 255], text: [35, 35, 45] },
    { label: 'CHROME LIGHT #DEE1E6', rgb: [222, 225, 230], text: [35, 35, 45] },
    { label: 'CHROME DARK #202124', rgb: [32, 33, 36], text: [228, 228, 235] },
    { label: 'OBSIDIAN #09090B', rgb: [9, 9, 11], text: [228, 228, 235] }
  ];
  const colW = 336, pad = 20, headerH = 54, rowH = 276;
  const W = pad * 2 + colW * bgs.length;
  const H = headerH + rowH * themes.length + pad;
  const c = createCanvas(W, H, [18, 16, 24]);
  c.drawText('MEDIALATCH REFS222-A TOOLBAR ICONS  16PX + 32PX  1X / 2X / 4X  NEW VS OLD', pad, 16, [240, 236, 248], 2);
  for (let bi = 0; bi < bgs.length; bi++) {
    const bx = pad + bi * colW;
    c.fillRect(bx, headerH - 4, colW - 12, rowH * themes.length - 8, bgs[bi].rgb);
    c.drawText(bgs[bi].label, bx + 12, headerH + 6, bgs[bi].text, 1);
  }
  for (let ti = 0; ti < themes.length; ti++) {
    const theme = themes[ti];
    const prefix = theme === 'violet' ? '' : `${theme}-`;
    const i16 = decodePng(fs.readFileSync(path.join(ROOT, `icons/${prefix}16.png`)));
    const i32 = decodePng(fs.readFileSync(path.join(ROOT, `icons/${prefix}32.png`)));
    const b16 = beforeDir && fs.existsSync(path.join(beforeDir, `icons/${prefix}16.png`))
      ? decodePng(fs.readFileSync(path.join(beforeDir, `icons/${prefix}16.png`))) : null;
    const b32 = beforeDir && fs.existsSync(path.join(beforeDir, `icons/${prefix}32.png`))
      ? decodePng(fs.readFileSync(path.join(beforeDir, `icons/${prefix}32.png`))) : null;
    const ry = headerH + 24 + ti * rowH;
    for (let bi = 0; bi < bgs.length; bi++) {
      const bx = pad + bi * colW + 12;
      const ink = bgs[bi].text;
      c.drawText(`${theme} 16px: 1x  2x    4x          old 1x/4x`, bx, ry, ink, 1);
      c.blitScaled(i16, bx, ry + 14, 1);
      c.blitScaled(i16, bx + 28, ry + 14, 2);
      c.blitScaled(i16, bx + 72, ry + 14, 4);
      if (b16) {
        c.blitScaled(b16, bx + 162, ry + 14, 1);
        c.blitScaled(b16, bx + 190, ry + 14, 4);
      }
      const ry32 = ry + 92;
      c.drawText(`${theme} 32px: 1x     2x          4x`, bx, ry32, ink, 1);
      c.blitScaled(i32, bx, ry32 + 14, 1);
      c.blitScaled(i32, bx + 44, ry32 + 14, 2);
      c.blitScaled(i32, bx + 120, ry32 + 14, 4);
      if (b32) {
        c.drawText('OLD 1X', bx, ry32 + 60, ink, 1);
        c.blitScaled(b32, bx, ry32 + 72, 1);
      }
    }
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, encodePng(W, H, c.rgba));
}

function main() {
  const { themes, masters } = loadToolbarSource();
  const written = [];
  for (const name of THEMES) {
    const theme = themes[name];
    if (!theme) throw new Error(`Missing theme-${name} in toolbar-source.svg`);
    for (const size of name==='sakura'?[16,32,48]:[16,32]) {
      const rgba = renderIcon(masters[Math.min(size,32)], theme, size);
      const png = encodePng(size, size, rgba);
      const rel = `icons/${name === 'violet' ? '' : `${name}-`}${size}.png`;
      fs.writeFileSync(path.join(ROOT, rel), png);
      const sha256 = crypto.createHash('sha256').update(png).digest('hex');
      written.push({ path: rel, bytes: png.length, sha256 });
    }
  }
  const args = process.argv.slice(2);
  const csIdx = args.indexOf('--contact-sheet');
  if (csIdx !== -1 && args[csIdx + 1]) {
    const bdIdx = args.indexOf('--before-dir');
    buildContactSheet(path.resolve(ROOT, args[csIdx + 1]), bdIdx !== -1 ? path.resolve(ROOT, args[bdIdx + 1]) : null);
  }
  for (const item of written) console.log(`${item.path}\t${item.bytes}B\t${item.sha256}`);
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) main();
