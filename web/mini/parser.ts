// Deliberately narrow: JPEG EXIF, Nikon type-3 MakerNote, public tag 0x00a7.
// Tag reference: https://exiftool.org/TagNames/Nikon.html
export interface LocalResult {
  status: "ok" | "no_exif" | "no_count" | "unsupported" | "corrupt";
  model?: string;
  count?: number;
}

// Classic TIFF field types 1–13 (BYTE through IFD), indexed by type ID.
const TIFF_WIDTH = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
const SHUTTER_COUNT = 0x00a7;
// ExifTool Nikon.pm maps this exact ShutterCount value to n/a.
const NIKON_UNAVAILABLE = 0xfffff7ff;

// Find the next segment without decoding pixels. FF00 represents a data byte,
// and restart markers (possibly preceded by fill bytes) stay inside the scan.
function scanEnd(bytes: Uint8Array, start: number): number {
  let offset = start;
  let hasData = false;
  while (offset < bytes.length) {
    const prefix = bytes.indexOf(0xff, offset);
    if (prefix < 0) break;
    if (prefix > offset) hasData = true;
    offset = prefix + 1;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++]!;
    if (marker === 0) hasData = true;
    else if (marker < 0xd0 || marker > 0xd7) {
      if (!hasData) throw new Error();
      return prefix;
    }
  }
  throw new Error();
}

export function parseLocal(buffer: ArrayBuffer): LocalResult {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 255 || bytes[1] !== 216) return { status: "unsupported" };
  try {
    const view = new DataView(buffer);
    let offset = 2;
    let result: LocalResult | undefined;
    let frameComponents = 0;
    let scanned = false;
    while (offset + 2 <= bytes.length) {
      if (bytes[offset++] !== 255) throw new Error();
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++]!;
      if (marker === 0xd9) {
        if (!scanned) throw new Error();
        return result ?? { status: "no_exif" };
      }
      if (marker === 0 || (marker >= 0xd0 && marker <= 0xd8)) throw new Error();
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) throw new Error();
      // Check frame/scan headers and require EOI even when APP1 is intact.
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        ![0xc4, 0xc8, 0xcc].includes(marker)
      ) {
        if (frameComponents || length < 11) throw new Error();
        frameComponents = bytes[offset + 7]!;
        if (length !== 8 + 3 * frameComponents || !view.getUint16(offset + 5))
          throw new Error();
      } else if (marker === 0xda) {
        const components = bytes[offset + 2]!;
        if (
          !components ||
          components > frameComponents ||
          length !== 6 + 2 * components
        )
          throw new Error();
        offset = scanEnd(bytes, offset + length);
        scanned = true;
        continue;
      } else if (
        !result &&
        marker === 0xe1 &&
        length >= 8 &&
        ascii(offset + 2, 6) === "Exif\0\0"
      ) {
        result = tiff(offset + 8, offset + length);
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
        function entries(relative: number, uniqueTag?: number) {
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
            const width = TIFF_WIDTH[type];
            if (!width) continue; // Unknown types have no reliable storage size.
            const size = n * width;
            const at = size <= 4 ? e + 8 : start + value;
            check(at, size);
            const tag = u16(e);
            const previous = tag === uniqueTag && tags.get(tag);
            if (
              previous &&
              (previous.type !== type ||
                previous.count !== n ||
                previous.value !== value)
            )
              throw new Error();
            tags.set(tag, { type, count: n, at, value });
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
      const count = nikon
        .entries(nikon.first, SHUTTER_COUNT)
        .get(SHUTTER_COUNT);
      if (
        !count ||
        count.type !== 4 ||
        count.count !== 1 ||
        count.value === NIKON_UNAVAILABLE
      )
        return missing;
      return { status: "ok", model, count: count.value };
    }
  } catch {
    return { status: "corrupt" };
  }
}
