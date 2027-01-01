export type Options = { times: number };

export function repeat(word: string, options: Options): string {
  return Array<string>(options.times).fill(word).join(" ");
}
