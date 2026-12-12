import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseLocal } from "../web/mini/parser.js";
import { rewardCapability } from "../web/mini/reward.js";
import type { MiniTool } from "../web/mini/reward.js";

const arrayBuffer = (buffer: Uint8Array) => Uint8Array.from(buffer).buffer;
const fixture = (name: string) =>
  readFile(new URL(`./fixtures/${name}`, import.meta.url));

test("local Nikon JPEG count agrees with documented ExifTool fixtures", async () => {
  for (const [name, expected] of [
    ["NikonD70.jpg", 526],
    ["NikonD2Hs.jpg", 2],
  ] as const) {
    const parsed = parseLocal(arrayBuffer(await fixture(name)));
    assert.equal(parsed.status, "ok");
    assert.equal(parsed.count, expected);
    assert.match(parsed.model!, /NIKON/i);
  }
});

test("unsupported camera counts are not invented", async () => {
  for (const name of [
    "Canon1DmkIII.jpg",
    "Pentax.jpg",
    "Sony.jpg",
    "FujiFilm.jpg",
    "Olympus.jpg",
    "Panasonic.jpg",
  ]) {
    const parsed = parseLocal(arrayBuffer(await fixture(name)));
    assert.equal(parsed.status, "no_count", name);
    assert.equal(parsed.count, undefined);
  }
});

test("Nikon n/a is missing while zero and other counts remain valid", async () => {
  const jpeg = await fixture("NikonD70.jpg");
  assert.equal(jpeg.readUInt32BE(0x580), 526);
  jpeg.writeUInt32BE(0xfffff7ff, 0x580);
  const missing = parseLocal(arrayBuffer(jpeg));
  assert.equal(missing.status, "no_count");
  assert.equal(missing.count, undefined);
  for (const count of [0, 526, 0xfffff800]) {
    jpeg.writeUInt32BE(count, 0x580);
    const parsed = parseLocal(arrayBuffer(jpeg));
    assert.equal(parsed.status, "ok");
    assert.equal(parsed.count, count);
  }
});

test("conflicting Nikon counts are rejected in either order", async () => {
  const jpeg = await fixture("NikonD70.jpg");
  jpeg.copy(jpeg, 0x584, 0x578, 0x584);
  assert.equal(parseLocal(arrayBuffer(jpeg)).count, 526);
  for (const [a, b] of [
    [526, 153],
    [153, 526],
  ] as const) {
    jpeg.writeUInt32BE(a, 0x580);
    jpeg.writeUInt32BE(b, 0x58c);
    const parsed = parseLocal(arrayBuffer(jpeg));
    assert.equal(parsed.status, "corrupt");
    assert.equal(parsed.count, undefined);
  }
});

test("RATIONAL and SRATIONAL references must fit inside EXIF", async () => {
  for (const [offset, type] of [
    [0x174, 5],
    [0x1d4, 10],
  ] as const) {
    const jpeg = await fixture("NikonD70.jpg");
    assert.equal(jpeg.readUInt16BE(offset - 6), type);
    for (const value of [0xffffffff, 2724 - 30 - 7]) {
      jpeg.writeUInt32BE(value, offset);
      assert.equal(parseLocal(arrayBuffer(jpeg)).status, "corrupt");
    }
  }
});

test("every truncated Nikon fixture fails before returning a count", async () => {
  for (const name of ["NikonD70.jpg", "NikonD2Hs.jpg"]) {
    const jpeg = await fixture(name);
    for (let end = 0; end < jpeg.length; end++) {
      const parsed = parseLocal(arrayBuffer(jpeg.subarray(0, end)));
      assert.equal(
        parsed.status,
        end < 2 ? "unsupported" : "corrupt",
        name + " prefix " + end
      );
      assert.equal(parsed.count, undefined);
    }
  }
});

test("JPEG requires a frame and nonempty scans, tolerating fill, stuffing and restart markers", async () => {
  const jpeg = await fixture("NikonD70.jpg");
  const app = jpeg.subarray(0, 2724);
  const frame = jpeg.subarray(2862, 2881);
  const scan = jpeg.subarray(3019, 3033);
  const data = Buffer.from([0x11, 0xff, 0, 0xd9, 0xff, 0xff, 0xd0, 0x22]);
  const eoi = Buffer.from([0xff, 0xd9]);
  for (const parts of [
    [],
    [frame],
    [scan, data],
    [frame, scan],
    [frame, scan, data, scan],
  ]) {
    const parsed = parseLocal(arrayBuffer(Buffer.concat([app, ...parts, eoi])));
    assert.equal(parsed.status, "corrupt");
  }
  const multi = Buffer.concat([
    app,
    Buffer.from([255]),
    frame,
    scan,
    data,
    scan,
    data,
    eoi,
  ]);
  assert.equal(parseLocal(arrayBuffer(multi)).count, 526);
});

test("missing EXIF, RAW magic and corrupt IFD offsets have distinct results", async () => {
  const original = await fixture("NikonD70.jpg");
  const stripped = Buffer.concat([
    original.subarray(0, 20),
    original.subarray(2724),
  ]);
  assert.equal(parseLocal(arrayBuffer(stripped)).status, "no_exif");
  for (const magic of [
    [73, 73, 42, 0],
    [77, 77, 0, 42],
    [0, 0, 0, 24, 102, 116, 121, 112],
  ]) {
    assert.equal(
      parseLocal(arrayBuffer(new Uint8Array(magic))).status,
      "unsupported"
    );
  }
  const corrupt = Uint8Array.from(original);
  const exif = original.indexOf("Exif\0\0");
  assert.ok(exif >= 0);
  // Skip the EXIF identifier and TIFF byte order + magic to break the IFD offset.
  const firstDirectory = exif + 6 + 4;
  corrupt.fill(255, firstDirectory, firstDirectory + 4);
  assert.equal(parseLocal(arrayBuffer(corrupt)).status, "corrupt");
});

test("reward needs platform activation, a known version >=9533, and the method", async () => {
  const tool: MiniTool = {
    rewardAuthor: async () => ({ errMsg: "rewardAuthor:ok" }),
  };
  assert.equal(await rewardCapability(undefined, true), null);
  for (const version of [undefined, "garbage", 9532999, 9533, Infinity]) {
    assert.equal(
      await rewardCapability(
        {
          launchOptions: { miniToolEnv: { buildVersion: version } },
          miniTool: tool,
        },
        true
      ),
      null
    );
  }
  const xhs = {
    launchOptions: { miniToolEnv: { buildVersion: 9533000 } },
    miniTool: tool,
  };
  assert.equal(await rewardCapability(xhs, false), null);
  assert.equal(await rewardCapability(xhs, true), tool);
  assert.equal(await rewardCapability({ ...xhs, miniTool: {} }, true), null);
  assert.equal(
    (await rewardCapability(
      {
        miniTool: {
          ...tool,
          getLaunchOptions: async () => ({
            miniToolEnv: { buildVersion: "9560001" },
          }),
        },
      },
      true
    )) !== null,
    true
  );
  assert.equal(
    await rewardCapability(
      {
        miniTool: {
          ...tool,
          getLaunchOptions: async () => {
            throw new Error();
          },
        },
      },
      true
    ),
    null
  );
});
