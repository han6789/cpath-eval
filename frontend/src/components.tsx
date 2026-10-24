import { lazy, Suspense } from "react";
import type { ReactNode } from "react";
import type { EChartsOption } from "echarts";
import { AlertCircle, ArrowUpRight, LoaderCircle } from "lucide-react";
import { Link } from "react-router-dom";

const ChartCanvas = lazy(() => import("./ChartCanvas"));

export function Loading() {
  return (
    <div className="empty" role="status">
      <LoaderCircle className="spin" /> 正在加载学习数据…
    </div>
  );
}
export function ErrorBox({ error }: { error: unknown }) {
  return (
    <div className="error" role="alert">
      <AlertCircle size={18} />
      {error instanceof Error ? error.message : String(error)}
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}
export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
      {action}
    </div>
  );
}
export function Panel({
  title,
  children,
  action,
  className = "",
}: {
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {title && (
        <header className="panel-head">
          <h2>{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}
export function More({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link className="text-link" to={to}>
      {children}
      <ArrowUpRight size={15} />
    </Link>
  );
}
export function Chart({
  option,
  height = 300,
}: {
  option: EChartsOption;
  height?: number;
}) {
  return (
    <Suspense
      fallback={
        <div className="empty" style={{ height }} role="status">
          <LoaderCircle className="spin" /> 图表正在加载…
        </div>
      }
    >
      <ChartCanvas option={option} height={height} />
    </Suspense>
  );
}
