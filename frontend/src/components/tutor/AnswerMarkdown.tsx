import { Fragment, type ReactNode } from "react";

// 无第三方依赖的 Markdown 渲染：段落、标题、列表、粗体/斜体、行内代码、
// 引用块和带 C/C++ 语法高亮的围栏代码块。模型文本只转成 React 元素，
// 不使用 HTML，不自动信任模型给出的链接（渲染为纯文本）。

const C_KEYWORDS = new Set([
  "auto", "break", "case", "char", "const", "continue", "default", "do",
  "double", "else", "enum", "extern", "float", "for", "goto", "if", "inline",
  "int", "long", "register", "restrict", "return", "short", "signed", "sizeof",
  "static", "struct", "switch", "typedef", "union", "unsigned", "void",
  "volatile", "while", "bool", "true", "false", "NULL", "include", "define",
]);

type Token = { text: string; cls: string };

function tokenizeCLine(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const push = (text: string, cls: string) => text && tokens.push({ text, cls });
  while (i < line.length) {
    const two = line.slice(i, i + 2);
    if (two === "//") return push(line.slice(i), "com"), tokens;
    if (two === "/*") {
      const end = line.indexOf("*/", i + 2);
      if (end < 0) return push(line.slice(i), "com"), tokens;
      push(line.slice(i, end + 2), "com");
      i = end + 2;
      continue;
    }
    const ch = line[i];
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < line.length && line[j] !== ch) j += line[j] === "\\" ? 2 : 1;
      push(line.slice(i, Math.min(j + 1, line.length)), "str");
      i = j + 1;
      continue;
    }
    if (ch === "#" && !line.slice(0, i).trim()) {
      return push(line.slice(i), "pre"), tokens;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < line.length && /[A-Za-z0-9_]/.test(line[j])) j++;
      const word = line.slice(i, j);
      push(word, C_KEYWORDS.has(word) ? "kw" : "");
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < line.length && /[0-9xXa-fA-F.uUlL]/.test(line[j])) j++;
      push(line.slice(i, j), "num");
      i = j;
      continue;
    }
    push(ch, "");
    i++;
  }
  return tokens;
}

function CodeBlock({ code }: { code: string }) {
  return (
    <pre className="tutor-code">
      <code>
        {code.replace(/\n$/, "").split("\n").map((line, i) => (
          <Fragment key={i}>
            {i > 0 && "\n"}
            {tokenizeCLine(line).map((t, j) => (
              t.cls ? <span key={j} className={`tok-${t.cls}`}>{t.text}</span> : t.text
            ))}
          </Fragment>
        ))}
      </code>
    </pre>
  );
}

function inlineText(text: string, keyPrefix: string): ReactNode[] {
  return text
    .split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g)
    .filter(Boolean)
    .map((part, i) => {
      const key = `${keyPrefix}-${i}`;
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4)
        return <strong key={key}>{part.slice(2, -2)}</strong>;
      if (part.startsWith("*") && part.endsWith("*") && part.length > 2 && !part.startsWith("**"))
        return <em key={key}>{part.slice(1, -1)}</em>;
      if (part.startsWith("`") && part.endsWith("`") && part.length > 2)
        return <code key={key}>{part.slice(1, -1)}</code>;
      return part;
    });
}

function renderBlocks(text: string, keyPrefix: string): ReactNode[] {
  const blocks: ReactNode[] = [];
  const lines = text.split("\n");
  let list: { ordered: boolean; items: string[] } | null = null;
  const flushList = () => {
    if (!list) return;
    const { ordered, items } = list;
    const Tag = ordered ? "ol" : "ul";
    blocks.push(
      <Tag key={`${keyPrefix}-list-${blocks.length}`}>
        {items.map((item, i) => <li key={i}>{inlineText(item, `${keyPrefix}-li-${i}`)}</li>)}
      </Tag>,
    );
    list = null;
  };
  for (const line of lines) {
    const heading = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*)|[ \t]*)$/);
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const quote = line.match(/^>\s?(.*)$/);
    if (bullet) {
      if (!list || list.ordered) flushList();
      (list ??= { ordered: false, items: [] }).items.push(bullet[1]);
      continue;
    }
    if (ordered) {
      if (!list || !list.ordered) flushList();
      (list ??= { ordered: true, items: [] }).items.push(ordered[1]);
      continue;
    }
    flushList();
    if (heading) {
      const level = heading[1].length;
      const Tag = `h${Math.min(level + 2, 6)}` as "h3" | "h4" | "h5" | "h6";
      const title = (heading[2] || "").replace(/[ \t]+#+[ \t]*$/, "").trim();
      blocks.push(<Tag key={`${keyPrefix}-h-${blocks.length}`}>{inlineText(title, `${keyPrefix}-h`)}</Tag>);
      continue;
    }
    if (quote) {
      blocks.push(<blockquote key={`${keyPrefix}-q-${blocks.length}`}>{inlineText(quote[1], `${keyPrefix}-q`)}</blockquote>);
      continue;
    }
    if (line.trim())
      blocks.push(<p key={`${keyPrefix}-p-${blocks.length}`}>{inlineText(line, `${keyPrefix}-p`)}</p>);
  }
  flushList();
  return blocks;
}

type MarkdownPart = { code: boolean; text: string };

function fencedParts(text: string): MarkdownPart[] {
  const parts: MarkdownPart[] = [];
  let prose: string[] = [];
  let fence: { marker: string; length: number; indent: number; lines: string[] } | null = null;
  const flushProse = () => {
    if (prose.length) parts.push({ code: false, text: prose.join("\n") });
    prose = [];
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (fence) {
      const closing = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (closing && closing[1][0] === fence.marker && closing[1].length >= fence.length) {
        parts.push({ code: true, text: fence.lines.join("\n") });
        fence = null;
      } else {
        const spaces = line.match(/^ */)![0].length;
        fence.lines.push(line.slice(Math.min(spaces, fence.indent)));
      }
      continue;
    }
    const opening = line.match(/^( {0,3})(`{3,}|~{3,})(.*)$/);
    // Backtick info strings cannot contain backticks. Inline runs are prose.
    if (opening && !(opening[2][0] === "`" && opening[3].includes("`"))) {
      flushProse();
      fence = { marker: opening[2][0], length: opening[2].length, indent: opening[1].length, lines: [] };
    } else {
      prose.push(line);
    }
  }
  // Incomplete streamed answers still display their remaining code safely.
  if (fence) parts.push({ code: true, text: fence.lines.join("\n") });
  flushProse();
  return parts;
}

export default function AnswerMarkdown({ text }: { text: string }) {
  return (
    <div className="answer-text tutor-markdown">
      {fencedParts(text).map((part, i) => {
        if (part.code) {
          return <CodeBlock key={i} code={part.text} />;
        }
        return part.text.trim() ? <Fragment key={i}>{renderBlocks(part.text, `b${i}`)}</Fragment> : null;
      })}
    </div>
  );
}
