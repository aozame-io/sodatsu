/**
 * 画面の一部を PNG にする。通信も、外の部品も使わない。
 * グラフは HTML と CSS で描かれているので、その部分の写しとページのスタイルを SVG に入れ、画像として読み込んで描く。
 */
const SPACE = 24;
const TITLE = 36;
/** 画面がきれいに見える細かさ。大きいボードでは、ブラウザが描ける大きさに収める */
const SCALE = 2;
const SIDE_LIMIT = 16_000;
const AREA_LIMIT = 100_000_000;

const loaded = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener('load', () => resolve(image));
    image.addEventListener('error', () => reject(new Error('画像として読み込めない')));
    image.src = src;
  });

/** 押すものと、たたんである表は、絵の中では使えないので抜く */
function copyOf(part: HTMLElement, title: string): HTMLElement {
  const copy = document.createElement('div');
  const head = document.createElement('strong');
  head.textContent = title;
  head.style.cssText = `display:block;block-size:${TITLE}px;font-size:1.125em`;
  copy.append(head, part.cloneNode(true));
  copy.querySelectorAll('details:not([open]), dialog, script').forEach((one) => one.remove());
  return copy;
}

const CLEAR = 'rgba(0, 0, 0, 0)';
/** 後ろに見えている色。どこにも塗られていなければ白 */
function behind(part: Element | null): string {
  if (part === null) return '#fff';
  const { backgroundColor } = getComputedStyle(part);
  return backgroundColor === CLEAR ? behind(part.parentElement) : backgroundColor;
}
/** 横に送れる表は、隠れている所まで入れる */
const widthOf = (part: HTMLElement): number =>
  [...part.querySelectorAll('*')].reduce(
    (most, { scrollWidth, clientWidth }) =>
      clientWidth > 0 && scrollWidth > clientWidth
        ? Math.max(most, part.clientWidth + scrollWidth - clientWidth)
        : most,
    Math.ceil(part.getBoundingClientRect().width),
  );

/** ページの色の設定は html と body に、文字の設定は途中の部品に付いているので、同じ形の入れ物に入れる */
function pageAround(part: HTMLElement, copy: HTMLElement, width: number): HTMLElement {
  const root = document.createElement('div');
  [document.body, document.documentElement]
    .flatMap(({ attributes }) => [...attributes])
    .filter(({ name }) => name === 'class' || name === 'lang' || name.startsWith('data-'))
    .forEach(({ name, value }) => root.setAttribute(name, value));
  const { color, fontFamily, fontSize, lineHeight, colorScheme } = getComputedStyle(part);
  root.style.cssText = document.documentElement.style.cssText;
  Object.assign(root.style, {
    backgroundColor: behind(part),
    color,
    colorScheme,
    fontFamily,
    fontSize,
    lineHeight,
    boxSizing: 'border-box',
    padding: `${SPACE}px`,
    inlineSize: `${width}px`,
    blockSize: '100%',
  });
  root.append(copy);
  return root;
}

export async function pictureOf(part: HTMLElement, title: string): Promise<Blob> {
  const w = widthOf(part) + 2 * SPACE;
  const h = Math.ceil(part.getBoundingClientRect().height) + 2 * SPACE + TITLE;
  const page = pageAround(part, copyOf(part, title), w);
  // :root に書いた変数は、SVG の中ではこの入れ物に付ける
  const css = [...document.querySelectorAll('style')]
    .map(({ textContent }) => textContent)
    .join('\n')
    .replaceAll(':root', ':is(:root,.picture-root)');
  const style = document.createElement('style');
  style.textContent = css;
  page.classList.add('picture-root');
  page.prepend(style);
  const html = new XMLSerializer().serializeToString(page);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="100%" height="100%">${html}</foreignObject></svg>`;
  // blob: の URL だと、描いたあとに取り出せなくなるブラウザがある
  const image = await loaded(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  const scale = Math.min(SCALE, SIDE_LIMIT / w, SIDE_LIMIT / h, Math.sqrt(AREA_LIMIT / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(w * scale);
  canvas.height = Math.floor(h * scale);
  const pen = canvas.getContext('2d');
  if (pen === null) throw new Error('このブラウザでは絵を描けない');
  pen.scale(scale, scale);
  pen.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) reject(new Error('PNG にできない'));
      else resolve(blob);
    }, 'image/png');
  });
}
