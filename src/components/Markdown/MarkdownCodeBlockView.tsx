import { useEffect, useRef, useState, type FC } from 'react';
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Check, Copy, ChevronDown } from '../Common/Icons';

const CODE_LANGUAGES = [
  { value: '', label: 'Plain Text' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'python', label: 'Python' },
  { value: 'rust', label: 'Rust' },
  { value: 'swift', label: 'Swift' },
  { value: 'go', label: 'Go' },
  { value: 'java', label: 'Java' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
  { value: 'csharp', label: 'C#' },
  { value: 'bash', label: 'Shell' },
  { value: 'sql', label: 'SQL' },
  { value: 'json', label: 'JSON' },
  { value: 'yaml', label: 'YAML' },
  { value: 'xml', label: 'HTML' },
  { value: 'css', label: 'CSS' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'php', label: 'PHP' },
  { value: 'diff', label: 'Diff' },
  { value: 'plaintext', label: 'Text' },
];

export const MarkdownCodeBlockView: FC<NodeViewProps> = ({ node, updateAttributes, editor }) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const language = typeof node.attrs.language === 'string' ? node.attrs.language : '';

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(node.textContent);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <NodeViewWrapper className="md-code-block group/code" data-language={language || 'plaintext'}>
      <div className="md-code-floating-bar" contentEditable={false}>
        <label className="md-code-lang-wrap">
          <select
            aria-label="Code language"
            value={language}
            disabled={!editor.isEditable}
            onChange={(e) => updateAttributes({ language: e.target.value || null })}
            className="md-code-lang-select"
          >
            {CODE_LANGUAGES.map((lang) => (
              <option key={lang.value || 'plain'} value={lang.value}>
                {lang.label}
              </option>
            ))}
            {language && !CODE_LANGUAGES.some((l) => l.value === language) && (
              <option value={language}>{language}</option>
            )}
          </select>
          <ChevronDown size={10} className="pointer-events-none opacity-60" />
        </label>

        <button
          type="button"
          onClick={handleCopy}
          className="md-code-copy-btn"
          data-copied={copied ? 'true' : undefined}
          title={copied ? 'Copied' : 'Copy code'}
          aria-label="Copy code"
        >
          {copied ? <Check size={11.5} strokeWidth={2.4} /> : <Copy size={11.5} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="md-code-pre">
        <NodeViewContent as={'code' as any} className={language ? `language-${language}` : undefined} />
      </pre>
    </NodeViewWrapper>
  );
};
