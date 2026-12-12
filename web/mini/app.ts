import { parseLocal } from "./parser.js";
import { rewardCapability } from "./reward.js";
import type { Xhs } from "./reward.js";

const input = document.querySelector<HTMLInputElement>("#photo")!;
const result = document.querySelector<HTMLElement>("#result")!;
const reward = document.querySelector<HTMLButtonElement>("#reward")!;
const ORIGINAL =
  "请从存储卡复制相机直出 JPEG 原始文件后重试；相册、聊天转存或编辑可能移除 EXIF。";
let activeReader: FileReader | undefined;
input.addEventListener("change", () => {
  const file = input.files && input.files[0];
  input.value = "";
  if (!file) return;
  activeReader?.abort();
  if (file.size > 25 * 1024 * 1024) {
    result.textContent = "文件超过 25 MiB，请选择较小的原始 JPEG。";
    return;
  }
  result.textContent = "正在本机读取…";
  const reader = new FileReader();
  activeReader = reader;
  const timer = setTimeout(() => {
    if (reader !== activeReader) return;
    reader.abort();
    result.textContent = "读取超时，请重新选择文件。";
  }, 10000);
  reader.onloadend = () => {
    clearTimeout(timer);
    if (reader === activeReader) activeReader = undefined;
  };
  reader.onerror = reader.onabort = () => {
    if (reader === activeReader)
      result.textContent = "无法读取文件，请重新选择原始 JPEG。";
  };
  reader.onload = () => {
    if (reader !== activeReader) return;
    const parsed = parseLocal(reader.result as ArrayBuffer);
    if (parsed.status === "ok")
      result.textContent = `${parsed.model || "Nikon 相机"} · 快门计数 ${parsed.count} 次\n计数来源：Nikon MakerNote 0x00a7。仅供参考，不是机身状态鉴定。`;
    else if (parsed.status === "unsupported")
      result.textContent =
        "本版仅解析 JPEG，不支持 RAW（NEF/CR2/CR3/ARW/RW2/DNG）或 HEIC。请选择相机直出的 JPEG，转换格式可能丢失快门计数。";
    else if (parsed.status === "no_exif")
      result.textContent = `没有找到 EXIF。${ORIGINAL}`;
    else if (parsed.status === "no_count")
      result.textContent = `${parsed.model ? parsed.model + "：" : ""}未读取到支持的快门字段。本版仅支持部分 Nikon JPEG，未读到不代表快门为零。${ORIGINAL}`;
    else result.textContent = `文件不完整或 EXIF 无法解析。${ORIGINAL}`;
  };
  try {
    reader.readAsArrayBuffer(file);
  } catch {
    clearTimeout(timer);
    result.textContent = "文件读取不可用，请重新选择文件或换设备尝试。";
  }
});

// Enable only after the owner has activated reward access on the platform.
const REWARD_ACTIVATED = false;
void rewardCapability(
  (window as Window & { xhs?: Xhs }).xhs,
  REWARD_ACTIVATED
).then((tool) => {
  if (!tool) return;
  reward.hidden = false;
  reward.addEventListener("click", async () => {
    reward.disabled = true;
    const status = document.querySelector<HTMLElement>("#reward-status")!;
    try {
      const response = await tool.rewardAuthor!();
      status.textContent =
        response.errMsg === "rewardAuthor:ok"
          ? "赞赏流程已返回。查询功能始终免费。"
          : "赞赏暂不可用，查询不受影响。";
    } catch {
      status.textContent = "赞赏暂不可用，查询不受影响。";
    } finally {
      reward.disabled = false;
    }
  });
});
