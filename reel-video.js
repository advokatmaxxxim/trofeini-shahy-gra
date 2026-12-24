// Збирає ролик: кадри (reel.js) + звук (reel-audio.js) → MP4 на самому пристрої, нічого нікуди не надсилаючи.
// Основний шлях - WebCodecs: H.264 кодує браузер, звук - власний кодер AAC (aac.js: свій AAC має не кожен браузер),
// складає файл mp4-muxer. Де WebCodecs немає - запис готових кадрів із полотна (MediaRecorder: MP4 або WebM).
import { VW, VH, prepareArt, createPainter } from './reel.js?v=69a933afe881';
import { renderAudio, SR } from './reel-audio.js?v=69a933afe881';
export { MUSIC } from './reel-audio.js?v=69a933afe881';
import { AacEncoder, AAC_CONFIG, AAC_FRAME } from './aac.js?v=69a933afe881';

export const FPS = 30;
const RATE = 6_000_000;                                // мережі самі стискають ролик ще раз - віддаємо із запасом якості
const ENC = [['avc1.640028', 1080, 1920, RATE], ['avc1.4d0028', 1080, 1920, RATE], ['avc1.42e028', 1080, 1920, RATE], ['avc1.42e01f', 720, 1280, 4_000_000]];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const canvas = (w, h) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; return cv; };
const stopIf = (signal) => { if (signal?.aborted) throw new DOMException('скасовано', 'AbortError'); };

// plan - з buildPlan; game - {frames, flip}; style, seed - музика; onFrame(canvas) - щойно намальований кадр (для показу
// в панелі); signal - AbortController: змінили сценарій, поки ролик готувався
export async function renderReel({ plan, game, letters, style, seed }, { onProgress = () => {}, onFrame = () => {}, signal = null } = {}) {
  const how = videoSupport();
  if (!how) throw new Error('video unsupported');
  const art = await prepareArt(letters);
  stopIf(signal);
  const painter = createPainter(plan, game, art), sound = renderAudio(plan, { style, seed }).catch(() => null);      // без звуку - краще, ніж без ролика
  if (how === 'webcodecs') {
    try { return await encode(painter, sound, { onProgress, onFrame, signal }); } catch (e) { if (e?.name === 'AbortError' || !recorderType()) throw e; }
  }
  return record(painter, await sound, { onProgress, onFrame, signal });
}

