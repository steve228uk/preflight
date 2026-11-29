// A user-entered expression can take arbitrarily long on a repository's paths.
// Run it independently so the desk can cancel a slow search or accept another.
self.onmessage = (event: MessageEvent<{ pattern: string; paths: string[][] }>) => {
  const { pattern, paths } = event.data;
  try {
    const regex = new RegExp(pattern, "i");
    const matches: number[] = [];
    paths.forEach((names, index) => {
      if (names.some(name => regex.test(name))) matches.push(index);
    });
    self.postMessage({ matches });
  } catch {
    self.postMessage({ error: "Invalid regular expression." });
  }
};
