# 审计辅助工具

这些工具仅用于2026-11-30的隔离`test_mock`审计，不是生产接口、正式业务代码或完整一键回放测试。

- `browser_session.cjs`：通过仓库已有Playwright启动真实可见Chrome，读取ignored隔离凭据，提供登录、客观题作答、计划回读和脱敏截图/文本辅助函数。课程创建等步骤由交互会话操作，未全部编码成回放。默认固定本机路径和端口；复用前先启动官方隔离预览，核对库与地址，勿指向正式服务。
- `provision_test_mock_student3.py`：只向固定隔离库添加第三个测试学生并选课，不生成成绩。凭据仅写ignored输出；普通Python执行，禁止`-O`关闭断言。
- `test_mock_reporting_probe.py`：独立临时SQLite/TestClient验证报表公式。人工标量分数有test_mock标记，不能当作浏览器学习或教学效果。运行前需从`backend/`用Miniconda `cpatheval`并确保能导入app。

两份Python探针的逐项安全审查和可复用性限制见[验证报告](../VERIFICATION.md)。不包含密码或可复用登录token；交付时本轮生成凭据已删除。需要复现时重新生成安全测试账号，不重建本轮密码。
