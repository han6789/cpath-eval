import { createElement, type ReactNode } from "react";

// Only React text nodes: model HTML and resource links are never trusted.
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, i) =>
    part.startsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong>
      : part.startsWith("`") ? <code key={i}>{part.slice(1, -1)}</code> : part);
}

function blocks(text: string): ReactNode[] {
  const lines = text.split("\n"), result: ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      result.push(createElement(`h${Math.max(3, heading[1].length)}`, { key: i }, inline(heading[2])));
      i++; continue;
    }
    const list = /^\s*(?:[-*]|\d+[.)])\s+/.exec(line);
    if (list) {
      const key = i, ordered = /\d/.test(list[0]), items = [];
      const pattern = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/;
      while (i < lines.length && pattern.test(lines[i])) {
        items.push(<li key={i}>{inline(lines[i++].replace(pattern, ""))}</li>);
      }
      result.push(ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>);
      continue;
    }
    if (/^>\s?/.test(line)) {
      result.push(<blockquote key={i}>{inline(line.replace(/^>\s?/, ""))}</blockquote>);
      i++; continue;
    }
    const key = i, paragraph = [lines[i++]];
    while (i < lines.length && lines[i].trim() && !/^(?:#{1,6}\s|\s*[-*]\s|\s*\d+[.)]\s|>)/.test(lines[i])) {
      paragraph.push(lines[i++]);
    }
    result.push(<p key={key} style={{ whiteSpace: "pre-wrap" }}>{inline(paragraph.join("\n"))}</p>);
  }
  return result;
}
export default function AnswerText({ text }: { text: string }) {
  return <div className="answer-text">{text.split(/(```[\s\S]*?```)/g).map((part, i) => {
    if (part.startsWith("```")) {
      const code = part.replace(/^```[^\n]*\n?/, "").replace(/```$/, "");
      return <pre key={i}><code>{code}</code></pre>;
    }
    return part ? <div key={i}>{blocks(part)}</div> : null;
  })}</div>;
}
