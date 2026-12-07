import { expect, test } from "vitest";
import { friendlyError } from "./ipc";

test("mapped errors get plain language with a next step", () => {
  const e = (code: string, message = "raw") => friendlyError({ code, message });
  expect(e("CREDENTIAL_STORE_UNAVAILABLE")).toMatch(/password store/);
  expect(e("BUSY")).toMatch(/Stop/);
  expect(e("INVALID_INPUT", "bad name")).toBe("bad name");
  expect(friendlyError("boom")).toBe("boom");
});
