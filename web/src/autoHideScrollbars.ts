// Adds "is-scrolling" to <html> while anything on the page scrolls and removes it shortly after; styles.css shows the scroll bars only then.
export function autoHideScrollbars(root: HTMLElement = document.documentElement, hideAfterMs = 900): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onScroll = () => { root.classList.add('is-scrolling'); clearTimeout(timer); timer = setTimeout(() => root.classList.remove('is-scrolling'), hideAfterMs); };
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });   // capture: scroll does not bubble, inner scroll areas count too
  return () => { document.removeEventListener('scroll', onScroll, true); clearTimeout(timer); root.classList.remove('is-scrolling'); };
}
