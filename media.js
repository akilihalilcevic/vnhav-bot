// language: JavaScript, file: media.js, runtime: Node 18+
// imgur page links are not images — rewrite to i.imgur.com so Discord renders them in embeds
function extract_image_url(text) {
  const urls = String(text ?? '').match(/https?:\/\/\S+/g) ?? [];

  for (const raw of urls) {
    const url = raw.replace(/[<>).,]+$/, '');

    if (/^https?:\/\/i\.imgur\.com\//i.test(url)) return url;

    const imgur = url.match(/^https?:\/\/(?:www\.)?imgur\.com\/([A-Za-z0-9]+)$/);
    if (imgur) return `https://i.imgur.com/${imgur[1]}.png`;

    if (/^https?:\/\/\S+\.(png|jpe?g|gif|webp|avif)(\?\S*)?$/i.test(url)) return url;
  }

  return null;
}

module.exports = { extract_image_url };
