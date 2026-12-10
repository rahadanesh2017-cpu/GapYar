# Third-Party Notices — GapYar

This package bundles or depends on the following third-party components. Each
component remains under its own license. This file is a notice, not a license
grant; see the upstream projects for the full license texts.

## Runtime and inference

| Component | Version / file | License |
|---|---|---|
| llama.cpp (llama-server and libraries) | `bin-cpu`, `bin-cuda`, `bin-vulkan` | MIT |
| Node.js | `bin/node.exe` (v24.22.1) | MIT |

## Server dependencies (`server/node_modules`)

| Package | Version | License |
|---|---|---|
| docx | 9.15.3 | MIT |
| katex | 0.19.1 | MIT |
| mammoth | 1.13.0 | BSD-2-Clause |
| mathml2omml | 0.5.0 | LGPL-3.0-or-later |
| pdf-parse | 1.1.1 | MIT |
| temml | 0.14.0 | MIT |
| tesseract.js | 6.0.1 | Apache-2.0 |
| tesseract.js-core | 6.1.2 | Apache-2.0 |

Note on LGPL: `mathml2omml` is licensed under LGPL-3.0-or-later. It is included
as an unmodified npm package. Its source is available from the upstream npm
registry. If you redistribute this package commercially, review LGPL obligations
with legal counsel, or replace/remove the component if its functionality is not
needed.

## Frontend assets

| Component | File | License |
|---|---|---|
| KaTeX | `public/vendor/katex/` | MIT |

## OCR data

| Component | File | License |
|---|---|---|
| Tesseract traineddata (fas, eng) | `tessdata/` | Apache-2.0 |

## Models (not software; separate model licenses)

| Model | File | License / terms |
|---|---|---|
| gemma-3-4b-persian-v0 (fine-tune of Gemma 3 4B) | `models/gemma-3-4b-persian-v0.i1-Q4_K_M.gguf` | Gemma Terms of Use (Google) |
| nomic-embed-text-v1.5 | `models/nomic-embed-text-v1.5.Q5_K_M.gguf` | Apache-2.0 |

The model weights are not covered by this application's proprietary license.
Review the model licenses before redistribution or commercial use.

## Trademarks

NVIDIA, CUDA, Vulkan, Node.js, Google Gemma and other names are trademarks or
registered trademarks of their respective owners. This package is not endorsed
by them.
