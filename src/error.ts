import type { XcodeProjectErrorCode } from "./types.js";

export const REPAIR_PROJECT =
  "Open the project in Xcode and repair its project file.";

export function isEnoent(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    cause.code === "ENOENT"
  );
}

export class XcodeProjectError extends Error {
  override readonly name = "XcodeProjectError" as const;
  readonly code: XcodeProjectErrorCode;
  readonly remedy: string;
  readonly unsupported: boolean;

  constructor(
    code: XcodeProjectErrorCode,
    message: string,
    remedy: string,
    options?: { cause?: unknown; unsupported?: boolean },
  ) {
    super(message, options);
    this.code = code;
    this.remedy = remedy;
    this.unsupported = options?.unsupported ?? false;
  }
}
