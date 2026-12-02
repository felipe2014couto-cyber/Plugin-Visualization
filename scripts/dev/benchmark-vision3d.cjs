#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const webpack = require('webpack');

const root = path.resolve(__dirname, '../..');
const modulePath = process.env.PLAYWRIGHT_MODULE;
if (!modulePath) {
  console.error('Set PLAYWRIGHT_MODULE to the installed Playwright package path.');
  process.exit(2);
}
const { chromium } = require(modulePath);
const outputRoot = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'pims-vision3d-benchmark'));
const sizes = [25, 50, 100, 250, 500];
const repetitions = Number(process.env.VISION3D_BENCHMARK_REPETITIONS || 3);
const warmupMs = Number(process.env.VISION3D_BENCHMARK_WARMUP_MS || 1500);
const sampleMs = Number(process.env.VISION3D_BENCHMARK_SAMPLE_MS || 8000);
const intervalMs = Number(process.env.VISION3D_BENCHMARK_INTERVAL_MS || 1000);
const seed = Number(process.env.VISION3D_BENCHMARK_SEED || 20261202) >>> 0;
const bundleRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pims-v3d-bundle-'));
const pageSize = Number(execFileSync('getconf', ['PAGESIZE'], { encoding: 'utf8' }).trim()) || 4096;
if (!Number.isInteger(repetitions) || repetitions < 3) {
  throw new Error('VISION3D_BENCHMARK_REPETITIONS must be at least 3 for a homologation run.');
}

function compileBundle() {
  return new Promise((resolve, reject) => {
    webpack({
      mode: 'production',
      context: root,
      target: ['web', 'es2020'],
      entry: './scripts/dev/vision3d-benchmark.entry.ts',
      devtool: false,
      output: { path: bundleRoot, filename: 'benchmark.js', clean: true },
      resolve: { extensions: ['.js', '.ts'] },
      module: { rules: [{ test: /\.ts$/, exclude: /node_modules/, use: {
        loader: require.resolve('swc-loader', { paths: [root] }),
        options: { jsc: { target: 'es2020', parser: { syntax: 'typescript' } } },
      } }] },
      optimization: { minimize: true },
      performance: { hints: false },
    }, (error, stats) => {
      if (error) {reject(error); return;}
      if (!stats || stats.hasErrors()) {reject(new Error(stats?.toString({ all: false, errors: true }) || 'Benchmark bundle failed.')); return;}
      resolve(path.join(bundleRoot, 'benchmark.js'));
    });
  });
}

function processTree() {
  const lines = execFileSync('ps', ['-eo', 'pid,ppid,comm'], { encoding: 'utf8' }).trim().split('\n').slice(1);
  return lines.map((line) => {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
    return match ? { pid: Number(match[1]), ppid: Number(match[2]), command: match[3] } : undefined;
  }).filter(Boolean);
}

function processGroupStats() {
  try {
    const processes = processTree();
    const descendants = new Set([process.pid]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const item of processes) {
        if (descendants.has(item.ppid) && !descendants.has(item.pid)) {descendants.add(item.pid); changed = true;}
      }
    }
    let cpuTicks = 0;
    let rssBytes = 0;
    for (const item of processes.filter((candidate) => descendants.has(candidate.pid))) {
      try {
        const stat = fs.readFileSync(`/proc/${item.pid}/stat`, 'utf8');
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/);
        cpuTicks += Number(fields[11] || 0) + Number(fields[12] || 0);
        rssBytes += Number(fields[21] || 0) * pageSize;
      } catch {}
    }
    return { cpuTicks, rssBytes };
  } catch {
    return undefined;
  }
}

