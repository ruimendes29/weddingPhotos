import { Injectable } from '@angular/core';
import * as faceapi from '@vladmandic/face-api';
import { FaceTag } from './photo.service';
import { Person } from './person.service';

export interface FaceBox {
  x: number; y: number; width: number; height: number;
  descriptor: number[];
  personId: string | null;
  personName: string | null;
  confidence: number;
}

@Injectable({ providedIn: 'root' })
export class FaceRecognitionService {
  private modelsLoaded = false;
  private loadingPromise: Promise<void> | null = null;

  async loadModels(): Promise<void> {
    if (this.modelsLoaded) return;
    if (this.loadingPromise) return this.loadingPromise;
    this.loadingPromise = (async () => {
      const MODEL_URL = '/models';
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
      ]);
      this.modelsLoaded = true;
    })();
    return this.loadingPromise;
  }

  private loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }

  /**
   * Extract a single face descriptor from a reference photo.
   * Returns null if no face is detected.
   */
  async extractDescriptor(imageUrl: string): Promise<number[] | null> {
    await this.loadModels();
    const img = await this.loadImage(imageUrl);
    const detection = await faceapi
      .detectSingleFace(img, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 }))
      .withFaceLandmarks()
      .withFaceDescriptor();
    return detection ? Array.from(detection.descriptor) : null;
  }

  /**
   * Extract a descriptor from a specific box region of an image.
   * Crops the region onto a canvas then runs single-face detection.
   * Uses a lower minConfidence (0.3) because the crop is already centred on the face.
   * Returns null if no face is detected in the region.
   */
  async extractDescriptorFromRegion(
    imageUrl: string,
    x: number, y: number, width: number, height: number
  ): Promise<number[] | null> {
    await this.loadModels();
    const img = await this.loadImage(imageUrl);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width);
    canvas.height = Math.round(height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, Math.round(x), Math.round(y), Math.round(width), Math.round(height), 0, 0, canvas.width, canvas.height);
    const detection = await faceapi
      .detectSingleFace(canvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.3 }))
      .withFaceLandmarks()
      .withFaceDescriptor();
    return detection ? Array.from(detection.descriptor) : null;
  }

  /**
   * Detect all faces in a photo and match against known persons.
   * Returns matched face tags and total face count.
   */
  async processPhoto(
    imageUrl: string,
    persons: Person[]
  ): Promise<{ faces: FaceTag[]; faceCount: number }> {
    await this.loadModels();
    const img = await this.loadImage(imageUrl);
    const detections = await faceapi
      .detectAllFaces(img, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 }))
      .withFaceLandmarks()
      .withFaceDescriptors();

    const faceCount = detections.length;
    if (faceCount === 0) return { faces: [], faceCount };

    const personsWithDescriptors = persons.filter((p) => p.descriptors.length > 0);
    if (personsWithDescriptors.length === 0) return { faces: [], faceCount };

    const labeled = personsWithDescriptors.map(
      (p) =>
        new faceapi.LabeledFaceDescriptors(
          p.id!,
          p.descriptors.map((d) => new Float32Array(d))
        )
    );
    const matcher = new faceapi.FaceMatcher(labeled, 0.6);

    const faces: FaceTag[] = [];
    const seenPersonIds = new Set<string>();

    for (const detection of detections) {
      const match = matcher.findBestMatch(detection.descriptor);
      if (match.label !== 'unknown') {
        const person = personsWithDescriptors.find((p) => p.id === match.label);
        if (person && !seenPersonIds.has(person.id!)) {
          seenPersonIds.add(person.id!);
          faces.push({
            personId: person.id!,
            personName: person.name,
            confidence: parseFloat((1 - match.distance).toFixed(3)),
          });
        }
      }
    }

    return { faces, faceCount };
  }

  /**
   * Detect all faces in a photo with bounding boxes and optional person match.
   * Used in the swipe UI so users can tag unknown faces inline.
   */
  async detectFacesForTagging(
    imageUrl: string,
    persons: Person[]
  ): Promise<{ faces: FaceBox[]; naturalWidth: number; naturalHeight: number }> {
    await this.loadModels();
    const img = await this.loadImage(imageUrl);
    const detections = await faceapi
      .detectAllFaces(img, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 }))
      .withFaceLandmarks()
      .withFaceDescriptors();

    const personsWithDescriptors = persons.filter((p) => p.descriptors.length > 0);
    let matcher: faceapi.FaceMatcher | null = null;
    if (personsWithDescriptors.length > 0) {
      const labeled = personsWithDescriptors.map(
        (p) =>
          new faceapi.LabeledFaceDescriptors(
            p.id!,
            p.descriptors.map((d) => new Float32Array(d))
          )
      );
      matcher = new faceapi.FaceMatcher(labeled, 0.6);
    }

    const faces: FaceBox[] = detections.map((det) => {
      const box = det.detection.box;
      let personId: string | null = null;
      let personName: string | null = null;
      let confidence = 0;

      if (matcher) {
        const match = matcher.findBestMatch(det.descriptor);
        if (match.label !== 'unknown') {
          const person = personsWithDescriptors.find((p) => p.id === match.label);
          if (person) {
            personId = person.id!;
            personName = person.name;
            confidence = parseFloat((1 - match.distance).toFixed(3));
          }
        }
      }

      return {
        x: box.x, y: box.y, width: box.width, height: box.height,
        descriptor: Array.from(det.descriptor),
        personId, personName, confidence,
      };
    });

    return { faces, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight };
  }
}
