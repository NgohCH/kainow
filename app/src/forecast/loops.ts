// Loop detection for "starts after" links (pure). An edge [taskId, afterId] means taskId starts after afterId.

/**
 * The task ids of one loop, in link order starting at an added link's task, when the added links close one;
 * otherwise null. Loops that already exist without the added links are not reported.
 */
export function findLoop(
  edges: ReadonlyArray<[taskId: string, afterId: string]>,
  add: ReadonlyArray<[string, string]>,
): string[] | null {
  const next = new Map<string, string[]>();
  for (const [t, a] of [...edges, ...add]) {
    const list = next.get(t);
    if (list) list.push(a);
    else next.set(t, [a]);
  }
  for (const [t, a] of add) {
    if (t === a) return [t];
    // Walk from the added link's "after" task along links; reaching t closes the loop.
    const parent = new Map<string, string>([[a, t]]);
    const stack = [a];
    while (stack.length > 0) {
      const at = stack.pop() as string;
      for (const to of next.get(at) ?? []) {
        if (to === t) {
          const path = [at];
          while (path[0] !== a) path.unshift(parent.get(path[0]) as string);
          return [t, ...path];
        }
        if (!parent.has(to)) {
          parent.set(to, at);
          stack.push(to);
        }
      }
    }
  }
  return null;
}
