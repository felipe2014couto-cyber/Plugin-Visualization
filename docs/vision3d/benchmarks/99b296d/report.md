# Isolated Vision 3D benchmark

Node v20.20.2; Playwright Chromium 141.0.7390.37; SwiftShader requested; 1440×900; seed 20261202; 3 runs/size; order shuffled reproducibly; warmup 1500 ms; sample 8000 ms; interval 1000 ms; bundle load 772.54 ms.

Host pressure observed: yes; do not use as capacity homologation. CPU/RAM/swap/process snapshots are in report.json.

| Objetos | Rodadas | FPS médio | FPS mínimo | FPS throughput | Frame médio ms | p50 ms | p95 ms | p99 ms | Draw calls | Triângulos | Geometrias | Materiais | Heap antes MiB | Heap após MiB | CPU máquina % | RSS pico MiB | Build cena ms | Primeiro frame ms | Descarte recursos ms | Dispose renderer ms | Perda de contexto ms | Remoção canvas ms | Desmontagem engine ms | GC ms | Espera harness ms | Pressão host | Renderer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 25.00 | 3.00 | 0.66 | 0.31 | 0.62 | 1514.72 | 1132.30 | 3207.50 | 3207.50 | 215.00 | 32260.00 | 215.00 | 276.00 | 168.01 | 162.78 | 45.68 | 949.65 | 508.50 | 512.09 | n/a | n/a | n/a | n/a | 23887.60 | 412.90 | 52.70 | 3.00 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |
| 50.00 | 3.00 | 0.61 | 0.41 | 0.37 | 1668.02 | 1811.65 | 2503.05 | 2503.05 | 408.00 | 68270.00 | 408.00 | 500.00 | 113.72 | 109.29 | 38.15 | 951.24 | 461.30 | 460.66 | n/a | n/a | n/a | n/a | 29550.20 | 346.50 | 61.80 | 3.00 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |
| 100.00 | 3.00 | 3.37 | 0.51 | 1.72 | 296.61 | 125.50 | 1979.30 | 1979.30 | 819.00 | 132734.00 | 819.00 | 989.00 | 127.34 | 117.90 | 46.86 | 911.69 | 661.50 | 654.21 | n/a | n/a | n/a | n/a | 29842.50 | 101.30 | 50.50 | 3.00 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |
| 250.00 | 3.00 | 2.05 | 0.31 | 1.87 | 487.04 | 256.70 | 3215.10 | 3215.10 | 2097.00 | 336476.00 | 2097.00 | 2479.00 | 135.10 | 104.93 | 33.02 | 1006.88 | 1542.80 | 1542.07 | n/a | n/a | n/a | n/a | 94070.90 | 466.90 | 52.60 | 3.00 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |
| 500.00 | 3.00 | 1.54 | 0.64 | 1.40 | 647.43 | 519.20 | 1567.80 | 1567.80 | 4214.00 | 684652.00 | 4214.00 | 4970.00 | 223.53 | 160.30 | 33.55 | 1181.51 | 2245.00 | 2230.32 | n/a | n/a | n/a | n/a | 134027.30 | 279.90 | 50.40 | 3.00 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |

Page errors: 0. Browser close: 509.38 ms; temporary bundle cleanup: 4.69 ms. PI was not contacted.