function parsePsi(kind) {
  try {
    const line = fs.readFileSync(`/proc/pressure/${kind}`, 'utf8').split('\n').find((row) => row.startsWith('some '));
    const match = line?.match(/avg10=([\d.]+)/);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

function hostSnapshot() {
  const mem = {};
  try {
    fs.readFileSync('/proc/meminfo', 'utf8').split('\n').forEach((line) => {
      const match = line.match(/^([A-Za-z_]+):\s+(\d+)/);
      if (match) {mem[match[1]] = Number(match[2]) * 1024;}
    });
  } catch {}
  let concurrentProcesses = [];
  try {
    concurrentProcesses = execFileSync('ps', ['-eo', 'pid,comm,%cpu,%mem', '--sort=-%cpu'], { encoding: 'utf8' })
      .trim().split('\n').slice(1, 13).map((line) => line.trim().split(/\s+/)).map(([pid, command, cpuPercent, memoryPercent]) => ({
        pid: Number(pid), command, cpuPercent: Number(cpuPercent), memoryPercent: Number(memoryPercent),
      })).filter((item) => item.pid !== process.pid && !/chrom(e|ium)/i.test(item.command));
  } catch {}
  const swapUsedBytes = Math.max(0, (mem.SwapTotal ?? 0) - (mem.SwapFree ?? 0));
  const swapUsedPercent = mem.SwapTotal ? swapUsedBytes * 100 / mem.SwapTotal : 0;
  const cpuPressureSomeAvg10 = parsePsi('cpu');
  const memoryPressureSomeAvg10 = parsePsi('memory');
  const memoryPressureFullAvg10 = (() => {
    try {
      const line = fs.readFileSync('/proc/pressure/memory', 'utf8').split('\n').find((row) => row.startsWith('full '));
      const match = line?.match(/avg10=([\d.]+)/);
      return match ? Number(match[1]) : null;
    } catch {return null;}
  })();
  return {
    capturedAt: new Date().toISOString(),
    loadAverage: os.loadavg(),
    logicalCpus: os.cpus().length,
    memoryTotalBytes: mem.MemTotal ?? null,
    memoryAvailableBytes: mem.MemAvailable ?? null,
    swapTotalBytes: mem.SwapTotal ?? null,
    swapUsedBytes,
    swapUsedPercent,
    cpuPressureSomeAvg10,
    memoryPressureSomeAvg10,
    memoryPressureFullAvg10,
    concurrentProcesses,
    hostPressure: swapUsedPercent >= 50 || (cpuPressureSomeAvg10 ?? 0) >= 20 || (memoryPressureFullAvg10 ?? 0) >= 1,
  };
}

function sampleProcessGroup() {
  const samples = [];
  let previous = processGroupStats();
  let previousAt = performance.now();
  const ticksPerSecond = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim()) || 100;
  const timer = setInterval(() => {
    const value = processGroupStats();
    const now = performance.now();
    if (value && previous) {
      const seconds = Math.max(0.001, (now - previousAt) / 1000);
      const cpuCorePercent = Math.max(0, (value.cpuTicks - previous.cpuTicks) / ticksPerSecond / seconds * 100);
      samples.push({ ...value, cpuMachinePercent: cpuCorePercent / os.cpus().length });
    }
    previous = value;
    previousAt = now;
  }, 1000);
  return {
    stop: () => {
      clearInterval(timer);
      const mean = (key) => samples.length ? samples.reduce((sum, item) => sum + item[key], 0) / samples.length : null;
      const peak = (key) => samples.length ? Math.max(...samples.map((item) => item[key])) : null;
      return { cpuMeanPercent: mean('cpuMachinePercent'), processMemoryMeanBytes: mean('rssBytes'), processMemoryPeakBytes: peak('rssBytes'), samples: samples.length };
    },
  };
}

function mulberry32(initial) {
  let state = initial >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(values, random) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) {return null;}
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function csvCell(value) {
  if (value == null) {return '';}
  const string = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\n]/.test(string) ? `"${string.replaceAll('"', '""')}"` : string;
}

