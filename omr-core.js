/* omr-core.js - pembaca lembar jawaban. Mendukung 2 template, dipilih otomatis dari bentuk 4 penanda pojok:
   'zip' = template ZipGrade (50 soal, A-E, ID 5 digit, lembar hampir persegi)
   'smp' = LJK Penilaian Sumatif SMP (50 soal, A-D, nomor 10 digit, lembar portrait, penanda biru)
   Fungsi murni: input gray (Uint8, w x h), output hasil bacaan. Tanpa DOM. */
(function (root) {
  const lat = (a, b, n) => Array.from({ length: n }, (_, i) => a + b * i); // kisi beraturan hasil regresi
  const MARK_T = 0.06;   // selisih kegelapan bubble vs bubble kosong di soal yang sama (pensil tipis ~0.1-0.2, hitam pekat >0.5)
  const MIN_ALIGN = 0.03; // kesejajaran minimum; di bawah ini hasil dianggap tidak valid (salah pojok)
  const MARK_T_ID = 0.10; // kolom ID sedikit lebih ketat dari jawaban (bercak dekat garis kotak ID), tapi cukup longgar untuk pensil tipis
  const ID_STRONG = 0.20; // isian ID di bawah ini dianggap samar => hasil diberi tanda supaya dicek guru
  const DOUBLE_R = 0.6;  // pilihan kedua >= 60% pilihan teratas => ganda

  // ================= Template ZipGrade =================
  const XL = lat(70.72, 35.83, 10);
  const XR = lat(465.11, 34.929, 10);
  const G = [lat(145.16, 40.4, 5), lat(401.42, 39.37, 5), lat(650.32, 39.3, 5)];
  const zipQ = (k) => {
    let x, ys;
    if (k <= 10) { x = XL[10 - k]; ys = G[0]; }
    else if (k <= 20) { x = XR[20 - k]; ys = G[1]; }
    else if (k <= 30) { x = XL[30 - k]; ys = G[1]; }
    else if (k <= 40) { x = XR[40 - k]; ys = G[2]; }
    else { x = XL[50 - k]; ys = G[2]; }
    return ys.map((y) => [x, y]);
  };
  const idX = (d) => XR[(10 - d) % 10];
  const ZIP = {
    name: 'zip', W: 940, H: 900, R: 18, nopt: 5, idLen: 5, cr: 18 * 0.45, rd: 18 * 0.6,
    ringR: [16.5], ringN: 16, gapR: 22,
    qPts: zipQ,
    idPts: (p) => Array.from({ length: 10 }, (_, d) => [idX(d), G[0][p]]), // digit d di kolom p
    idNb: (c) => { const pi = (10 - c) % 10; return [pi - 1, pi + 1].filter((j) => j >= 0 && j < 10).map((j) => (10 - j) % 10); } // indeks digit yang bertetangga fisik
  };

  // ================= Template LJK SMP (portrait, penanda biru) =================
  // Koordinat kanonik = piksel scan bersih setelah diluruskan oleh 4 penanda pojok (kiri-atas = 0,0).
  const SMP_COLX = [78.43, 279.91, 481.86, 683.82, 879.95];   // x bubble A tiap kolom soal (10 soal per kolom)
  const SMP_PITCH = [27.66, 27.86, 27.87, 27.79, 27.98];       // jarak antar pilihan A-D
  const SMP_ROWY = lat(1101.69, 34.845, 5).concat(lat(1303.29, 34.941, 5)); // 10 baris: 5 atas + 5 bawah
  const smpQ = (k) => {
    const c = Math.floor((k - 1) / 10), r = (k - 1) % 10;
    return [0, 1, 2, 3].map((o) => [SMP_COLX[c] + SMP_PITCH[c] * o, SMP_ROWY[r]]);
  };
  const SMP_IDX = lat(557.01, 23.608, 10), SMP_IDY = lat(337.39, 28.479, 10); // kolom NOMOR (10 digit), baris = angka 0-9
  const SMP = {
    name: 'smp', W: 1016, H: 1485.1, R: 10.6, nopt: 4, idLen: 10, cr: 10.6 * 0.72, rd: 10.6 * 0.6,
    markT: 0.10, ringR: [9.2, 10.4, 11.6], ringN: 12, gapR: 17, ink: { ans: [0.967, 0.924, 1, 0.957], id: [0.944, 1, 0.944, 0.98, 0.947, 0.953, 0.916, 0.953, 0.888, 0.868] },
    qPts: smpQ,
    idPts: (p) => Array.from({ length: 10 }, (_, d) => [SMP_IDX[p], SMP_IDY[d]]),
    idNb: (c) => [c - 1, c + 1].filter((j) => j >= 0 && j < 10) // tetangga fisik = angka di atas/bawah
  };
  const TPLS = { zip: ZIP, smp: SMP };
  const tplOf = (t) => (typeof t === 'string' ? TPLS[t] : t) || ZIP;
  const qPts = (k, t) => tplOf(t).qPts(k);
  // kompatibilitas lama: x tetap + daftar y (hanya template zip)
  const qPos = (k) => { const p = ZIP.qPts(k); return { x: p[0][0], ys: p.map((q) => q[1]) }; };

  // ---- cari penanda hitam persegi ----
  // Buffer dipakai ulang antar frame supaya kamera live tidak alokasi memori besar tiap frame.
  let BUF = { n: 0, ii: null, dark: null, stack: null, pix: null };
  function buffers(w, h) {
    if (BUF.n !== w * h) BUF = { n: w * h, ii: new Uint32Array((w + 1) * (h + 1)), dark: new Uint8Array(w * h), stack: new Int32Array(w * h), pix: new Int32Array(w * h) };
    return BUF;
  }
  const CORNER_MIN = 0.60; // minimal isi 4 sudut kotak pembatas (kotak asli >=0.64 di foto uji, bubble bulat terisi <=0.53)
  const NCAND = 14;       // kandidat penanda yang dipertimbangkan (dulu hanya 6 => pojok asli bisa terbuang)
  const MAX_RATIO = 1.22; // template zip: rasio sisi lembar (maks/min) yang wajar (asli ~1.04-1.1)
  const SMP_RATIO = [1.30, 1.68]; // template smp: portrait, asli ~1.46 (lebih lebar dari ini = lembar bukan keduanya)
  const SMP_MIN = 1.27;  // rasio di atas ini dipakai sebagai penanda template smp

  function squares(gray, w, h) {
    // jendela adaptif harus JAUH lebih besar dari kotak penanda (kotak ~2.5% sisi pendek); kalau sebanding, bagian dalam kotak dianggap 'terang' dan kotak jadi bolong => tak terdeteksi di foto resolusi tinggi
    const win = Math.max(15, Math.round(Math.min(w, h) / 20)) | 1, hw = win >> 1;
    const { ii, dark, stack, pix } = buffers(w, h);
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += gray[y * w + x];
        ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + row;
      }
    }
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - hw), y1 = Math.min(h, y + hw + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - hw), x1 = Math.min(w, x + hw + 1);
        const s = ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0];
        dark[y * w + x] = gray[y * w + x] < s / ((x1 - x0) * (y1 - y0)) - 14 ? 1 : 0;
      }
    }
    const sq = [], maxSide = Math.max(w, h) * 0.05;
    for (let i = 0; i < w * h; i++) {
      if (!dark[i]) continue;
      let sp = 0, n = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
      stack[sp++] = i; dark[i] = 0;
      while (sp) {
        const p = stack[--sp], px = p % w, py = (p / w) | 0;
        pix[n++] = p; sx += px; sy += py;
        if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
        if (px > 0 && dark[p - 1]) { dark[p - 1] = 0; stack[sp++] = p - 1; }
        if (px < w - 1 && dark[p + 1]) { dark[p + 1] = 0; stack[sp++] = p + 1; }
        if (py > 0 && dark[p - w]) { dark[p - w] = 0; stack[sp++] = p - w; }
        if (py < h - 1 && dark[p + w]) { dark[p + w] = 0; stack[sp++] = p + w; }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (bw < 6 || bh < 6 || bw > maxSide || bh > maxSide) continue;
      if (n / (bw * bh) < 0.78 || bw / bh < 0.6 || bw / bh > 1.7) continue;
      // Uji sudut: kotak asli mengisi penuh 4 sudut kotak pembatasnya, sedangkan bubble terisi (bulat) kosong di sudut.
      // Kepadatan saja tak cukup (bubble hitam ~0.80-0.88 vs kotak ~0.87-0.98) sehingga bubble bisa salah dikira penanda.
      let cc = 0;
      const cu = bw * 0.28, cv = bh * 0.28;
      for (let k = 0; k < n; k++) {
        const q = pix[k], u = (q % w) - x0, v = ((q / w) | 0) - y0;
        if ((u < cu || u >= bw - cu) && (v < cv || v >= bh - cv)) cc++;
      }
      if (cc / (4 * cu * cv) < CORNER_MIN) continue;
      sq.push({ x: sx / n, y: sy / n, n });
    }
    sq.sort((a, b) => b.n - a.n);
    return sq.slice(0, NCAND);
  }

  // urutkan 4 titik searah jarum jam mulai dari kiri-atas
  function order4(p) {
    const cx = p.reduce((a, b) => a + b.x, 0) / 4, cy = p.reduce((a, b) => a + b.y, 0) / 4;
    const o = p.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
    let k = 0; for (let i = 1; i < 4; i++) if (o[i].x + o[i].y < o[k].x + o[k].y) k = i;
    return [0, 1, 2, 3].map((i) => o[(i + k) % 4]);
  }
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function area(q) { let a = 0; for (let i = 0; i < 4; i++) { const p = q[i], r = q[(i + 1) % 4]; a += p.x * r.y - r.x * p.y; } return Math.abs(a) / 2; }
  // bentuk 4 titik wajar sebagai pojok lembar? (cembung, tidak gepeng, rasio sisi masuk akal)
  function shapeOK(q) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (!cr || (sign && Math.sign(cr) !== sign)) return false;
      sign = Math.sign(cr);
    }
    const t = dist(q[0], q[1]), r = dist(q[1], q[2]), b = dist(q[2], q[3]), l = dist(q[3], q[0]);
    const hz = (t + b) / 2, vt = (r + l) / 2;
    if (Math.max(t, b) / Math.min(t, b) > 1.5 || Math.max(l, r) / Math.min(l, r) > 1.5) return false;
    const rt = Math.max(hz, vt) / Math.min(hz, vt);
    return rt <= MAX_RATIO || (rt >= SMP_RATIO[0] && rt <= SMP_RATIO[1]);
  }
  // template ditentukan dari bentuk 4 pojok: hampir persegi = zip, portrait = smp
  function tplFromQuad(q) {
    const hz = (dist(q[0], q[1]) + dist(q[2], q[3])) / 2, vt = (dist(q[1], q[2]) + dist(q[3], q[0])) / 2;
    return Math.max(hz, vt) / Math.min(hz, vt) >= SMP_MIN ? SMP : ZIP;
  }

  // Cari 4 pojok terbaik: kombinasi 4 penanda yang bentuknya valid dengan luas terbesar.
  // Kalau pojok asli tak terdeteksi, tidak ada kombinasi valid => lempar error (jangan menebak).
  function findMarkers(gray, w, h) {
    const c = squares(gray, w, h);
    if (c.length < 4) throw new Error('Penanda tidak ketemu (' + c.length + ' dari 4). Foto lebih tegak/terang, pastikan seluruh lembar masuk.');
    let best = null, bestA = 0;
    for (let a = 0; a < c.length; a++) for (let b = a + 1; b < c.length; b++) for (let d = b + 1; d < c.length; d++) for (let e = d + 1; e < c.length; e++) {
      const ns = [c[a].n, c[b].n, c[d].n, c[e].n];
      if (Math.max(...ns) / Math.min(...ns) >= 3) continue;
      const q = order4([c[a], c[b], c[d], c[e]]);
      if (!shapeOK(q)) continue;
      const ar = area(q);
      if (ar > bestA) { bestA = ar; best = q; }
    }
    if (!best) throw new Error('4 pojok lembar belum lengkap terlihat. Mundurkan kamera sedikit, luruskan, pastikan 4 kotak penanda di pojok masuk layar.');
    return best;
  }

  // ---- homografi kanonik -> citra ----
  function homography(src, T) {
    const dst = [[0, 0], [T.W, 0], [T.W, T.H], [0, T.H]];
    const A = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = dst[i], u = src[i].x, v = src[i].y;
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
      }
    }
    return A.map((r, i) => r[8] / r[i]).concat(1);
  }
  const map = (Hm, x, y) => {
    const d = Hm[6] * x + Hm[7] * y + 1;
    return [(Hm[0] * x + Hm[1] * y + Hm[2]) / d, (Hm[3] * x + Hm[4] * y + Hm[5]) / d];
  };
  function sample(gray, w, h, u, v) {
    if (u < 0 || v < 0 || u >= w - 1 || v >= h - 1) return 255;
    const x = u | 0, y = v | 0, fx = u - x, fy = v - y, i = y * w + x;
    return gray[i] * (1 - fx) * (1 - fy) + gray[i + 1] * fx * (1 - fy) + gray[i + w] * (1 - fx) * fy + gray[i + w + 1] * fx * fy;
  }
  function disk(gray, w, h, Hm, cx, cy, rad) {
    let s = 0, n = 0; const st = rad / 3;
    for (let dy = -rad; dy <= rad + 1e-6; dy += st)
      for (let dx = -rad; dx <= rad + 1e-6; dx += st) {
        if (dx * dx + dy * dy > rad * rad) continue;
        const [u, v] = map(Hm, cx + dx, cy + dy);
        s += sample(gray, w, h, u, v); n++;
      }
    return s / n;
  }
  // cincin garis bubble: rata-rata beberapa jari-jari supaya tahan geser 1 piksel
  function ring(gray, w, h, Hm, cx, cy, T) {
    let s = 0, n = 0;
    for (const rr of T.ringR) for (let a = 0; a < T.ringN; a++) {
      const t = (a / T.ringN) * 2 * Math.PI, [u, v] = map(Hm, cx + rr * Math.cos(t), cy + rr * Math.sin(t));
      s += sample(gray, w, h, u, v); n++;
    }
    return s / n;
  }
  // kertas kosong di sela bubble (arah diagonal)
  function gap(gray, w, h, Hm, cx, cy, T) {
    let s = 0;
    for (let a = 0; a < 4; a++) {
      const t = Math.PI / 4 + a * Math.PI / 2, [u, v] = map(Hm, cx + T.gapR * Math.cos(t), cy + T.gapR * Math.sin(t));
      s += sample(gray, w, h, u, v);
    }
    return s / 4;
  }
  const allQ = (T) => { const o = []; for (let k = 1; k <= 50; k++) for (const p of T.qPts(k)) o.push(p); return o; };

  function pickOrientation(gray, w, h, quad, T) {
    let best = null;
    const pts = allQ(T);
    for (let r = 0; r < 4; r++) {
      const src = [0, 1, 2, 3].map((i) => quad[(i + r) % 4]);
      const Hm = homography(src, T);
      let sc = 0;
      for (const [x, y] of pts) sc += gap(gray, w, h, Hm, x, y, T) - ring(gray, w, h, Hm, x, y, T); // kontras cincin vs kertas, tak terpengaruh isian
      if (!best || sc / pts.length > best.score) best = { r, Hm, score: sc / pts.length };
    }
    return best;
  }

  function process(gray, w, h) {
    const quad = findMarkers(gray, w, h);
    const T = tplFromQuad(quad);
    const o = pickOrientation(gray, w, h, quad, T);
    const Hm = o.Hm, rd = T.rd, cr = T.cr;
    // paper: perkiraan terang kertas (hanya info, tidak dipakai menentukan isian)
    const centers = allQ(T).map(([x, y]) => disk(gray, w, h, Hm, x, y, rd)).sort((a, b) => a - b);
    const paper = centers[(centers.length * 0.7) | 0];
    // Isian dibaca RELATIF terhadap bubble lain di soal yang sama (bukan terhadap kertas global),
    // sehingga arsiran pensil tipis tetap terdeteksi dan bayangan/cahaya tak rata tidak ikut terhitung.
    // Tiap soal: pembanding = rata-rata 2 bubble paling terang (bubble kosong); gelap = (pembanding - bubble) / pembanding.
    const rawRow = (pts) => pts.map(([x, y]) => disk(gray, w, h, Hm, x, y, cr));
    const relRow = (m) => {
      const br = m.slice().sort((a, b) => b - a), base = (br[0] + br[1]) / 2;
      return m.map((v) => Math.max(0, (base - v) / base));
    };
    // Huruf/angka yang dicetak di dalam bubble punya jumlah tinta berbeda (B, 8 lebih pekat dari A, 1). Pada template smp bubble-nya kecil
    // sehingga selisih ini terbaca seperti isian tipis. Koreksi: tiap pilihan dibagi faktor tinta cetaknya (T.ink, diukur dari bubble kosong
    // pada scan bersih; konstanta, bukan dihitung per lembar, karena lembar yang isiannya seragam akan merusak estimasi per lembar).
    const inkFix = (rows, f) => (f ? rows.map((m) => m.map((v, o) => v / f[o])) : rows);
    const qRaw = [];
    for (let k = 1; k <= 50; k++) qRaw.push(rawRow(T.qPts(k)));
    const qFix = inkFix(qRaw, T.ink && T.ink.ans);
    const mt = T.markT || MARK_T;   // smp: bubble kosong maks ~0.07, isian pensil tipis tetap >0.15
    const answers = [], vals = [], flags = [];
    for (let k = 1; k <= 50; k++) {
      const v = relRow(qFix[k - 1]);
      const idx = v.map((d, i) => i).sort((a, b) => v[b] - v[a]);
      const top = v[idx[0]], sec = v[idx[1]];
      let a = 'ABCDE'[idx[0]], f = 'ok';
      if (top < mt) { a = '-'; f = 'kosong'; }
      else if (sec >= mt && sec >= DOUBLE_R * top) { a = '*'; f = 'ganda'; }
      answers.push(a); vals.push(v); flags.push(f);
    }
    let id = '', idWeak = false;
    const iRaw = []; for (let p = 0; p < T.idLen; p++) iRaw.push(rawRow(T.idPts(p)));
    const iFix = inkFix(iRaw, T.ink && T.ink.id);
    for (let p = 0; p < T.idLen; p++) {
      const m = iFix[p];
      const v = relRow(m);
      const idx = v.map((_, i) => i).sort((a, b) => v[b] - v[a]);
      let bad = v[idx[0]] < MARK_T_ID || v[idx[1]] >= MARK_T_ID && v[idx[1]] >= DOUBLE_R * v[idx[0]];
      if (!bad) {
        // kontras lokal: isian harus lebih gelap dari bubble tetangga terdekatnya (di kolom fisik),
        // supaya bayangan/gradasi cahaya di sepanjang baris ID tidak dibaca sebagai angka
        const c = idx[0], nb = T.idNb(c).map((j) => m[j]), b = Math.max(...nb);
        if ((b - m[c]) / b < MARK_T_ID) bad = true;
      }
      if (bad) id += '?';
      else { id += idx[0]; if (v[idx[0]] < ID_STRONG) idWeak = true; }
    }
    const align = o.score / paper; // kontras cincin bubble relatif terhadap kertas; ~0 bila grid tidak cocok
    return { tpl: T.name, nopt: T.nopt, answers, flags, vals, id, idWeak, Hm, rotation: o.r, orientScore: o.score, align, aligned: align >= MIN_ALIGN, paper, quad };
  }

  function quadOK(q, w, h) {
    return !!q && area(q) > 0.12 * w * h && shapeOK(q);
  }
  const api = { findMarkers, quadOK, process, qPos, qPts, map, TPLS, tplOf };
  if (typeof module !== 'undefined') module.exports = api; else root.OMR = api;
})(typeof self !== 'undefined' ? self : this);
