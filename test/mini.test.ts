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

test("missing EXIF, RAW magic, truncation, and corrupt offsets degrade without throwing", async () => {
  assert.equal(
    parseLocal(arrayBuffer(new Uint8Array([255, 216, 255, 218, 0, 2]))).status,
    "no_exif"
  );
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
  const original = await fixture("NikonD70.jpg");
  for (let end = 0; end < original.length; end += 17)
    assert.doesNotThrow(() =>
      parseLocal(arrayBuffer(original.subarray(0, end)))
    );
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