// що вміє цей браузер: 'webcodecs' | 'recorder' | null
export function videoSupport() {
  if (typeof VideoEncoder === 'function' && typeof VideoFrame === 'function') return 'webcodecs';
  if (typeof MediaRecorder === 'function' && HTMLCanvasElement.prototype.captureStream && recorderType()) return 'recorder';
  return null;
}
function recorderType() {
  // VP8 раніше за VP9: слабкому пристрою він удвічі легший, а швидкості потоку вистачає обом
  for (const t of ['video/mp4;codecs="avc1.4D0028,mp4a.40.2"', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs="vp8,opus"', 'video/webm;codecs="vp9,opus"', 'video/webm']) {
    try { if (MediaRecorder.isTypeSupported(t)) return t; } catch { /* немає */ }
  }
  return null;
}

async function encode(painter, sound, { onProgress, onFrame, signal }) {
  const { Muxer, ArrayBufferTarget } = await import('./mp4-muxer.js?v=69a933afe881');
  let lastErr = null;
  for (const [codec, w, h, bitrate] of ENC) {
    const cfg = { codec, width: w, height: h, bitrate, framerate: FPS, avc: { format: 'avc' } };
    try { if (!(await VideoEncoder.isConfigSupported(cfg)).supported) continue; } catch { continue; }
    let enc = null;
    try {
      const cv = canvas(w, h), c = cv.getContext('2d', { alpha: false }), video = [], audio = [];
      let err = null, pcm = null, aac = null;
      sound.then((s) => { pcm = s; });
      // звук кодується між кадрами, потроху: сторінка не завмирає
      const moreSound = (count) => {
        if (!pcm) return false;
        aac ??= new AacEncoder(pcm.L, pcm.R);
        for (let i = 0; i < count && audio.length < aac.frames; i++) audio.push(aac.frame(audio.length));
        return audio.length < aac.frames;
      };
      enc = new VideoEncoder({ output: (chunk, meta) => video.push([chunk, meta]), error: (e) => { err = e; } });
      enc.configure(cfg);
      const n = Math.round(painter.total * FPS);
      for (let i = 0; i < n; i++) {
        stopIf(signal);
        if (err) throw err;
        c.setTransform(w / VW, 0, 0, h / VH, 0, 0);
        painter.paint(c, i / FPS);
        const vf = new VideoFrame(cv, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
        enc.encode(vf, { keyFrame: i % (FPS * 2) === 0 });
        vf.close();
        moreSound(3);
        while (enc.encodeQueueSize > 4) { await sleep(4); if (err) throw err; }
        if (i % 4 === 0) { onFrame(cv); onProgress((i / n) * 0.97); await sleep(0); }
      }
      await enc.flush();
      if (err) throw err;
      await sound;
      while (moreSound(40)) { stopIf(signal); await sleep(0); }
      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target, fastStart: 'in-memory', firstTimestampBehavior: 'offset',
        video: { codec: 'avc', width: w, height: h, frameRate: FPS },
        ...(audio.length ? { audio: { codec: 'aac', numberOfChannels: 2, sampleRate: SR } } : {}),
      });
      let a = 0;
      const audioTo = (us) => { for (; a < audio.length && (a * AAC_FRAME * 1e6) / SR <= us; a++) muxer.addAudioChunkRaw(audio[a], 'key', (a * AAC_FRAME * 1e6) / SR, (AAC_FRAME * 1e6) / SR, { decoderConfig: { codec: 'mp4a.40.2', numberOfChannels: 2, sampleRate: SR, description: AAC_CONFIG } }); };
      for (const [chunk, meta] of video) { audioTo(chunk.timestamp); muxer.addVideoChunk(chunk, meta); }
      audioTo(Infinity);
      muxer.finalize();
      onProgress(1);
      return new Blob([target.buffer], { type: 'video/mp4' });
    } catch (e) { if (e?.name === 'AbortError') throw e; lastErr = e; } finally { try { if (enc && enc.state !== 'closed') enc.close(); } catch { /* уже закрито */ } }
  }
  throw lastErr ?? new Error('no encoder');
}

// Запасний шлях: запис полотна в реальному часі. Малювати кадри просто під час запису не можна - повільний пристрій устигає
// 2-6 на секунду, а бува й жодного, і ролик виходить посмиканий чи обрізаний (WebView 91 на емуляторі, 24.12.2026: 0,2 с замість
// 7). Тому спершу малюємо всі кадри, скільки б це не тривало, і тримаємо їх стисненими, а записуємо показ уже готових
const REC_FPS = 24;
// спроби: ширина кадру, найдовша пауза між кадрами (с), найменше кадрів за секунду. Завмерло на мить - ще раз так само;
// пристрій не встигає - одразу остання, удвічі легша: рівний ролик 540×960 кращий за посмиканий 720×1280
const TRIES = [[720, 0.35, 15], [720, 0.5, 12], [540, 0.7, 10]];
async function record(painter, pcm, { onProgress, onFrame, signal }) {
  const cv = canvas(720, 1280), c = cv.getContext('2d', { alpha: false }), n = Math.round(painter.total * REC_FPS), shots = [];
  let ac = null;
  // звук вмикаємо одразу, поки браузер пам’ятає натискання кнопки: пізніше він може не дозволити
  if (pcm) try { ac = new (globalThis.AudioContext || globalThis.webkitAudioContext)({ sampleRate: SR }); ac.resume().catch(() => {}); } catch { ac = null; }
  try {
    for (let i = 0; i < n; i++) {
      stopIf(signal);
      c.setTransform(720 / VW, 0, 0, 1280 / VH, 0, 0);
      painter.paint(c, i / REC_FPS);
      const shot = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.92));
      if (!shot) throw new Error('no frame');
      shots.push(shot);
      if (i % 4 === 0) { onFrame(cv); onProgress((i / n) * 0.6); }
    }
    for (let i = 0; i < TRIES.length; i++) {
      const got = await take(shots, painter.total, pcm, ac, TRIES[i], { onProgress: (x) => onProgress(0.6 + x * 0.4), signal });
      if (got instanceof Blob) return got;
      if (got === 'slow') i = Math.max(i, TRIES.length - 2);
    }
  } finally { ac?.close().catch(() => {}); }
  throw new Error('too slow');
}

