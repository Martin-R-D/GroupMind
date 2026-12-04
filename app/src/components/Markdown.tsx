import { openUrl } from "@tauri-apps/plugin-opener";
import { memo, type MouseEvent } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";

function ExternalLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  const open = (event: MouseEvent) => {
    event.preventDefault();
    if (href) openUrl(href).catch(console.error);
  };
  return (
    <a href={href} title={href} onClick={open} onAuxClick={(event) => event.preventDefault()}>
      {children}
    </a>
  );
}

const components: Components = {
  a: ({ href, children }) => <ExternalLink href={href}>{children}</ExternalLink>,
  // Loading an image would tell its server who is reading, so it is only linked
  img: ({ src, alt }) => <ExternalLink href={typeof src === "string" ? src : undefined}>{alt || "Image"}</ExternalLink>,
  table: ({ children }) => (
    <div className="table-scroll">
      <table>{children}</table>
    </div>
  ),
};

/** AI answers are untrusted: raw HTML is shown as text and links open in the browser. */
export const Markdown = memo(function Markdown({ text, streaming }: { text: string; streaming: boolean }) {
  return (
    <div className={streaming ? "markdown streaming" : "markdown"}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
