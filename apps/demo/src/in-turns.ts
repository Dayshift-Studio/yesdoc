// Reads many things at once, a few at a time, keeping their order. A list of
// agreements read one after another waits on the store once per agreement;
// read this way it waits about once per `width` agreements.

/** `fn` over `items`, at most `width` at a time, results in the items' order. */
export async function inTurns<T, R>(items: readonly T[], fn: (item: T, index: number) => Promise<R>, width = 12): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next++;
      out[at] = await fn(items[at]!, at);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
  return out;
}
