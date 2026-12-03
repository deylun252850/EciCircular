import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { DetectedObject } from '@tensorflow-models/coco-ssd';
import type * as CocoSsd from '@tensorflow-models/coco-ssd';

export interface RealtimeDetection {
  bbox: [number, number, number, number];
  className: string;
  score: number;
}

const RELEVANT_COCO_CLASSES = new Set([
  'bottle',
  'cup',
  'bowl',
  'wine glass',
  'book',
  'vase',
]);

export function isRelevantRealtimeClass(className: string): boolean {
  return RELEVANT_COCO_CLASSES.has(className.toLowerCase());
}

export function calculateIntersectionOverUnion(
  first: [number, number, number, number],
  second: [number, number, number, number],
): number {
  const [firstLeft, firstTop, firstWidth, firstHeight] = first;
  const [secondLeft, secondTop, secondWidth, secondHeight] = second;
  const firstRight = firstLeft + firstWidth;
  const firstBottom = firstTop + firstHeight;
  const secondRight = secondLeft + secondWidth;
  const secondBottom = secondTop + secondHeight;
  const intersectionWidth = Math.max(0, Math.min(firstRight, secondRight) - Math.max(firstLeft, secondLeft));
  const intersectionHeight = Math.max(0, Math.min(firstBottom, secondBottom) - Math.max(firstTop, secondTop));
  const intersectionArea = intersectionWidth * intersectionHeight;
  const unionArea = firstWidth * firstHeight + secondWidth * secondHeight - intersectionArea;
  return unionArea > 0 ? intersectionArea / unionArea : 0;
}

export function filterRealtimeDetections(found: DetectedObject[]): RealtimeDetection[] {
  const filtered = found
    .filter((item) => item.score >= 0.5)
    .filter((item) => isRelevantRealtimeClass(item.class))
    .map((item) => ({
      bbox: item.bbox,
      className: item.class,
      score: item.score,
    }))
    .sort((first, second) => {
      const firstPriority = first.className === 'bottle' ? 1 : 0;
      const secondPriority = second.className === 'bottle' ? 1 : 0;
      if (firstPriority !== secondPriority) return secondPriority - firstPriority;
      return second.score - first.score;
    });

  const unique: RealtimeDetection[] = [];
  for (const candidate of filtered) {
    const redundant = unique.some((existing) => {
      if (existing.className !== candidate.className) return false;
      return calculateIntersectionOverUnion(existing.bbox, candidate.bbox) >= 0.55;
    });
    if (!redundant) unique.push(candidate);
  }
  return unique;
}

interface RealtimeDetectionState {
  detections: RealtimeDetection[];
  loading: boolean;
  enabled: boolean;
  error: string;
  toggle: () => void;
  stop: () => void;
}

export function shouldRunRealtimeDetection(
  video: HTMLVideoElement | null,
  enabled: boolean,
  visibilityState: DocumentVisibilityState = 'visible',
  inferenceInProgress = false,
): boolean {
  return enabled &&
    visibilityState === 'visible' &&
    Boolean(video) &&
    Boolean(video?.readyState && video.readyState >= 2) &&
    Boolean(video?.videoWidth && video.videoHeight) &&
    !inferenceInProgress;
}

export function useRealtimeDetection(videoRef: RefObject<HTMLVideoElement>, enabledByCamera: boolean): RealtimeDetectionState {
  const modelRef = useRef<CocoSsd.ObjectDetection | null>(null);
  const timerRef = useRef<number | null>(null);
  const inferenceInProgressRef = useRef(false);
  const mountedRef = useRef(true);
  const enabledRef = useRef(false);
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [detections, setDetections] = useState<RealtimeDetection[]>([]);

  const stop = useCallback(() => {
    enabledRef.current = false;
    setEnabled(false);
    setDetections([]);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const runLoop = useCallback(async () => {
    if (!mountedRef.current || !enabledRef.current) return;
    if (document.visibilityState !== 'visible') {
      timerRef.current = window.setTimeout(() => void runLoop(), 1000);
      return;
    }
    const video = videoRef.current;
    if (!shouldRunRealtimeDetection(video, enabledRef.current, document.visibilityState, inferenceInProgressRef.current)) {
      timerRef.current = window.setTimeout(() => void runLoop(), 500);
      return;
    }
    if (!video) return;
    if (!modelRef.current || inferenceInProgressRef.current) {
      timerRef.current = window.setTimeout(() => void runLoop(), 500);
      return;
    }

    inferenceInProgressRef.current = true;
    try {
      const found = await modelRef.current.detect(video, 10, 0.4) as DetectedObject[];
      if (mountedRef.current && enabledRef.current) {
        setDetections(filterRealtimeDetections(found));
        setError('');
      }
    } catch (inferenceError) {
      if (mountedRef.current) {
        setError(inferenceError instanceof Error
          ? inferenceError.message
          : 'No se pudo ejecutar la detección local.');
      }
    } finally {
      inferenceInProgressRef.current = false;
      if (mountedRef.current && enabledRef.current) {
        timerRef.current = window.setTimeout(() => void runLoop(), 600);
      }
    }
  }, [videoRef]);

  const loadAndStart = useCallback(async () => {
    if (!enabledByCamera) return;
    setLoading(true);
    setError('');
    try {
      if (!modelRef.current) {
        await import('@tensorflow/tfjs');
        const cocoSsd = await import('@tensorflow-models/coco-ssd');
        modelRef.current = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
      }
      if (!mountedRef.current) return;
      enabledRef.current = true;
      setEnabled(true);
      setLoading(false);
      await runLoop();
    } catch (loadError) {
      enabledRef.current = false;
      setEnabled(false);
      setLoading(false);
      setError(loadError instanceof Error
        ? `No se pudo cargar la detección local: ${loadError.message}`
        : 'No se pudo cargar la detección local.');
    }
  }, [enabledByCamera, runLoop]);

  const toggle = useCallback(() => {
    if (enabledRef.current) {
      stop();
      return;
    }
    void loadAndStart();
  }, [loadAndStart, stop]);

  useEffect(() => {
    if (!enabledByCamera) stop();
  }, [enabledByCamera, stop]);

  useEffect(() => {
    mountedRef.current = true;
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') stop();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      mountedRef.current = false;
      stop();
      modelRef.current = null;
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [stop]);

  return { detections, loading, enabled, error, toggle, stop };
}
