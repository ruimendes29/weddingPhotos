import {
  SFACE_TEMPLATE,
  bestMatch,
  cluster,
  cosine,
  decodeEmbedding,
  encodeEmbedding,
  nms,
  normalize,
  similarityTransform,
} from './face-math';

const vec = (...v: number[]) => normalize(v);

describe('face-math', () => {
  it('encodes and decodes an embedding without loss', () => {
    const v = vec(0.1, -0.5, 0.3, 0.8);
    expect(Array.from(decodeEmbedding(encodeEmbedding(v)))).toEqual(Array.from(v));
  });

  it('cosine of normalised vectors is 1 for equal, 0 for orthogonal', () => {
    expect(cosine(vec(1, 2, 3), vec(1, 2, 3))).toBeCloseTo(1, 6);
    expect(cosine(vec(1, 0), vec(0, 1))).toBeCloseTo(0, 6);
  });

  it('finds the transform that maps a scaled, rotated, shifted template back onto itself', () => {
    const angle = 0.3, s = 2.5, tx = 40, ty = -12;
    const src = SFACE_TEMPLATE.map(([x, y]): [number, number] => [
      s * (x * Math.cos(angle) - y * Math.sin(angle)) + tx,
      s * (x * Math.sin(angle) + y * Math.cos(angle)) + ty,
    ]);
    const [a, b, ox, oy] = similarityTransform(src, SFACE_TEMPLATE);
    src.forEach(([x, y], i) => {
      expect(a * x - b * y + ox).toBeCloseTo(SFACE_TEMPLATE[i][0], 4);
      expect(b * x + a * y + oy).toBeCloseTo(SFACE_TEMPLATE[i][1], 4);
    });
  });

  it('groups similar faces and keeps different people apart, largest group first', () => {
    const groups = cluster(
      [
        { key: 'a1', emb: vec(1, 0.05, 0) },
        { key: 'b1', emb: vec(0, 1, 0) },
        { key: 'a2', emb: vec(1, 0, 0.05) },
        { key: 'a3', emb: vec(0.95, 0.1, 0) },
      ],
      0.8,
    );
    expect(groups).toEqual([['a1', 'a2', 'a3'], ['b1']]);
  });

  it('best match uses the closest sample of each person', () => {
    const m = bestMatch(vec(1, 0, 0), [
      { id: 'ana', samples: [vec(0, 1, 0), vec(0.9, 0.1, 0)] },
      { id: 'rui', samples: [vec(0.5, 0.5, 0)] },
    ]);
    expect(m?.id).toBe('ana');
  });

  it('nms keeps the higher score of overlapping boxes', () => {
    const kept = nms([
      { box: { x: 0, y: 0, w: 10, h: 10 }, score: 0.8 },
      { box: { x: 1, y: 1, w: 10, h: 10 }, score: 0.9 },
      { box: { x: 50, y: 50, w: 10, h: 10 }, score: 0.7 },
    ]);
    expect(kept.map((k) => k.score)).toEqual([0.9, 0.7]);
  });
});