async function main() {
  fs.mkdirSync(outputRoot, { recursive: true });
  const bundlePath = await compileBundle();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: [
      '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc',
    ] });
  } catch (error) {
    fs.rmSync(bundleRoot, { recursive: true, force: true });
    throw error;
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') {pageErrors.push(message.text());} });
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>html,body,#viewport{margin:0;width:100%;height:100%;overflow:hidden;background:#101a23}</style></head><body><div id="viewport"></div></body></html>');
  const bundleLoadStarted = performance.now();
  await page.addScriptTag({ path: bundlePath });
  const bundleLoadMs = performance.now() - bundleLoadStarted;
  const schedule = [];
  const random = mulberry32(seed);
  for (let repetition = 1; repetition <= repetitions; repetition += 1) {
    shuffled(sizes, random).forEach((count) => schedule.push({ count, repetition }));
  }
  const allRuns = [];
  const hostSnapshots = [];
  let browserCloseMs = null;
  let bundleCleanupMs = null;

  try {
    for (let index = 0; index < schedule.length; index += 1) {
      if (index > 0 && intervalMs > 0) {await page.waitForTimeout(intervalMs);}
      const { count, repetition } = schedule[index];
      const before = hostSnapshot();
      hostSnapshots.push({ phase: 'before', count, repetition, ...before });
      const monitor = sampleProcessGroup();
      const result = await page.evaluate((args) => window.pimsVision3DBenchmark.run(args.count, args.warmupMs, args.sampleMs, args.seed), { count, warmupMs, sampleMs, seed });
      const process = monitor.stop();
      const after = hostSnapshot();
      hostSnapshots.push({ phase: 'after', count, repetition, ...after });
      allRuns.push({
        ...result,
        ...process,
        repetition,
        hostPressure: before.hostPressure || after.hostPressure,
        hostMemoryAvailableBytes: Math.min(before.memoryAvailableBytes ?? Infinity, after.memoryAvailableBytes ?? Infinity),
        hostSwapUsedBytes: Math.max(before.swapUsedBytes ?? 0, after.swapUsedBytes ?? 0),
        hostCpuPressureSomeAvg10: Math.max(before.cpuPressureSomeAvg10 ?? 0, after.cpuPressureSomeAvg10 ?? 0),
        hostMemoryPressureFullAvg10: Math.max(before.memoryPressureFullAvg10 ?? 0, after.memoryPressureFullAvg10 ?? 0),
        hostBefore: before,
        hostAfter: after,
      });
      console.log(`count=${count} repetition=${repetition} fps=${Number(result.fpsMean).toFixed(2)} draw=${result.drawCalls} dispose-resources=${Number(result.resourceDisposeMs).toFixed(2)}ms renderer=${result.renderer}`);
    }

    await page.evaluate(({ count, seed: sceneSeed }) => window.pimsVision3DBenchmark.screenshotScene(count), { count: 25, seed });
    await page.waitForTimeout(warmupMs);
    await page.screenshot({ path: path.join(outputRoot, 'isolated-scene-25.png'), fullPage: true });
    await page.reload();
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>html,body,#viewport{margin:0;width:100%;height:100%;overflow:hidden;background:#101a23}</style></head><body><div id="viewport"></div></body></html>');
    await page.addScriptTag({ path: bundlePath });
    allRuns.push(...await page.evaluate((args) => window.pimsVision3DBenchmark.runOpenCloseCycles(args.count, args.warmupMs, 3, args.seed), { count: 25, warmupMs, seed }));
  } finally {
    const closeStarted = performance.now();
    await browser.close();
    browserCloseMs = performance.now() - closeStarted;
    const cleanupStarted = performance.now();
    fs.rmSync(bundleRoot, { recursive: true, force: true });
    bundleCleanupMs = performance.now() - cleanupStarted;
  }

  const metricFields = ['fpsMean','fpsMinObserved','fpsThroughput','frameTimeMeanMs','frameTimeP50Ms','frameTimeP95Ms','frameTimeP99Ms','drawCalls','triangles','geometries','materials','heapBeforeDisposeBytes','heapAfterDisposeBytes','buildMs','firstFrameMs','resourceDisposeMs','rendererDisposeMs','contextLossMs','canvasRemoveMs','teardownMs','gcMs','harnessWaitMs','cpuMeanPercent','processMemoryMeanBytes','processMemoryPeakBytes','hostMemoryAvailableBytes','hostSwapUsedBytes','hostCpuPressureSomeAvg10','hostMemoryPressureFullAvg10'];
  const summaries = sizes.map((count) => {
    const rows = allRuns.filter((item) => item.count === count && !item.openCloseCycle);
    const summary = Object.fromEntries(metricFields.map((field) => [field, median(rows.map((item) => item[field]))]));
    return { count, repetitions: rows.length, ...summary, hostPressureRuns: rows.filter((item) => item.hostPressure).length, renderer: rows[0]?.renderer ?? 'unavailable' };
  });
  const hostPressure = hostSnapshots.some((item) => item.hostPressure);
  const report = {
    context: {
      scope: 'isolated browser harness; same production SceneEngine and EquipmentFactory source; no Grafana UI and no PI queries',
      node: process.version,
      browser: browser.version(),
      browserChannel: 'Playwright Chromium headless; SwiftShader requested',
      viewport: '1440x900 CSS pixels, deviceScaleFactor=1',
      seed,
      runOrder: schedule,
      repetitions,
      warmupMs,
      sampleMs,
      intervalMs,
      bundleLoadMs,
      browserCloseMs,
      bundleCleanupMs,
      hostPressure,
      hostSnapshots,
      note: 'Each run separately reports resource-manager disposal, WebGLRenderer.dispose, forceContextLoss, canvas removal, total engine disposal, explicit GC and harness wait. Process CPU/RSS include the Node runner and Chromium descendants; host RAM/swap/pressure and concurrent non-browser processes are sampled before/after each run.',
    },
    runs: allRuns,
    summaries,
    pageErrors,
  };
  fs.writeFileSync(path.join(outputRoot, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const csvFields = ['count','repetition','seed',...metricFields,'hostPressure','renderer'];
  const csv = [csvFields.join(','), ...allRuns.filter((item) => !item.openCloseCycle).map((row) => csvFields.map((field) => csvCell(row[field])).join(','))].join('\n');
  fs.writeFileSync(path.join(outputRoot, 'report.csv'), `${csv}\n`);
  const headings = ['Objetos','Rodadas','FPS médio','FPS mínimo','FPS throughput','Frame médio ms','p50 ms','p95 ms','p99 ms','Draw calls','Triângulos','Geometrias','Materiais','Heap antes MiB','Heap após MiB','CPU máquina %','RSS pico MiB','Build cena ms','Primeiro frame ms','Descarte recursos ms','Dispose renderer ms','Perda de contexto ms','Remoção canvas ms','Desmontagem engine ms','GC ms','Espera harness ms','Pressão host','Renderer'];
  const rows = summaries.map((item) => [item.count,item.repetitions,item.fpsMean,item.fpsMinObserved,item.fpsThroughput,item.frameTimeMeanMs,item.frameTimeP50Ms,item.frameTimeP95Ms,item.frameTimeP99Ms,item.drawCalls,item.triangles,item.geometries,item.materials,item.heapBeforeDisposeBytes == null ? null : item.heapBeforeDisposeBytes / 1048576,item.heapAfterDisposeBytes == null ? null : item.heapAfterDisposeBytes / 1048576,item.cpuMeanPercent,item.processMemoryPeakBytes == null ? null : item.processMemoryPeakBytes / 1048576,item.buildMs,item.firstFrameMs,item.resourceDisposeMs,item.rendererDisposeMs,item.contextLossMs,item.canvasRemoveMs,item.teardownMs,item.gcMs,item.harnessWaitMs,item.hostPressureRuns,item.renderer].map((value) => value == null ? 'n/a' : typeof value === 'number' ? value.toFixed(2) : value));
  const markdown = [
    '# Isolated Vision 3D benchmark', '',
    `Node ${process.version}; Playwright Chromium ${report.context.browser}; SwiftShader requested; 1440×900; seed ${seed}; ${repetitions} runs/size; order shuffled reproducibly; warmup ${warmupMs} ms; sample ${sampleMs} ms; interval ${intervalMs} ms; bundle load ${bundleLoadMs.toFixed(2)} ms.`, '',
    `Host pressure observed: ${hostPressure ? 'yes; do not use as capacity homologation' : 'no under configured thresholds'}. CPU/RAM/swap/process snapshots are in report.json.`, '',
    `| ${headings.join(' | ')} |`, `| ${headings.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`), '',
    `Page errors: ${pageErrors.length}. Browser close: ${browserCloseMs.toFixed(2)} ms; temporary bundle cleanup: ${bundleCleanupMs.toFixed(2)} ms. PI was not contacted.`, '',
  ].join('\n');
  fs.writeFileSync(path.join(outputRoot, 'report.md'), markdown);
  console.log(`Reports: ${path.join(outputRoot, 'report.md')} and report.csv`);
  if (pageErrors.length) {console.error(`${pageErrors.length} browser errors recorded; inspect report.json.`); process.exitCode = 1;}
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
