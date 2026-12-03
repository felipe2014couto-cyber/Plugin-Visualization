# Isolated Vision 3D benchmark

Node v20.20.2; Playwright Chromium 141.0.7390.37; SwiftShader requested; 1440×900; seed 20261202; 3 runs/size; order shuffled reproducibly; warmup 1500 ms; sample 8000 ms; interval 1000 ms; bundle load 357.54 ms.

Host pressure observed: yes; do not use as capacity homologation. CPU/RAM/swap/process snapshots are in report.json.

| Objetos | Rodadas | FPS médio | FPS mínimo | FPS throughput | Frame médio ms | p50 ms | p95 ms | p99 ms | Draw calls | Triângulos | Geometrias | Materiais | Heap antes MiB | Heap após MiB | CPU máquina % | RSS pico MiB | Build cena ms | Primeiro frame ms | Descarte recursos ms | Dispose renderer ms | Perda de contexto ms | Remoção canvas ms | Desmontagem engine ms | GC ms | Espera harness ms | Pressão host | Renderer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 25.00 | 3.00 | 0.90 | 0.39 | 0.62 | 1116.72 | 816.00 | 2534.40 | 2534.40 | 215.00 | 32260.00 | 83.00 | 115.00 | 45.94 | 44.90 | 45.60 | 802.43 | 301.30 | 308.80 | 22.40 | 0.10 | 19525.60 | 0.20 | 19620.90 | 215.80 | 50.40 | 3.00 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |
| 50.00 | 3.00 | 0.77 | 0.39 | 0.62 | 1290.82 | 1410.60 | 2580.70 | 2580.70 | 408.00 | 68270.00 | 94.00 | 134.00 | 35.06 | 31.79 | 35.43 | 795.23 | 271.00 | 281.83 | 8.80 | 0.10 | 25488.30 | 0.10 | 25498.00 | 125.80 | 50.30 | 3.00 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |
| 100.00 | 3.00 | 1.13 | 0.32 | 1.00 | 881.70 | 872.10 | 3085.80 | 3085.80 | 819.00 | 132734.00 | 94.00 | 150.00 | 38.92 | 34.45 | 36.63 | 825.41 | 492.10 | 483.43 | 28.70 | 1.80 | 39213.90 | 0.20 | 39244.50 | 97.50 | 50.90 | 3.00 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |
| 250.00 | 3.00 | 2.16 | 0.27 | 1.37 | 462.68 | 120.00 | 3664.10 | 3664.10 | 2097.00 | 336476.00 | 94.00 | 200.00 | 33.21 | 29.80 | 32.92 | 761.28 | 785.00 | 779.19 | 148.30 | 0.20 | 71855.70 | 0.20 | 72910.40 | 189.30 | 50.50 | 3.00 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |
| 500.00 | 3.00 | 4.14 | 1.98 | 1.12 | 241.82 | 218.60 | 503.90 | 503.90 | 4214.00 | 684652.00 | 94.00 | 284.00 | 45.98 | 43.43 | 31.93 | 827.00 | 963.80 | 969.95 | 61.30 | 0.20 | 121074.30 | 0.20 | 121340.40 | 187.20 | 50.80 | 3.00 | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |

Page errors: 0. Browser close: 251.89 ms; temporary bundle cleanup: 3.25 ms. PI was not contacted.
