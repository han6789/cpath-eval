# LightRAG WebUI graph viewer

来源：<https://github.com/HKUDS/LightRAG/tree/v1.4.9.9/lightrag_webui/src>。
许可证：MIT，版权 LightRAG Team；原文见同目录 `LICENSE`。这是上游代码复用，不是 CPathEval 自研图谱展示算法。
`UPSTREAM.json` 保存来源版本、下载归档 SHA256 和复制前的源码 SHA256，便于对照升级。

直接保留上游 GraphViewer、GraphControl、FocusOnNode、GraphSearch、LayoutsControl、ZoomControl、FullScreenControl、Legend、LegendButton、SettingsDisplay，以及所需 UI 基元。相对导入替换了上游 `@/` 别名。

必要适配：

- `GraphLabels` 改接当前课程授权接口；不保存跨课程、跨师生范围的实体搜索历史。
- `stores/graph`、`stores/settings`、`hooks/useLightragGraph`、`hooks/useTheme` 是嵌入适配器；只保留图谱状态和只读属性访问，没有引入上游文档管理、聊天、认证、服务端和写图 API。
- `PropertiesView` 保留上游属性与邻接节点面板，移除 EditablePropertyRow 和修改入口。展开读取授权邻域，修剪只改当前画布，刷新恢复；不会改写持久化图谱。
- `Settings` 去掉上游开发模式随机图和独立服务健康检查；邻域深度限制为 1–5，节点数量为 1–1000。`lib/constants` 去掉无关的文件管理配置。
- `GraphViewer` 交由 SigmaContainer 统一释放 WebGL，移除重复销毁；GraphControl 卸载时清空实例引用。Button 为图标控件增加可访问名称；Popover/Tooltip/Dialog 使用隔离主题类；颜色映射防止继承属性名称被当作节点类型。
- 宿主适配在 `features/knowledge-map/NativeEngineGraph.tsx`、`nativeGraphModel.ts`、`native-engine-graph.css`：映射授权实体和 SQL 来源，隔离课程/权限状态和中文 i18n，保留原图布局、控件与交互，处理 WebGL 不可用，延迟加载图谱包。

前端依赖实际版本由 `frontend/package-lock.json` 固定。原 MIT 声明同时放入 `frontend/public/licenses/LightRAG-LICENSE.txt`，随 Vite 构建产物分发。未宣称完成所有传递依赖的正式分发许可证审查。
