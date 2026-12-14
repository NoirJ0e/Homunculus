import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkGfm from "remark-gfm";

/**
 * A post's prose as Markdown — the DM, the AI teammates and the assistants all
 * write it (bold, lists, the card assistant's skill tables). GFM for tables;
 * cjk-friendly because CommonMark refuses `**「小心」**然后` (bold whose edge is
 * CJK punctuation), which LLM Chinese is full of; breaks because a single
 * newline in narration is a line break, not a space. Raw HTML stays text
 * (react-markdown's default), so a post can't inject markup.
 */
const components: Components = {
  p: ({ children }) => <p className="my-1 first:mt-0 last:mb-0">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-fg">{children}</strong>,
  ul: ({ children }) => <ul className="my-1 list-disc pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-1 list-decimal pl-5">{children}</ol>,
  h1: ({ children }) => <p className="my-1 font-semibold">{children}</p>,
  h2: ({ children }) => <p className="my-1 font-semibold">{children}</p>,
  h3: ({ children }) => <p className="my-1 font-semibold">{children}</p>,
  h4: ({ children }) => <p className="my-1 font-semibold">{children}</p>,
  blockquote: ({ children }) => (
    <blockquote className="my-1 border-l-2 border-line pl-3 text-muted">{children}</blockquote>
  ),
  hr: () => <hr className="my-2 border-line-subtle" />,
  code: ({ children }) => (
    <code className="rounded bg-sunken px-1 font-mono text-[0.9em]">{children}</code>
  ),
  pre: ({ children }) => (
    <pre className="my-1 overflow-x-auto rounded bg-sunken p-2 [&>code]:bg-transparent [&>code]:p-0">
      {children}
    </pre>
  ),
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer" className="text-accent-text underline">
      {children}
    </a>
  ),
  // A wide table scrolls inside the post, never the page (phones).
  table: ({ children }) => (
    <div className="my-1 overflow-x-auto">
      <table className="border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-line bg-sunken px-2 py-0.5 text-left font-medium">{children}</th>
  ),
  td: ({ children }) => <td className="border border-line px-2 py-0.5">{children}</td>,
};

const plugins = [remarkGfm, remarkCjkFriendly, remarkBreaks];

export function Prose({ text }: { text: string }) {
  return (
    <Markdown remarkPlugins={plugins} components={components}>
      {text}
    </Markdown>
  );
}
