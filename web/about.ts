import './about.css';
import 'katex/dist/katex.min.css';
import katex from 'katex';

// The generated HTML remains readable without JavaScript. Enhance examples
// using the same locally bundled libraries as the editor, including offline.
for (const node of document.querySelectorAll<HTMLElement>('.math')) {
  katex.render(node.textContent ?? '', node, {
    displayMode: node.tagName === 'DIV', throwOnError: false,
  });
}

const diagrams = [...document.querySelectorAll<HTMLElement>('pre.mermaid')];
if (diagrams.length) {
  void import('mermaid').then(async ({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict',
      theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default',
      fontFamily: 'system-ui, sans-serif',
    });
    for (const [i, node] of diagrams.entries()) {
      try {
        const result = await mermaid.render(`about-diagram-${i}`, node.textContent ?? '');
        const figure = document.createElement('div');
        figure.className = 'rendered-diagram';
        figure.innerHTML = result.svg;
        node.replaceWith(figure);
        result.bindFunctions?.(figure);
      } catch { /* Keep the source example readable if rendering fails. */ }
    }
  }).catch(() => { /* Keep diagram source available if loading fails. */ });
}
