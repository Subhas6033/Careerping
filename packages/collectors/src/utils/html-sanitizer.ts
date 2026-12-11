import { load } from "cheerio";

/** Convert inert markup to plain text and separate common block elements. */
export function descriptionText(html: string): string {
  const $ = load(html, {}, false);
  const document = $.root();
  // Greenhouse may entity-escape the description's HTML markup.
  const decoded = document.children().length === 0 ? load(document.text(), {}, false) : $;
  decoded("script,style,template,noscript,iframe,object,svg,math").remove();
  decoded("br").replaceWith("\n");
  decoded("p,div,li,section,blockquote,h1,h2,h3,h4,h5,h6,tr").append("\n");
  return decoded
    .root()
    .text()
    .replace(/[<>]/g, (character) => (character === "<" ? "‹" : "›"))
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
