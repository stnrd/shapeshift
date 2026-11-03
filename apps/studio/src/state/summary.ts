export interface Summary {
  title: string;
  details: string[];
}

// The agent is told to answer in one or two sentences about what changed. The first sentence
// becomes the title of the change, the rest its details. A bare "Done." is skipped.
export function summarize(reply: string): Summary {
  const sentences = (reply.match(/[^.!?\n]+[.!?]*/g) ?? []).map((s) => s.trim()).filter(Boolean);
  while (sentences.length > 1 && /^(done|sure|ok(ay)?|all set)[.!]*$/i.test(sentences[0] ?? '')) sentences.shift();
  const strip = (s: string) => s.replace(/[.!]+$/, '');
  const title = strip(sentences[0] ?? 'Changed your app');
  return { title, details: sentences.slice(1, 3).map(strip) };
}
