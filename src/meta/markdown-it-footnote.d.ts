// markdown-it-footnote ships no types; @types/markdown-it-footnote depends on
// @types/markdown-it, which conflicts with markdown-it@15's own types (PARCHE-016).
declare module 'markdown-it-footnote' {
  import type MarkdownIt from 'markdown-it';

  const markdownItFootnote: (md: MarkdownIt) => void;
  export default markdownItFootnote;
}
