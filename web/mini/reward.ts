interface LaunchOptions {
  miniToolEnv?: { buildVersion?: unknown };
}
export interface MiniTool {
  getLaunchOptions?: () => Promise<LaunchOptions>;
  rewardAuthor?: () => Promise<{ errMsg?: string }>;
}
export interface Xhs {
  launchOptions?: LaunchOptions;
  miniTool?: MiniTool;
}

export async function rewardCapability(
  xhs: Xhs | undefined,
  activated: boolean
): Promise<MiniTool | null> {
  if (!activated) return null;
  const tool = xhs && xhs.miniTool;
  if (!tool || typeof tool.rewardAuthor !== "function") return null;
  // buildVersion includes three trailing build digits, e.g. 9533000 → 9533.
  const read = (options: LaunchOptions | undefined) => {
    const value =
      options && options.miniToolEnv && options.miniToolEnv.buildVersion;
    if (
      (typeof value !== "string" && typeof value !== "number") ||
      !/^[1-9]\d{6,}$/.test(String(value))
    )
      return null;
    const n = Number(value);
    return Number.isSafeInteger(n) ? Math.floor(n / 1000) : null;
  };
  let version = read(xhs && xhs.launchOptions);
  try {
    if (version === null && typeof tool.getLaunchOptions === "function")
      version = read(await tool.getLaunchOptions());
  } catch {
    return null;
  }
  return version !== null && version >= 9533 ? tool : null;
}
