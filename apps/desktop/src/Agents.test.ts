import { expect, test } from "vitest";
import { ago } from "@/Agents";

test("ago formats elapsed time compactly", () => {
  expect([0, 59_000, 180_000, 2 * 3_600_000, 50 * 3_600_000].map(ago)).toEqual(["<1m", "<1m", "3m", "2h", "2d"]);
});
