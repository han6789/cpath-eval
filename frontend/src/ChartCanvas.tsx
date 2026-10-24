import { useEffect, useRef } from "react";
import { init, use } from "echarts/core";
import type { EChartsType } from "echarts/core";
import { BarChart, LineChart, HeatmapChart } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsOption } from "echarts";

use([
  BarChart,
  LineChart,
  HeatmapChart,
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

export default function ChartCanvas({
  option,
  height,
}: {
  option: EChartsOption;
  height: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<EChartsType | null>(null);
  // 实例只在挂载/卸载时创建与销毁；option 变化走整体 setOption，
  // 避免父组件每次重渲染都 re-init 图表（闪烁并丢失视图状态）。
  // 配合调用方 useMemo，仅在数据真正变化时才重绘。
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const chart = init(el);
    chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(el);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);
  useEffect(() => {
    chartRef.current?.setOption(option, { notMerge: true });
  }, [option]);
  return (
    <div
      ref={ref}
      style={{ height, width: "100%" }}
      role="img"
      aria-label="学习数据图表"
    />
  );
}
