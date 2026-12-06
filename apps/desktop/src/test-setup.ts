import "@testing-library/jest-dom/vitest";
// jsdom has no ResizeObserver; the terminal panel only needs it to exist.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
