// Кодер AAC-LC (ISO/IEC 14496-3): 48 кГц, стерео, лише довгі вікна, змінний бітрейт (близько 200-260 кбіт/с).
// Навіщо власний: AAC у WebCodecs є не скрізь (Firefox, Chrome на Linux, Safari до 26 його не кодують), а ролик без звуку
// соцмережі рекомендують рідше. Тут один шлях для всіх браузерів і без сторонніх бібліотек.
// Коди Гафмана - таблиці стандарту: з пакета @ts-audio/aac 0.3.0 (MIT, © 2024 Open Web Foundation), куди вони потрапили з
// декодера PacketVideo AAC (Apache-2.0, © 1998-2009 PacketVideo); тут записані компактніше, самі коди не змінено.
const M = 1024, SR = 48000;
const SWB = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 88, 96, 108, 120, 132, 144, 160, 176, 196, 216, 240, 264, 292, 320, 352, 384, 416, 448, 480, 512, 544, 576, 608, 640, 672, 704, 736, 768, 800, 832, 864, 896, 928, 1024];
const BANDS = 43;                                       // до 768 · 23,4 Гц = 18 кГц
// [0] - масштабні множники, [1]…[11] - спектральні книги: довжини (по знаку в системі 36) і самі коди
const BOOKS = [
  ['iiiijjjjjjjjjjjjjjjijihhghggggffeeeeeeddcccbcbaaa99888766543144566778899aaabbbbccdddeegfgfijjjjjjjjjjjjjjjjjjjjjjjjjjjjjj', '5m94 5m92 5m93 5m91 b8j9 b8j5 b8j1 b8ja b8j2 b8j3 b8j4 b8jg b8jh b8jj b8ji b8jb b8jc b8jf b8jd 5m90 b8je 5m8z 2t4f 2t4g 1ek5 2t4e 1ek2 1ek3 1ek4 1ek1 p9y p9z cmx cmt cmv cmr cmu cmq 6bb 6b9 35l 35j 35i 1kp 35g 1ko s9 s7 s5 e0 dz 6y 6w 6u 3d 1m 1k q b 4 0 a c r 1l 1n 3c 3e 6v 6x dy e1 s4 s6 s8 1kl 1kk 1km 1kn 35h 35k 6b8 6ba 6bc cmw cms 1ek0 p9w 1ek6 p9x 5m8y b8ih b8ii b8ij b8ik b8il b8im b8ig b8ia b8ib b8ic b8id b8ie b8j6 b8in b8iv b8iw b8ix b8iy b8iz b8iu b8io b8ip b8iq b8ir b8is b8it b8if b8j0 b8j8 b8j7'],
  ['b9ba7ab9ba7a75797ab9b979b9b979757979757515757979757979b9b979b9ba7975797ab9ba79b9b', '1ko dt 1kt s5 2w s0 1kn do 1kl s1 36 s4 38 h 3a dn 30 s6 1ks dd 1kh ds 2p dy 1ki dm 1kr du 2x dp 3b n 33 di 2s dh 2v l 2q i 0 k 2t m 31 dl 2r dg 2z j 35 df 34 dv 1ku dj 1kj dr 2o dq 1kg de 1kq s3 2y dk 39 g 37 dw 32 s7 1km dc 1kp s2 2u dx 1kv dz 1kk'],
  ['979868989867656768978868979867656768656535656867656868979868879867646867979768979', 'dv 33 e5 6j z 6i dz 6g e2 6q 19 34 w 6 17 32 14 6h e1 2u 6w 6f r 6p dw 2z dx 6k 16 30 18 a 13 2v q 6t 10 8 v 9 0 7 t b 1c 6n s 2s u c 15 6r 1b 6o e4 35 du 6s x 6e 6v 2w e0 6m y 2t 1d 2 12 6l 11 2y e3 36 e6 2x 1a 6u e7 31 dy'],
  ['14845899a46966999a9ad99bbac46a67aaac57b67a99b9ad89cabc8af9bfdeg8ae9aeccfbcgabfccf', '0 9 6n b p 6o dn di s2 a 1h dr 1g 1j dl dp dj s3 dq rx 6be do du 1kp 1ko s8 35k 8 1k s6 1i 39 s1 rv rw 35g o 3a 1kk 1l 38 rz dv dw 1km dk ru 6bg 6q dt 35n s5 1kj 35o 6m s7 pa6 ds 1kl pa5 6bf cmy 1ekf 6p s0 cn0 dm ry cmz 35i 35m pa4 1ki 35h 1eke s4 1kn pa3 35j 35l pa2'],
  ['45854898b55854887a98b88abab45844888a44844787988a779a9a88b87abac87a779a9bbaca9bbab', '7 m 6u o 8 6n dr 6r 1ko p n 6l l 1 6a 6o 34 s0 dq 6p 1kq 6m 6c s2 1km rz 1kt 5 k 6q 9 4 6d 6s 6g s4 6 2 6f 3 0 2z 6b 2x dv 6j 6e s6 32 2y dw rw ds s9 6t 6k 1kr 6i 33 s7 1kp s3 35r 6h 31 s8 30 2w dx ry du 1kk 1kn s1 35q rx dt 1kl 1ku s5 1ks'],
  ['dcbbabbcdcba989abcca98789abb9854589ba8741478bb9854589bba98789abcba989abcdccbaabcd', '6bj 35j 1kk 1k8 s1 1ke 1kp 35k 6bh 35p 1kh rs dk 6o do ry 1ki 35m 35g rz du 6g 34 6k ds ru 1kj 1kb dn 6i q 8 p 6m dr 1kd s0 6q 37 b 0 a 35 6r 1k9 1kf dq 6n o 9 r 6j dl 1kc 1km rv dv 6l 36 6h dt rx 1kn 35i 1kg rt dp 6p dm rw 1ko 35l 6bg 35o 35h 1ka s3 s2 1kl 35n 6bi'],
  ['ba99999aba9877789a986666689976444679976444679976444679986666689a9877778aba99999ab', '1ku sd dt dn dw dm ds sc 1kt s6 dh 6i 30 35 2w 6o di s7 dv 6n 1e 13 14 12 1d 6j dz dk 33 1a 8 4 6 15 2z dq dr 36 19 2 0 3 1b 37 e2 dj 32 17 7 1 5 18 31 do e1 6m 1c 10 16 11 1f 6k du s8 dg 6l 2y 34 2x 38 6p sa 1kv s9 dy dp e0 dl dx sb 1ks'],
  ['136789ab346788996678899a778899aa8899aaab9899aabba99aabccbaaabbcc', '0 5 1j 38 6q dn rx 1kn 4 c 1h 35 6k 6m dq dx 1i 1g 36 6i 6p dl dv s5 37 34 6j 6o dt ds rw sa 6r 6l dk dr rz s1 s9 1kr dp 6n dm du s3 s8 1kp 1ks ry do dw s4 s7 1ko 35p 35q 1km s0 s2 s6 1kq 1kt 35o 35r'],
  ['5456789a434567785445677865566788766677898767788a97788899a888999a', 'e 5 g 1c 33 6p e2 se 3 0 4 i 18 2y 39 6w f 2 6 k 1a 2x 36 6t 1b h j 16 1e 30 6k 6y 35 17 19 1d 31 34 6q e1 6n 2w 1f 2z 32 6m 6x sc e0 38 37 6l 6o 6u dy e5 sd 6r 6s 6v dz e3 e4 sf'],
  ['13689aabbccdd3467889aaabcc667889aaabccc87899aabbbccd9899aabbbcccda99abbbcbccddb9abbbccccdddbaabbccddddddbaabbbccddedebabbccccddeeecbbcccdddeeefcbcccddddeeffdcccddddeeeef', '0 5 1j 6f da r2 rd 1jc 1jh 348 34t 6as 6b0 4 c 1h 36 6i 6l de r5 r7 rk 1js 34f 34l 1i 1g 35 6g 6k dd r3 rh rf 1jk 347 34k 350 6e 34 6h d9 df r6 rg 1jg 1je 1jy 34o 356 6aj db 6j d8 di r9 ri 1jf 1jx 1jw 34d 34y 353 6ap r4 dc dg ra 1j9 1jl 1jv 34i 1k0 34p 357 6ar 6ax 1j8 dh rb 1ja 1jj 1ju 34b 34q 34z 355 6au 6b7 6bb 1jn rc rl 1jo 1jt 34j 34u 6al 6ah 6aq 6ay 6b5 6ba 1jm r8 re 1jb 1jr 1k2 34e 34r 6ag 6b2 cmo 6b8 cmq 1k1 rj 1jd 1jq 34a 34g 351 352 6az 6b3 cmr cms cmt 34w 1ji 1jp 346 34h 34x 6ao 6aw 6b4 cmp cmw cmu pa4 354 1jz 349 34n 34s 6ak 6an 6b1 6b9 cmx cmz pa5 pa6 6av 34c 34m 34v 6am 6ai 6at 6b6 cmy cmv cn0 cn1 pa7'],
  ['6566789aaabbc5445677889aab64556678899aa65556778899aa76666778899aa8767778889aab9777788999aab988888999aabb98888899aaabba999999aaabbca9999aaaabbbcba9aaaaabbbbcbaaaaaabbcccc', 'y 8 t 12 2n 5v cv r4 rb rx 1kg 1km 35p 7 0 1 9 w 2c 2o 5x 64 d0 r1 ri 1k7 s 2 6 c u 14 2j 5p 61 cu d8 rd s1 11 b a d 10 2f 2p 5o 65 cs da r7 rr 2l x v z 13 2h 2s 60 67 cy de rh ry 5t 2d 15 2e 2g 2q 5q 68 6a d6 r8 rn 1kb cp 2m 2i 2k 2r 5m 62 cn cq dc rf rs 1kc df 5u 5n 5s 5z 63 cm d1 d4 qy re 1ka 1kh dd 5w 5r 5y 66 69 cw d2 r5 r9 s2 1ke 1kr rt ct co cr cx d3 db r3 rk rz 1k6 1ko 35m rv d9 cz d5 d7 r6 r0 rg ru 1kd 1kj 1kp 35l 1ki r2 dg qz rc ra rm rp 1k8 1kk 1kl 1kn 35n 1kq rw rj rl ro rq s0 1k9 1kf 35k 35q 35o 35r'],
  ['4567889aaabbcbcca54567788999aaaab8655677888999aaaa8766677888999aaaa8877778888999aaaa8877778889999aaaa898888888999aaaaa89888888999aaaaaa8a98899999aaaaaab8a9999999aaaaaabb8b999999aaaaababb8ba99a9aaaaabbbbb8baaaaaaaaaabbbbb9ba99aaaaaabbbbbb9baaaaaaaaabbbbbb9caaaaaaabbbbbbcc998888888888888895', '0 6 p 1p 4c 5i br pc qq rj 1k6 1kj 35n 1kc 35m 35q pa 5 1 8 k 1j 1u 42 4v b5 bp c5 pq qo pu r1 1jq 4u n 7 9 o 1l 1s 3y 4j 54 bd bw ch q9 pi qm qy 4d 1o l m q 1n 1w 41 4l 5a ba by c9 pt pd px r9 44 4a 1i 1k 1m 1t 3w 4b 4w 5f bi bv cc pr pb q1 r3 43 5b 1q 1r 1v 1x 4e 4n 55 b8 bm ca cj py pz qj r8 4f bk 3z 3x 40 48 4m 52 5g bj bz cf pl qn qc qx rr 4o c6 4r 4k 4q 4y 5e 5h bc bo c8 p8 pw qs qu rh rs 4t q7 b6 59 58 b2 bb be bn c1 p9 pk qf r7 r5 rf 1jx 50 ri bt bf bg bl bu bx c3 p7 qa qg r2 rl rk 1jm 1k5 53 1k3 cb bs bq c0 c2 c7 pn pm qi qd ra 1jr ro 1js 1ka 56 1k8 ps cd c4 p6 ck pe q2 q8 qk rb 1jo 1jw 1jv 1jp 1kg 5d 1kr qw pv ph pp q4 q6 qt rc rm rq 1k4 1k7 1k0 1k9 1kn b4 1ki pf ce cg pg pj q5 qr qp r6 1ju 1jt 1jz 1kb 1kk 1kq b9 1ko ql po q3 q0 qb qh r4 rn rp 1k2 1jy 1kd 1kh 1kp 1ks b7 35p rg qe qv r0 qz rd re 1jn 1k1 1ke 1kf 1kl 1km 35o 35r bh ci 51 4h 46 47 45 49 4g 4i 4s 4p 4x 4z 57 5c b3 4'],
].map(([l, c]) => ({ len: Uint8Array.from(l, (x) => parseInt(x, 36)), code: Uint32Array.from(c.split(' '), (x) => parseInt(x, 36)) }));
const LIMIT = [0, 1, 1, 2, 2, 4, 4, 7, 7, 12, 12, 8191];     // найбільше значення, яке вміє книга

