import { expect, test } from "vitest";
import { friendlyError, providerHint } from "./ipc";

test("every mapped error gets plain language with a next step", () => {
  const e = (code: string, message = "raw") => friendlyError({ code, message });
  expect(e("NO_API_KEY")).toMatch(/Settings/);
  expect(e("CREDENTIAL_STORE_UNAVAILABLE")).toMatch(/password store/);
  expect(e("BUSY")).toMatch(/Stop/);
  expect(e("ATTACHMENT_CHANGED", "“a.txt” changed")).toBe("“a.txt” changed");
  expect(e("PROVIDER_ERROR", "Anthropic API 401 authentication_error: invalid x-api-key")).toMatch(/did not accept the API key/);
  expect(friendlyError("boom")).toBe("boom");
});

test("provider failures map by status and kind", () => {
  expect(providerHint("Anthropic API 429 rate_limit_error: slow down")).toMatch(/Wait a minute/);
  expect(providerHint("Anthropic API 529 overloaded_error: busy")).toMatch(/busy/);
  expect(providerHint("Anthropic API 403 permission_error: no")).toMatch(/not allowed/);
  expect(providerHint("network error: dns")).toMatch(/internet connection/);
  expect(providerHint("the response stream ended before it was complete")).toMatch(/Send the message again/);
  expect(providerHint("Anthropic API 400 invalid_request_error: x")).toBe("Anthropic returned an error: Anthropic API 400 invalid_request_error: x");
});
