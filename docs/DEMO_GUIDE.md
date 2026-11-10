# 演示资源与走查入口

当前演示内容由 `backend/seed/product_demo.py` 维护，为教师自编样例，保留来源与演示标记；初始化工具为 `backend/tools/init_product_demo.py`。包含课程结构、正文、知识点、编程题与测试用例、教材样例及演示师生账户，不预造学生成绩、AI 回答或 Judge0 成功记录。

## 按需建立隔离样例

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
