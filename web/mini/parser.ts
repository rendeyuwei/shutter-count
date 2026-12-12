// Deliberately narrow: JPEG EXIF, Nikon type-3 MakerNote, public tag 0x00a7.
// Tag reference: https://exiftool.org/TagNames/Nikon.html
export interface LocalResult {
  status: "ok" | "no_exif" | "no_count" | "unsupported" | "corrupt";
  model?: string;
  count?: number;
}

export function parseLocal(buffer: ArrayBuffer): LocalResult {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 255 || bytes[1] !== 216) return { status: "unsupported" };
  try {
    const view = new DataView(buffer);
    let offset = 2;
    while (offset + 2 <= bytes.length) {
      if (bytes[offset++] !== 255) throw new Error();
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 218 || marker === 217) return { status: "no_exif" };
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) throw new Error();
      if (
        marker === 225 &&
        length >= 8 &&
        ascii(offset + 2, 6) === "Exif\0\0"
      ) {
        return tiff(offset + 8, offset + length);
      }
      offset += length;
    }
    return { status: "corrupt" };

    function ascii(start: number, size: number): string {
      let value = "";
      for (let i = start; i < start + size; i++)
        value += String.fromCharCode(bytes[i]!);
      return value;
    }

    function tiff(base: number, end: number): LocalResult {
      function directory(start: number, limit: number) {
        const order = ascii(start, 2);
        if (order !== "II" && order !== "MM") throw new Error();
        const little = order === "II";
        const check = (p: number, n: number) => {
          if (p < start || p + n > limit) throw new Error();
        };
        const u16 = (p: number) => {
          check(p, 2);
          return view.getUint16(p, little);
        };
        const u32 = (p: number) => {
          check(p, 4);
          return view.getUint32(p, little);
        };
        if (u16(start + 2) !== 42) throw new Error();
        function entries(relative: number) {
          if (relative < 8) throw new Error();
          const p = start + relative;
          const count = u16(p);
          if (count > 4096) throw new Error();
          check(p + 2, count * 12 + 4);
          const tags = new Map<
            number,
            { type: number; count: number; at: number; value: number }
          >();
          for (let i = 0; i < count; i++) {
            const e = p + 2 + i * 12;
            const type = u16(e + 2);
            const n = u32(e + 4);
            const value = u32(e + 8);
            const width = type === 3 ? 2 : type === 4 ? 4 : 1;
            const at = n * width <= 4 ? e + 8 : start + value;
            check(at, n * width);
            tags.set(u16(e), { type, count: n, at, value });
          }
          return tags;
        }
        return { entries, first: u32(start + 4) };
      }
      const outer = directory(base, end);
      const root = outer.entries(outer.first);
      const text = (tag: number) => {
        const entry = root.get(tag);
        return entry && entry.type === 2
          ? ascii(entry.at, Math.min(entry.count, 256))
              .replace(/\0.*$/, "")
              .trim()
          : "";
      };
      const model = text(0x110);
      const missing: LocalResult = { status: "no_count", model };
      if (!/^nikon\b/i.test(text(0x10f))) return missing;
      const exif = root.get(0x8769);
      if (!exif || exif.type !== 4 || exif.count !== 1) return missing;
      const maker = outer.entries(exif.value).get(0x927c);
      if (!maker || maker.type !== 7 || maker.count < 18) return missing;
      if (ascii(maker.at, 6) !== "Nikon\0" || bytes[maker.at + 6] !== 2)
        return missing;
      const nikon = directory(maker.at + 10, maker.at + maker.count);
      const count = nikon.entries(nikon.first).get(0xa7);
      if (!count || count.type !== 4 || count.count !== 1) return missing;
      return { status: "ok", model, count: count.value };
    }
  } catch {
    return { status: "corrupt" };
  }
}
