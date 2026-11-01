// 模型文本仅渲染为 React 文本，不使用 HTML，也不自动信任模型给出的资源链接。
export default function AnswerText({ text }: { text: string }) {
  return <div className="answer-text">{text.split(/(```[\s\S]*?```)/g).map((part, i) => {
    if (part.startsWith("```")) {
      const code = part.replace(/^```[^\n]*\n?/, "").replace(/```$/, "");
      return <pre key={i}><code>{code}</code></pre>;
    }
    return part ? <p key={i}>{part.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((line, j) =>
      line.startsWith("**") ? <strong key={j}>{line.slice(2, -2)}</strong>
        : line.startsWith("`") ? <code key={j}>{line.slice(1, -1)}</code> : line)}</p> : null;
  })}</div>;
}
