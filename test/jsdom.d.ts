/**
 * Minimal typing for the jsdom surface the metadata test uses (no `@types/jsdom` in the
 * dev dependencies; the test only parses SVG documents in XML mode).
 */
declare module 'jsdom' {
  export interface JSDOMOptions {
    readonly contentType?: string
    readonly pretendToBeVisual?: boolean
  }

  export class JSDOM {
    constructor(html?: string, options?: JSDOMOptions)
    readonly window: Window & typeof globalThis
  }
}