export const AAC_CONFIG = new Uint8Array([0x11, 0x90]);      // AudioSpecificConfig: AAC-LC, 48 кГц, 2 канали
export const AAC_FRAME = M;

// --- MDCT через БПФ на 512 точок ---------------------------------------------------------------
const H = M / 2, REV = new Uint16Array(H), WR = new Float64Array(H / 2), WI = new Float64Array(H / 2), PR = new Float64Array(H), PI2 = new Float64Array(H), WIN = new Float64Array(M * 2);
for (let i = 0, bits = Math.log2(H); i < H; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); REV[i] = r; }
for (let i = 0; i < H / 2; i++) { WR[i] = Math.cos((2 * Math.PI * i) / H); WI[i] = -Math.sin((2 * Math.PI * i) / H); }
for (let i = 0; i < H; i++) { const a = (-Math.PI * (8 * i + 1)) / (8 * M); PR[i] = Math.cos(a); PI2[i] = Math.sin(a); }
for (let i = 0; i < M * 2; i++) WIN[i] = Math.sin((Math.PI / (2 * M)) * (i + 0.5));
const fr = new Float64Array(H), fi = new Float64Array(H), u = new Float64Array(M);
export function mdct(x, out) {                          // x - 2048 відліків (уже з вікном), out - 1024 коефіцієнти
  for (let n = 0; n < H; n++) { u[n] = -x[3 * H - 1 - n] - x[3 * H + n]; u[H + n] = x[n] - x[M - 1 - n]; }
  for (let n = 0; n < H; n++) { const a = u[2 * n], b = u[M - 1 - 2 * n], j = REV[n]; fr[j] = a * PR[n] - b * PI2[n]; fi[j] = a * PI2[n] + b * PR[n]; }
  for (let size = 2; size <= H; size <<= 1) {
    const half = size >> 1, step = H / size;
    for (let i = 0; i < H; i += size) for (let k = 0, w = 0; k < half; k++, w += step) {
      const p = i + k, q = p + half, tr = fr[q] * WR[w] - fi[q] * WI[w], ti = fr[q] * WI[w] + fi[q] * WR[w];
      fr[q] = fr[p] - tr; fi[q] = fi[p] - ti; fr[p] += tr; fi[p] += ti;
    }
  }
  for (let k = 0; k < H; k++) { out[2 * k] = 2 * (fr[k] * PR[k] - fi[k] * PI2[k]); out[M - 1 - 2 * k] = -2 * (fr[k] * PI2[k] + fi[k] * PR[k]); }
}

