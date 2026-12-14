/** Display label from a From header, for a short spoken mail notification. */
export function formatMailSender(from: string): string {
  const header = from.replace(/[\r\n\x00-\x1f\x7f]/g, " ").trim().slice(0, 2048);
  const bracket = /^(.*?)<([^<>]+)>/.exec(header);
  const address = (bracket?.[2] || header).match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
  let name = bracket ? bracket[1].trim() : address ? "" : header;
  name = name.replace(/^"([\s\S]*)"$/, "$1").replace(/\\(["\\])/g, "$1");
  // Adjacent MIME encoded words have no literal space between decoded pieces.
  name = name.replace(/(\?=)\s+(=\?)/g, "$1$2");
  name = name.replace(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi, (word, charset: string, encoding: string, text: string) => {
    try {
      let bytes: Buffer;
      if (encoding.toLowerCase() === "b") bytes = Buffer.from(text, "base64");
      else {
        const values: number[] = [];
        const value = text.replace(/_/g, " ");
        for (let i = 0; i < value.length; i++) {
          if (value[i] === "=" && /^[0-9a-f]{2}$/i.test(value.slice(i + 1, i + 3))) {
            values.push(parseInt(value.slice(i + 1, i + 3), 16)); i += 2;
          } else values.push(value.charCodeAt(i));
        }
        bytes = Buffer.from(values);
      }
      return new TextDecoder(charset, {fatal: true}).decode(bytes);
    } catch { return word; }
  });
  name = name.replace(/[<>\r\n\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
  if (/=\?/.test(name)) name = ""; // Prefer the address to an undecodable label.
  return [...(name || address || "")].slice(0, 100).join("");
}
