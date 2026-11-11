# 第三方依赖与许可证声明（知识引擎）

本文件覆盖 `backend/requirements-engine.lock.txt` 引入的 RAG-Anything 知识引擎依赖。
产品原有依赖见 `backend/requirements.lock.txt` 与各发行物自带许可证。

## LightRAG 官方图谱前端复用（2026-11-11）

`frontend/src/vendor/lightrag/` 复用 HKUDS/LightRAG **v1.4.9.9** 的 WebUI 图谱源码，保留其 Sigma/Graphology 查看器、布局、搜索、图例、属性与视图控件。原 MIT 许可证和版权声明保存在该目录 `LICENSE`，并复制到 `frontend/public/licenses/LightRAG-LICENSE.txt` 随前端构建分发。来源与原文件哈希见 `UPSTREAM.json`，适配清单见同目录 `README.md`。这是明确标注来源的代码复用，不作为自主研究创新。

新增 React Sigma、Sigma、Graphology、Radix UI、i18next、Zustand、MiniSearch 等所需前端包由 `frontend/package-lock.json` 锁定；依赖包保留自身声明。尚未完成所有传递依赖的正式分发许可证审查，不能将上游主项目 MIT 等同于所有依赖均已人工验收。

> 说明：下表许可证取自本机已安装发行物的元数据（`importlib.metadata`，2026-11-08）。
> 元数据为空者以发行包内 `LICENSE`/`COPYING` 为准；对外分发或商用前须逐项复核实际锁定版本
> 的许可证原文与模型权重条款，不能仅凭本表笼统声明“全部 MIT”。

## 上游框架

| 包 | 版本 | 许可证 | 备注 |
|---|---|---|---|
| raganything | 1.4.4 | MIT | 版权 Zirui Guo / HKUDS；含 `raganything-1.4.4.dist-info/licenses/LICENSE` |
| lightrag-hku | 1.4.9.9 | MIT | RAG-Anything 的检索/图谱引擎核心 |
| pypdfium2 | 5.9.0 | BSD-3-Clause、Apache-2.0 及随附依赖许可证 | 2026-11-11 新增，用于显式视觉解析前渲染 PDF；PDFium 捆绑声明须随发行物保留，未宣称逐项分发审查完成 |

## 引擎传递依赖（元数据已确认）

| 包 | 版本 | 许可证 |
|---|---|---|
| nano-vectordb | 0.0.4.3 | MIT |
| numpy | 1.26.4 | BSD-3-Clause |
| pandas | 2.3.3 | BSD-3-Clause |
| tiktoken | 0.14.0 | MIT（OpenAI） |
| tenacity | 9.1.4 | Apache-2.0 |
| pypinyin | 0.55.0 | MIT |
| huggingface_hub | 2.4.0 | Apache-2.0 |
| tqdm | 4.70.1 | MPL-2.0 AND MIT（双许可，含 copyleft 选项，分发时保留声明） |
| google-api-core | 2.44.0 | Apache-2.0 |
| google-auth | 2.62.1 | Apache-2.0 |
| proto-plus | 1.29.0 | Apache-2.0 |
| protobuf | 7.36.2 | BSD-3-Clause |
| pyasn1 | 0.6.5 | BSD-2-Clause |
| requests | 2.34.2 | Apache-2.0 |
| distro | 1.9.0 | Apache-2.0 |
| httpx2 / httpcore2 | 2.16.0 | BSD |
| yarl | 1.25.1 | Apache-2.0 |
| hf-xet | 1.8.0 | Apache-2.0 |

## 元数据为空、须以发行包许可证原文为准

networkx（通常 BSD-3-Clause）、json_repair、pipmaster、configparser、aiohttp（通常 Apache-2.0）、
google-genai（通常 Apache-2.0）、googleapis-common-protos、urllib3（通常 MIT）、regex（通常 Apache-2.0）、
filelock、fsspec（通常 BSD-3-Clause）、ascii_colors、truststore（通常 MIT）、multidict（通常 Apache-2.0）、
attrs（通常 MIT）、python-dateutil（通常 Apache-2.0/BSD 双许可）。

## 未引入的重型解析栈（重要）

- **MinerU**：上游 `raganything` 在 Python<3.14 声明 `mineru[core]>=3.4.1,<4`。其许可证为
  Apache-2.0 附加条款（含对外服务显著标识要求与特定商业规模门槛），且依赖 torch/OCR 模型权重。
  本机带宽与验收预算内未能拉取，**未安装、未启用**。因此本产品**不宣称**支持扫描 PDF/教材图片 OCR。
- **torch / transformers / paddleocr / docling**：未安装。
- 若后续启用 MinerU 或视觉模型，须重新核对其发行物许可证、模型权重条款与对外服务标识义务，
  并更新本声明与依赖锁。

## 模型与服务

- 文本模型：验收使用本机 magpie 网关 `qoder-cn/lmodel`（目录零价，**不承诺长期免费**）；
  生产可配置任意 OpenAI 兼容服务，其条款由使用者自行核对。
- Embedding：`BAAI/bge-m3`（SiliconFlow 托管）；模型权重许可证与托管服务条款须自行核对。
- 代码执行：仅 Judge0（`ce.judge0.com` 或自托管），不在宿主机执行学生代码。
