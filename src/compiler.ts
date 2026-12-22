//purity:shell
import { readFile } from "node:fs/promises";
import type { Frozen } from "./model.js";
import { pdfData, template } from "./pdf.js";

const fontFiles = [
  "Figtree-400.ttf",
  "Figtree-400i.ttf",
  "Figtree-600.ttf",
  "Figtree-700.ttf",
  "Figtree-800.ttf",
  "Caveat-600.ttf",
];

type Compiler = { pdf: (o: { mainFileContent: string; inputs: Record<string, string> }) => Buffer; evictCache: (n: number) => void };
let compiler: Compiler | undefined;

const getCompiler = async (): Promise<Compiler> => {
  if (compiler) return compiler;
  const { NodeCompiler } = await import("@myriaddreamin/typst-ts-node-compiler");
  const fontBlobs = await Promise.all(fontFiles.map((f) => readFile(new URL(`./fonts/${f}`, import.meta.url))));
  compiler = NodeCompiler.create({ fontArgs: [{ fontBlobs }] }) as unknown as Compiler;
  return compiler;
};

export const pdfFor = async (f: Frozen, fp: string, link: string): Promise<Buffer> => {
  const c = await getCompiler();
  try {
    return c.pdf({ mainFileContent: template, inputs: { data: JSON.stringify(pdfData(f, fp, link)) } });
  } finally {
    c.evictCache(10);
  }
};
