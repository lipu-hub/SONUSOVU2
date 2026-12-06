declare module 'JSCPP' {
  export interface JscppConfig {
    stdio?: {
      write?: (chunk: string) => void;
    };
    unsigned_overflow?: 'error' | 'warn' | 'ignore';
    maxTimeout?: number;
  }

  export interface JscppEngine {
    run: (code: string, input?: string, config?: JscppConfig) => number;
  }

  const JSCPP: JscppEngine;
  export default JSCPP;
}
