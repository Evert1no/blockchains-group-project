// Files the seed script writes for the frontend.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import type { Abi, Address, Hash } from "viem";

export const ABI_FILE = fileURLToPath(
  new URL("../../../frontend/src/generated/abi.ts", import.meta.url),
);
export const DEPLOYMENT_FILE = fileURLToPath(
  new URL("../../../frontend/public/deployment.json", import.meta.url),
);

export interface Deployment {
  chainId: number;
  token: Address;
  escrow: Address;
  seededAtBlock: string;
  deploymentId: Hash;
  snapshotId: string;
}

export function renderAbiFile(tokenAbi: Abi, escrowAbi: Abi): string {
  const literal = (abi: Abi) => JSON.stringify(abi, null, 2);
  return [
    "// GENERATED FILE. Do not edit by hand.",
    "// Regenerate from blockchain/ with `npm run abi` after changing a contract.",
    "",
    `export const tokenAbi = ${literal(tokenAbi)} as const`,
    "",
    `export const escrowAbi = ${literal(escrowAbi)} as const`,
    "",
  ].join("\n");
}

function write(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

export function writeAbiFile(tokenAbi: Abi, escrowAbi: Abi) {
  write(ABI_FILE, renderAbiFile(tokenAbi, escrowAbi));
}

export function readAbiFile(): string | undefined {
  try {
    return readFileSync(ABI_FILE, "utf8").replaceAll("\r\n", "\n");
  } catch {
    return undefined;
  }
}

export function writeDeployment(deployment: Deployment) {
  write(DEPLOYMENT_FILE, `${JSON.stringify(deployment, null, 2)}\n`);
}

export function readDeployment(): Deployment | undefined {
  try {
    return JSON.parse(readFileSync(DEPLOYMENT_FILE, "utf8")) as Deployment;
  } catch {
    return undefined;
  }
}
