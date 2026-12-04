/// <reference lib="webworker" />
// Face engine off the main thread: YuNet finds faces and landmarks, SFace turns
// each aligned face into a 128-float identity vector. The page never freezes.
import * as ort from 'onnxruntime-web/wasm';
import {
  Box,
  SFACE_TEMPLATE,
  cluster,
  nms,
  normalize,
  similarityTransform,
} from './face-math';
import type { WorkerFace, WorkerRequest, WorkerResponse } from './face-protocol';

ort.env.wasm.wasmPaths = '/ort/';
// One thread: multi-threading needs cross-origin isolation, which would block Cloudinary.
ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';

const DET_SIZE = 640; // YuNet export has a fixed 640×640 input
const SCORE_MIN = 0.7;
const MIN_FACE = 20; // px in the analysed image; smaller faces give unreliable vectors

let sessions: Promise<[ort.InferenceSession, ort.InferenceSession]> | null = null;
function models() {
  sessions ??= Promise.all([
    ort.InferenceSession.create('/models/opencv/yunet.onnx'),
    ort.InferenceSession.create('/models/opencv/sface.onnx'),
  ]);
  return sessions;
}

// Inference runs one job at a time; image downloads can overlap with it.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job, job);
  chain = run.catch(() => undefined);
  return run;
}

async function loadBitmap(url: string): Promise<ImageBitmap> {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return createImageBitmap(await resp.blob());
}

interface Raw {
  box: Box;
  score: number;
  kps: [number, number][];
}

const detCanvas = new OffscreenCanvas(DET_SIZE, DET_SIZE);
const detCtx = detCanvas.getContext('2d', { willReadFrequently: true })!;

/** Runs YuNet on one region of the image, letterboxed into 640×640. */
async function detectRegion(det: ort.InferenceSession, img: ImageBitmap, r: Box): Promise<Raw[]> {
  const scale = DET_SIZE / Math.max(r.w, r.h);
  detCtx.fillStyle = '#000';
  detCtx.fillRect(0, 0, DET_SIZE, DET_SIZE);
  detCtx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, r.w * scale, r.h * scale);
  const px = detCtx.getImageData(0, 0, DET_SIZE, DET_SIZE).data;
  const plane = DET_SIZE * DET_SIZE;
  const input = new Float32Array(3 * plane);
  // BGR, raw 0–255, planar (what OpenCV's blobFromImage feeds YuNet).
  for (let i = 0; i < plane; i++) {
    input[i] = px[i * 4 + 2];
    input[plane + i] = px[i * 4 + 1];
    input[2 * plane + i] = px[i * 4];
  }
  const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, DET_SIZE, DET_SIZE]) });

  const faces: Raw[] = [];
  for (const stride of [8, 16, 32]) {
    const cols = DET_SIZE / stride;
    const cls = out[`cls_${stride}`].data as Float32Array;
    const obj = out[`obj_${stride}`].data as Float32Array;
    const bbox = out[`bbox_${stride}`].data as Float32Array;
    const kps = out[`kps_${stride}`].data as Float32Array;
    for (let idx = 0; idx < cls.length; idx++) {
      const score = Math.sqrt(Math.min(Math.max(cls[idx], 0), 1) * Math.min(Math.max(obj[idx], 0), 1));
      if (score < SCORE_MIN) continue;
      const row = Math.floor(idx / cols), col = idx % cols;
      const cx = (col + bbox[idx * 4]) * stride, cy = (row + bbox[idx * 4 + 1]) * stride;
      const w = Math.exp(bbox[idx * 4 + 2]) * stride, h = Math.exp(bbox[idx * 4 + 3]) * stride;
      const back = (x: number, y: number): [number, number] => [r.x + x / scale, r.y + y / scale];
      const [x1, y1] = back(cx - w / 2, cy - h / 2);
      const points: [number, number][] = [];
      for (let n = 0; n < 5; n++) {
        points.push(back((col + kps[idx * 10 + 2 * n]) * stride, (row + kps[idx * 10 + 2 * n + 1]) * stride));
      }
      faces.push({ box: { x: x1, y: y1, w: w / scale, h: h / scale }, score, kps: points });
    }
  }
  return faces;
}

