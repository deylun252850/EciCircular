export interface AnalysisGate {
  tryAcquire(): boolean;
  release(): void;
}

export function createAnalysisGate(): AnalysisGate;