// --- запис бітів ----------------------------------------------------------------------------------
class Bits {
  constructor() { this.buf = new Uint8Array(8192); this.pos = 0; }
  put(v, n) { for (let i = n - 1; i >= 0; i--, this.pos++) if ((v >>> i) & 1) this.buf[this.pos >> 3] |= 0x80 >> (this.pos & 7); }
  done() { return this.buf.slice(0, (this.pos + 7) >> 3); }
}

// --- квантування ----------------------------------------------------------------------------------
// бажане відношення сигнал/шум за смугою: внизу (тони) точніше, вгорі (шум) грубіше
const SNR = Array.from({ length: BANDS }, (_, b) => { const f = ((SWB[b] + SWB[b + 1]) / 2) * (SR / 2 / M); return f < 400 ? 27 : f < 4000 ? 27 - 7 * (Math.log2(f / 400) / Math.log2(10)) : Math.max(13, 20 - 7 * (Math.log2(f / 4000) / Math.log2(4))); });
const FLOOR = 60;                                       // шум, тихіший за чутний: смуги нижче не кодуємо (потужність на коефіцієнт)
function quantize(X, boost, q, sf) {
  let prev = -1;
  for (let b = 0; b < BANDS; b++) {
    let e = 0, r = 0, top = 0;
    const a = SWB[b], z = SWB[b + 1], n = z - a;
    for (let i = a; i < z; i++) { const v = Math.abs(X[i]); e += v * v; r += Math.sqrt(v); if (v > top) top = v; }
    sf[b] = -1;
    const noise = Math.max((e / n) * 10 ** (-(SNR[b] + boost) / 10), FLOOR);
    if (e / n > noise) {
      let k = Math.floor(100 + 4 * Math.log2((noise / (0.148 * (r / n))) ** (2 / 3)));
      k = Math.max(k, Math.ceil(100 + 4 * Math.log2(top / 160000)), 0);      // найбільше значення - 8191
      if (prev >= 0) k = Math.min(prev + 60, Math.max(prev - 60, k));
      k = Math.min(255, k);
      const g = 2 ** (-(k - 100) / 4);
      let any = 0;
      for (let i = a; i < z; i++) { const v = Math.min(8191, Math.floor((Math.abs(X[i]) * g) ** 0.75 + 0.4054)); any |= v; q[i] = X[i] < 0 ? -v : v; }
      if (any) { sf[b] = k; prev = k; continue; }
    }
    for (let i = a; i < z; i++) q[i] = 0;
  }
}
const escBits = (v) => (v < 16 ? 0 : 2 * Math.floor(Math.log2(v)) - 3);             // N одиниць, нуль, N+4 біти; N = log2(v) - 4
function cost(q, a, z, k) {
  const { len } = BOOKS[k];
  let s = 0;
  if (k < 3) for (let i = a; i < z; i += 4) s += len[27 * q[i] + 9 * q[i + 1] + 3 * q[i + 2] + q[i + 3] + 40];
  else if (k < 5) for (let i = a; i < z; i += 4) { const w = Math.abs(q[i]), x = Math.abs(q[i + 1]), y = Math.abs(q[i + 2]), v = Math.abs(q[i + 3]); s += len[27 * w + 9 * x + 3 * y + v] + (w > 0) + (x > 0) + (y > 0) + (v > 0); }
  else if (k < 7) for (let i = a; i < z; i += 2) s += len[9 * q[i] + q[i + 1] + 40];
  else {
    const mod = k < 9 ? 8 : k < 11 ? 13 : 17, esc = k === 11;
    for (let i = a; i < z; i += 2) { const y = Math.abs(q[i]), v = Math.abs(q[i + 1]); s += len[mod * (esc && y > 16 ? 16 : y) + (esc && v > 16 ? 16 : v)] + (y > 0) + (v > 0); if (esc) s += escBits(y) + escBits(v); }
  }
  return s;
}
function spectrum(bw, q, a, z, k) {
  const { len, code } = BOOKS[k];
  const sign = (v) => { if (v) bw.put(v < 0 ? 1 : 0, 1); };
  if (k < 5) for (let i = a; i < z; i += 4) {
    const j = k < 3 ? 27 * q[i] + 9 * q[i + 1] + 3 * q[i + 2] + q[i + 3] + 40 : 27 * Math.abs(q[i]) + 9 * Math.abs(q[i + 1]) + 3 * Math.abs(q[i + 2]) + Math.abs(q[i + 3]);
    bw.put(code[j], len[j]);
    if (k > 2) for (let e = 0; e < 4; e++) sign(q[i + e]);
  } else for (let i = a; i < z; i += 2) {
    const y = Math.abs(q[i]), v = Math.abs(q[i + 1]), mod = k < 9 ? 8 : k < 11 ? 13 : 17;
    const j = k < 7 ? 9 * q[i] + q[i + 1] + 40 : mod * (k === 11 ? Math.min(16, y) : y) + (k === 11 ? Math.min(16, v) : v);
    bw.put(code[j], len[j]);
    if (k > 6) { sign(q[i]); sign(q[i + 1]); }
    if (k === 11) for (const e of [y, v]) if (e > 15) { const n = Math.floor(Math.log2(e)) - 4; bw.put((1 << (n + 1)) - 2, n + 1); bw.put(e - (1 << (n + 4)), n + 4); }
  }
}
// найдешевший поділ смуг на секції з однією книгою
function sections(q, sf) {
  const best = [], from = [];
  let prev = new Float64Array(12).fill(0);
  for (let b = 0; b < BANDS; b++) {
    let top = 0;
    for (let i = SWB[b]; i < SWB[b + 1]; i++) { const v = Math.abs(q[i]); if (v > top) top = v; }
    let low = 0;
    for (let k = 1; k < 12; k++) if (prev[k] < prev[low]) low = k;
    const cur = new Float64Array(12), src = new Uint8Array(12);
    for (let k = 0; k < 12; k++) {
      const own = k === 0 ? (sf[b] < 0 ? 0 : Infinity) : sf[b] < 0 || top > LIMIT[k] ? Infinity : cost(q, SWB[b], SWB[b + 1], k);
      const stay = b ? prev[k] : Infinity, jump = prev[low] + 9;
      src[k] = stay <= jump ? k : low;
      cur[k] = Math.min(stay, jump) + own;
    }
    best.push(cur); from.push(src); prev = cur;
  }
  let k = 0;
  for (let j = 1; j < 12; j++) if (prev[j] < prev[k]) k = j;
  const book = new Uint8Array(BANDS);
  for (let b = BANDS - 1; b >= 0; b--) { book[b] = k; k = from[b][k]; }
  return book;
}
function channel(bw, q, sf) {
  const book = sections(q, sf), first = sf.find((v) => v >= 0) ?? 100;
  bw.put(first, 8);                                     // global_gain
  for (let b = 0; b < BANDS;) {
    let e = b + 1;
    while (e < BANDS && book[e] === book[b]) e++;
    bw.put(book[b], 4);
    let n = e - b;
    while (n >= 31) { bw.put(31, 5); n -= 31; }
    bw.put(n, 5);
    b = e;
  }
  let last = first;
  for (let b = 0; b < BANDS; b++) if (book[b]) { const d = sf[b] - last + 60; bw.put(BOOKS[0].code[d], BOOKS[0].len[d]); last = sf[b]; }
  bw.put(0, 3);                                         // без pulse, tns, gain_control
  for (let b = 0; b < BANDS; b++) if (book[b]) spectrum(bw, q, SWB[b], SWB[b + 1], book[b]);
}

