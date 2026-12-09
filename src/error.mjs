export const REPAIR_PROJECT =
  "Open the project in Xcode and repair its project file.";

/** @typedef {import("../index.mjs").XcodeProjectErrorCode} XcodeProjectErrorCode */

export class XcodeProjectError extends Error {
  /**
   * @param {XcodeProjectErrorCode} code
   * @param {string} message
   * @param {string} remedy
   * @param {{ cause?: unknown, unsupported?: boolean }} [options]
   */
  constructor(code, message, remedy, options) {
    super(message, options);
    this.name = /** @type {const} */ ("XcodeProjectError");
    this.code = code;
    this.remedy = remedy;
    this.unsupported = options?.unsupported ?? false;
  }
}