// показати готові кадри точно за розкладом і записати їх зі звуком. Не вийшло - причина: 'busy' (сторінка завмерла на мить:
// пристрій зайнятий або гру згорнули) чи 'slow' (не встигає весь час)
async function take(shots, total, pcm, ac, [w, most, least], { onProgress, signal }) {
  while (document.hidden) { await sleep(300); stopIf(signal); }                          // згорнута сторінка майже не працює
  // полотно - у звичайній пам’яті, а не у відеочипі: інакше запис щокадру читає його назад, і на WebView 91 це спиняє і запис,
  // і сторінку. Нові рушії знають willReadFrequently, старі переходять у пам’ять після getImageData
  const type = recorderType(), h = (w * 16) / 9, cv = canvas(w, h), c = cv.getContext('2d', { alpha: false, willReadFrequently: true }), ahead = new Map();
  c.getImageData(0, 0, 1, 1);
  const at = (i) => { if (!ahead.has(i)) { const im = decode(shots[i]); im.catch(() => {}); ahead.set(i, im); } return ahead.get(i); };
  c.drawImage(await at(0), 0, 0, w, h);
  const stream = cv.captureStream(FPS);
  let src = null, drawn = 0, was = 0, told = 0, late = '';
  if (ac) try {
    for (let i = 0; ac.state !== 'running' && i < 30; i++) await sleep(100);
    const buf = ac.createBuffer(2, pcm.L.length, SR), dest = ac.createMediaStreamDestination();
    buf.copyToChannel(pcm.L, 0); buf.copyToChannel(pcm.R, 1);
    src = ac.createBufferSource(); src.buffer = buf; src.connect(dest);
    dest.stream.getAudioTracks().forEach((x) => stream.addTrack(x));
  } catch { src = null; }
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5_000_000, audioBitsPerSecond: 128_000 }), chunks = [];
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  const done = new Promise((res) => { rec.onstop = res; });
  try {
    rec.start(1000); src?.start();
    const t0 = performance.now(), now = () => (performance.now() - t0) / 1000;
    // останній кадр - ще раз уже після кінця: звук, записаний після останнього кадру, браузер викидає
    for (let end = false; !end && !late;) {
      stopIf(signal);
      const t = now(), i = Math.min(shots.length - 1, Math.floor(t * REC_FPS));
      end = t >= total;
      for (let q = i; q < Math.min(shots.length, i + 8); q++) at(q);                     // розкодовуємо лише трохи наперед
      for (const [q, im] of ahead) if (q < i) { ahead.delete(q); im.then((x) => x.close?.(), () => {}); }
      c.drawImage(await at(i), 0, 0, w, h);
      const t1 = now();
      drawn++; late = t1 > 2 && drawn < t1 * least ? 'slow' : t1 - was > most ? 'busy' : ''; was = t1;   // далі записувати немає сенсу
      // сторінку під час запису майже не чіпаємо: перемальовувати її щокадру - зайняти відеочип, і запис утратить кадри
      if (t1 - told > 0.5) { told = t1; onProgress(Math.min(1, t1 / total)); }
      await sleep(end ? 60 : Math.max(4, ((i + 1) / REC_FPS - now()) * 1000 + 1));
    }
  } finally {
    if (rec.state !== 'inactive') rec.stop();
    await done;
    try { src?.stop(); } catch { /* ще не грав */ }
    stream.getTracks().forEach((x) => x.stop());
    for (const im of ahead.values()) im.then((x) => x.close?.(), () => {});
  }
  if (late) return late;
  const blob = new Blob(chunks, { type: type.split(';')[0] });
  if (blob.type !== 'video/webm') return blob;
  // сторінка могла малювати вчасно, а відеочип чи кодувальник - ні: дивимося, що насправді у файлі
  const seen = await framesIn(blob);
  return seen.n < total * least || seen.end < total - 0.5 || seen.gap > most ? 'slow' : withDuration(blob, seen.end + 1 / REC_FPS);
}
const decode = (blob) => (typeof createImageBitmap === 'function' ? createImageBitmap(blob) : new Promise((res, rej) => {
  const im = new Image(), href = URL.createObjectURL(blob);
  im.onload = () => { URL.revokeObjectURL(href); res(im); };
  im.onerror = () => { URL.revokeObjectURL(href); rej(new Error('no frame')); };
  im.src = href;
}));

