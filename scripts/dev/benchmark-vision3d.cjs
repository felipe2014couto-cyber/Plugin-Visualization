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
  console.error('Set PLAYWRIGHT_MODULE to the package path supplied by `npm exec --package=playwright`.');
  process.exit(2);
}
const { chromium } = require(modulePath);
const outputRoot = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'pims-vision3d-benchmark'));
const sizes = [25, 50, 100, 250, 500];
const repetitions = Number(process.env.VISION3D_BENCHMARK_REPETITIONS || 3);
const warmupMs = Number(process.env.VISION3D_BENCHMARK_WARMUP_MS || 1500);
const sampleMs = Number(process.env.VISION3D_BENCHMARK_SAMPLE_MS || 8000);
const bundleRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pims-v3d-bundle-'));
const pageSize = Number(execFileSync('getconf', ['PAGESIZE'], { encoding: 'utf8' }).trim()) || 4096;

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
      if (!stats || stats.hasErrors()) {reject(new Error(stats?.toString({ all: false, errors: true }) || 'Webpack benchmark bundle failed.')); return;}
      resolve(path.join(bundleRoot, 'benchmark.js'));
    });
  });
}

function processGroupStats() {
  try {
    const lines = execFileSync('ps', ['-eo', 'pid,ppid'], { encoding: 'utf8' }).trim().split('\n').slice(1);
    const processes = lines.map((line) => {
      const [pid, ppid] = line.trim().split(/\s+/).map(Number);
      return { pid, ppid };
    });
    const descendants = new Set([process.pid]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const item of processes) {
        if (descendants.has(item.ppid) && !descendants.has(item.pid)) {descendants.add(item.pid); changed = true;}
      }
    }
    const selected = processes.filter((item) => descendants.has(item.pid));
    let cpuTicks = 0;
    let rssBytes = 0;
    for (const item of selected) {
      try {
        const stat = fs.readFileSync(`/proc/${item.pid}/stat`, 'utf8');
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/);
        cpuTicks += Number(fields[11] || 0) + Number(fields[12] || 0);
        rssBytes += Number(fields[21] || 0) * pageSize;
      } catch {}
    }
    return {
      cpuTicks,
      rssBytes,
    };
  } catch {
    return undefined;
  }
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

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) {return null;}
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function main() {
  fs.mkdirSync(outputRoot, { recursive: true });
  const bundlePath = await compileBundle();
  const browser = await chromium.launch({ headless: true, args: [
    '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc',
  ] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') {pageErrors.push(message.text());} });
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>html,body,#viewport{margin:0;width:100%;height:100%;overflow:hidden;background:#101a23}</style></head><body><div id="viewport"></div></body></html>');
  const bundleLoadStart = Date.now();
  await page.addScriptTag({ path: bundlePath });
  const bundleLoadMs = Date.now() - bundleLoadStart;
  const allRuns = [];

  try {
    for (const count of sizes) {
      for (let repetition = 1; repetition <= repetitions; repetition += 1) {
        const monitor = sampleProcessGroup();
        const result = await page.evaluate(({ count, warmupMs, sampleMs }) => window.pimsVision3DBenchmark.run(count, warmupMs, sampleMs), { count, warmupMs, sampleMs });
        const process = monitor.stop();
        allRuns.push({ ...result, ...process, repetition });
        console.log(`count=${count} repetition=${repetition} fps=${Number(result.fpsMean).toFixed(1)} frame=${Number(result.frameTimeMeanMs).toFixed(2)}ms renderer=${result.renderer}`);
      }
    }

    await page.evaluate((count) => window.pimsVision3DBenchmark.screenshotScene(count), 25);
    await page.waitForTimeout(warmupMs);
    await page.screenshot({ path: path.join(outputRoot, 'isolated-scene-25.png'), fullPage: true });
    await page.reload();
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>html,body,#viewport{margin:0;width:100%;height:100%;overflow:hidden;background:#101a23}</style></head><body><div id="viewport"></div></body></html>');
    await page.addScriptTag({ path: bundlePath });
    allRuns.push(...await page.evaluate(({ count, warmupMs }) => window.pimsVision3DBenchmark.runOpenCloseCycles(count, warmupMs, 3), { count: 25, warmupMs }));
  } finally {
    await browser.close();
  }

  const summaries = sizes.map((count) => {
    const rows = allRuns.filter((item) => item.count === count && !item.openCloseCycle);
    const fields = ['fpsMean','fpsMinObserved','fpsThroughput','frameTimeMeanMs','frameTimeP50Ms','frameTimeP95Ms','frameTimeP99Ms','drawCalls','triangles','geometries','materials','heapBeforeDisposeBytes','heapAfterDisposeBytes','buildMs','firstFrameMs','teardownMs','cpuMeanPercent','processMemoryMeanBytes','processMemoryPeakBytes'];
    const summary = Object.fromEntries(fields.map((field) => [field, median(rows.map((item) => item[field]))]));
    return { count, repetitions: rows.length, ...summary, renderer: rows[0]?.renderer ?? 'unavailable' };
  });
  const report = {
    context: {
      scope: 'isolated browser harness; same SceneEngine and EquipmentFactory source, not Grafana UI or PI',
      node: process.version,
      browser: browser.version(),
      browserChannel: 'Playwright Chromium headless; software WebGL requested (SwiftShader)',
      viewport: '1440x900 CSS pixels, deviceScaleFactor=1',
      bundleLoadMs,
      warmupMs,
      sampleMs,
      repetitions,
      note: 'Process CPU/RSS aggregates the Node runner and its Chromium descendants; CPU is normalized to the host logical CPU count. Heap is available only when Chromium exposes performance.memory. Scene and renderer counters come from the real SceneEngine renderer.',
    },
    runs: allRuns,
    summaries,
    pageErrors,
  };
  fs.writeFileSync(path.join(outputRoot, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const headings = ['objects','FPS avg','FPS min','FPS throughput','frame avg ms','p50 ms','p95 ms','p99 ms','draw calls','triangles','geometries','materials','heap before MiB','heap after MiB','CPU machine %','process RSS peak MiB','first frame ms','dispose ms','renderer'];
  const rows = summaries.map((item) => [item.count,item.fpsMean,item.fpsMinObserved,item.fpsThroughput,item.frameTimeMeanMs,item.frameTimeP50Ms,item.frameTimeP95Ms,item.frameTimeP99Ms,item.drawCalls,item.triangles,item.geometries,item.materials,item.heapBeforeDisposeBytes == null ? null : item.heapBeforeDisposeBytes / 1048576,item.heapAfterDisposeBytes == null ? null : item.heapAfterDisposeBytes / 1048576,item.cpuMeanPercent,item.processMemoryPeakBytes == null ? null : item.processMemoryPeakBytes / 1048576,item.firstFrameMs,item.teardownMs,item.renderer].map((value) => value == null ? 'n/a' : typeof value === 'number' ? value.toFixed(2) : value));
  const markdown = [
    '# Isolated Vision 3D benchmark',
    '',
    `Node ${process.version}; Playwright Chromium ${report.context.browser}; software WebGL requested; viewport 1440×900; ${repetitions} runs per size, ${warmupMs} ms warmup and ${sampleMs} ms sample. Bundle load: ${bundleLoadMs} ms.`,
    '',
    'This measures the production `SceneEngine` and existing equipment factories in an isolated harness, not the authenticated Grafana page. CPU/RSS include the Node runner and Chromium process tree. PI is never contacted.',
    '',
    `| ${headings.join(' | ')} |`,
    `| ${headings.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
    '',
    `Page errors: ${pageErrors.length}. Three additional open/close cycles were requested; renderer strings: ${[...new Set(summaries.map((item) => item.renderer))].join(', ')}.`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(outputRoot, 'report.md'), markdown);
  console.log(`Report: ${path.join(outputRoot, 'report.md')}`);
  if (pageErrors.length) {console.error(`${pageErrors.length} browser errors recorded; inspect report.json.`); process.exitCode = 1;}
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
