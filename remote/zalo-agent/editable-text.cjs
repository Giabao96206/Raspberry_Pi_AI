// Runs in Playwright's page context. Keep self-contained and never read HTML
// through regex: text nodes, line-break elements and blocks have different roles.
function readPlainText(target) {
  function read(node) {
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.nodeType !== 1) return '';
    if (node.tagName === 'BR') return '\n';
    if (node.tagName === 'IMG') return node.getAttribute('alt') || '\ufffc';
    if (node.ownerDocument.defaultView.getComputedStyle(node).display === 'none') return '';
    const children = [...node.childNodes];
    // Chromium uses an empty block with a caret <br> for each blank line.
    // innerText counts that caret as another newline; it is not message text.
    if (children.length === 1 && children[0].nodeName === 'BR') return '';
    const lines = [];
    let inline = '', hasInline = false;
    for (const child of children) {
      if (child.nodeType === 1 && child.ownerDocument.defaultView.getComputedStyle(child).display === 'none') continue;
      if (child.nodeType === 1 && /^(DIV|P|LI|PRE|BLOCKQUOTE)$/.test(child.tagName)) {
        if (hasInline) { lines.push(inline); inline = ''; hasInline = false; }
        lines.push(read(child));
      } else {
        const text = read(child);
        if (text) { inline += text; hasInline = true; }
      }
    }
    if (hasInline) lines.push(inline);
    return lines.join('\n');
  }
  return Array.isArray(target) ? target.map(read) : read(target);
}

// Preserve interior whitespace and paragraph counts. Only equivalent plain-text
// encodings are normalized; missing/changed words must still block sending.
const comparableText = text => text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
module.exports = { readPlainText, comparableText };
