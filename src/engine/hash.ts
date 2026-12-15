// 32-bit FNV-1a over a stream of int32 values (fed byte by byte, little endian).

export class Fnv1a {
  private h = 0x811c9dc5;

  int(v: number): this {
    let x = v | 0;
    for (let b = 0; b < 4; b++) {
      this.h ^= x & 0xff;
      this.h = Math.imul(this.h, 0x01000193);
      x >>>= 8;
    }
    return this;
  }

  string(s: string): this {
    this.int(s.length);
    for (let i = 0; i < s.length; i++) this.int(s.charCodeAt(i));
    return this;
  }

  digest(): number {
    return this.h >>> 0;
  }
}

export function hex32(n: number): string {
  return (n >>> 0).toString(16).padStart(8, "0");
}
