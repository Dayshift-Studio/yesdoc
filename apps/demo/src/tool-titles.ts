/** Repeats each tool's title in its annotations: some hosts, and Anthropic's directory, read it only there. */
export function withTitles<T extends { title: string; annotations: object }>(tools: T[]) {
  return tools.map((tool) => ({ ...tool, annotations: { title: tool.title, ...tool.annotations } }));
}
