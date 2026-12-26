#!/usr/bin/env node
/**
 * Dependency-free benchmark for the experimental local AES-256-GCM vault.
 * Runs entirely in a temporary directory and never prints the secret value or
 * passphrase. Output is JSON so it can be archived with a vault audit report.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { initVault, setSecret, getSecrets } from '../src/secrets.mjs';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((acc, value) => acc + value, 0);
  return {
    count: values.length,
    meanMs: Number((sum / Math.max(1, values.length)).toFixed(3)),
    minMs: Number((sorted[0] ?? 0).toFixed(3)),
    p50Ms: Number(percentile(sorted, 50).toFixed(3)),
    p95Ms: Number(percentile(sorted, 95).toFixed(3)),
    p99Ms: Number(percentile(sorted, 99).toFixed(3)),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
  };
}

export function benchmarkVault({ iterations = 20, secretBytes = 256, now = () => performance.now() } = {}) {
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 10000) {
    throw new Error('iterations must be an integer between 1 and 10000');
  }
  if (!Number.isInteger(secretBytes) || secretBytes < 1 || secretBytes > 1024 * 1024) {
    throw new Error('secretBytes must be an integer between 1 and 1048576');
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modesmith-vault-benchmark-'));
  const file = path.join(dir, 'vault.json');
  const passphrase = 'benchmark-passphrase-only';
  const env = { ...process.env, MODESMITH_SECRETS_BACKEND: 'vault', MODESMITH_KEYCHAIN_BACKEND: 'none' };
  const value = 'v'.repeat(secretBytes);
  const writeSamples = [];
  const readSamples = [];
  try {
    initVault({ file, passphrase, env });
    for (let i = 0; i < iterations; i += 1) {
      const writeStart = now();
      setSecret({ file, passphrase, name: `BENCH_${i}`, value, env });
      writeSamples.push(now() - writeStart);
      const readStart = now();
      const loaded = getSecrets({ file, passphrase, names: [`BENCH_${i}`], env });
      readSamples.push(now() - readStart);
      if (loaded[`BENCH_${i}`] !== value) throw new Error('benchmark round-trip mismatch');
    }
    const envelope = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      ok: true,
      iterations,
      secretBytes,
      envelope: {
        version: envelope.version,
        kdf: envelope.kdf,
        saltBytes: Buffer.from(envelope.salt, 'base64').length,
        ivBytes: Buffer.from(envelope.iv, 'base64').length,
        tagBytes: Buffer.from(envelope.tag, 'base64').length,
        fileBytes: fs.statSync(file).size,
      },
      writeMs: summarize(writeSamples),
      readMs: summarize(readSamples),
      note: 'scrypt key derivation dominates each write/read; values are machine-local measurements, not an audit.',
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const options = { iterations: 20, secretBytes: 256 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--iterations') options.iterations = Number(argv[++i]);
    else if (arg === '--secret-bytes') options.secretBytes = Number(argv[++i]);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    console.log(JSON.stringify(benchmarkVault(options), null, 2));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: { code: 'BENCHMARK_FAILED', message: error?.message ?? String(error) } }, null, 2));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
