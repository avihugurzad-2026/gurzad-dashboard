// Stand-in for 'sharp' on Workers (sharp is a native module). Uses the Cloudflare Images binding
// (env.IMAGES) for the few operations the API needs: rotate (EXIF), resize, jpeg/webp/png output.
// If the binding is missing or fails, toBuffer() returns the original bytes (callers already tolerate that).
type Fit = 'inside' | 'cover' | 'contain' | 'fill' | 'outside';
type ResizeOpts = { width?: number; height?: number; fit?: Fit; withoutEnlargement?: boolean; position?: string };

const FIT: Record<string, string> = { inside: 'scale-down', cover: 'cover', contain: 'contain', fill: 'cover', outside: 'cover' };

class Pipeline {
  private resizeOpts: ResizeOpts | null = null;
  private format: { type: string; quality?: number } | null = null;
  constructor(private input: Uint8Array) {}
  rotate() { return this; } // Cloudflare Images applies EXIF orientation itself
  resize(a: number | ResizeOpts, b?: number, c?: ResizeOpts) {
    this.resizeOpts = typeof a === 'number' ? { width: a, height: b, ...(c || {}) } : a;
    return this;
  }
  jpeg(o: { quality?: number } = {}) { this.format = { type: 'image/jpeg', quality: o.quality }; return this; }
  webp(o: { quality?: number } = {}) { this.format = { type: 'image/webp', quality: o.quality }; return this; }
  png() { this.format = { type: 'image/png' }; return this; }
  async toBuffer(): Promise<Buffer> {
    const images = (globalThis as any).__CF_ENV?.IMAGES;
    if (!images) return Buffer.from(this.input);
    try {
      const stream = new Blob([this.input]).stream();
      let t = images.input(stream);
      if (this.resizeOpts) {
        const r = this.resizeOpts;
        const fit = r.fit === 'inside' && !r.withoutEnlargement ? 'contain' : FIT[r.fit || 'cover'];
        t = t.transform({ width: r.width, height: r.height, fit });
      }
      const out = await t.output({ format: this.format?.type || 'image/jpeg', quality: this.format?.quality });
      return Buffer.from(await out.response().arrayBuffer());
    } catch (e) {
      console.error('images binding failed, keeping original', (e as Error).message);
      return Buffer.from(this.input);
    }
  }
}

export default function sharp(input: Uint8Array | ArrayBuffer) {
  return new Pipeline(input instanceof Uint8Array ? input : new Uint8Array(input));
}