// Елементи WebM: номер (1-4 байти) і розмір (1-8 байтів, кількість - за провідними нулями; самі одиниці - невідомий)
const width = (b) => Math.clz32(b) - 23;
// скільки кадрів відео у WebM, коли останній (с) і яка найбільша пауза між ними
async function framesIn(blob) {
  const d = new Uint8Array(await blob.arrayBuffer()), out = { n: 0, end: 0, gap: 0 };
  let p = 0, track = 0, video = 1, cluster = 0;
  const int = (from, len) => { let v = 0; for (let i = 0; i < len; i++) v = v * 256 + d[from + i]; return v; };
  while (p < d.length - 4 && d[p]) {
    const id = int(p, width(d[p]));
    p += width(d[p]);
    const k = width(d[p]), len = int(p, k) - (0x100 >> k) * 256 ** (k - 1);
    p += k;
    // Segment, Cluster, Tracks, TrackEntry, BlockGroup - заходимо всередину
    if ([0x18538067, 0x1f43b675, 0x1654ae6b, 0xae, 0xa0].includes(id)) continue;
    if (id === 0xd7) track = int(p, len); else if (id === 0x83 && int(p, len) === 1) video = track;
    else if (id === 0xe7) cluster = int(p, len);
    else if ((id === 0xa3 || id === 0xa1) && (d[p] & 0x7f) === video) {
      const t = (cluster + ((int(p + 1, 2) << 16) >> 16)) / 1000;
      if (out.n) out.gap = Math.max(out.gap, t - out.end);
      out.n++; out.end = t;
    }
    p += len;
  }
  return out;
}

// MediaRecorder не пише у WebM тривалості: галерея показує «0:00», і не кожна мережа такий файл візьме. Дописуємо її в блок
// Info. Розмір сегмента в такому записі невідомий, тож решти файла це не зачіпає; якщо будова інша - лишаємо, як є
async function withDuration(blob, sec) {
  const d = new Uint8Array(await blob.slice(0, 2048).arrayBuffer());
  const find = (from, to, ...id) => { for (let i = from; i < to - 12; i++) if (id.every((x, q) => d[i + q] === x)) return i; return -1; };
  const seg = find(0, d.length, 0x18, 0x53, 0x80, 0x67, 0x01, 0xff), info = find(0, d.length, 0x15, 0x49, 0xa9, 0x66), p = info + 4;
  if (seg < 0 || info < seg) return blob;
  const n = width(d[p]);
  let size = d[p] & (0xff >> n);
  for (let i = 1; i < n; i++) size = size * 256 + d[p + i];
  const end = p + n + size, has = find(p + n, Math.min(end + 2, d.length), 0x44, 0x89, 0x88);
  if (end > d.length) return blob;
  const value = new Uint8Array(11);
  value.set([0x44, 0x89, 0x88]); new DataView(value.buffer).setFloat64(3, sec * 1000);
  if (has > 0) { d.set(value, has); return new Blob([d, blob.slice(d.length)], { type: blob.type }); }
  return size + 11 > 126 ? blob : new Blob([d.slice(0, p), new Uint8Array([0x80 | (size + 11)]), d.slice(p + n, end), value, blob.slice(end)], { type: blob.type });
}