/** Whole image, plus four overlapping zoomed tiles on large photos to catch small faces in group shots. */
async function detect(det: ort.InferenceSession, img: ImageBitmap): Promise<Raw[]> {
  const W = img.width, H = img.height;
  const regions: Box[] = [{ x: 0, y: 0, w: W, h: H }];
  if (Math.max(W, H) > 900) {
    const tw = W * 0.6, th = H * 0.6;
    for (const x of [0, W - tw]) for (const y of [0, H - th]) regions.push({ x, y, w: tw, h: th });
  }
  const all: Raw[] = [];
  for (const r of regions) all.push(...(await detectRegion(det, img, r)));
  return nms(all, 0.3).filter((f) => Math.min(f.box.w, f.box.h) >= MIN_FACE);
}

const recCanvas = new OffscreenCanvas(112, 112);
const recCtx = recCanvas.getContext('2d', { willReadFrequently: true })!;

async function embed(rec: ort.InferenceSession, img: ImageBitmap, kps: [number, number][]): Promise<Float32Array> {
  const [a, b, tx, ty] = similarityTransform(kps, SFACE_TEMPLATE);
  recCtx.setTransform(1, 0, 0, 1, 0, 0);
  recCtx.fillStyle = '#000';
  recCtx.fillRect(0, 0, 112, 112);
  recCtx.setTransform(a, b, -b, a, tx, ty);
  recCtx.drawImage(img, 0, 0);
  recCtx.setTransform(1, 0, 0, 1, 0, 0);
  const px = recCtx.getImageData(0, 0, 112, 112).data;
  const plane = 112 * 112;
  const input = new Float32Array(3 * plane);
  // RGB, raw 0–255, planar (OpenCV FaceRecognizerSF swaps to RGB).
  for (let i = 0; i < plane; i++) {
    input[i] = px[i * 4];
    input[plane + i] = px[i * 4 + 1];
    input[2 * plane + i] = px[i * 4 + 2];
  }
  const out = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, 112, 112]) });
  return normalize(out[rec.outputNames[0]].data as Float32Array);
}

const thumbCanvas = new OffscreenCanvas(96, 96);
const thumbCtx = thumbCanvas.getContext('2d')!;

/** Small square crop of the face (with some margin) for lists of faces. */
async function thumb(img: ImageBitmap, box: Box): Promise<string> {
  const side = Math.max(box.w, box.h) * 1.4;
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  thumbCtx.fillStyle = '#20263a';
  thumbCtx.fillRect(0, 0, 96, 96);
  thumbCtx.drawImage(img, cx - side / 2, cy - side / 2, side, side, 0, 0, 96, 96);
  const blob = await thumbCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  return new FileReaderSync().readAsDataURL(blob);
}

async function scan(url: string) {
  const img = await loadBitmap(url);
  try {
    return await serial(async () => {
      const [det, rec] = await models();
      const raws = await detect(det, img);
      const faces: WorkerFace[] = [];
      for (const r of raws) {
        faces.push({
          box: r.box,
          score: r.score,
          emb: await embed(rec, img, r.kps),
          thumb: await thumb(img, r.box),
        });
      }
      return { width: img.width, height: img.height, faces };
    });
  } finally {
    img.close();
  }
}

/** Face inside a box the user drew: zooms into the box so even a small face is found. */
async function region(url: string, box: Box) {
  const img = await loadBitmap(url);
  try {
    return await serial(async () => {
      const [det, rec] = await models();
      const side = Math.max(box.w, box.h) * 1.6;
      const r: Box = {
        x: Math.max(0, box.x + box.w / 2 - side / 2),
        y: Math.max(0, box.y + box.h / 2 - side / 2),
        w: Math.min(side, img.width),
        h: Math.min(side, img.height),
      };
      const inside = (await detectRegion(det, img, r)).filter((f) => {
        const cx = f.box.x + f.box.w / 2, cy = f.box.y + f.box.h / 2;
        return cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h;
      });
      const best = inside.sort((p, q) => q.score - p.score)[0];
      return best ? embed(rec, img, best.kps) : null;
    });
  } finally {
    img.close();
  }
}

addEventListener('message', async ({ data }: MessageEvent<WorkerRequest>) => {
  const reply = (msg: WorkerResponse, transfer: Transferable[] = []) => postMessage(msg, transfer);
  try {
    switch (data.type) {
      case 'warm':
        await models();
        reply({ id: data.id, ok: true, result: null });
        break;
      case 'scan': {
        const result = await scan(data.url);
        reply({ id: data.id, ok: true, result }, result.faces.map((f) => f.emb.buffer));
        break;
      }
      case 'region':
        reply({ id: data.id, ok: true, result: await region(data.url, data.box) });
        break;
      case 'cluster':
        reply({ id: data.id, ok: true, result: cluster(data.faces, data.threshold) });
        break;
    }
  } catch (err) {
    reply({ id: data.id, ok: false, error: String(err) });
  }
});
