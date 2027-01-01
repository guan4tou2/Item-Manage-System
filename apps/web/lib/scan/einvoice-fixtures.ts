/**
 * 電子發票 QR 測試資料：財政部規格書 1.9 版第貳章的範例原文，非真實發票。
 * 與 API 測試的 `tests/einvoice_fixtures.py` 相同。
 */
export const SPEC_HEADER =
  "AB112233441020523999900000144000001540000000001234567ydXZt4LAN1UHN/j1juVcRA=="
export const SPEC_LEFT = `${SPEC_HEADER}:**********:3:3:1:乾電池:1:105:`
export const SPEC_RIGHT = "**口罩:1:210:牛奶:1:25"
