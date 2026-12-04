import type { Box, ClusterInput } from './face-math';

export interface WorkerFace {
  /** Pixels in the analysed image. */
  box: Box;
  score: number;
  /** SFace embedding, 128 floats, L2-normalised. */
  emb: Float32Array;
  /** 96×96 JPEG data URL of the face. */
  thumb: string;
}

export interface WorkerScan {
  width: number;
  height: number;
  faces: WorkerFace[];
}

export type WorkerCommand =
  | { type: 'warm' }
  | { type: 'scan'; url: string }
  | { type: 'region'; url: string; box: Box }
  | { type: 'cluster'; faces: ClusterInput[]; threshold: number };

export type WorkerRequest = WorkerCommand & { id: number };

export type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };
