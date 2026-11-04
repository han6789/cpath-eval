import { AlertCircle, RotateCcw } from "lucide-react";

// 学生可读的失败提示：主文案 + 明确重试入口；原始 warning、错误码等
// 技术详情只在折叠区出现，供教师或开发者排查。

export default function TutorErrorNotice({
  message,
  technical,
  onRetry,
  retryLabel = "重试",
}: {
  message: string;
  technical?: string | null;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="tutor-error" role="alert">
      <p className="tutor-error-main">
        <AlertCircle size={17} />
        {message}
      </p>
      {onRetry && (
        <button type="button" className="secondary" onClick={onRetry}>
          <RotateCcw size={15} />
          {retryLabel}
        </button>
      )}
      {technical && (
        <details className="tutor-technical">
          <summary>技术详情</summary>
          <p className="fine">{technical}</p>
        </details>
      )}
    </div>
  );
}