// L, R - Float32Array ±1. Кадр i покриває відліки [1024·i, 1024·i + 2048): декодер віддає звук без зсуву відносно відео
export class AacEncoder {
  constructor(L, R) {
    this.L = L; this.R = R; this.frames = Math.floor(L.length / M);
    this.x = new Float64Array(2 * M); this.X = new Float64Array(M); this.q = new Int32Array(M); this.sf = new Int16Array(BANDS);
  }

  frame(i) {
    // найбільший кадр за стандартом - 6144 біти на канал; якщо не вліз, кодуємо грубіше
    for (let less = 0; ; less += 4) { const f = this.code(i, less); if (f.length <= 1536) return f; }
  }

  code(i, less) {
    const { L, R, x, X, q, sf } = this, n0 = i * M, len = L.length, bw = new Bits();
    // атака (удар у цьому вікні) - квантуємо точніше, щоб шум не було чути перед ударом
    let e = 0, peak = 0;
    for (let j = 0; j < 8; j++) { let s = 1e-9; for (let n = 0; n < 256; n += 2) { const k = (n0 + j * 256 + n) % len, v = L[k] + R[k]; s += v * v; } if (j && s / (e / j + 1e-7) > peak) peak = s / (e / j + 1e-7); e += s; }
    const boost = (peak > 12 ? 9 : peak > 5 ? 5 : 0) - less;
    bw.put(1, 3); bw.put(0, 4); bw.put(1, 1);           // CPE, спільне вікно
    bw.put(0, 1); bw.put(0, 2); bw.put(0, 1); bw.put(BANDS, 6); bw.put(0, 1);        // довге синусне вікно, без передбачення
    bw.put(2, 2);                                       // усі смуги - середина/різниця
    for (let c = 0; c < 2; c++) {
      for (let n = 0; n < 2 * M; n++) { const k = (n0 + n) % len; x[n] = (c ? L[k] - R[k] : L[k] + R[k]) * 16384 * WIN[n]; }
      mdct(x, X);
      quantize(X, boost, q, sf);
      channel(bw, q, sf);
    }
    bw.put(7, 3);                                       // END
    return bw.done();
  }
}
