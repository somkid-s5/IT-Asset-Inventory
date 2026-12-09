'use client';

import Image from 'next/image';
import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { atomDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { Copy, Check, ImageIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

interface MarkdownRendererProps {
  content: string;
  className?: string;
  titleToOmit?: string;
}

function omitRepeatedLeadingTitle(content: string, title?: string) {
  if (!title?.trim()) return content;
  const match = /^\s{0,3}#\s+(.+?)\s*#*\s*(?:\r?\n|$)/.exec(content);
  if (!match) return content;
  const heading = match[1]
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .trim()
    .toLocaleLowerCase();
  if (heading !== title.trim().toLocaleLowerCase()) return content;
  return content.slice(match[0].length).replace(/^\s*\r?\n/, "");
}

export function MarkdownRenderer({ content, className, titleToOmit }: MarkdownRendererProps) {
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const renderedContent = omitRepeatedLeadingTitle(content, titleToOmit);

  const handleCopy = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    toast.success('Code copied to clipboard');
    setTimeout(() => setCopiedCode(null), 2000);
  };

  return (
    <div className={cn(
      "prose dark:prose-invert prose-slate max-w-none text-foreground",
      "prose-headings:text-foreground prose-headings:font-black prose-headings:tracking-tight",
      "prose-a:text-primary",
      "prose-code:text-primary prose-code:bg-primary/10 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded-md",
      "prose-img:rounded-[32px] prose-img:shadow-2xl prose-img:border border-border/40",
      "prose-pre:bg-transparent prose-pre:p-0 prose-pre:border-none",
      className
    )}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ inline, className, children, ...props }: any) {
            const match = /language-(\w+)/.exec(className || '');
            const codeContent = String(children).replace(/\n$/, '');

            if (!inline) {
              const language = match ? match[1] : 'text';
              return (
                <div className="relative group my-6 rounded-[20px] overflow-hidden border border-border/40 shadow-2xl bg-muted/80">
                  <div className="flex items-center justify-between px-4 py-2 bg-muted border-b border-border/10">
                    <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                      {language}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-lg hover:bg-primary/20 text-muted-foreground hover:text-primary transition-colors"
                      onClick={() => handleCopy(codeContent)}
                    >
                      {copiedCode === codeContent ? (
                        <Check className="h-3.5 w-3.5 text-success" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                  <SyntaxHighlighter
                    style={atomDark}
                    language={language}
                    PreTag="div"
                    className="!m-0 !bg-transparent !p-6 text-sm leading-relaxed custom-scrollbar"
                    {...props}
                  >
                    {codeContent}
                  </SyntaxHighlighter>
                </div>
              );
            }

            return (
              <code className="text-primary font-mono text-[0.9em]" {...props}>
                {children}
              </code>
            );
          },
          img({ ...props }: any) {
            return (
              <div className="my-10 relative">
                <div className="w-full rounded-[24px] border border-border/40 shadow-xl overflow-hidden bg-muted/20">
                  <Image 
                    src={props.src || ''} 
                    alt={props.alt || 'Documentation Image'}
                    width={1200}
                    height={630}
                    className="w-full h-auto"
                    unoptimized={props.src?.startsWith('http') || props.src?.includes('/uploads/') || props.src?.startsWith('/api/')}
                  />
                </div>
                {props.alt && (
                  <p className="mt-4 text-center text-xs font-bold text-muted-foreground uppercase tracking-widest flex items-center justify-center gap-2">
                    <ImageIcon className="h-3.5 w-3.5" />
                    {props.alt}
                  </p>
                )}
              </div>
            );
          }
        }}
      >
        {renderedContent}
      </ReactMarkdown>
    </div>
  );
}
