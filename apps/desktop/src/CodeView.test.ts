import { expect, test } from "vitest";
import { parseDiff } from "@/CodeView";

test("parseDiff numbers old and new lines and drops file headers", () => {
  const rows = parseDiff("diff --git a/x b/x\nindex 1..2\n--- a/x\n+++ b/x\n@@ -3,2 +3,2 @@ fn\n keep\n-old\n+new\n");
  expect(rows.map((r) => [r.kind, r.old, r.new, r.text])).toEqual([
    ["hunk", undefined, undefined, "@@ -3,2 +3,2 @@ fn"],
    ["ctx", 3, 3, "keep"],
    ["del", 4, undefined, "old"],
    ["add", undefined, 4, "new"],
  ]);
});
