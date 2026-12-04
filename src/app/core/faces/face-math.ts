// Pure maths for SFace embeddings (128 floats, L2-normalised): no Angular, no DOM,
// so it runs in the worker, in services and in unit tests alike.

/** SFace cosine similarity at or above this: same person (OpenCV's published threshold). */
export const SAME_PERSON = 0.363;
/** At or above this a face is tagged without asking. */
export const AUTO_TAG = 0.5;

export function normalize(v: ArrayLike<number>): Float32Array {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  const inv = sum > 0 ? 1 / Math.sqrt(sum) : 0;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] * inv;
  return out;
}

/** Dot product; equals cosine similarity for normalised vectors. */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Float32 embedding as base64, for Firestore (it forbids nested arrays). */
export function encodeEmbedding(v: Float32Array): string {
  const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function decodeEmbedding(s: string): Float32Array {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

export interface Candidate {
  id: string;
  samples: Float32Array[];
}

/** Best candidate for an embedding: highest similarity to any of its samples. */
export function bestMatch(
  emb: Float32Array,
  candidates: Candidate[],
): { id: string; similarity: number } | null {
  let best: { id: string; similarity: number } | null = null;
  for (const c of candidates) {
    for (const s of c.samples) {
      const sim = cosine(emb, s);
      if (!best || sim > best.similarity) best = { id: c.id, similarity: sim };
    }
  }
  return best;
}

export interface ClusterInput {
  key: string;
  emb: Float32Array;
}

/**
 * Greedy leader clustering: each face joins the most similar existing group
 * (similarity to the group's running mean) or starts a new one. O(faces × groups),
 * fine for a few thousand faces in a worker. Largest groups first.
 */
export function cluster(faces: ClusterInput[], threshold = 0.45): string[][] {
  const groups: { sum: Float32Array; mean: Float32Array; keys: string[] }[] = [];
  for (const f of faces) {
    let bestIdx = -1;
    let bestSim = threshold;
    for (let g = 0; g < groups.length; g++) {
      const sim = cosine(f.emb, groups[g].mean);
      if (sim >= bestSim) {
        bestSim = sim;
        bestIdx = g;
      }
    }
    if (bestIdx === -1) {
      groups.push({ sum: Float32Array.from(f.emb), mean: Float32Array.from(f.emb), keys: [f.key] });
    } else {
      const g = groups[bestIdx];
      for (let i = 0; i < g.sum.length; i++) g.sum[i] += f.emb[i];
      g.mean = normalize(g.sum);
      g.keys.push(f.key);
    }
  }
  return groups.map((g) => g.keys).sort((a, b) => b.length - a.length);
}

// ── Geometry ─────────────────────────────────────────────────────────────────

/** ArcFace/SFace 112×112 landmark template: eyes, nose tip, mouth corners. */
export const SFACE_TEMPLATE: [number, number][] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/**
 * Least-squares similarity transform (rotation, uniform scale, translation)
 * mapping src points onto dst. Returns [a, b, tx, ty] for
 * x' = a·x − b·y + tx,  y' = b·x + a·y + ty.
 */
export function similarityTransform(
  src: [number, number][],
  dst: [number, number][],
): [number, number, number, number] {
  const n = src.length;
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    sx += src[i][0]; sy += src[i][1]; dx += dst[i][0]; dy += dst[i][1];
  }
  sx /= n; sy /= n; dx /= n; dy /= n;
  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i][0] - sx, py = src[i][1] - sy;
    const qx = dst[i][0] - dx, qy = dst[i][1] - dy;
    num1 += px * qx + py * qy;
    num2 += px * qy - py * qx;
    den += px * px + py * py;
  }
  const a = den ? num1 / den : 1;
  const b = den ? num2 / den : 0;
  return [a, b, dx - (a * sx - b * sy), dy - (b * sx + a * sy)];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function iou(p: Box, q: Box): number {
  const x1 = Math.max(p.x, q.x), y1 = Math.max(p.y, q.y);
  const x2 = Math.min(p.x + p.w, q.x + q.w), y2 = Math.min(p.y + p.h, q.y + q.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = p.w * p.h + q.w * q.h - inter;
  return union > 0 ? inter / union : 0;
}

/** Non-maximum suppression: keeps the higher-scoring box of any overlapping pair. */
export function nms<T extends { box: Box; score: number }>(items: T[], threshold = 0.3): T[] {
  const sorted = [...items].sort((a, b) => b.score - a.score);
  const kept: T[] = [];
  for (const it of sorted) {
    if (kept.every((k) => iou(k.box, it.box) < threshold)) kept.push(it);
  }
  return kept;
}
