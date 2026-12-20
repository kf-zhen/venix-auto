// Starts Vitest from a working directory with an uppercase drive letter.
// VS Code opens this workspace as c:\...; started from there, Vitest loads two
// copies of itself on Windows and every test file fails with "failed to find
// the current suite".
import { pathToFileURL } from "node:url";

const cwd = process.cwd().replace(/^[a-z]:/, (drive) => drive.toUpperCase());
process.chdir(cwd);
await import(pathToFileURL(`${cwd}/node_modules/vitest/vitest.mjs`).href);
