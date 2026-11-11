# 演示资源与走查入口

当前演示内容由 `backend/seed/product_demo.py` 维护，为教师自编样例，保留来源与演示标记；初始化工具为 `backend/tools/init_product_demo.py`。包含课程结构、正文、知识点、编程题与测试用例、教材样例及演示师生账户，不预造学生成绩、AI 回答或 Judge0 成功记录。

## 按需建立隔离样例

已有本机2026-11-11实体图时，优先使用下节现有库，不重新初始化或重复付费构建。新建样例只适用于没有现有库的环境。

## 本机已准备的实体图（2026-11-11）

这是一份本机已有演示库，不是Git中预置或干净安装自动生成的数据：`D:\CPathEval\backend\outputs\local-demo-20261110\demo.db`，索引目录为同级 `indexes`。库已升级0016，学生图63实体/67关系，教师图303实体/429关系；累计保守费用估算6.593353元，剩余3.406647元。保留既有账户、课程原件与发布版本，不重置密码，不新造学生成绩。后台启动操作被自动审批审查拒绝，以下是手动步骤，不表示已启动服务。

终端一（API）：

```powershell
conda activate cpatheval
cd D:\CPathEval\backend
$env:DATABASE_URL='sqlite:///D:/CPathEval/backend/outputs/local-demo-20261110/demo.db'
$env:KNOWLEDGE_ENGINE_DIR='D:/CPathEval/backend/outputs/local-demo-20261110/indexes'
python -m uvicorn app.main:app --host 127.0.0.1 --port 18090
```

终端二（仅现有备课/图谱任务队列，不启动Judge0评测循环）：

```powershell
conda activate cpatheval
cd D:\CPathEval\backend
$env:DATABASE_URL='sqlite:///D:/CPathEval/backend/outputs/local-demo-20261110/demo.db'
$env:KNOWLEDGE_ENGINE_DIR='D:/CPathEval/backend/outputs/local-demo-20261110/indexes'
python -c "from app.worker import book_loop; from app.db import SessionLocal; from threading import Event; book_loop(SessionLocal, Event())"
```

终端三（前端）：

```powershell
cd D:\CPathEval\frontend
$env:CPATHEVAL_API_PROXY='http://127.0.0.1:18090'
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

用既有演示账户登录后，进入“知识地图 → 引擎实体关系图”，可切换学生/教师范围。不要因为已有图谱而再次建索引；问答展开“本次如何搜集教材证据”可查看mix/naive路径。图片或扫描PDF在资料上传时明确勾选AI视觉解析，费用计入同一预算池，结果须核对原件。独立人工、浏览器、干净安装及正式服务器验收未由这些命令完成。

实体关系视图现使用 LightRAG v1.4.9.9 官方 WebUI 图谱组件。左上可检索全图实体和选择邻域，图内搜索用于定位当前已加载节点；左下可切换布局、启停布局动画、旋转/缩放、全屏和显示图例，右侧查看实体/关系属性，下方核对 SQL 教材证据。设置可调整邻域深度（1–5）和节点上限（1–1000），默认加载最多 1000 节点；现有教师图 303 节点/429 关系在此范围内。修剪只隐藏当前画布节点，图内刷新按钮恢复，不改写底层数据。上述浏览操作不收费、不重建索引。浏览器需支持 WebGL；本轮未重新进行浏览器或正式服务器验收。

## 新环境初始化

本轮没有重新初始化或走查。以下命令供以后人工需要时使用，在已有 `cpatheval` 环境执行：

```powershell
cd D:\CPathEval
conda activate cpatheval
python backend/tools/init_product_demo.py
```

默认写入仓库 `outputs/final-product-demo/` 独立库。工具拒绝覆盖没有标记的已有目录，不写开发数据库。密码随机生成，仅存在该目录 `product-demo.private.json`，不要上传或贴入公开文档。默认离线初始化不请求模型、不创建学生成绩；`--index-materials` 会显式调用 Embedding，不属于免费离线步骤。

在三个终端分别启动同一隔离演示：

```powershell
.\scripts\run-product-demo.ps1 -Service api
.\scripts\run-product-demo.ps1 -Service worker
.\scripts\run-product-demo.ps1 -Service web
```

默认 API 端口 18090，前端 5173。自定义目录时，初始化 `--directory` 与启动脚本 `-Directory` 必须一致。真实学伴、索引及代码运行仍需要实际服务和预算，没有自动 mock 或离线假结果。

## 教师与学生走查

使用私有标记文件中的账户；教师查看课程结构、正文、题库及发布状态；学生进入课程，阅读并恢复位置，完成客观题，使用编程编辑器。只有明确安排真实服务验证时再运行学伴、索引、自测与正式提交。真实提交后学习记录应显示实际结果，不能预置结果来冒充闭环。

完整师生操作和运维步骤统一见 [交付与使用手册](DEPLOYMENT_36.md)。[2026-11-09 历史记录](PRODUCTIZATION_20261109.md) 只说明当时限定环境中的真实走查，不能当作本次清理版本的重新验收。现有演示数据是否已在当前机器导入，以私有目录实际文件为准；本轮没有读出密码、修改现有演示库或恢复库。
