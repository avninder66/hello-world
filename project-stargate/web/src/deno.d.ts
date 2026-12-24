/** The front end borrows the api function's types, which mention this one Deno global. */
declare const Deno: { env: { get(name: string): string | undefined } };
